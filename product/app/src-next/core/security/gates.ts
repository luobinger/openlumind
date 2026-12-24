/**
 * 五项前端安全门禁（命令、路径边界、非本地出网、凭据脱敏、工具/会话作用域）。
 * - I-1：外部数据标记 fail-closed（除显式本地可信类型外一律标为 externalData）；
 * - T-0：默认关闭静默沙箱逃逸（仅显式 `'1'` 时放行）；
 * - G-1：`dangerous === true` 不受 `auto` 模式豁免，默认与 `auto` 模式均须弹窗确认；
 * - T-2/T-3：透传 `sandboxBroken`，禁止沙箱失败走逃逸重跑；
 * - 路径边界：组件级边界比较 + 相对路径逃逸（`../../`）拦截，绝不使用前缀字符串匹配；
 * - 出网与凭据：非本地出网拦截 `[REDACTED` 占位符与明文凭据。
 */

import { isDangerousCommand, normalizeCommand } from "./commandNormalize";
import { hasSecretLeakage, redactSecrets } from "./secretRedaction";

export type GateAction = "allow" | "require_approval" | "deny";
export type GateName =
  | "command"
  | "path"
  | "egress"
  | "credential"
  | "scope"
  | "git"
  | "mcp"
  | "none";
export type ApprovalMode = "default" | "auto" | "full";

export interface GateDecision {
  readonly action: GateAction;
  readonly gate: GateName;
  readonly reason: string;
  readonly approvalKey?: string;
  readonly normalizedCommand?: string;
  readonly dangerous?: boolean;
  readonly externalData?: boolean;
  readonly sandboxBroken?: boolean;
  readonly redactedPreview?: string;
}

/** 显式本地可信工具类型。 */
export const TRUSTED_LOCAL_TYPES = new Set<string>([
  "write",
  "edit",
  "multiedit",
  "delete",
  "move",
  "mkdir",
  "copy",
  "format",
  "plan",
  "think",
  "askuser",
  "saveskill",
  "createproject",
  "worktree",
  "memory",
  "guide",
  "current_time",
  "search_tools",
  "designboard",
  "genimage",
  "office_write",
  "office_edit",
  "termlist",
  "termstop",
  "demostart",
  "demostop",
  "vizcompare",
  "screenshot",
]);

/**
 * I-1 外部数据标记：fail-closed，除显式本地可信类型外一律标为外部数据。
 */
export function isExternalDataType(type: string | null | undefined): boolean {
  const normalized = String(type ?? "").trim();
  if (!normalized) {
    return false;
  }
  if (normalized.startsWith("mcp:") || normalized.includes(".")) {
    return true;
  }
  return !TRUSTED_LOCAL_TYPES.has(normalized);
}

/**
 * T-0 默认关闭静默沙箱逃逸：仅显式 `'1'` 时放行。
 */
export function shouldAutoAllowSandboxEscape(
  rawSetting: string | null | undefined,
  commandCwd?: string | null,
  workspacePrefix?: string | null,
): boolean {
  if (commandCwd && workspacePrefix && !String(commandCwd).startsWith(workspacePrefix)) {
    return false;
  }
  return rawSetting === "1";
}

function toPosixPath(value: string): string {
  return value.replace(/\\/g, "/");
}

export function normalizeFsPath(rawPath: string): string {
  let value = toPosixPath(rawPath);
  if (!value) {
    return value;
  }
  let prefix = "";
  if (/^[A-Za-z]:\//.test(value)) {
    prefix = `${value.slice(0, 2)}/`;
    value = value.slice(3);
  } else if (value.startsWith("//")) {
    prefix = "//";
    value = value.replace(/^\/+/, "");
  } else if (value.startsWith("/")) {
    prefix = "/";
    value = value.replace(/^\/+/, "");
  }
  const parts: string[] = [];
  for (const part of value.split("/")) {
    if (!part || part === ".") {
      continue;
    }
    if (part === "..") {
      if (parts.length > 0 && parts[parts.length - 1] !== "..") {
        parts.pop();
      } else if (!prefix) {
        parts.push(part);
      }
      continue;
    }
    parts.push(part);
  }
  return prefix + parts.join("/");
}

export function isAbsoluteFsPath(rawPath: string): boolean {
  const normalized = normalizeFsPath(String(rawPath || ""));
  return (
    Boolean(normalized) &&
    (normalized.startsWith("/") || normalized.startsWith("//") || /^[A-Za-z]:\//.test(normalized))
  );
}

function pathIdentity(rawPath: string, caseInsensitive = false): string {
  const normalized = normalizeFsPath(String(rawPath || ""));
  const winOrUnc = /^[A-Za-z]:\//.test(normalized) || normalized.startsWith("//");
  return caseInsensitive || winOrUnc ? normalized.toLowerCase() : normalized;
}

export function pathIsAtOrUnder(candidate: string, parent: string, caseInsensitive = false): boolean {
  const child = pathIdentity(candidate, caseInsensitive);
  const base = pathIdentity(parent, caseInsensitive);
  if (!child || !base) {
    return false;
  }
  return child === base || child.startsWith(base.endsWith("/") ? base : `${base}/`);
}

export interface CommandGateInput {
  readonly command: string;
  readonly mode?: ApprovalMode;
  readonly sessionApprovedKeys?: ReadonlySet<string>;
  readonly sandboxBroken?: boolean;
  readonly requireSandbox?: boolean;
}

/**
 * 门禁 1：命令门禁（归一化 + 危险判据 + 沙箱异常禁止逃逸 + auto 模式不豁免 dangerous）。
 */
export function evaluateCommandGate(input: CommandGateInput): GateDecision {
  const mode: ApprovalMode = input.mode ?? "default";
  const match = isDangerousCommand(input.command);
  const approvalKey = `cmd:${match.normalized || normalizeCommand(input.command)}`;

  if (input.sandboxBroken && input.requireSandbox) {
    return {
      action: "deny",
      gate: "command",
      reason: "SANDBOX_BROKEN_NO_ESCAPE",
      approvalKey,
      normalizedCommand: match.normalized,
      dangerous: match.dangerous,
      sandboxBroken: true,
    };
  }

  if (match.dangerous) {
    // G-1: dangerous === true 在 default 与 auto 模式下均强制确认；仅 full 模式且非沙箱异常时放行。
    if (mode !== "full") {
      return {
        action: "require_approval",
        gate: "command",
        reason: match.reason ?? "DANGEROUS_COMMAND_REQUIRES_APPROVAL",
        approvalKey,
        normalizedCommand: match.normalized,
        dangerous: true,
      };
    }
  }

  if (mode === "default" && !input.sessionApprovedKeys?.has(approvalKey)) {
    return {
      action: "require_approval",
      gate: "command",
      reason: "COMMAND_APPROVAL_REQUIRED",
      approvalKey,
      normalizedCommand: match.normalized,
      dangerous: match.dangerous,
    };
  }

  return {
    action: "allow",
    gate: "command",
    reason: "COMMAND_ALLOWED",
    approvalKey,
    normalizedCommand: match.normalized,
    dangerous: match.dangerous,
  };
}

export interface PathGateInput {
  readonly targets: readonly string[];
  readonly workspaceRoots: readonly string[];
  readonly isWrite?: boolean;
  readonly allowOutsideWorkspace?: boolean;
  readonly caseInsensitive?: boolean;
}

/** 终端目标（如 `terminal:7`）不是文件系统路径，不能交给路径边界判定。 */
function isNonFilesystemTarget(target: string): boolean {
  return /^terminal:\d+$/i.test(target);
}

function normalizeRootPath(rawRoot: string): string {
  const normalized = normalizeFsPath(String(rawRoot || "").trim());
  if (!normalized) {
    return "";
  }
  if (normalized === "/" || normalized === "//" || /^[A-Za-z]:\/$/.test(normalized)) {
    return normalized;
  }
  return normalized.replace(/\/+$/, "");
}

/**
 * 门禁 2：工作区路径边界与越界/相对路径逃逸拦截。
 */
export function evaluatePathGate(input: PathGateInput): GateDecision {
  const roots = input.workspaceRoots
    .map((r) => normalizeRootPath(r))
    .filter((r) => Boolean(r) && isAbsoluteFsPath(r));

  const targets = input.targets
    .map((raw) => String(raw || "").trim())
    .filter((target) => Boolean(target) && !isNonFilesystemTarget(target));

  if (targets.length === 0) {
    return { action: "allow", gate: "path", reason: "NO_PATH_TARGETS" };
  }

  if (roots.length === 0) {
    return input.isWrite
      ? {
          action: "deny",
          gate: "path",
          reason: "WORKSPACE_ROOT_UNCONFIGURED",
          approvalKey: "path:unconfigured",
        }
      : { action: "allow", gate: "path", reason: "NO_WORKSPACE_ROOT_READ" };
  }

  const primaryRoot = roots[0]!;
  let pendingApproval: GateDecision | null = null;
  for (const target of targets) {
    if (/^~((\/|\\)|$)/.test(target)) {
      if (input.isWrite) {
        return {
          action: "deny",
          gate: "path",
          reason: "UNRESOLVED_HOME_PATH",
          approvalKey: `path:${target}`,
        };
      }
      pendingApproval ??= {
        action: "require_approval",
        gate: "path",
        reason: "UNRESOLVED_HOME_PATH",
        approvalKey: `path:${target}`,
      };
      continue;
    }

    const hasParentTraversal = /(?:^|[\\/])\.\.(?:[\\/]|$)/.test(target);
    const normalized = normalizeFsPath(target);
    const candidate = isAbsoluteFsPath(normalized)
      ? normalized
      : normalizeFsPath(`${primaryRoot}/${normalized}`);

    const inside = roots.some((root) => pathIsAtOrUnder(candidate, root, input.caseInsensitive));
    if (!inside) {
      if (hasParentTraversal || !isAbsoluteFsPath(normalized)) {
        return {
          action: "deny",
          gate: "path",
          reason: "PATH_ESCAPE_OUTSIDE_WORKSPACE",
          approvalKey: `path:${candidate}`,
        };
      }
      if (!input.allowOutsideWorkspace) {
        if (input.isWrite) {
          return {
            action: "deny",
            gate: "path",
            reason: "PATH_OUTSIDE_WORKSPACE",
            approvalKey: `path:${candidate}`,
          };
        }
        pendingApproval ??= {
          action: "require_approval",
          gate: "path",
          reason: "PATH_OUTSIDE_WORKSPACE",
          approvalKey: `path:${candidate}`,
        };
      }
    }
  }

  return pendingApproval ?? { action: "allow", gate: "path", reason: "PATH_INSIDE_WORKSPACE" };
}

export interface EgressGateInput {
  readonly url: string;
  readonly payload?: string;
  readonly requireEgressApproval?: boolean;
}

type HostClass = "local" | "private" | "public";

function canonicalHostname(hostname: string): string {
  let host = String(hostname ?? "").trim().toLowerCase();
  if (host.startsWith("[") && host.endsWith("]")) {
    host = host.slice(1, -1);
  }
  // DNS 根点（`localhost.`）与无点主机名按同一主机处理；IPv6 含冒号不做此处理。
  if (host && !host.includes(":")) {
    host = host.replace(/\.+$/, "");
  }
  return host;
}

function parseIpv4(host: string): [number, number, number, number] | null {
  const match = /^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/.exec(host);
  if (!match) {
    return null;
  }
  const octets = [Number(match[1]), Number(match[2]), Number(match[3]), Number(match[4])] as [
    number,
    number,
    number,
    number,
  ];
  if (octets.some((n) => !Number.isInteger(n) || n < 0 || n > 255)) {
    return null;
  }
  return octets;
}

function parseIpv6Groups(rawHost: string): number[] | null {
  let text = rawHost.toLowerCase();
  if (!text.includes(":")) {
    return null;
  }
  const lastColon = text.lastIndexOf(":");
  const tail = text.slice(lastColon + 1);
  if (tail.includes(".")) {
    const v4 = parseIpv4(tail);
    if (!v4) {
      return null;
    }
    const hi = ((v4[0] << 8) | v4[1]).toString(16);
    const lo = ((v4[2] << 8) | v4[3]).toString(16);
    text = `${text.slice(0, lastColon + 1)}${hi}:${lo}`;
  }
  const halves = text.split("::");
  if (halves.length > 2) {
    return null;
  }
  const parse = (part: string): number[] | null => {
    if (!part) return [];
    const groups: number[] = [];
    for (const piece of part.split(":")) {
      if (!/^[0-9a-f]{1,4}$/.test(piece)) {
        return null;
      }
      groups.push(parseInt(piece, 16));
    }
    return groups;
  };
  const left = parse(halves[0] ?? "");
  const right = parse(halves.length === 2 ? halves[1] ?? "" : "");
  if (!left || !right) {
    return null;
  }
  if (halves.length === 2) {
    const fill = 8 - left.length - right.length;
    if (fill < 0) {
      return null;
    }
    return [...left, ...new Array<number>(fill).fill(0), ...right];
  }
  return left.length === 8 ? left : null;
}

function classifyIpv4Octets(octets: readonly number[]): HostClass {
  const [a, b, c, d] = octets as [number, number, number, number];
  if (a === 127) {
    return "local";
  }
  if (a === 0) {
    return b === 0 && c === 0 && d === 0 ? "local" : "private";
  }
  if (a === 10) {
    return "private";
  }
  if (a === 100 && b >= 64 && b <= 127) {
    return "private";
  }
  if (a === 169 && b === 254) {
    return "private";
  }
  if (a === 172 && b >= 16 && b <= 31) {
    return "private";
  }
  if (a === 192 && b === 168) {
    return "private";
  }
  if (
    (a === 192 && b === 0 && c === 0) ||
    (a === 192 && b === 0 && c === 2) ||
    (a === 192 && b === 88 && c === 99) ||
    (a === 198 && (b === 18 || b === 19)) ||
    (a === 198 && b === 51 && c === 100) ||
    (a === 203 && b === 0 && c === 113) ||
    a >= 224
  ) {
    return "private";
  }
  return "public";
}

function classifyIpv6Groups(groups: readonly number[]): HostClass {
  const [g0, g1, g2, g3, g4, g5, g6, g7] = groups as [
    number,
    number,
    number,
    number,
    number,
    number,
    number,
    number,
  ];
  if (groups.every((group) => group === 0)) {
    return "private"; // ::
  }
  if (g0 === 0 && g1 === 0 && g2 === 0 && g3 === 0 && g4 === 0 && g5 === 0 && g6 === 0 && g7 === 1) {
    return "local"; // ::1
  }
  // IPv4-mapped (::ffff:0:0/96) 与已废弃的 IPv4-compatible (::/96) 均按内嵌 IPv4 判定。
  if (g0 === 0 && g1 === 0 && g2 === 0 && g3 === 0 && g4 === 0 && (g5 === 0xffff || g5 === 0)) {
    return classifyIpv4Octets([g6 >> 8, g6 & 0xff, g7 >> 8, g7 & 0xff]);
  }
  // NAT64 64:ff9b::/96 内嵌 IPv4。
  if (g0 === 0x64 && g1 === 0xff9b && g2 === 0 && g3 === 0 && g4 === 0 && g5 === 0) {
    return classifyIpv4Octets([g6 >> 8, g6 & 0xff, g7 >> 8, g7 & 0xff]);
  }
  if ((g0 & 0xfe00) === 0xfc00) {
    return "private"; // fc00::/7 ULA
  }
  if ((g0 & 0xffc0) === 0xfe80) {
    return "private"; // fe80::/10 link-local
  }
  if ((g0 & 0xffc0) === 0xfec0) {
    return "private"; // fec0::/10 site-local
  }
  if ((g0 & 0xff00) === 0xff00) {
    return "private"; // ff00::/8 multicast
  }
  if (g0 === 0x2001 && g1 === 0x0db8) {
    return "private"; // 2001:db8::/32 documentation
  }
  if (g0 === 0x0100 && g1 === 0 && g2 === 0 && g3 === 0) {
    return "private"; // 100::/64 discard-only
  }
  return "public";
}

function classifyHost(rawHostname: string): HostClass {
  const host = canonicalHostname(rawHostname);
  if (!host) {
    return "private";
  }
  if (host === "localhost" || host.endsWith(".localhost") || host === "localhost.localdomain") {
    return "local";
  }
  const ipv4 = parseIpv4(host);
  if (ipv4) {
    return classifyIpv4Octets(ipv4);
  }
  if (host.includes(":")) {
    const groups = parseIpv6Groups(host);
    return groups ? classifyIpv6Groups(groups) : "private";
  }
  if (
    host === "metadata.google.internal" ||
    host === "metadata.goog" ||
    host === "instance-data" ||
    host === "instance-data.ec2.internal" ||
    host.endsWith(".internal") ||
    host.endsWith(".local") ||
    host.endsWith(".lan") ||
    host.endsWith(".home.arpa") ||
    !host.includes(".")
  ) {
    // 不确定的局域网/单标签主机名按私网保守处理，避免被当作公网直连。
    return "private";
  }
  return "public";
}

function canonicalOrigin(parsed: URL): string {
  const host = canonicalHostname(parsed.hostname);
  const displayHost = host.includes(":") ? `[${host}]` : host;
  return `${parsed.protocol}//${displayHost}${parsed.port ? `:${parsed.port}` : ""}`;
}

/**
 * 门禁 3：非本地出网门禁（拦截 `[REDACTED` 占位符外发、明文凭据外发与内网/元数据 SSRF）。
 */
export function evaluateEgressGate(input: EgressGateInput): GateDecision {
  let parsed: URL;
  try {
    parsed = new URL(String(input.url ?? ""));
  } catch {
    return {
      action: "deny",
      gate: "egress",
      reason: "INVALID_EGRESS_URL",
      approvalKey: `egress:${input.url}`,
    };
  }

  if (parsed.protocol !== "http:" && parsed.protocol !== "https:") {
    return {
      action: "deny",
      gate: "egress",
      reason: "UNSUPPORTED_EGRESS_PROTOCOL",
      approvalKey: `egress:${parsed.origin}`,
    };
  }

  const origin = canonicalOrigin(parsed);
  const hostClass = classifyHost(parsed.hostname);
  if (hostClass === "private") {
    return {
      action: "deny",
      gate: "egress",
      reason: "EGRESS_PRIVATE_NETWORK_BLOCKED",
      approvalKey: `egress:${origin}`,
    };
  }

  const local = hostClass === "local";
  let combined = [String(input.url ?? ""), input.payload ?? ""].join("\n");
  if (parsed.username || parsed.password) {
    const decode = (value: string): string => {
      try {
        return decodeURIComponent(value);
      } catch {
        return value;
      }
    };
    combined += `\n${decode(parsed.username)}:${decode(parsed.password)}`;
  }
  if (!local) {
    const leak = hasSecretLeakage(combined);
    if (leak.leaked) {
      return {
        action: "deny",
        gate: "egress",
        reason:
          leak.reason === "REDACTED_PLACEHOLDER_EGRESS"
            ? "EGRESS_REDACTED_PAYLOAD_BLOCKED"
            : "EGRESS_SECRET_DETECTED",
        approvalKey: `egress:${origin}`,
        redactedPreview: redactSecrets(combined).text,
      };
    }
    // 非本机出网默认要求审批；只有调用方显式 false 才降为放行。
    if (input.requireEgressApproval !== false) {
      return {
        action: "require_approval",
        gate: "egress",
        reason: "NON_LOCAL_EGRESS_REQUIRES_APPROVAL",
        approvalKey: `egress:${origin}`,
      };
    }
  }

  return {
    action: "allow",
    gate: "egress",
    reason: local ? "LOCAL_EGRESS_ALLOWED" : "NON_LOCAL_EGRESS_ALLOWED",
    approvalKey: `egress:${origin}`,
  };
}

export interface CredentialGateInput {
  readonly content: string;
  readonly allowSecrets?: boolean;
}

/**
 * 门禁 4：凭据脱敏门禁（识别明文凭据并返回零原文前缀脱敏预览）。
 */
export function evaluateCredentialGate(input: CredentialGateInput): GateDecision {
  const result = redactSecrets(input.content);
  if (result.redactedCount > 0 && !input.allowSecrets) {
    return {
      action: "deny",
      gate: "credential",
      reason: "CREDENTIAL_EXPOSURE_BLOCKED",
      approvalKey: `credential:${result.matchedTypes.join(",")}`,
      redactedPreview: result.text,
    };
  }
  return {
    action: "allow",
    gate: "credential",
    reason: "NO_EXPOSED_CREDENTIALS",
    redactedPreview: result.text,
  };
}

export interface ScopeGateInput {
  readonly toolType: string;
  readonly blockedReason?: string | null;
  readonly isReadOnly?: boolean;
  readonly deniedTools?: ReadonlySet<string>;
  readonly allowedTools?: ReadonlySet<string>;
}

/**
 * 门禁 5：工具/会话作用域门禁（阻塞态 fail-closed 拦截写入/命令、工具黑白名单与外部数据标记）。
 */
export function evaluateScopeGate(input: ScopeGateInput): GateDecision {
  const externalData = isExternalDataType(input.toolType);

  if (input.deniedTools?.has(input.toolType)) {
    return {
      action: "deny",
      gate: "scope",
      reason: "TOOL_DENIED_BY_SCOPE",
      approvalKey: `scope:${input.toolType}`,
      externalData,
    };
  }

  if (input.allowedTools && !input.allowedTools.has(input.toolType)) {
    return {
      action: "deny",
      gate: "scope",
      reason: "TOOL_NOT_IN_ALLOWED_SCOPE",
      approvalKey: `scope:${input.toolType}`,
      externalData,
    };
  }

  if (input.blockedReason && !input.isReadOnly) {
    return {
      action: "deny",
      gate: "scope",
      reason: input.blockedReason,
      approvalKey: `scope:blocked:${input.blockedReason}`,
      externalData,
    };
  }

  return {
    action: "allow",
    gate: "scope",
    reason: "SCOPE_ALLOWED",
    approvalKey: `scope:${input.toolType}`,
    externalData,
  };
}

export interface SecurityGateRequest {
  readonly toolType: string;
  readonly command?: string;
  readonly targets?: readonly string[];
  /** 预检阶段确认的写入范围；不替代目标路径门禁，供宿主策略统一审阅。 */
  readonly writeScope?: readonly string[];
  readonly writeScopeExplicit?: boolean;
  readonly workspaceRoots?: readonly string[];
  readonly url?: string;
  /** 一次调用可能携带多个地址（浏览器/嵌套 MCP 参数），全部必须经过出网门禁。 */
  readonly urls?: readonly string[];
  readonly payload?: string;
  readonly contentToCheck?: string;
  readonly mode?: ApprovalMode;
  readonly isWrite?: boolean;
  readonly isReadOnly?: boolean;
  readonly blockedReason?: string | null;
  readonly sandboxBroken?: boolean;
  readonly requireSandbox?: boolean;
  readonly allowOutsideWorkspace?: boolean;
  readonly allowSecrets?: boolean;
  readonly requireEgressApproval?: boolean;
  readonly sessionApprovedKeys?: ReadonlySet<string>;
  readonly deniedTools?: ReadonlySet<string>;
  readonly allowedTools?: ReadonlySet<string>;
}

/**
 * 统一执行五项前端安全门禁（作用域 -> 凭据 -> 路径边界 -> 命令 -> 出网）。
 * 必须全部评估后按“拒绝优先于审批、审批优先于放行”裁决：
 * 先返回路径审批会遮住同一请求里更严重的命令危险 / 出网凭据泄露。
 */
export function evaluateSecurityGates(request: SecurityGateRequest): GateDecision {
  const candidates: GateDecision[] = [];

  candidates.push(
    evaluateScopeGate({
      toolType: request.toolType,
      blockedReason: request.blockedReason,
      isReadOnly: request.isReadOnly,
      deniedTools: request.deniedTools,
      allowedTools: request.allowedTools,
    }),
  );

  if (request.contentToCheck) {
    candidates.push(
      evaluateCredentialGate({
        content: request.contentToCheck,
        allowSecrets: request.allowSecrets,
      }),
    );
  }

  if (request.targets && request.targets.length > 0) {
    candidates.push(
      evaluatePathGate({
        targets: request.targets,
        workspaceRoots: request.workspaceRoots ?? [],
        isWrite: request.isWrite,
        allowOutsideWorkspace: request.allowOutsideWorkspace,
      }),
    );
  }

  if (request.command) {
    candidates.push(
      evaluateCommandGate({
        command: request.command,
        mode: request.mode,
        sessionApprovedKeys: request.sessionApprovedKeys,
        sandboxBroken: request.sandboxBroken,
        requireSandbox: request.requireSandbox,
      }),
    );
  }

  const urls: string[] = [];
  for (const value of [request.url, ...(request.urls ?? [])]) {
    if (typeof value === "string" && value.trim() && !urls.includes(value)) {
      urls.push(value);
    }
  }
  for (const url of urls) {
    candidates.push(
      evaluateEgressGate({
        url,
        payload: request.payload,
        requireEgressApproval: request.requireEgressApproval,
      }),
    );
  }

  const deny = candidates.find((decision) => decision.action === "deny");
  const approval = candidates.find((decision) => decision.action === "require_approval");
  const scopeDecision = candidates[0]!;
  let result: GateDecision =
    deny ??
    approval ?? {
      action: "allow",
      gate: "none",
      reason: "ALL_GATES_PASSED",
      externalData: scopeDecision.externalData,
    };

  // 无论拒绝还是审批来自哪个门禁，危险命令标识都必须保留给审批 UI 与策略层。
  if (result.dangerous !== true && request.command) {
    const match = isDangerousCommand(request.command);
    if (match.dangerous) {
      result = { ...result, dangerous: true };
    }
  }
  return result;
}

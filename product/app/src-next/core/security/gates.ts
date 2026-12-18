/**
 * 五项前端安全门禁（命令、路径边界、非本地出网、凭据脱敏、工具/会话作用域）。
 * 承接 `patch_security_gates.py` 与 `evidence.js` 路径边界判定：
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
export type GateName = "command" | "path" | "egress" | "credential" | "scope" | "none";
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

/** 显式本地可信工具类型（对齐 `patch_security_gates.py` `__olTrustedLocalTypes`）。 */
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

/**
 * 门禁 2：工作区路径边界与越界/相对路径逃逸拦截。
 */
export function evaluatePathGate(input: PathGateInput): GateDecision {
  const roots = input.workspaceRoots
    .map((r) => normalizeFsPath(String(r || "").trim()).replace(/\/+$/, ""))
    .filter((r) => Boolean(r) && isAbsoluteFsPath(r));

  if (input.targets.length === 0) {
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
  for (const rawTarget of input.targets) {
    const target = String(rawTarget || "").trim();
    if (!target) {
      continue;
    }

    if (/^~((\/|\\)|$)/.test(target)) {
      return {
        action: input.isWrite ? "deny" : "require_approval",
        gate: "path",
        reason: "UNRESOLVED_HOME_PATH",
        approvalKey: `path:${target}`,
      };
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
        return {
          action: input.isWrite ? "deny" : "require_approval",
          gate: "path",
          reason: "PATH_OUTSIDE_WORKSPACE",
          approvalKey: `path:${candidate}`,
        };
      }
    }
  }

  return { action: "allow", gate: "path", reason: "PATH_INSIDE_WORKSPACE" };
}

export interface EgressGateInput {
  readonly url: string;
  readonly payload?: string;
  readonly requireEgressApproval?: boolean;
}

const LOCAL_HOSTS = new Set(["localhost", "127.0.0.1", "::1", "[::1]", "0.0.0.0"]);

function isLocalHost(hostname: string): boolean {
  const lower = hostname.toLowerCase();
  return LOCAL_HOSTS.has(lower) || lower.endsWith(".localhost");
}

function isPrivateOrMetadataHost(hostname: string): boolean {
  const lower = hostname.toLowerCase();
  if (isLocalHost(lower)) {
    return false;
  }
  if (lower === "169.254.169.254" || lower === "metadata.google.internal") {
    return true;
  }
  const ipv4 = /^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/.exec(lower);
  if (!ipv4) {
    return false;
  }
  const a = Number(ipv4[1]);
  const b = Number(ipv4[2]);
  if (a === 10 || a === 127 || a === 0) {
    return true;
  }
  if (a === 169 && b === 254) {
    return true;
  }
  if (a === 192 && b === 168) {
    return true;
  }
  if (a === 172 && b >= 16 && b <= 31) {
    return true;
  }
  return false;
}

/**
 * 门禁 3：非本地出网门禁（拦截 `[REDACTED` 占位符外发、明文凭据外发与内网/元数据 SSRF）。
 */
export function evaluateEgressGate(input: EgressGateInput): GateDecision {
  let parsed: URL;
  try {
    parsed = new URL(input.url);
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

  if (isPrivateOrMetadataHost(parsed.hostname)) {
    return {
      action: "deny",
      gate: "egress",
      reason: "EGRESS_PRIVATE_NETWORK_BLOCKED",
      approvalKey: `egress:${parsed.origin}`,
    };
  }

  const local = isLocalHost(parsed.hostname);
  const combined = [input.url, input.payload ?? ""].join("\n");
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
        approvalKey: `egress:${parsed.origin}`,
        redactedPreview: redactSecrets(combined).text,
      };
    }
    if (input.requireEgressApproval) {
      return {
        action: "require_approval",
        gate: "egress",
        reason: "NON_LOCAL_EGRESS_REQUIRES_APPROVAL",
        approvalKey: `egress:${parsed.origin}`,
      };
    }
  }

  return {
    action: "allow",
    gate: "egress",
    reason: local ? "LOCAL_EGRESS_ALLOWED" : "NON_LOCAL_EGRESS_ALLOWED",
    approvalKey: `egress:${parsed.origin}`,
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
  readonly workspaceRoots?: readonly string[];
  readonly url?: string;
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
 * 统一执行五项前端安全门禁（作用域 -> 凭据 -> 路径边界 -> 命令 -> 出网），
 * 返回首个非 `allow` 判定，全部通过则返回 `allow`。
 */
export function evaluateSecurityGates(request: SecurityGateRequest): GateDecision {
  const scopeDecision = evaluateScopeGate({
    toolType: request.toolType,
    blockedReason: request.blockedReason,
    isReadOnly: request.isReadOnly,
    deniedTools: request.deniedTools,
    allowedTools: request.allowedTools,
  });
  if (scopeDecision.action !== "allow") {
    return scopeDecision;
  }

  if (request.contentToCheck) {
    const credDecision = evaluateCredentialGate({
      content: request.contentToCheck,
      allowSecrets: request.allowSecrets,
    });
    if (credDecision.action !== "allow") {
      return credDecision;
    }
  }

  if (request.targets && request.targets.length > 0) {
    const pathDecision = evaluatePathGate({
      targets: request.targets,
      workspaceRoots: request.workspaceRoots ?? [],
      isWrite: request.isWrite,
      allowOutsideWorkspace: request.allowOutsideWorkspace,
    });
    if (pathDecision.action !== "allow") {
      return pathDecision;
    }
  }

  if (request.command) {
    const cmdDecision = evaluateCommandGate({
      command: request.command,
      mode: request.mode,
      sessionApprovedKeys: request.sessionApprovedKeys,
      sandboxBroken: request.sandboxBroken,
      requireSandbox: request.requireSandbox,
    });
    if (cmdDecision.action !== "allow") {
      return cmdDecision;
    }
  }

  if (request.url) {
    const egressDecision = evaluateEgressGate({
      url: request.url,
      payload: request.payload,
      requireEgressApproval: request.requireEgressApproval,
    });
    if (egressDecision.action !== "allow") {
      return egressDecision;
    }
  }

  return {
    action: "allow",
    gate: "none",
    reason: "ALL_GATES_PASSED",
    externalData: scopeDecision.externalData,
  };
}

/**
 * SSH 远程主机管理与钥匙串凭据状态机（纯 TS，脱离 React）。
 * - 依赖边界：仅依赖 `core/ipc` 与 `shared/disposable`；零跨 feature 导入；
 * - 安全铁律：SSH 密码/私钥口令仅透传给后端 `ssh_secret_set` / `ssh_secret_delete` / `ssh_secret_type`，
 *   绝不写入 localStorage/sessionStorage、快照、日志或错误回显；
 * - 严格零假数据：不伪造主机、密钥文件、探测结果或会话；浏览器预览模式下诚实报告桌面后端未连接。
 */

import {
  createIpcChannel,
  ipc,
  type IpcChannel,
  type JsonValue,
  type SshHostEntry,
  type SshProbeResult,
} from "../../core/ipc";
import { DisposableStore, type Disposable } from "../../shared/disposable";

export type SshSessionStatus = "opening" | "open" | "exited" | "error";

export interface SshSessionSummary {
  readonly id: number;
  readonly label: string;
  readonly host: string;
  readonly args: readonly string[];
  readonly status: SshSessionStatus;
  /** `null` 表示退出状态未知（例如进程被外部回收），严禁当作 0。 */
  readonly exitCode: number | null;
  readonly signal: string | null;
  readonly exitReason: string | null;
  readonly sandbox: string | null;
  readonly outputTail: string;
  readonly lastError: string | null;
  readonly openedAt: number;
}

export interface SshProbeRecord {
  readonly targetKey: string;
  readonly host: string;
  readonly port: number;
  readonly result: SshProbeResult;
  readonly probedAt: number;
}

export interface SshSecretActionResult {
  readonly key: string;
  readonly action: "set" | "delete" | "type";
  readonly ok: boolean;
  readonly found?: boolean;
  readonly error: string | null;
  readonly at: number;
}

export interface SshStoreSnapshot {
  readonly desktopRuntime: boolean;
  readonly loadingConfig: boolean;
  readonly loadingKeys: boolean;
  readonly hosts: readonly SshHostEntry[];
  readonly keyFiles: readonly string[];
  readonly probes: Readonly<Record<string, SshProbeRecord>>;
  readonly probingTargets: readonly string[];
  readonly sessions: readonly SshSessionSummary[];
  readonly activeSessionId: number | null;
  /** 仅记录本会话操作过的钥匙串别名，绝不包含任何明文密码或口令。 */
  readonly knownSecretKeys: readonly string[];
  readonly lastSecretAction: SshSecretActionResult | null;
  readonly lastError: string | null;
}

export interface SshIpcPort {
  configRead(): Promise<SshHostEntry[]>;
  keyFiles(): Promise<string[]>;
  probe(args: { host: string; port?: number | null; timeoutMs?: number | null }): Promise<SshProbeResult>;
  open(args: {
    args: string[];
    cols: number;
    rows: number;
    label?: string | null;
    meta?: string | null;
    onEvent: IpcChannel<JsonValue>;
  }): Promise<number>;
  secretSet(args: { key: string; secret: string }): Promise<void>;
  secretDelete(args: { key: string }): Promise<void>;
  secretType(args: { id: number; key: string }): Promise<boolean>;
  createEventChannel?(onEvent: (event: JsonValue) => void): IpcChannel<JsonValue>;
}

export interface CreateSshStoreOptions {
  readonly port?: SshIpcPort;
  readonly isDesktopRuntime?: boolean;
  readonly maxOutputTailChars?: number;
}

export interface OpenSshSessionInput {
  readonly host?: string;
  readonly args?: readonly string[];
  readonly user?: string | null;
  readonly port?: number | null;
  readonly identityFile?: string | null;
  readonly proxyJump?: string | null;
  readonly cols?: number;
  readonly rows?: number;
  readonly label?: string | null;
  readonly meta?: string | null;
}

export interface SshStore extends Disposable {
  readonly subscribe: (listener: () => void) => () => void;
  readonly getSnapshot: () => SshStoreSnapshot;
  loadConfig(): Promise<readonly SshHostEntry[]>;
  loadKeyFiles(): Promise<readonly string[]>;
  refreshAll(): Promise<void>;
  probeHost(host: string, port?: number | null, timeoutMs?: number | null): Promise<SshProbeResult>;
  openSession(input: OpenSshSessionInput): Promise<number>;
  selectSession(sessionId: number | null): void;
  saveSecret(key: string, secret: string): Promise<boolean>;
  deleteSecret(key: string): Promise<boolean>;
  typeSecret(sessionId: number, key: string): Promise<boolean>;
  clearError(): void;
}

const DEFAULT_SSH_PORT = 22;
const DEFAULT_SSH_COLS = 100;
const DEFAULT_SSH_ROWS = 30;
const MAX_SECRET_KEY_LEN = 128;
const DEFAULT_MAX_OUTPUT_TAIL_CHARS = 4000;
const DESKTOP_UNAVAILABLE_MSG = "当前为非桌面预览环境，未连接到 OpenLumind SSH 后端。";
const SSH_HOST_PATTERN = /^[A-Za-z0-9_.:%+[\]-]+$/;
const SSH_USER_PATTERN = /^[A-Za-z0-9_.-]+$/;
const SSH_IPV6_ADDRESS_PATTERN = /^[0-9A-Fa-f:.]+$/;
const SSH_SAFE_FLAGS = new Set(["-4", "-6", "-C", "-N", "-T", "-q", "-t", "-tt", "-v", "-vv", "-vvv"]);

function hasControlCharacter(value: string): boolean {
  for (let index = 0; index < value.length; index += 1) {
    const code = value.charCodeAt(index);
    if (code <= 0x1f || (code >= 0x7f && code <= 0x9f)) {
      return true;
    }
  }
  return false;
}

function cleanSshField(raw: string | null | undefined, field: string): string {
  const value = raw ?? "";
  if (hasControlCharacter(value)) {
    // 参数最终直接交给 OpenSSH argv，不经过 shell；控制字符仍可能伪装选项或污染日志。
    throw new Error(`${field}包含非法控制字符。`);
  }
  return value.trim();
}

function validateSshPortNumber(port: number): number {
  if (!Number.isFinite(port) || !Number.isInteger(port) || port < 1 || port > 65535) {
    throw new Error("SSH 端口必须是 1–65535 之间的整数。");
  }
  return port;
}

function validateSshPortText(portText: string): number {
  if (!/^\d{1,5}$/.test(portText)) {
    throw new Error("SSH 端口必须是 1–65535 之间的整数。");
  }
  return validateSshPortNumber(Number(portText));
}

function validateSshUser(raw: string): string {
  const user = raw.trim();
  if (!user || user.startsWith("-") || !SSH_USER_PATTERN.test(user)) {
    throw new Error("SSH 用户名格式无效，仅允许字母、数字、点、下划线和短横线，且不能以短横线开头。");
  }
  return user;
}

function isValidSshIpv6Literal(value: string): boolean {
  const zoneIndex = value.indexOf("%");
  if (zoneIndex >= 0 && value.indexOf("%", zoneIndex + 1) >= 0) {
    return false;
  }
  const address = zoneIndex >= 0 ? value.slice(0, zoneIndex) : value;
  const zone = zoneIndex >= 0 ? value.slice(zoneIndex + 1) : "";
  if (zoneIndex >= 0 && (!zone || !/^[A-Za-z0-9_.-]+$/.test(zone))) {
    return false;
  }
  return address.includes(":") && SSH_IPV6_ADDRESS_PATTERN.test(address);
}

function validateSshHost(raw: string): string {
  const host = raw.trim();
  if (!host || host.length > 512 || host.startsWith("-") || !SSH_HOST_PATTERN.test(host)) {
    throw new Error("SSH 主机地址格式无效，仅允许主机名、IPv4、IPv6、方括号 IPv6 和常见地址符号。");
  }
  const bracketOpen = host.indexOf("[");
  const bracketClose = host.indexOf("]");
  if (bracketOpen >= 0 || bracketClose >= 0) {
    const bracketed =
      bracketOpen === 0 &&
      bracketClose === host.length - 1 &&
      host.indexOf("[", 1) === -1 &&
      host.indexOf("]", bracketClose + 1) === -1;
    if (!bracketed || !isValidSshIpv6Literal(host.slice(1, -1))) {
      throw new Error("SSH 方括号地址格式无效，应为 [IPv6]。");
    }
  }
  if (host.includes(":") && !host.startsWith("[") && !isValidSshIpv6Literal(host)) {
    throw new Error("SSH IPv6 地址格式无效。");
  }
  return host;
}

function validateSshTarget(rawHost: string, rawUser: string | null | undefined): string {
  const hostInput = cleanSshField(rawHost, "目标主机");
  const userInput = cleanSshField(rawUser, "SSH 用户名");
  if (!hostInput) {
    throw new Error("目标主机不能为空。");
  }
  const atIndex = hostInput.indexOf("@");
  if (atIndex >= 0) {
    if (hostInput.indexOf("@", atIndex + 1) >= 0) {
      throw new Error("SSH 目标地址只能包含一个 @ 分隔符。");
    }
    if (userInput) {
      throw new Error("目标地址已包含用户名，请勿重复填写用户名。");
    }
    const embeddedUser = validateSshUser(hostInput.slice(0, atIndex));
    const host = validateSshHost(hostInput.slice(atIndex + 1));
    return `${embeddedUser}@${host}`;
  }
  const host = validateSshHost(hostInput);
  return userInput ? `${validateSshUser(userInput)}@${host}` : host;
}

function validateSshIdentityFile(raw: string | null | undefined): string {
  const identity = cleanSshField(raw, "SSH 私钥路径");
  if (!identity) {
    return "";
  }
  if (identity.length > 4096 || identity.startsWith("-")) {
    throw new Error("SSH 私钥路径无效：不能以短横线开头，且长度不得超过 4096 个字符。");
  }
  return identity;
}

function validateProxyHop(rawHop: string): string {
  const hop = rawHop.trim();
  if (!hop || hop.startsWith("-") || hop.length > 512) {
    throw new Error("SSH ProxyJump 主机格式无效。");
  }
  const atIndex = hop.indexOf("@");
  let user = "";
  let destination = hop;
  if (atIndex >= 0) {
    if (hop.indexOf("@", atIndex + 1) >= 0) {
      throw new Error("SSH ProxyJump 主机只能包含一个 @ 分隔符。");
    }
    user = validateSshUser(hop.slice(0, atIndex));
    destination = hop.slice(atIndex + 1);
  }

  let host = destination;
  let port: number | null = null;
  if (destination.startsWith("[")) {
    const closing = destination.indexOf("]");
    if (closing < 0 || destination.indexOf("[", 1) >= 0 || destination.indexOf("]", closing + 1) >= 0) {
      throw new Error("SSH ProxyJump 的方括号 IPv6 格式无效。");
    }
    host = destination.slice(1, closing);
    if (!isValidSshIpv6Literal(host)) {
      throw new Error("SSH ProxyJump 的方括号主机必须是 IPv6。");
    }
    const tail = destination.slice(closing + 1);
    if (tail) {
      if (!tail.startsWith(":")) {
        throw new Error("SSH ProxyJump 端口格式无效。");
      }
      port = validateSshPortText(tail.slice(1));
    }
  } else {
    const firstColon = destination.indexOf(":");
    const lastColon = destination.lastIndexOf(":");
    if (firstColon >= 0 && firstColon === lastColon) {
      host = destination.slice(0, firstColon);
      port = validateSshPortText(destination.slice(firstColon + 1));
    } else if (firstColon >= 0) {
      // 未加方括号时，多冒号整体按 IPv6 地址处理；带端口必须使用 [IPv6]:port 消除歧义。
      if (!isValidSshIpv6Literal(destination)) {
        throw new Error("SSH ProxyJump 的 IPv6 地址格式无效。");
      }
    }
  }
  validateSshHost(host);
  const bracketHost = destination.startsWith("[") ? `[${host}]` : host;
  return `${user ? `${user}@` : ""}${bracketHost}${port !== null ? `:${port}` : ""}`;
}

function validateSshProxyJump(raw: string | null | undefined): string {
  const proxyJump = cleanSshField(raw, "SSH ProxyJump");
  if (!proxyJump) {
    return "";
  }
  if (/\s/.test(proxyJump)) {
    throw new Error("SSH ProxyJump 不能包含空白字符。");
  }
  const hops = proxyJump.split(",");
  if (hops.some((hop) => !hop.trim())) {
    throw new Error("SSH ProxyJump 不能包含空跳板项。");
  }
  const normalized = hops.map(validateProxyHop);
  if (normalized.length > 1 && normalized.some((hop) => hop.toLowerCase() === "none")) {
    throw new Error("SSH ProxyJump 的 none 只能单独使用。");
  }
  return normalized.join(",");
}

function validateSshExtraArgs(rawArgs: readonly string[]): string[] {
  const args: string[] = [];
  for (const raw of rawArgs) {
    const cleaned = cleanSshField(raw, "SSH 启动参数");
    if (cleaned) {
      args.push(cleaned);
    }
  }
  if (args.length === 0) {
    throw new Error("SSH 启动参数不能为空。");
  }

  let targetSeen = false;
  for (let index = 0; index < args.length; index += 1) {
    const part = args[index]!;
    if (targetSeen) {
      throw new Error("SSH 启动参数只能包含一个目标主机。");
    }
    if (part === "--") {
      if (index !== args.length - 2) {
        throw new Error("SSH 启动参数在 -- 之后只能包含一个目标主机。");
      }
      continue;
    }
    if (!part.startsWith("-")) {
      validateSshTarget(part, null);
      targetSeen = true;
      continue;
    }
    if (SSH_SAFE_FLAGS.has(part)) {
      continue;
    }

    let option: string | null = null;
    let optionValue: string | null = null;
    for (const candidate of ["-p", "-l", "-i", "-J"]) {
      if (part === candidate) {
        const next = args[index + 1];
        if (next === undefined) {
          throw new Error(`SSH 参数 ${candidate} 缺少取值。`);
        }
        option = candidate;
        optionValue = next;
        index += 1;
        break;
      }
      if (part.startsWith(candidate) && part.length > candidate.length) {
        option = candidate;
        optionValue = part.slice(candidate.length);
        break;
      }
    }
    if (!option || optionValue === null) {
      throw new Error(`SSH 启动参数包含未允许的选项：${part}`);
    }
    if (option === "-p") {
      validateSshPortText(optionValue);
    } else if (option === "-l") {
      validateSshUser(optionValue);
    } else if (option === "-i") {
      if (!validateSshIdentityFile(optionValue)) {
        throw new Error("SSH 参数 -i 缺少私钥路径。");
      }
    } else {
      if (!validateSshProxyJump(optionValue)) {
        throw new Error("SSH 参数 -J 缺少跳板主机。");
      }
    }
  }
  if (!targetSeen) {
    throw new Error("SSH 启动参数缺少目标主机。");
  }
  return args;
}

export function detectSshDesktopRuntime(scope: unknown = globalThis): boolean {
  if (!scope || typeof scope !== "object") {
    return false;
  }
  const candidate = scope as { __TAURI_INTERNALS__?: unknown; __TAURI__?: unknown };
  return Boolean(candidate.__TAURI_INTERNALS__ || candidate.__TAURI__);
}

export function validateSshSecretKey(key: string): string {
  const trimmed = key.trim();
  if (!trimmed || trimmed.length > MAX_SECRET_KEY_LEN) {
    throw new Error("凭据标识无效（须为 1–128 个字符的非空名称）。");
  }
  return trimmed;
}

export function probeTargetKey(host: string, port?: number | null): string {
  const normalizedHost = host.trim();
  const normalizedPort = typeof port === "number" && Number.isFinite(port) && port > 0
    ? Math.trunc(port)
    : DEFAULT_SSH_PORT;
  return `${normalizedHost}:${normalizedPort}`;
}

export function redactSecretFromText(text: string, secret: string): string {
  if (!secret) {
    return text;
  }
  return text.split(secret).join("[REDACTED]");
}

export function buildSshArgs(input: OpenSshSessionInput): string[] {
  if (input.args && input.args.length > 0) {
    return validateSshExtraArgs(input.args);
  }

  const target = validateSshTarget(input.host ?? "", input.user);

  const args: string[] = [];
  if (input.port !== undefined && input.port !== null) {
    const port = validateSshPortNumber(input.port);
    if (port !== DEFAULT_SSH_PORT) {
      args.push("-p", String(port));
    }
  }
  const identity = validateSshIdentityFile(input.identityFile);
  if (identity) {
    args.push("-i", identity);
  }
  const proxyJump = validateSshProxyJump(input.proxyJump);
  if (proxyJump) {
    args.push("-J", proxyJump);
  }
  args.push(target);
  return args;
}

function clampPtySize(value: number | undefined, fallback: number, min: number, max: number): number {
  if (typeof value !== "number" || !Number.isFinite(value)) {
    return fallback;
  }
  return Math.min(max, Math.max(min, Math.trunc(value)));
}

function formatError(err: unknown): string {
  if (err instanceof Error && err.message) {
    return err.message;
  }
  if (typeof err === "string" && err.trim()) {
    return err;
  }
  return "SSH 操作失败";
}

function createDefaultSshIpcPort(): SshIpcPort {
  return {
    configRead: () => ipc.ssh.configRead(),
    keyFiles: () => ipc.ssh.keyFiles(),
    probe: (args) => ipc.ssh.probe(args),
    open: (args) => ipc.ssh.open(args),
    secretSet: (args) => ipc.ssh.secretSet(args),
    secretDelete: (args) => ipc.ssh.secretDelete(args),
    secretType: (args) => ipc.ssh.secretType(args),
    createEventChannel: (onEvent) => createIpcChannel<JsonValue>(onEvent),
  };
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

export function createSshStore(options: CreateSshStoreOptions = {}): SshStore {
  const port = options.port ?? createDefaultSshIpcPort();
  const desktopRuntime =
    options.isDesktopRuntime !== undefined
      ? options.isDesktopRuntime
      : options.port !== undefined || detectSshDesktopRuntime();
  const maxOutputTailChars = Math.max(200, options.maxOutputTailChars ?? DEFAULT_MAX_OUTPUT_TAIL_CHARS);

  const disposables = new DisposableStore();
  const listeners = new Set<() => void>();
  const probes = new Map<string, SshProbeRecord>();
  const probingTargets = new Set<string>();
  const sessions = new Map<number, SshSessionSummary>();
  const knownSecretKeys = new Set<string>();

  let hosts: SshHostEntry[] = [];
  let keyFiles: string[] = [];
  let loadingConfig = false;
  let loadingKeys = false;
  let activeSessionId: number | null = null;
  let lastSecretAction: SshSecretActionResult | null = null;
  let lastError: string | null = null;
  let disposed = false;

  function makeChannel(onEvent: (event: JsonValue) => void): IpcChannel<JsonValue> {
    return port.createEventChannel
      ? port.createEventChannel(onEvent)
      : createIpcChannel<JsonValue>(onEvent);
  }

  function buildSnapshot(): SshStoreSnapshot {
    const probesObj: Record<string, SshProbeRecord> = {};
    for (const [key, value] of probes.entries()) {
      probesObj[key] = Object.freeze({
        ...value,
        result: Object.freeze({ ...value.result }),
      });
    }

    const sessionList = Array.from(sessions.values())
      .sort((a, b) => b.openedAt - a.openedAt || b.id - a.id)
      .map((item) => Object.freeze({ ...item, args: Object.freeze([...item.args]) }));

    return Object.freeze({
      desktopRuntime,
      loadingConfig,
      loadingKeys,
      hosts: Object.freeze(hosts.map((entry) => Object.freeze({ ...entry }))),
      keyFiles: Object.freeze([...keyFiles]),
      probes: Object.freeze(probesObj),
      probingTargets: Object.freeze(Array.from(probingTargets)),
      sessions: Object.freeze(sessionList),
      activeSessionId,
      knownSecretKeys: Object.freeze(Array.from(knownSecretKeys).sort()),
      lastSecretAction: lastSecretAction ? Object.freeze({ ...lastSecretAction }) : null,
      lastError,
    });
  }

  let snapshot: SshStoreSnapshot = buildSnapshot();

  function emit(): void {
    if (disposed) {
      return;
    }
    snapshot = buildSnapshot();
    for (const listener of Array.from(listeners)) {
      listener();
    }
  }

  function ensureDesktopRuntime(): boolean {
    if (desktopRuntime) {
      return true;
    }
    lastError = DESKTOP_UNAVAILABLE_MSG;
    emit();
    return false;
  }

  function handleTermEvent(sessionId: number, raw: JsonValue): void {
    if (disposed) {
      return;
    }
    const existing = sessions.get(sessionId);
    if (!existing || !isRecord(raw)) {
      return;
    }
    const kind = typeof raw.kind === "string" ? raw.kind : "";
    if (kind === "data" && typeof raw.data === "string") {
      const combined = existing.outputTail + raw.data;
      const outputTail =
        combined.length > maxOutputTailChars
          ? combined.slice(combined.length - maxOutputTailChars)
          : combined;
      sessions.set(sessionId, { ...existing, outputTail });
      emit();
      return;
    }
    if (kind === "sandbox" && typeof raw.sandbox === "string") {
      sessions.set(sessionId, { ...existing, sandbox: raw.sandbox });
      emit();
      return;
    }
    if (kind === "exit") {
      const code = typeof raw.code === "number" && Number.isFinite(raw.code) ? raw.code : null;
      const signal = typeof raw.signal === "string" ? raw.signal : null;
      const exitReason = typeof raw.reason === "string" ? raw.reason : "eof";
      const errMsg = typeof raw.error === "string" && raw.error.trim() ? raw.error : null;
      sessions.set(sessionId, {
        ...existing,
        status: errMsg && exitReason === "read_error" ? "error" : "exited",
        exitCode: code,
        signal,
        exitReason,
        lastError: errMsg ?? existing.lastError,
      });
      emit();
    }
  }

  const store: SshStore = {
    subscribe(listener: () => void): () => void {
      if (disposed) {
        return () => {};
      }
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },

    getSnapshot(): SshStoreSnapshot {
      return snapshot;
    },

    async loadConfig(): Promise<readonly SshHostEntry[]> {
      if (disposed || !ensureDesktopRuntime()) {
        return [];
      }
      loadingConfig = true;
      emit();
      try {
        const result = await port.configRead();
        if (disposed) {
          return [];
        }
        hosts = Array.isArray(result) ? [...result] : [];
        lastError = null;
        return snapshot.hosts;
      } catch (err) {
        if (!disposed) {
          lastError = formatError(err);
        }
        return [];
      } finally {
        if (!disposed) {
          loadingConfig = false;
          emit();
        }
      }
    },

    async loadKeyFiles(): Promise<readonly string[]> {
      if (disposed || !ensureDesktopRuntime()) {
        return [];
      }
      loadingKeys = true;
      emit();
      try {
        const result = await port.keyFiles();
        if (disposed) {
          return [];
        }
        keyFiles = Array.isArray(result) ? result.filter((p) => typeof p === "string") : [];
        lastError = null;
        return snapshot.keyFiles;
      } catch (err) {
        if (!disposed) {
          lastError = formatError(err);
        }
        return [];
      } finally {
        if (!disposed) {
          loadingKeys = false;
          emit();
        }
      }
    },

    async refreshAll(): Promise<void> {
      if (disposed || !ensureDesktopRuntime()) {
        return;
      }
      await Promise.allSettled([store.loadConfig(), store.loadKeyFiles()]);
    },

    async probeHost(
      host: string,
      targetPort?: number | null,
      timeoutMs?: number | null,
    ): Promise<SshProbeResult> {
      let normalizedHost: string;
      let normalizedPort: number;
      try {
        normalizedHost = cleanSshField(host, "主机名");
        if (!normalizedHost) {
          throw new Error("主机名不能为空");
        }
        if (normalizedHost.includes("@")) {
          throw new Error("主机名不能包含用户名，请分别填写主机和用户名");
        }
        normalizedHost = validateSshHost(normalizedHost);
        normalizedPort =
          targetPort === undefined || targetPort === null
            ? DEFAULT_SSH_PORT
            : validateSshPortNumber(targetPort);
      } catch (err) {
        const invalid: SshProbeResult = {
          ok: false,
          banner: null,
          latencyMs: 0,
          error: formatError(err),
        };
        lastError = invalid.error ?? null;
        emit();
        return invalid;
      }

      if (disposed || !ensureDesktopRuntime()) {
        return {
          ok: false,
          banner: null,
          latencyMs: 0,
          error: DESKTOP_UNAVAILABLE_MSG,
        };
      }

      const targetKey = probeTargetKey(normalizedHost, normalizedPort);
      probingTargets.add(targetKey);
      emit();

      try {
        const result = await port.probe({
          host: normalizedHost,
          port: targetPort ?? null,
          timeoutMs: timeoutMs ?? null,
        });
        if (!disposed) {
          probes.set(targetKey, {
            targetKey,
            host: normalizedHost,
            port: normalizedPort,
            result,
            probedAt: Date.now(),
          });
          lastError = result.ok ? null : (result.error ?? null);
        }
        return result;
      } catch (err) {
        const errorText = formatError(err);
        const failed: SshProbeResult = {
          ok: false,
          banner: null,
          latencyMs: 0,
          error: errorText,
        };
        if (!disposed) {
          probes.set(targetKey, {
            targetKey,
            host: normalizedHost,
            port: normalizedPort,
            result: failed,
            probedAt: Date.now(),
          });
          lastError = errorText;
        }
        return failed;
      } finally {
        if (!disposed) {
          probingTargets.delete(targetKey);
          emit();
        }
      }
    },

    async openSession(input: OpenSshSessionInput): Promise<number> {
      if (disposed) {
        throw new Error("SSH 状态机已销毁。");
      }
      if (!ensureDesktopRuntime()) {
        throw new Error(DESKTOP_UNAVAILABLE_MSG);
      }

      const args = buildSshArgs(input);
      const cols = clampPtySize(input.cols, DEFAULT_SSH_COLS, 20, 400);
      const rows = clampPtySize(input.rows, DEFAULT_SSH_ROWS, 8, 200);
      const host = (input.host ?? args[args.length - 1] ?? "").trim();
      const label = (input.label ?? `ssh ${host}`).trim() || "ssh";

      // Event channel can emit synchronously right after spawn; capture pending events keyed by sessionId.
      const pendingEvents: JsonValue[] = [];
      let assignedId: number | null = null;

      const onEvent = makeChannel((event) => {
        if (assignedId === null) {
          pendingEvents.push(event);
          return;
        }
        handleTermEvent(assignedId, event);
      });

      try {
        const sessionId = await port.open({
          args,
          cols,
          rows,
          label,
          meta: input.meta ?? null,
          onEvent,
        });
        assignedId = sessionId;
        if (!disposed) {
          sessions.set(sessionId, {
            id: sessionId,
            label,
            host,
            args,
            status: "open",
            exitCode: null,
            signal: null,
            exitReason: null,
            sandbox: null,
            outputTail: "",
            lastError: null,
            openedAt: Date.now(),
          });
          activeSessionId = sessionId;
          lastError = null;
          emit();
          for (const evt of pendingEvents) {
            handleTermEvent(sessionId, evt);
          }
        }
        return sessionId;
      } catch (err) {
        if (!disposed) {
          lastError = formatError(err);
          emit();
        }
        throw err;
      }
    },

    selectSession(sessionId: number | null): void {
      if (disposed) {
        return;
      }
      activeSessionId = sessionId !== null && sessions.has(sessionId) ? sessionId : null;
      emit();
    },

    async saveSecret(key: string, secret: string): Promise<boolean> {
      if (disposed) {
        return false;
      }
      let safeKey: string;
      try {
        safeKey = validateSshSecretKey(key);
      } catch (err) {
        const message = formatError(err);
        lastSecretAction = { key: key.trim(), action: "set", ok: false, error: message, at: Date.now() };
        lastError = message;
        emit();
        return false;
      }

      if (!secret) {
        const message = "密码或私钥口令不能为空。";
        lastSecretAction = { key: safeKey, action: "set", ok: false, error: message, at: Date.now() };
        lastError = message;
        emit();
        return false;
      }

      if (!ensureDesktopRuntime()) {
        lastSecretAction = {
          key: safeKey,
          action: "set",
          ok: false,
          error: DESKTOP_UNAVAILABLE_MSG,
          at: Date.now(),
        };
        emit();
        return false;
      }

      try {
        // 安全铁律：secret 仅在此处一次性透传给后端 Keychain，绝不存入状态、日志或快照。
        await port.secretSet({ key: safeKey, secret });
        if (!disposed) {
          knownSecretKeys.add(safeKey);
          lastSecretAction = { key: safeKey, action: "set", ok: true, error: null, at: Date.now() };
          lastError = null;
          emit();
        }
        return true;
      } catch (err) {
        const scrubbed = redactSecretFromText(formatError(err), secret);
        if (!disposed) {
          lastSecretAction = { key: safeKey, action: "set", ok: false, error: scrubbed, at: Date.now() };
          lastError = scrubbed;
          emit();
        }
        return false;
      }
    },

    async deleteSecret(key: string): Promise<boolean> {
      if (disposed) {
        return false;
      }
      let safeKey: string;
      try {
        safeKey = validateSshSecretKey(key);
      } catch (err) {
        const message = formatError(err);
        lastSecretAction = { key: key.trim(), action: "delete", ok: false, error: message, at: Date.now() };
        lastError = message;
        emit();
        return false;
      }

      if (!ensureDesktopRuntime()) {
        lastSecretAction = {
          key: safeKey,
          action: "delete",
          ok: false,
          error: DESKTOP_UNAVAILABLE_MSG,
          at: Date.now(),
        };
        emit();
        return false;
      }

      try {
        await port.secretDelete({ key: safeKey });
        if (!disposed) {
          knownSecretKeys.delete(safeKey);
          lastSecretAction = { key: safeKey, action: "delete", ok: true, error: null, at: Date.now() };
          lastError = null;
          emit();
        }
        return true;
      } catch (err) {
        const message = formatError(err);
        if (!disposed) {
          lastSecretAction = { key: safeKey, action: "delete", ok: false, error: message, at: Date.now() };
          lastError = message;
          emit();
        }
        return false;
      }
    },

    async typeSecret(sessionId: number, key: string): Promise<boolean> {
      if (disposed) {
        return false;
      }
      if (!Number.isInteger(sessionId) || sessionId < 0) {
        const message = "请选择有效的活动 SSH 会话。";
        lastSecretAction = { key: key.trim(), action: "type", ok: false, error: message, at: Date.now() };
        lastError = message;
        emit();
        return false;
      }
      let safeKey: string;
      try {
        safeKey = validateSshSecretKey(key);
      } catch (err) {
        const message = formatError(err);
        lastSecretAction = { key: key.trim(), action: "type", ok: false, error: message, at: Date.now() };
        lastError = message;
        emit();
        return false;
      }

      if (!ensureDesktopRuntime()) {
        lastSecretAction = {
          key: safeKey,
          action: "type",
          ok: false,
          error: DESKTOP_UNAVAILABLE_MSG,
          at: Date.now(),
        };
        emit();
        return false;
      }

      try {
        const found = await port.secretType({ id: sessionId, key: safeKey });
        if (!disposed) {
          lastSecretAction = {
            key: safeKey,
            action: "type",
            ok: true,
            found,
            error: found ? null : `钥匙串中未找到凭据“${safeKey}”`,
            at: Date.now(),
          };
          lastError = found ? null : `钥匙串中未找到凭据“${safeKey}”`;
          emit();
        }
        return found;
      } catch (err) {
        const message = formatError(err);
        if (!disposed) {
          lastSecretAction = { key: safeKey, action: "type", ok: false, error: message, at: Date.now() };
          lastError = message;
          emit();
        }
        return false;
      }
    },

    clearError(): void {
      if (disposed) {
        return;
      }
      lastError = null;
      emit();
    },

    dispose(): void {
      if (disposed) {
        return;
      }
      disposed = true;
      disposables.dispose();
      listeners.clear();
      probes.clear();
      probingTargets.clear();
      sessions.clear();
      knownSecretKeys.clear();
    },
  };

  return store;
}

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
    const cleaned = input.args.map((part) => part.trim()).filter(Boolean);
    if (cleaned.length === 0) {
      throw new Error("SSH 启动参数不能为空。");
    }
    return cleaned;
  }

  const host = (input.host ?? "").trim();
  if (!host) {
    throw new Error("目标主机不能为空。");
  }

  const args: string[] = [];
  if (typeof input.port === "number" && Number.isFinite(input.port)) {
    const port = Math.trunc(input.port);
    if (port < 1 || port > 65535) {
      throw new Error("SSH 端口必须在 1–65535 之间。");
    }
    if (port !== DEFAULT_SSH_PORT) {
      args.push("-p", String(port));
    }
  }
  const identity = (input.identityFile ?? "").trim();
  if (identity) {
    args.push("-i", identity);
  }
  const proxyJump = (input.proxyJump ?? "").trim();
  if (proxyJump) {
    args.push("-J", proxyJump);
  }
  const user = (input.user ?? "").trim();
  const target = user && !host.includes("@") ? `${user}@${host}` : host;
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
      const normalizedHost = host.trim();
      const normalizedPort =
        typeof targetPort === "number" && Number.isFinite(targetPort) && targetPort > 0
          ? Math.trunc(targetPort)
          : DEFAULT_SSH_PORT;

      if (!normalizedHost) {
        const invalid: SshProbeResult = {
          ok: false,
          banner: null,
          latencyMs: 0,
          error: "主机名不能为空",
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

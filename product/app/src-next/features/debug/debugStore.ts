/**
 * DAP 调试会话状态机（纯 TS，脱离 React）。
 * - 依赖边界：仅依赖 `core/ipc` 与 `shared/disposable`；零跨 feature 导入；
 * - 严格零假数据：不伪造调试会话、断点或输出；浏览器预览模式下诚实报告桌面后端未连接；
 * - 兼容 React `useSyncExternalStore` 与 `Disposable` 生命周期回收。
 */

import {
  createIpcChannel,
  ipc,
  type DapConfig,
  type DapInfo,
  type IpcChannel,
  type JsonValue,
} from "../../core/ipc";
import { DisposableStore, type Disposable } from "../../shared/disposable";

export type DebugSessionStatus =
  | "idle"
  | "starting"
  | "running"
  | "stopped"
  | "terminated"
  | "error";

export type DebugLogLevel = "info" | "request" | "response" | "event" | "stdout" | "stderr" | "error";

export interface DebugLogEntry {
  readonly id: number;
  readonly ts: number;
  readonly adapterId: string;
  readonly level: DebugLogLevel;
  readonly message: string;
}

export interface DebugSessionMeta {
  readonly adapterId: string;
  readonly command: string;
  readonly args: readonly string[];
  readonly cwd: string | null;
  readonly program: string | null;
  readonly programArgs: readonly string[];
  readonly status: DebugSessionStatus;
  readonly threadId: number | null;
  readonly stopReason: string | null;
  readonly lastError: string | null;
}

export interface DebugStoreSnapshot {
  readonly desktopRuntime: boolean;
  readonly status: DebugSessionStatus;
  readonly loading: boolean;
  readonly adapters: readonly DapInfo[];
  readonly activeAdapterIds: readonly string[];
  readonly activeAdapterId: string | null;
  readonly sessions: Readonly<Record<string, DebugSessionMeta>>;
  readonly logs: readonly DebugLogEntry[];
  readonly lastError: string | null;
}

export interface DebugIpcPort {
  dapStart(args: { config: DapConfig; onEvent: IpcChannel<JsonValue> }): Promise<void>;
  dapSend(args: { adapterId: string; message: string }): Promise<void>;
  dapStop(args: { adapterId: string }): Promise<void>;
  dapList(): Promise<DapInfo[]>;
  createEventChannel?(onEvent: (event: JsonValue) => void): IpcChannel<JsonValue>;
}

export interface CreateDebugStoreOptions {
  readonly port?: DebugIpcPort;
  readonly isDesktopRuntime?: boolean;
  readonly maxLogs?: number;
}

export interface StartDebugSessionInput {
  readonly adapterId: string;
  readonly command?: string;
  readonly args?: readonly string[];
  readonly cwd?: string | null;
  readonly program?: string | null;
  readonly programArgs?: readonly string[];
}

export interface DebugStore extends Disposable {
  readonly subscribe: (listener: () => void) => () => void;
  readonly getSnapshot: () => DebugStoreSnapshot;
  refreshAdapters(): Promise<readonly DapInfo[]>;
  startSession(input: StartDebugSessionInput): Promise<void>;
  sendRequest(
    adapterId: string,
    command: string,
    args?: Record<string, unknown>,
  ): Promise<number>;
  sendRawMessage(adapterId: string, rawJson: string): Promise<void>;
  stopSession(adapterId: string): Promise<void>;
  clearLogs(): void;
}

export const KNOWN_DEBUG_ADAPTER_IDS = Object.freeze(["python", "go", "lldb", "node"] as const);

export function detectDebugDesktopRuntime(scope: unknown = globalThis): boolean {
  if (!scope || typeof scope !== "object") {
    return false;
  }
  const candidate = scope as { __TAURI_INTERNALS__?: unknown; __TAURI__?: unknown };
  return Boolean(candidate.__TAURI_INTERNALS__ || candidate.__TAURI__);
}

export function inferAdapterForFile(filePath: string | null | undefined): string {
  if (!filePath || typeof filePath !== "string") {
    return "python";
  }
  const dotIdx = filePath.lastIndexOf(".");
  if (dotIdx < 0) {
    return "python";
  }
  const ext = filePath.slice(dotIdx).toLowerCase();
  if (ext === ".py") return "python";
  if (ext === ".go") return "go";
  if (ext === ".rs" || ext === ".c" || ext === ".cc" || ext === ".cpp" || ext === ".cxx" || ext === ".h" || ext === ".hpp") {
    return "lldb";
  }
  if (ext === ".js" || ext === ".mjs" || ext === ".cjs" || ext === ".ts" || ext === ".mts" || ext === ".cts" || ext === ".jsx" || ext === ".tsx") {
    return "node";
  }
  return "python";
}

/**
 * 将用户输入的命令行参数串拆分为数组，支持成对单/双引号与反斜杠转义。
 */
export function splitCommandArgs(raw: string): string[] {
  const result: string[] = [];
  let current = "";
  let inToken = false;
  let quote: "'" | '"' | null = null;

  for (let i = 0; i < raw.length; i += 1) {
    const ch = raw[i];
    if (ch === undefined) {
      continue;
    }
    if (quote) {
      if (ch === "\\" && quote === '"' && i + 1 < raw.length) {
        current += raw[i + 1];
        i += 1;
      } else if (ch === quote) {
        quote = null;
      } else {
        current += ch;
      }
      continue;
    }

    if (ch === "'" || ch === '"') {
      quote = ch;
      inToken = true;
      continue;
    }
    if (ch === "\\" && i + 1 < raw.length) {
      current += raw[i + 1];
      inToken = true;
      i += 1;
      continue;
    }
    if (/\s/.test(ch)) {
      if (inToken) {
        result.push(current);
        current = "";
        inToken = false;
      }
      continue;
    }
    current += ch;
    inToken = true;
  }

  if (inToken) {
    result.push(current);
  }
  return result;
}

function formatError(err: unknown): string {
  if (err instanceof Error && err.message) {
    return err.message;
  }
  return String(err ?? "未知调试错误");
}

function createDefaultDebugIpcPort(): DebugIpcPort {
  return {
    dapStart: (args) => ipc.debug.dapStart(args),
    dapSend: (args) => ipc.debug.dapSend(args),
    dapStop: (args) => ipc.debug.dapStop(args),
    dapList: () => ipc.debug.dapList(),
    createEventChannel: (onEvent) => createIpcChannel<JsonValue>(onEvent),
  };
}

export function createDebugStore(options: CreateDebugStoreOptions = {}): DebugStore {
  const port = options.port ?? createDefaultDebugIpcPort();
  const desktopRuntime =
    options.isDesktopRuntime !== undefined
      ? options.isDesktopRuntime
      : options.port !== undefined || detectDebugDesktopRuntime();
  const maxLogs = Math.max(20, options.maxLogs ?? 300);

  const disposables = new DisposableStore();
  const listeners = new Set<() => void>();
  const sessions = new Map<string, DebugSessionMeta>();

  let adapters: DapInfo[] = [];
  let activeAdapterId: string | null = null;
  let status: DebugSessionStatus = "idle";
  let loading = false;
  let lastError: string | null = null;
  let logs: DebugLogEntry[] = [];
  let logSeq = 1;
  let requestSeq = 1;
  let disposed = false;

  function buildSnapshot(): DebugStoreSnapshot {
    const activeIds: string[] = [];
    for (const info of adapters) {
      if (info.running && !activeIds.includes(info.adapter)) {
        activeIds.push(info.adapter);
      }
    }
    for (const [id, meta] of sessions.entries()) {
      if (
        (meta.status === "starting" || meta.status === "running" || meta.status === "stopped") &&
        !activeIds.includes(id)
      ) {
        activeIds.push(id);
      }
    }

    const sessionsObj: Record<string, DebugSessionMeta> = {};
    for (const [id, meta] of sessions.entries()) {
      sessionsObj[id] = Object.freeze({
        ...meta,
        args: Object.freeze([...meta.args]),
        programArgs: Object.freeze([...meta.programArgs]),
      });
    }

    return Object.freeze({
      desktopRuntime,
      status,
      loading,
      adapters: Object.freeze(adapters.map((item) => Object.freeze({ ...item }))),
      activeAdapterIds: Object.freeze(activeIds),
      activeAdapterId,
      sessions: Object.freeze(sessionsObj),
      logs: Object.freeze(logs.map((entry) => Object.freeze({ ...entry }))),
      lastError,
    });
  }

  let snapshot: DebugStoreSnapshot = buildSnapshot();

  function commit(): void {
    if (disposed) {
      return;
    }
    snapshot = buildSnapshot();
    for (const listener of Array.from(listeners)) {
      listener();
    }
  }

  function appendLog(adapterId: string, level: DebugLogLevel, message: string): void {
    const trimmed = message.replace(/\r?\n$/, "");
    if (!trimmed) {
      return;
    }
    const entry: DebugLogEntry = {
      id: logSeq++,
      ts: Date.now(),
      adapterId,
      level,
      message: trimmed,
    };
    logs = [...logs.slice(-(maxLogs - 1)), entry];
  }

  function syncAdapterRunning(adapterId: string, running: boolean): void {
    const idx = adapters.findIndex((item) => item.adapter === adapterId);
    if (idx >= 0) {
      adapters = adapters.map((item, i) =>
        i === idx ? { ...item, running } : item,
      );
    } else {
      adapters = [...adapters, { adapter: adapterId, running }];
    }
  }

  function updateSessionMeta(adapterId: string, patch: Partial<DebugSessionMeta>): void {
    const existing = sessions.get(adapterId);
    if (!existing) {
      return;
    }
    sessions.set(adapterId, { ...existing, ...patch });
  }

  function recomputeOverallStatus(): void {
    if (activeAdapterId) {
      const activeMeta = sessions.get(activeAdapterId);
      if (activeMeta) {
        status = activeMeta.status;
        return;
      }
    }
    const runningInfo = adapters.find((item) => item.running);
    if (runningInfo) {
      status = sessions.get(runningInfo.adapter)?.status ?? "running";
      return;
    }
    status = lastError ? "error" : "idle";
  }

  function handleProtocolMessage(adapterId: string, rawJson: string): void {
    let parsed: unknown;
    try {
      parsed = JSON.parse(rawJson);
    } catch {
      appendLog(adapterId, "event", rawJson);
      commit();
      return;
    }
    if (!parsed || typeof parsed !== "object") {
      appendLog(adapterId, "event", rawJson);
      commit();
      return;
    }

    const msg = parsed as {
      type?: string;
      command?: string;
      request_seq?: number;
      success?: boolean;
      event?: string;
      message?: string;
      body?: Record<string, unknown>;
    };

    if (msg.type === "response") {
      const cmdLabel = msg.command ?? `#${msg.request_seq ?? "?"}`;
      if (msg.success === false) {
        const errText = msg.message || `${cmdLabel} 失败`;
        appendLog(adapterId, "error", `[response:${cmdLabel}] ${errText}`);
        lastError = errText;
        updateSessionMeta(adapterId, { lastError: errText });
      } else {
        appendLog(adapterId, "response", `[response:${cmdLabel}] ok`);
      }
      commit();
      return;
    }

    if (msg.type === "event") {
      const body = msg.body ?? {};
      switch (msg.event) {
        case "initialized":
          updateSessionMeta(adapterId, { status: "running", stopReason: null });
          appendLog(adapterId, "event", "适配器已初始化 (initialized)");
          break;
        case "stopped": {
          const reason = typeof body.reason === "string" ? body.reason : "paused";
          const threadId = typeof body.threadId === "number" ? body.threadId : null;
          updateSessionMeta(adapterId, { status: "stopped", stopReason: reason, threadId });
          appendLog(adapterId, "event", `已暂停：${reason}${threadId !== null ? ` (thread ${threadId})` : ""}`);
          break;
        }
        case "continued":
          updateSessionMeta(adapterId, { status: "running", stopReason: null });
          appendLog(adapterId, "event", "已继续执行");
          break;
        case "output": {
          const cat = typeof body.category === "string" ? body.category : "stdout";
          const text = typeof body.output === "string" ? body.output : "";
          appendLog(adapterId, cat === "stderr" ? "stderr" : "stdout", text);
          break;
        }
        case "exited": {
          const code = typeof body.exitCode === "number" ? body.exitCode : 0;
          updateSessionMeta(adapterId, { status: "terminated", stopReason: null });
          syncAdapterRunning(adapterId, false);
          appendLog(adapterId, "info", `目标程序已退出，退出码 ${code}`);
          break;
        }
        case "terminated":
          updateSessionMeta(adapterId, { status: "terminated", stopReason: null });
          syncAdapterRunning(adapterId, false);
          appendLog(adapterId, "info", "调试会话已结束 (terminated)");
          break;
        default:
          appendLog(adapterId, "event", `[event:${msg.event ?? "unknown"}] ${rawJson}`);
          break;
      }
      recomputeOverallStatus();
      commit();
      return;
    }

    appendLog(adapterId, "event", rawJson);
    commit();
  }

  function handleAdapterEvent(adapterId: string, raw: JsonValue): void {
    if (disposed || !raw || typeof raw !== "object" || Array.isArray(raw)) {
      return;
    }
    const payload = raw as {
      kind?: string;
      data?: string;
      message?: string;
      adapter?: string;
    };
    const id = typeof payload.adapter === "string" && payload.adapter ? payload.adapter : adapterId;

    if (payload.kind === "started") {
      syncAdapterRunning(id, true);
      updateSessionMeta(id, { status: "running", lastError: null });
      appendLog(id, "info", `调试适配器「${id}」已启动`);
      recomputeOverallStatus();
      commit();
      return;
    }

    if (payload.kind === "message" && typeof payload.data === "string") {
      handleProtocolMessage(id, payload.data);
      return;
    }

    if (payload.kind === "error") {
      const msg = payload.message || "DAP 适配器报错";
      lastError = msg;
      updateSessionMeta(id, { status: "error", lastError: msg });
      syncAdapterRunning(id, false);
      appendLog(id, "error", msg);
      recomputeOverallStatus();
      commit();
      return;
    }

    if (payload.kind === "stopped") {
      syncAdapterRunning(id, false);
      const current = sessions.get(id);
      if (current && current.status !== "error") {
        updateSessionMeta(id, { status: "terminated", stopReason: null });
      }
      if (activeAdapterId === id) {
        activeAdapterId = null;
      }
      appendLog(id, "info", `调试适配器「${id}」已停止`);
      recomputeOverallStatus();
      commit();
    }
  }

  const debugStore: DebugStore = {
    subscribe(listener: () => void): () => void {
      if (disposed) {
        return () => {};
      }
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },

    getSnapshot(): DebugStoreSnapshot {
      return snapshot;
    },

    async refreshAdapters(): Promise<readonly DapInfo[]> {
      if (disposed) {
        return [];
      }
      if (!desktopRuntime) {
        adapters = [];
        commit();
        return [];
      }

      loading = true;
      commit();
      try {
        const list = await port.dapList();
        if (disposed) {
          return [];
        }
        adapters = Array.isArray(list) ? list : [];
        if (activeAdapterId) {
          const match = adapters.find((item) => item.adapter === activeAdapterId);
          if (match && !match.running) {
            activeAdapterId = null;
          }
        }
        if (!activeAdapterId) {
          activeAdapterId = adapters.find((item) => item.running)?.adapter ?? null;
        }
        recomputeOverallStatus();
        commit();
        return snapshot.adapters;
      } catch (err) {
        const msg = formatError(err);
        lastError = msg;
        appendLog("system", "error", `获取调试适配器列表失败：${msg}`);
        recomputeOverallStatus();
        throw err;
      } finally {
        loading = false;
        commit();
      }
    },

    async startSession(input: StartDebugSessionInput): Promise<void> {
      if (disposed) {
        throw new Error("DebugStore has been disposed");
      }
      const adapterId = input.adapterId.trim();
      if (!adapterId) {
        const err = new Error("请填写调试适配器名称（如 python / go / lldb / node）");
        lastError = err.message;
        appendLog("system", "error", err.message);
        commit();
        throw err;
      }
      if (!desktopRuntime) {
        const err = new Error("网页预览模式未连接 Tauri 调试后端，请在桌面端启动调试会话");
        lastError = err.message;
        appendLog(adapterId, "error", err.message);
        commit();
        throw err;
      }

      const command = input.command?.trim() ?? "";
      const args = input.args ? [...input.args] : [];
      const cwd = input.cwd?.trim() || null;
      const program = input.program?.trim() || null;
      const programArgs = input.programArgs ? [...input.programArgs] : [];

      const config: DapConfig = {
        adapterId,
        command,
        args,
        ...(cwd ? { cwd } : { cwd: null }),
      };

      lastError = null;
      activeAdapterId = adapterId;
      status = "starting";
      sessions.set(adapterId, {
        adapterId,
        command,
        args,
        cwd,
        program,
        programArgs,
        status: "starting",
        threadId: null,
        stopReason: null,
        lastError: null,
      });
      appendLog(
        adapterId,
        "info",
        `正在启动适配器「${adapterId}」${command ? ` (${command}${args.length ? ` ${args.join(" ")}` : ""})` : "（默认命令）"}${program ? ` · 目标文件：${program}` : ""}`,
      );
      commit();

      const channel = port.createEventChannel
        ? port.createEventChannel((ev) => handleAdapterEvent(adapterId, ev))
        : createIpcChannel<JsonValue>((ev) => handleAdapterEvent(adapterId, ev));

      try {
        await port.dapStart({ config, onEvent: channel });
        if (disposed) {
          return;
        }
        syncAdapterRunning(adapterId, true);
        const cur = sessions.get(adapterId);
        if (cur && cur.status === "starting") {
          updateSessionMeta(adapterId, { status: "running", lastError: null });
        }
        recomputeOverallStatus();
        commit();
      } catch (err) {
        const msg = formatError(err);
        lastError = msg;
        syncAdapterRunning(adapterId, false);
        updateSessionMeta(adapterId, { status: "error", lastError: msg });
        if (activeAdapterId === adapterId) {
          activeAdapterId = null;
        }
        appendLog(adapterId, "error", `启动调试失败：${msg}`);
        recomputeOverallStatus();
        commit();
        throw err;
      }
    },

    async sendRawMessage(adapterId: string, rawJson: string): Promise<void> {
      if (disposed) {
        throw new Error("DebugStore has been disposed");
      }
      const targetId = adapterId.trim();
      const message = rawJson.trim();
      if (!targetId) {
        const err = new Error("未指定目标调试适配器");
        lastError = err.message;
        commit();
        throw err;
      }
      if (!message) {
        const err = new Error("DAP 消息内容不能为空");
        lastError = err.message;
        commit();
        throw err;
      }
      if (!desktopRuntime) {
        const err = new Error("网页预览模式无法发送 DAP 请求");
        lastError = err.message;
        appendLog(targetId, "error", err.message);
        commit();
        throw err;
      }

      appendLog(targetId, "request", message);
      commit();
      try {
        await port.dapSend({ adapterId: targetId, message });
      } catch (err) {
        const msg = formatError(err);
        lastError = msg;
        updateSessionMeta(targetId, { lastError: msg });
        appendLog(targetId, "error", `发送 DAP 请求失败：${msg}`);
        commit();
        throw err;
      }
    },

    async sendRequest(
      adapterId: string,
      command: string,
      args: Record<string, unknown> = {},
    ): Promise<number> {
      const cmd = command.trim();
      if (!cmd) {
        const err = new Error("DAP 命令名不能为空");
        lastError = err.message;
        commit();
        throw err;
      }
      const seq = requestSeq++;
      const payload = JSON.stringify({
        seq,
        type: "request",
        command: cmd,
        arguments: args,
      });
      await debugStore.sendRawMessage(adapterId, payload);
      return seq;
    },

    async stopSession(adapterId: string): Promise<void> {
      if (disposed) {
        return;
      }
      const targetId = adapterId.trim();
      if (!targetId) {
        return;
      }
      if (!desktopRuntime) {
        const err = new Error("网页预览模式未连接 Tauri 调试后端");
        lastError = err.message;
        commit();
        throw err;
      }

      appendLog(targetId, "info", `正在停止适配器「${targetId}」…`);
      commit();
      try {
        await port.dapStop({ adapterId: targetId });
        if (disposed) {
          return;
        }
        syncAdapterRunning(targetId, false);
        updateSessionMeta(targetId, { status: "terminated", stopReason: null, lastError: null });
        if (activeAdapterId === targetId) {
          activeAdapterId = adapters.find((item) => item.running)?.adapter ?? null;
        }
        appendLog(targetId, "info", `已停止适配器「${targetId}」`);
        recomputeOverallStatus();
        commit();
      } catch (err) {
        const msg = formatError(err);
        lastError = msg;
        updateSessionMeta(targetId, { lastError: msg });
        appendLog(targetId, "error", `停止调试失败：${msg}`);
        recomputeOverallStatus();
        commit();
        throw err;
      }
    },

    clearLogs(): void {
      if (disposed || logs.length === 0) {
        return;
      }
      logs = [];
      commit();
    },

    dispose(): void {
      if (disposed) {
        return;
      }
      disposed = true;
      listeners.clear();
      sessions.clear();
      disposables.dispose();
      snapshot = buildSnapshot();
    },
  };

  return debugStore;
}

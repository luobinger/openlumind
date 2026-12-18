/**
 * 编辑器 DAP 调试客户端封装（脱离 React，纯 TS 可单测）。
 * 依赖边界：仅依赖 core/ipc 与 shared/disposable，严禁导入 react 或 monaco-editor。
 */

import {
  createIpcChannel,
  ipc,
  type DapConfig,
  type DapInfo,
  type IpcChannel,
  type IpcCommandArgs,
} from "../../core/ipc";
import { DisposableStore, toDisposable, type Disposable } from "../../shared/disposable";

export type DapSessionStatus =
  | "idle"
  | "starting"
  | "running"
  | "stopped"
  | "terminated"
  | "error";

export interface DapBreakpoint {
  readonly file: string;
  readonly line: number;
  readonly condition?: string;
  readonly enabled: boolean;
}

export interface DapConsoleEntry {
  readonly category: string;
  readonly text: string;
  readonly ts: number;
}

export interface DapAdapterEventPayload {
  readonly kind?: string;
  readonly data?: string;
  readonly message?: string;
}

export interface DapPort {
  dapStart(args: { config: DapConfig; onEvent: IpcChannel<unknown> }): Promise<void>;
  dapSend(args: { adapterId: string; message: string }): Promise<void>;
  dapStop(args: { adapterId: string }): Promise<void>;
  dapList(): Promise<DapInfo[]>;
  createEventChannel?(onEvent: (event: unknown) => void): IpcChannel<unknown>;
}

export interface DapClientSnapshot {
  readonly status: DapSessionStatus;
  readonly adapterId: string | null;
  readonly threadId: number | null;
  readonly stopReason: string | null;
  readonly lastError: string | null;
  readonly breakpointsByFile: Readonly<Record<string, readonly DapBreakpoint[]>>;
  readonly consoleEntries: readonly DapConsoleEntry[];
}

export interface CreateDapClientOptions {
  readonly port?: DapPort;
  readonly requestTimeoutMs?: number;
}

export interface DapClient extends Disposable {
  getSnapshot(): DapClientSnapshot;
  subscribe(listener: () => void): Disposable;
  addBreakpoint(file: string, line: number, condition?: string): DapBreakpoint;
  removeBreakpoint(file: string, line: number): boolean;
  toggleBreakpoint(file: string, line: number, condition?: string): boolean;
  clearBreakpoints(file?: string): void;
  getBreakpoints(file?: string): readonly DapBreakpoint[];
  startSession(config: DapConfig): Promise<void>;
  sendCommand(command: string, args?: Record<string, unknown>): Promise<unknown>;
  continueExecution(threadId?: number): Promise<unknown>;
  pauseExecution(threadId?: number): Promise<unknown>;
  stepOver(threadId?: number): Promise<unknown>;
  stepIn(threadId?: number): Promise<unknown>;
  stepOut(threadId?: number): Promise<unknown>;
  stopSession(reason?: string): Promise<void>;
  listAdapters(): Promise<readonly DapInfo[]>;
}

interface PendingRequest {
  readonly command: string;
  readonly resolve: (value: unknown) => void;
  readonly timer: ReturnType<typeof setTimeout>;
}

function normalizeFileKey(file: string): string {
  return file.replace(/\\/g, "/").replace(/\/+$/, "") || "/";
}

function createDefaultDapPort(): DapPort {
  return {
    dapStart: (args) =>
      ipc.debug.dapStart({
        config: args.config,
        onEvent: args.onEvent as IpcCommandArgs<"dap_start">["onEvent"],
      }),
    dapSend: (args) => ipc.debug.dapSend(args),
    dapStop: (args) => ipc.debug.dapStop(args),
    dapList: () => ipc.debug.dapList(),
    createEventChannel: (onEvent) => createIpcChannel(onEvent),
  };
}

export function createDapClient(options: CreateDapClientOptions = {}): DapClient {
  const port = options.port ?? createDefaultDapPort();
  const requestTimeoutMs = options.requestTimeoutMs ?? 15000;
  const disposables = new DisposableStore();
  const listeners = new Set<() => void>();

  const breakpoints = new Map<string, DapBreakpoint[]>();
  const pending = new Map<number, PendingRequest>();
  let consoleEntries: DapConsoleEntry[] = [];

  let status: DapSessionStatus = "idle";
  let adapterId: string | null = null;
  let threadId: number | null = null;
  let stopReason: string | null = null;
  let lastError: string | null = null;
  let seq = 1;
  let sessionEpoch = 0;

  function buildSnapshot(): DapClientSnapshot {
    const bpObj: Record<string, readonly DapBreakpoint[]> = {};
    for (const [file, list] of breakpoints.entries()) {
      bpObj[file] = Object.freeze(list.map((bp) => Object.freeze({ ...bp })));
    }
    return Object.freeze({
      status,
      adapterId,
      threadId,
      stopReason,
      lastError,
      breakpointsByFile: Object.freeze(bpObj),
      consoleEntries: Object.freeze(consoleEntries.map((entry) => Object.freeze({ ...entry }))),
    });
  }

  let snapshot: DapClientSnapshot = buildSnapshot();

  function commit(): void {
    snapshot = buildSnapshot();
    for (const listener of Array.from(listeners)) {
      listener();
    }
  }

  function appendConsole(category: string, text: string): void {
    consoleEntries = [...consoleEntries.slice(-499), { category, text, ts: Date.now() }];
  }

  function clearPendingRequests(): void {
    for (const req of pending.values()) {
      clearTimeout(req.timer);
      req.resolve(null);
    }
    pending.clear();
  }

  function finalizeSession(nextStatus: DapSessionStatus, errorMsg: string | null): void {
    sessionEpoch += 1;
    clearPendingRequests();
    status = nextStatus;
    adapterId = null;
    threadId = null;
    stopReason = null;
    lastError = errorMsg;
    commit();
  }

  function handleProtocolMessage(epoch: number, raw: unknown): void {
    if (epoch !== sessionEpoch || !raw || typeof raw !== "object") {
      return;
    }
    const msg = raw as {
      type?: string;
      request_seq?: number;
      success?: boolean;
      body?: unknown;
      message?: string;
      event?: string;
    };

    if (msg.type === "response" && typeof msg.request_seq === "number") {
      const req = pending.get(msg.request_seq);
      if (req) {
        pending.delete(msg.request_seq);
        clearTimeout(req.timer);
        if (!msg.success && msg.message) {
          appendConsole("stderr", `[${req.command}] ${msg.message}\n`);
          commit();
        }
        req.resolve(msg.success ? (msg.body ?? {}) : null);
      }
      return;
    }

    if (msg.type === "event") {
      const body = (msg.body ?? {}) as Record<string, unknown>;
      switch (msg.event) {
        case "initialized":
          status = "running";
          commit();
          break;
        case "stopped":
          status = "stopped";
          threadId = typeof body.threadId === "number" ? body.threadId : threadId;
          stopReason = typeof body.reason === "string" ? body.reason : "paused";
          commit();
          break;
        case "continued":
          status = "running";
          stopReason = null;
          commit();
          break;
        case "output":
          appendConsole(
            typeof body.category === "string" ? body.category : "console",
            typeof body.output === "string" ? body.output : "",
          );
          commit();
          break;
        case "terminated":
          finalizeSession("terminated", null);
          break;
        case "exited":
          appendConsole(
            "console",
            `\nProgram exited with code ${typeof body.exitCode === "number" ? body.exitCode : 0}.\n`,
          );
          finalizeSession("terminated", null);
          break;
        default:
          break;
      }
    }
  }

  function handleAdapterEvent(epoch: number, event: unknown): void {
    if (epoch !== sessionEpoch || !event || typeof event !== "object") {
      return;
    }
    const payload = event as DapAdapterEventPayload;
    if (payload.kind === "message" && typeof payload.data === "string") {
      try {
        const parsed = JSON.parse(payload.data) as unknown;
        handleProtocolMessage(epoch, parsed);
      } catch {
        // Ignore malformed JSON frames from adapter stream
      }
      return;
    }

    if (payload.kind === "error") {
      const msg = payload.message || "DAP adapter error";
      appendConsole("stderr", `${msg}\n`);
      finalizeSession("error", msg);
      return;
    }

    if (payload.kind === "stopped") {
      finalizeSession("terminated", null);
    }
  }

  const client: DapClient = {
    getSnapshot(): DapClientSnapshot {
      return snapshot;
    },

    subscribe(listener: () => void): Disposable {
      if (disposables.isDisposed) {
        return toDisposable(() => {});
      }
      listeners.add(listener);
      return toDisposable(() => {
        listeners.delete(listener);
      });
    },

    addBreakpoint(file: string, line: number, condition?: string): DapBreakpoint {
      const key = normalizeFileKey(file);
      const safeLine = Math.max(1, Math.trunc(line));
      const existing = breakpoints.get(key) ?? [];
      const filtered = existing.filter((bp) => bp.line !== safeLine);
      const nextBp: DapBreakpoint = Object.freeze({
        file: key,
        line: safeLine,
        condition,
        enabled: true,
      });
      const updated = [...filtered, nextBp].sort((a, b) => a.line - b.line);
      breakpoints.set(key, updated);
      commit();
      return nextBp;
    },

    removeBreakpoint(file: string, line: number): boolean {
      const key = normalizeFileKey(file);
      const safeLine = Math.max(1, Math.trunc(line));
      const existing = breakpoints.get(key);
      if (!existing) {
        return false;
      }
      const next = existing.filter((bp) => bp.line !== safeLine);
      if (next.length === existing.length) {
        return false;
      }
      if (next.length === 0) {
        breakpoints.delete(key);
      } else {
        breakpoints.set(key, next);
      }
      commit();
      return true;
    },

    toggleBreakpoint(file: string, line: number, condition?: string): boolean {
      const key = normalizeFileKey(file);
      const safeLine = Math.max(1, Math.trunc(line));
      const existing = breakpoints.get(key) ?? [];
      const has = existing.some((bp) => bp.line === safeLine);
      if (has) {
        client.removeBreakpoint(key, safeLine);
        return false;
      }
      client.addBreakpoint(key, safeLine, condition);
      return true;
    },

    clearBreakpoints(file?: string): void {
      if (file !== undefined) {
        const key = normalizeFileKey(file);
        if (breakpoints.delete(key)) {
          commit();
        }
        return;
      }
      if (breakpoints.size === 0) {
        return;
      }
      breakpoints.clear();
      commit();
    },

    getBreakpoints(file?: string): readonly DapBreakpoint[] {
      if (file !== undefined) {
        const key = normalizeFileKey(file);
        return snapshot.breakpointsByFile[key] ?? Object.freeze([]);
      }
      const all: DapBreakpoint[] = [];
      for (const list of Object.values(snapshot.breakpointsByFile)) {
        all.push(...list);
      }
      return Object.freeze(all);
    },

    async startSession(config: DapConfig): Promise<void> {
      if (adapterId !== null) {
        await client.stopSession("restarting");
      }

      sessionEpoch += 1;
      const epoch = sessionEpoch;
      status = "starting";
      adapterId = config.adapterId;
      threadId = null;
      stopReason = null;
      lastError = null;
      consoleEntries = [];
      commit();

      const channel = port.createEventChannel
        ? port.createEventChannel((ev) => handleAdapterEvent(epoch, ev))
        : createIpcChannel((ev) => handleAdapterEvent(epoch, ev));

      try {
        await port.dapStart({ config, onEvent: channel });
        if (epoch === sessionEpoch && status === "starting") {
          status = "running";
          commit();
        }
      } catch (err) {
        const msg = err instanceof Error ? err.message : String(err ?? "Failed to start DAP");
        if (epoch === sessionEpoch) {
          finalizeSession("error", msg);
        }
        throw err;
      }
    },

    sendCommand(command: string, args: Record<string, unknown> = {}): Promise<unknown> {
      if (!adapterId || status === "idle" || status === "terminated" || status === "error") {
        return Promise.resolve(null);
      }
      const currentAdapterId = adapterId;
      const currentSeq = seq++;
      const message = JSON.stringify({
        seq: currentSeq,
        type: "request",
        command,
        arguments: args,
      });

      return new Promise((resolve) => {
        const timer = setTimeout(() => {
          pending.delete(currentSeq);
          resolve(null);
        }, requestTimeoutMs);

        pending.set(currentSeq, { command, resolve, timer });
        port.dapSend({ adapterId: currentAdapterId, message }).catch(() => {
          const req = pending.get(currentSeq);
          if (req) {
            pending.delete(currentSeq);
            clearTimeout(req.timer);
            resolve(null);
          }
        });
      });
    },

    continueExecution(targetThreadId?: number): Promise<unknown> {
      return client.sendCommand("continue", {
        threadId: targetThreadId ?? threadId ?? 1,
      });
    },

    pauseExecution(targetThreadId?: number): Promise<unknown> {
      return client.sendCommand("pause", {
        threadId: targetThreadId ?? threadId ?? 1,
      });
    },

    stepOver(targetThreadId?: number): Promise<unknown> {
      return client.sendCommand("next", {
        threadId: targetThreadId ?? threadId ?? 1,
      });
    },

    stepIn(targetThreadId?: number): Promise<unknown> {
      return client.sendCommand("stepIn", {
        threadId: targetThreadId ?? threadId ?? 1,
      });
    },

    stepOut(targetThreadId?: number): Promise<unknown> {
      return client.sendCommand("stepOut", {
        threadId: targetThreadId ?? threadId ?? 1,
      });
    },

    async stopSession(): Promise<void> {
      const currentAdapterId = adapterId;
      finalizeSession("terminated", null);
      if (currentAdapterId) {
        try {
          await port.dapStop({ adapterId: currentAdapterId });
        } catch {
          // Adapter may already have exited; session state is already cleaned up.
        }
      }
    },

    async listAdapters(): Promise<readonly DapInfo[]> {
      return port.dapList();
    },

    dispose(): void {
      sessionEpoch += 1;
      clearPendingRequests();
      breakpoints.clear();
      listeners.clear();
      consoleEntries = [];
      status = "idle";
      adapterId = null;
      threadId = null;
      stopReason = null;
      lastError = null;
      snapshot = buildSnapshot();
      disposables.dispose();
    },
  };

  disposables.add(
    toDisposable(() => {
      clearPendingRequests();
      listeners.clear();
    }),
  );

  return client;
}

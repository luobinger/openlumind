/**
 * 终端会话状态机与 IPC 协调器（脱离 React，`useSyncExternalStore` 兼容冻结快照 + `DisposableStore` 生命周期托管）。
 * - 依赖注入 `TerminalIpcPort`，默认对接 `core/ipc` 的 `term_adopt` / `term_attach` / `term_cwd` /
 *   `term_flow` / `term_foreground_ids` / `term_revive_take` / `shell_capabilities`；
 * - 支持多终端标签创建、切换、关闭、休眠恢复（`revive`）、流控背压（`term_flow`）与节流 `term_resize`；
 * - 卸载或释放时彻底清理所有订阅、定时器与合帧队列，保证零内存泄漏。
 */

import {
  createIpcChannel,
  ipc,
  type AdoptedTerm,
  type IpcChannel,
  type JsonValue,
  type ReviveTerm,
  type ShellCapabilities,
} from "../../core/ipc";
import { DisposableStore, toDisposable, type Disposable } from "../../shared/disposable";
import {
  BoundedAnsiBuffer,
  createAnsiBatchQueue,
  type AnsiBatchQueue,
  type AnsiBufferStats,
} from "./ansiBuffer";
import {
  resolveTermtaskStatus,
  type TermtaskStatusInput,
  type TermtaskStatusView,
} from "./termtaskStatus";

export type TermEventPayload =
  | { readonly kind: "data"; readonly data: string }
  | {
      readonly kind: "sandbox";
      readonly sandbox: string;
      readonly requested: boolean;
      readonly sandboxBroken: boolean;
    }
  | {
      readonly kind: "exit";
      readonly code?: number | null;
      readonly signal?: string | null;
      readonly reason?: string;
      readonly error?: string | null;
    };

export interface TerminalIpcPort {
  termOpen(args: {
    cwd?: string | null;
    cols: number;
    rows: number;
    label?: string | null;
    meta?: string | null;
    shell?: string | null;
    coalesceMs?: number | null;
    sandbox?: boolean | null;
    onEvent: IpcChannel<JsonValue>;
  }): Promise<number>;
  termAttach(args: { id: number; onEvent: IpcChannel<JsonValue> }): Promise<void>;
  termWrite(args: { id: number; data: string }): Promise<void>;
  termResize(args: { id: number; cols: number; rows: number }): Promise<void>;
  termClose(args: { id: number }): Promise<void>;
  termAdopt(): Promise<AdoptedTerm[]>;
  termCwd(args: { id: number }): Promise<string | null>;
  termFlow(args: { id: number; paused: boolean }): Promise<void>;
  termForegroundIds(): Promise<number[] | null>;
  termReviveTake(): Promise<ReviveTerm[]>;
  termRetag?(args: { id: number; label: string; meta?: string | null }): Promise<void>;
  shellCapabilities(): Promise<ShellCapabilities>;
  createChannel<T>(onmessage: (response: T) => void): IpcChannel<T>;
}

export function createDefaultTerminalIpcPort(): TerminalIpcPort {
  return {
    termOpen: (args) => ipc.terminal.termOpen(args),
    termAttach: (args) => ipc.terminal.termAttach(args),
    termWrite: (args) => ipc.terminal.termWrite(args),
    termResize: (args) => ipc.terminal.termResize(args),
    termClose: (args) => ipc.terminal.termClose(args),
    termAdopt: () => ipc.terminal.termAdopt(),
    termCwd: (args) => ipc.terminal.termCwd(args),
    termFlow: (args) => ipc.terminal.termFlow(args),
    termForegroundIds: () => ipc.terminal.termForegroundIds(),
    termReviveTake: () => ipc.terminal.termReviveTake(),
    termRetag: (args) => ipc.terminal.termRetag(args),
    shellCapabilities: () => ipc.shellEnv.shellCapabilities(),
    createChannel: <T>(onmessage: (response: T) => void) => createIpcChannel<T>(onmessage),
  };
}

export function detectTauriDesktopRuntime(scope: unknown = globalThis): boolean {
  if (!scope || typeof scope !== "object") {
    return false;
  }
  const candidate = scope as { __TAURI_INTERNALS__?: unknown; __TAURI__?: unknown };
  return Boolean(candidate.__TAURI_INTERNALS__ || candidate.__TAURI__);
}

export interface TerminalSessionSnapshot {
  readonly id: string;
  readonly backendId: number | null;
  readonly label: string;
  readonly cwd: string;
  readonly cols: number;
  readonly rows: number;
  readonly paused: boolean;
  readonly exited: boolean;
  readonly revived: boolean;
  readonly sandboxMode: string | null;
  readonly termtask: TermtaskStatusView;
  readonly bufferStats: AnsiBufferStats;
  readonly previewText: string;
  readonly error: string | null;
}

export interface TerminalStoreSnapshot {
  readonly sessions: readonly TerminalSessionSnapshot[];
  readonly activeSessionId: string | null;
  readonly defaultCwd: string;
  readonly shellCapabilities: ShellCapabilities | null;
  readonly foregroundIds: readonly number[];
  readonly desktopRuntime: boolean;
  readonly bootstrapped: boolean;
  readonly adoptedCount: number;
  readonly reviveCount: number;
  readonly reviveBannerVisible: boolean;
}

export interface CreateTerminalSessionOptions {
  readonly cwd?: string;
  readonly label?: string;
  readonly cols?: number;
  readonly rows?: number;
  readonly shell?: string;
  readonly sandbox?: boolean;
  readonly meta?: string;
}

export interface TerminalStoreOptions {
  readonly ipc?: TerminalIpcPort;
  readonly isDesktopRuntime?: () => boolean;
  readonly defaultCwd?: string;
  readonly maxBufferLines?: number;
  readonly maxBufferBytes?: number;
  readonly batchFlushMs?: number;
  readonly resizeThrottleMs?: number;
  readonly previewLines?: number;
}

interface InternalSession {
  readonly id: string;
  backendId: number | null;
  label: string;
  cwd: string;
  cols: number;
  rows: number;
  paused: boolean;
  exited: boolean;
  revived: boolean;
  sandboxMode: string | null;
  termtask: TermtaskStatusView;
  error: string | null;
  readonly buffer: BoundedAnsiBuffer;
  readonly batchQueue: AnsiBatchQueue;
  readonly outputListeners: Set<(chunk: string) => void>;
  readonly scope: DisposableStore;
  resizeTimer: ReturnType<typeof setTimeout> | null;
  pendingResize: { cols: number; rows: number } | null;
}

const DEFAULT_COLS = 80;
const DEFAULT_ROWS = 24;
const DEFAULT_PREVIEW_LINES = 120;

function parseTermEvent(raw: JsonValue): TermEventPayload | null {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) {
    return null;
  }
  const obj = raw as Record<string, JsonValue>;
  const kind = obj.kind;
  if (kind === "data" && typeof obj.data === "string") {
    return { kind: "data", data: obj.data };
  }
  if (kind === "sandbox" && typeof obj.sandbox === "string") {
    return {
      kind: "sandbox",
      sandbox: obj.sandbox,
      requested: obj.requested === true,
      sandboxBroken: obj.sandboxBroken === true,
    };
  }
  if (kind === "exit") {
    return {
      kind: "exit",
      code: typeof obj.code === "number" ? obj.code : null,
      signal: typeof obj.signal === "string" ? obj.signal : null,
      reason: typeof obj.reason === "string" ? obj.reason : undefined,
      error: typeof obj.error === "string" ? obj.error : null,
    };
  }
  return null;
}

function buildPreviewTail(buffer: BoundedAnsiBuffer, maxLines: number): string {
  const lines = buffer.getLines(maxLines);
  return lines.join("\n");
}

/**
 * 框架无关的终端会话 Store，支持 `useSyncExternalStore` 与 `Disposable` 生命周期管理。
 */
export class TerminalStore implements Disposable {
  private readonly ipcPort: TerminalIpcPort;
  private readonly desktopRuntime: boolean;
  private readonly maxBufferLines: number;
  private readonly maxBufferBytes: number;
  private readonly batchFlushMs: number;
  private readonly resizeThrottleMs: number;
  private readonly previewLines: number;

  private readonly disposables = new DisposableStore();
  private readonly listeners = new Set<() => void>();
  private readonly sessions = new Map<string, InternalSession>();
  private readonly sessionOrder: string[] = [];

  private activeSessionId: string | null = null;
  private defaultCwd = "";
  private shellCapabilities: ShellCapabilities | null = null;
  private foregroundIds: readonly number[] = Object.freeze([]);
  private bootstrapped = false;
  private bootstrapPromise: Promise<void> | null = null;
  private adoptedCount = 0;
  private reviveCount = 0;
  private reviveBannerVisible = false;
  private seq = 0;
  private disposed = false;

  private snapshot: TerminalStoreSnapshot;

  constructor(options: TerminalStoreOptions = {}) {
    this.ipcPort = options.ipc ?? createDefaultTerminalIpcPort();
    this.desktopRuntime = options.isDesktopRuntime
      ? options.isDesktopRuntime()
      : options.ipc !== undefined || detectTauriDesktopRuntime();
    this.defaultCwd = options.defaultCwd?.trim() ?? "";
    this.maxBufferLines = options.maxBufferLines ?? 4000;
    this.maxBufferBytes = options.maxBufferBytes ?? 512 * 1024;
    this.batchFlushMs = options.batchFlushMs ?? 16;
    this.resizeThrottleMs = options.resizeThrottleMs ?? 50;
    this.previewLines = options.previewLines ?? DEFAULT_PREVIEW_LINES;

    this.snapshot = this.buildSnapshot();
  }

  setDefaultCwd(cwd: string): void {
    const normalized = cwd.trim();
    if (this.disposed || this.defaultCwd === normalized) {
      return;
    }
    this.defaultCwd = normalized;
    this.commit();
  }

  dismissReviveBanner(): void {
    if (this.disposed || !this.reviveBannerVisible) {
      return;
    }
    this.reviveBannerVisible = false;
    this.commit();
  }

  get isDisposed(): boolean {
    return this.disposed;
  }

  readonly subscribe = (listener: () => void): (() => void) => {
    if (this.disposed) {
      return () => {};
    }
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  };

  readonly getSnapshot = (): TerminalStoreSnapshot => {
    return this.snapshot;
  };

  getRawBuffer(id: string): string {
    return this.sessions.get(id)?.buffer.getRawText() ?? "";
  }

  getPlainBuffer(id: string, maxChars?: number): string {
    return this.sessions.get(id)?.buffer.getPlainText(maxChars) ?? "";
  }

  onOutput(id: string, listener: (chunk: string) => void): Disposable {
    const session = this.sessions.get(id);
    if (!session || this.disposed) {
      return toDisposable(() => {});
    }
    session.outputListeners.add(listener);
    return toDisposable(() => {
      session.outputListeners.delete(listener);
    });
  }

  async bootstrap(): Promise<void> {
    if (this.disposed || this.bootstrapped) {
      return;
    }
    if (this.bootstrapPromise) {
      return this.bootstrapPromise;
    }
    this.bootstrapPromise = this.runBootstrap();
    try {
      await this.bootstrapPromise;
    } finally {
      this.bootstrapPromise = null;
    }
  }

  private async runBootstrap(): Promise<void> {
    if (!this.desktopRuntime) {
      this.bootstrapped = true;
      if (this.sessionOrder.length === 0) {
        this.createInternalSession({
          label: "Terminal 1",
          cwd: this.defaultCwd || "~",
          cols: DEFAULT_COLS,
          rows: DEFAULT_ROWS,
          backendId: null,
          revived: false,
          termtask: resolveTermtaskStatus(null),
        });
      }
      this.commit();
      return;
    }

    const [capsResult, fgResult, adoptResult, reviveResult] = await Promise.allSettled([
      this.ipcPort.shellCapabilities(),
      this.ipcPort.termForegroundIds(),
      this.ipcPort.termAdopt(),
      this.ipcPort.termReviveTake(),
    ]);

    if (this.disposed) {
      return;
    }

    if (capsResult.status === "fulfilled") {
      this.shellCapabilities = capsResult.value;
    }
    if (fgResult.status === "fulfilled" && Array.isArray(fgResult.value)) {
      this.foregroundIds = Object.freeze([...fgResult.value]);
    }

    if (adoptResult.status === "fulfilled" && Array.isArray(adoptResult.value)) {
      this.adoptedCount = adoptResult.value.length;
      for (const adopted of adoptResult.value) {
        await this.attachAdoptedSession(adopted);
      }
    }

    if (reviveResult.status === "fulfilled" && Array.isArray(reviveResult.value)) {
      this.reviveCount = reviveResult.value.length;
      for (const revived of reviveResult.value) {
        const session = this.createInternalSession({
          label: revived.label || `恢复终端 ${this.seq + 1}`,
          cwd: revived.cwd || this.defaultCwd || "~",
          cols: DEFAULT_COLS,
          rows: DEFAULT_ROWS,
          backendId: null,
          revived: true,
          termtask: resolveTermtaskStatus(null),
        });
        if (revived.content) {
          session.buffer.append(revived.content);
        }
      }
    }

    if (this.reviveCount > 0 || this.adoptedCount > 0) {
      this.reviveBannerVisible = true;
    }

    this.bootstrapped = true;
    this.commit();
  }

  async syncReviveAndAdopt(): Promise<{ adopted: number; revived: number }> {
    if (this.disposed || !this.desktopRuntime) {
      return { adopted: 0, revived: 0 };
    }

    const [adoptResult, reviveResult] = await Promise.allSettled([
      this.ipcPort.termAdopt(),
      this.ipcPort.termReviveTake(),
    ]);

    if (this.disposed) {
      return { adopted: 0, revived: 0 };
    }

    let adoptedAdded = 0;
    if (adoptResult.status === "fulfilled" && Array.isArray(adoptResult.value)) {
      const existingBackendIds = new Set<number>();
      for (const session of this.sessions.values()) {
        if (session.backendId !== null) {
          existingBackendIds.add(session.backendId);
        }
      }
      for (const adopted of adoptResult.value) {
        if (!existingBackendIds.has(adopted.id)) {
          await this.attachAdoptedSession(adopted);
          existingBackendIds.add(adopted.id);
          adoptedAdded += 1;
        }
      }
      this.adoptedCount += adoptedAdded;
    }

    let revivedAdded = 0;
    if (reviveResult.status === "fulfilled" && Array.isArray(reviveResult.value)) {
      for (const revived of reviveResult.value) {
        const session = this.createInternalSession({
          label: revived.label || `恢复终端 ${this.seq + 1}`,
          cwd: revived.cwd || this.defaultCwd || "~",
          cols: DEFAULT_COLS,
          rows: DEFAULT_ROWS,
          backendId: null,
          revived: true,
          termtask: resolveTermtaskStatus(null),
        });
        if (revived.content) {
          session.buffer.append(revived.content);
        }
        revivedAdded += 1;
      }
      this.reviveCount += revivedAdded;
    }

    if (adoptedAdded > 0 || revivedAdded > 0) {
      this.reviveBannerVisible = true;
    }
    this.commit();
    return { adopted: adoptedAdded, revived: revivedAdded };
  }

  async createSession(options: CreateTerminalSessionOptions = {}): Promise<string> {
    if (this.disposed) {
      throw new Error("TerminalStore has been disposed");
    }

    const cols = Math.max(2, options.cols ?? DEFAULT_COLS);
    const rows = Math.max(2, options.rows ?? DEFAULT_ROWS);
    const label = options.label?.trim() || `Terminal ${this.seq + 1}`;
    const resolvedCwd = options.cwd?.trim() || this.defaultCwd || "";
    const cwd = resolvedCwd || "~";

    const session = this.createInternalSession({
      label,
      cwd,
      cols,
      rows,
      backendId: null,
      revived: false,
      termtask: resolveTermtaskStatus(
        this.desktopRuntime ? { status: "not_started", termtaskStarting: true } : null,
      ),
    });
    this.activeSessionId = session.id;
    this.commit();

    if (!this.desktopRuntime) {
      return session.id;
    }

    try {
      const channel = this.ipcPort.createChannel<JsonValue>((raw) => {
        this.handleRawTermEvent(session.id, raw);
      });
      const backendId = await this.ipcPort.termOpen({
        cwd: resolvedCwd || null,
        cols,
        rows,
        label,
        meta: options.meta ?? null,
        shell: options.shell ?? null,
        sandbox: options.sandbox ?? null,
        onEvent: channel,
      });

      if (this.disposed || !this.sessions.has(session.id)) {
        void this.ipcPort.termClose({ id: backendId }).catch(() => {});
        return session.id;
      }

      session.backendId = backendId;
      this.commit();
      void this.refreshCwd(session.id);
    } catch (err) {
      session.error = err instanceof Error ? err.message : String(err);
      session.exited = true;
      session.termtask = resolveTermtaskStatus({
        status: "shell_exited",
        shellExited: true,
        reason: session.error,
      });
      session.buffer.append(`\r\n[启动失败] ${session.error}\r\n`);
      this.commit();
    }

    return session.id;
  }

  switchSession(id: string): void {
    if (this.disposed || !this.sessions.has(id) || this.activeSessionId === id) {
      return;
    }
    this.activeSessionId = id;
    this.commit();
  }

  async renameSession(id: string, nextLabel: string): Promise<void> {
    const session = this.sessions.get(id);
    const trimmed = nextLabel.trim();
    if (this.disposed || !session || !trimmed || session.label === trimmed) {
      return;
    }
    session.label = trimmed;
    this.commit();

    if (session.backendId !== null && this.desktopRuntime && this.ipcPort.termRetag) {
      try {
        await this.ipcPort.termRetag({ id: session.backendId, label: trimmed, meta: null });
      } catch {
        // 后端 PTY 可能已退出，忽略重命名同步异常
      }
    }
  }

  async closeSession(id: string): Promise<void> {
    const idx = this.sessionOrder.indexOf(id);
    const session = this.sessions.get(id);
    if (idx === -1 || !session) {
      return;
    }

    const backendId = session.backendId;
    session.backendId = null;
    this.disposeSessionResources(session);
    this.sessions.delete(id);
    this.sessionOrder.splice(idx, 1);

    if (this.activeSessionId === id) {
      if (this.sessionOrder.length === 0) {
        this.activeSessionId = null;
      } else {
        const nextIdx = Math.min(idx, this.sessionOrder.length - 1);
        this.activeSessionId = this.sessionOrder[nextIdx] ?? null;
      }
    }

    this.commit();

    if (backendId !== null && this.desktopRuntime) {
      try {
        await this.ipcPort.termClose({ id: backendId });
      } catch {
        // 后端 PTY 可能已先退出，关闭时忽略幂等异常
      }
    }
  }

  async writeInput(id: string, data: string): Promise<void> {
    const session = this.sessions.get(id);
    if (this.disposed || !session || session.backendId === null || !data) {
      return;
    }
    await this.ipcPort.termWrite({ id: session.backendId, data });
  }

  resizeSession(id: string, cols: number, rows: number): void {
    const session = this.sessions.get(id);
    if (this.disposed || !session) {
      return;
    }
    const nextCols = Math.max(2, Math.floor(cols));
    const nextRows = Math.max(2, Math.floor(rows));
    if (session.cols === nextCols && session.rows === nextRows) {
      return;
    }
    session.cols = nextCols;
    session.rows = nextRows;

    if (session.backendId === null || !this.desktopRuntime) {
      this.commit();
      return;
    }

    session.pendingResize = { cols: nextCols, rows: nextRows };
    if (session.resizeTimer === null) {
      session.resizeTimer = setTimeout(() => {
        this.flushResize(id);
      }, this.resizeThrottleMs);
    }
    this.commit();
  }

  async setFlowPaused(id: string, paused: boolean): Promise<void> {
    const session = this.sessions.get(id);
    if (this.disposed || !session || session.paused === paused) {
      return;
    }
    session.paused = paused;
    this.commit();

    if (session.backendId !== null && this.desktopRuntime) {
      await this.ipcPort.termFlow({ id: session.backendId, paused });
    }
  }

  async refreshCwd(id: string): Promise<string | null> {
    const session = this.sessions.get(id);
    if (this.disposed || !session || session.backendId === null || !this.desktopRuntime) {
      return session?.cwd ?? null;
    }
    try {
      const cwd = await this.ipcPort.termCwd({ id: session.backendId });
      if (!this.disposed && cwd && this.sessions.has(id)) {
        session.cwd = cwd;
        this.commit();
      }
      return cwd;
    } catch {
      return session.cwd;
    }
  }

  setTermtaskStatus(id: string, input: TermtaskStatusInput | null): void {
    const session = this.sessions.get(id);
    if (this.disposed || !session) {
      return;
    }
    session.termtask = resolveTermtaskStatus(input);
    this.commit();
  }

  clearOutput(id: string): void {
    const session = this.sessions.get(id);
    if (this.disposed || !session) {
      return;
    }
    session.batchQueue.flush();
    session.buffer.clear();
    this.commit();
  }

  dispose(): void {
    if (this.disposed) {
      return;
    }
    this.disposed = true;
    for (const session of this.sessions.values()) {
      this.disposeSessionResources(session);
    }
    this.sessions.clear();
    this.sessionOrder.length = 0;
    this.activeSessionId = null;
    this.listeners.clear();
    this.disposables.dispose();
    this.snapshot = this.buildSnapshot();
  }

  private async attachAdoptedSession(adopted: AdoptedTerm): Promise<void> {
    const session = this.createInternalSession({
      label: adopted.label || `终端 ${adopted.id}`,
      cwd: adopted.cwd || "~",
      cols: adopted.cols || DEFAULT_COLS,
      rows: adopted.rows || DEFAULT_ROWS,
      backendId: adopted.id,
      revived: false,
      termtask: resolveTermtaskStatus({ running: true }),
    });

    const channel = this.ipcPort.createChannel<JsonValue>((raw) => {
      this.handleRawTermEvent(session.id, raw);
    });

    try {
      await this.ipcPort.termAttach({ id: adopted.id, onEvent: channel });
      void this.refreshCwd(session.id);
    } catch (err) {
      session.error = err instanceof Error ? err.message : String(err);
      session.termtask = resolveTermtaskStatus({
        status: "shell_exited",
        shellExited: true,
        reason: session.error,
      });
    }
  }

  private createInternalSession(init: {
    label: string;
    cwd: string;
    cols: number;
    rows: number;
    backendId: number | null;
    revived: boolean;
    termtask: TermtaskStatusView;
  }): InternalSession {
    this.seq += 1;
    const id = `term-${this.seq}`;
    const scope = new DisposableStore();
    const buffer = new BoundedAnsiBuffer({
      maxLines: this.maxBufferLines,
      maxBytes: this.maxBufferBytes,
    });

    const batchQueue = createAnsiBatchQueue({
      flushIntervalMs: this.batchFlushMs,
      onFlush: (combined) => {
        this.applyOutputChunk(id, combined);
      },
    });
    scope.add(batchQueue);

    const session: InternalSession = {
      id,
      backendId: init.backendId,
      label: init.label,
      cwd: init.cwd,
      cols: init.cols,
      rows: init.rows,
      paused: false,
      exited: false,
      revived: init.revived,
      sandboxMode: null,
      termtask: init.termtask,
      error: null,
      buffer,
      batchQueue,
      outputListeners: new Set(),
      scope,
      resizeTimer: null,
      pendingResize: null,
    };

    scope.add(
      toDisposable(() => {
        if (session.resizeTimer !== null) {
          clearTimeout(session.resizeTimer);
          session.resizeTimer = null;
        }
        session.pendingResize = null;
        session.outputListeners.clear();
      }),
    );

    this.disposables.add(scope);
    this.sessions.set(id, session);
    this.sessionOrder.push(id);
    if (this.activeSessionId === null) {
      this.activeSessionId = id;
    }

    return session;
  }

  private disposeSessionResources(session: InternalSession): void {
    session.scope.dispose();
  }

  private flushResize(id: string): void {
    const session = this.sessions.get(id);
    if (!session) {
      return;
    }
    session.resizeTimer = null;
    const target = session.pendingResize;
    session.pendingResize = null;
    if (!target || session.backendId === null || this.disposed || !this.desktopRuntime) {
      return;
    }
    void this.ipcPort
      .termResize({ id: session.backendId, cols: target.cols, rows: target.rows })
      .catch(() => {});
  }

  private handleRawTermEvent(sessionId: string, raw: JsonValue): void {
    if (this.disposed) {
      return;
    }
    const session = this.sessions.get(sessionId);
    if (!session) {
      return;
    }

    const ev = parseTermEvent(raw);
    if (!ev) {
      return;
    }

    if (ev.kind === "data") {
      session.batchQueue.enqueue(ev.data);
      return;
    }

    if (ev.kind === "sandbox") {
      session.sandboxMode = ev.sandbox;
      this.commit();
      return;
    }

    if (ev.kind === "exit") {
      session.batchQueue.flush();
      session.exited = true;
      session.backendId = null;

      const code = ev.code ?? null;
      const signal = ev.signal ?? null;
      const reason = ev.reason ?? null;
      const errorMsg = ev.error ?? null;

      if (reason === "read_error" || errorMsg !== null || (code === null && signal === null && reason !== "closed")) {
        session.termtask = resolveTermtaskStatus({
          status: "shell_exited",
          shellExited: true,
          exitCode: code,
          signal,
          reason: errorMsg ?? reason,
        });
      } else if (reason === "closed") {
        session.termtask = resolveTermtaskStatus({
          cancelled: true,
          exitCode: code,
          signal,
          reason,
        });
      } else if (code === 0 && signal === null) {
        session.termtask = resolveTermtaskStatus({
          completed: true,
          ok: true,
          exitCode: 0,
          reason,
        });
      } else {
        session.termtask = resolveTermtaskStatus({
          status: "failed",
          exitCode: code,
          signal,
          reason,
        });
      }

      const exitNotice = "\r\n\x1b[2m[process exited]\x1b[0m\r\n";
      session.buffer.append(exitNotice);
      for (const listener of session.outputListeners) {
        listener(exitNotice);
      }
      this.commit();
    }
  }

  private applyOutputChunk(sessionId: string, chunk: string): void {
    if (this.disposed || !chunk) {
      return;
    }
    const session = this.sessions.get(sessionId);
    if (!session) {
      return;
    }
    session.buffer.append(chunk);
    if (session.termtask.kind === "starting") {
      session.termtask = resolveTermtaskStatus({ running: true });
    }
    for (const listener of session.outputListeners) {
      listener(chunk);
    }
    this.commit();
  }

  private buildSnapshot(): TerminalStoreSnapshot {
    const sessions = this.sessionOrder
      .map((id) => this.sessions.get(id))
      .filter((s): s is InternalSession => s !== undefined)
      .map((s) =>
        Object.freeze<TerminalSessionSnapshot>({
          id: s.id,
          backendId: s.backendId,
          label: s.label,
          cwd: s.cwd,
          cols: s.cols,
          rows: s.rows,
          paused: s.paused,
          exited: s.exited,
          revived: s.revived,
          sandboxMode: s.sandboxMode,
          termtask: s.termtask,
          bufferStats: s.buffer.getStats(),
          previewText: buildPreviewTail(s.buffer, this.previewLines),
          error: s.error,
        }),
      );

    return Object.freeze({
      sessions: Object.freeze(sessions),
      activeSessionId: this.activeSessionId,
      defaultCwd: this.defaultCwd,
      shellCapabilities: this.shellCapabilities,
      foregroundIds: this.foregroundIds,
      desktopRuntime: this.desktopRuntime,
      bootstrapped: this.bootstrapped,
      adoptedCount: this.adoptedCount,
      reviveCount: this.reviveCount,
      reviveBannerVisible: this.reviveBannerVisible,
    });
  }

  private commit(): void {
    this.snapshot = this.buildSnapshot();
    for (const listener of this.listeners) {
      listener();
    }
  }
}

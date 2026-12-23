/**
 * 本地 HTTP/HTTPS 抓包代理（mitmproxy）状态机（纯 TS，脱离 React）。
 * - 依赖边界：仅依赖 `core/ipc` 与 `shared/disposable`；零跨 feature 导入；
 * - 严格零假数据：不伪造 mitmdump 安装状态、CA 证书路径或抓包流量；
 *   注：`openlumind_compat.rs` 中的 `capture_*` 为本地空壳存根（no capture runtime），
 *   本模块仅对接 `src-tauri/src/proxy.rs` 真实 6 条 `proxy_*` 命令并通过 `onFlow` Channel 接收实时流量。
 */

import {
  createIpcChannel,
  ipc,
  type IpcChannel,
  type JsonValue,
  type ProxyStatus,
} from "../../core/ipc";
import { DisposableStore, type Disposable } from "../../shared/disposable";

export type ProxyRunState = "idle" | "starting" | "running" | "stopping" | "error";

export interface ProxyFlowRecord {
  readonly id: string;
  readonly method: string;
  readonly scheme: string;
  readonly host: string;
  readonly path: string;
  readonly url: string;
  readonly reqHeaders: Readonly<Record<string, string>>;
  readonly reqBody: string;
  readonly status: number;
  readonly respHeaders: Readonly<Record<string, string>>;
  readonly ctype: string;
  readonly respBody: string;
  readonly size: number;
  readonly ms: number;
  readonly error: string;
  readonly receivedAt: number;
}

export interface ProxyStoreSnapshot {
  readonly desktopRuntime: boolean;
  readonly checking: boolean;
  /** `null` 表示尚未完成探测，避免把未知误显示为未安装。 */
  readonly available: boolean | null;
  readonly mitmdumpPath: string | null;
  readonly caPath: string | null;
  readonly runState: ProxyRunState;
  readonly listenHost: string;
  readonly configuredPort: number;
  readonly activePort: number | null;
  readonly systemProxyEnabled: boolean;
  readonly busySystemProxy: boolean;
  readonly flows: readonly ProxyFlowRecord[];
  readonly selectedFlowId: string | null;
  readonly lastError: string | null;
}

export interface ProxyIpcPort {
  available(): Promise<boolean>;
  status(): Promise<ProxyStatus>;
  start(args: { port: number; onFlow: IpcChannel<JsonValue> }): Promise<number>;
  stop(): Promise<void>;
  caPath(): Promise<string | null>;
  setSystemProxy(args: { enable: boolean; port: number; generation: number }): Promise<void>;
  createFlowChannel?(onFlow: (flow: JsonValue) => void): IpcChannel<JsonValue>;
}

export interface CreateProxyStoreOptions {
  readonly port?: ProxyIpcPort;
  readonly isDesktopRuntime?: boolean;
  readonly defaultPort?: number;
  readonly maxFlows?: number;
}

export interface ProxyStore extends Disposable {
  readonly subscribe: (listener: () => void) => () => void;
  readonly getSnapshot: () => ProxyStoreSnapshot;
  checkAvailable(): Promise<boolean>;
  fetchCaPath(): Promise<string | null>;
  refreshStatus(): Promise<void>;
  setConfiguredPort(port: number): boolean;
  startProxy(port?: number): Promise<boolean>;
  stopProxy(): Promise<boolean>;
  setSystemProxy(enable: boolean): Promise<boolean>;
  selectFlow(flowId: string | null): void;
  clearFlows(): void;
  clearError(): void;
}

export const DEFAULT_PROXY_LISTEN_HOST = "127.0.0.1";
export const DEFAULT_PROXY_PORT = 8080;
const DEFAULT_MAX_FLOWS = 300;
const DESKTOP_UNAVAILABLE_MSG = "当前为非桌面预览环境，未连接到 OpenLumind 本地抓包代理后端。";

export function detectProxyDesktopRuntime(scope: unknown = globalThis): boolean {
  if (!scope || typeof scope !== "object") {
    return false;
  }
  const candidate = scope as { __TAURI_INTERNALS__?: unknown; __TAURI__?: unknown };
  return Boolean(candidate.__TAURI_INTERNALS__ || candidate.__TAURI__);
}

export function validateProxyPort(port: number): number {
  if (!Number.isInteger(port) || port < 1 || port > 65535) {
    throw new Error("代理端口必须为 1–65535 之间的整数。");
  }
  return port;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function toStringRecord(value: unknown): Readonly<Record<string, string>> {
  if (!isRecord(value)) {
    return Object.freeze({});
  }
  const out: Record<string, string> = {};
  for (const [key, val] of Object.entries(value)) {
    out[key] = typeof val === "string" ? val : String(val ?? "");
  }
  return Object.freeze(out);
}

export function normalizeProxyFlow(raw: JsonValue, fallbackSeq: number): ProxyFlowRecord | null {
  if (!isRecord(raw)) {
    return null;
  }
  const id = typeof raw.id === "string" && raw.id.trim() ? raw.id.trim() : `flow-${fallbackSeq}`;
  const method = typeof raw.method === "string" ? raw.method : "";
  const scheme = typeof raw.scheme === "string" ? raw.scheme : "";
  const host = typeof raw.host === "string" ? raw.host : "";
  const path = typeof raw.path === "string" ? raw.path : "";
  const url =
    typeof raw.url === "string" && raw.url
      ? raw.url
      : scheme && host
        ? `${scheme}://${host}${path}`
        : path;

  return Object.freeze({
    id,
    method,
    scheme,
    host,
    path,
    url,
    reqHeaders: toStringRecord(raw.reqHeaders),
    reqBody: typeof raw.reqBody === "string" ? raw.reqBody : "",
    status: typeof raw.status === "number" && Number.isFinite(raw.status) ? raw.status : 0,
    respHeaders: toStringRecord(raw.respHeaders),
    ctype: typeof raw.ctype === "string" ? raw.ctype : "",
    respBody: typeof raw.respBody === "string" ? raw.respBody : "",
    size: typeof raw.size === "number" && Number.isFinite(raw.size) ? raw.size : 0,
    ms: typeof raw.ms === "number" && Number.isFinite(raw.ms) ? raw.ms : 0,
    error: typeof raw.error === "string" ? raw.error : "",
    receivedAt: Date.now(),
  });
}

function formatError(err: unknown): string {
  if (err instanceof Error && err.message) {
    return err.message;
  }
  if (typeof err === "string" && err.trim()) {
    return err;
  }
  return "本地代理操作失败";
}

function createDefaultProxyIpcPort(): ProxyIpcPort {
  return {
    available: () => ipc.proxy.available(),
    status: () => ipc.proxy.status(),
    start: (args) => ipc.proxy.start(args),
    stop: () => ipc.proxy.stop(),
    caPath: () => ipc.proxy.caPath(),
    setSystemProxy: (args) => ipc.proxy.setSystemProxy(args),
    createFlowChannel: (onFlow) => createIpcChannel<JsonValue>(onFlow),
  };
}

export function createProxyStore(options: CreateProxyStoreOptions = {}): ProxyStore {
  const port = options.port ?? createDefaultProxyIpcPort();
  const desktopRuntime =
    options.isDesktopRuntime !== undefined
      ? options.isDesktopRuntime
      : options.port !== undefined || detectProxyDesktopRuntime();
  const maxFlows = Math.max(20, options.maxFlows ?? DEFAULT_MAX_FLOWS);

  let configuredPort = DEFAULT_PROXY_PORT;
  if (options.defaultPort !== undefined) {
    configuredPort = validateProxyPort(options.defaultPort);
  }

  const disposables = new DisposableStore();
  const listeners = new Set<() => void>();

  let checking = false;
  let available: boolean | null = null;
  let mitmdumpPath: string | null = null;
  let caPath: string | null = null;
  let runState: ProxyRunState = "idle";
  let activePort: number | null = null;
  let activeGeneration: number | null = null;
  let systemProxyEnabled = false;
  let busySystemProxy = false;
  let flows: ProxyFlowRecord[] = [];
  let selectedFlowId: string | null = null;
  let lastError: string | null = null;
  let flowSeq = 1;
  let disposed = false;
  let operationEpoch = 0;
  let statusRequestToken = 0;
  let stateRevision = 0;
  let mutationTail: Promise<void> = Promise.resolve();

  function makeFlowChannel(onFlow: (flow: JsonValue) => void): IpcChannel<JsonValue> {
    return port.createFlowChannel
      ? port.createFlowChannel(onFlow)
      : createIpcChannel<JsonValue>(onFlow);
  }

  function buildSnapshot(): ProxyStoreSnapshot {
    return Object.freeze({
      desktopRuntime,
      checking,
      available,
      mitmdumpPath,
      caPath,
      runState,
      listenHost: DEFAULT_PROXY_LISTEN_HOST,
      configuredPort,
      activePort,
      systemProxyEnabled,
      busySystemProxy,
      flows: Object.freeze([...flows]),
      selectedFlowId,
      lastError,
    });
  }

  let snapshot: ProxyStoreSnapshot = buildSnapshot();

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

  function enqueueMutation<T>(task: () => Promise<T>): Promise<T> {
    const run = mutationTail.then(
      () => task(),
      () => task(),
    );
    mutationTail = run.then(
      () => undefined,
      () => undefined,
    );
    return run;
  }

  function beginOperation(): number {
    operationEpoch += 1;
    statusRequestToken += 1;
    stateRevision += 1;
    checking = false;
    return operationEpoch;
  }

  function finishOperation(startedEpoch: number): void {
    if (startedEpoch !== operationEpoch) {
      return;
    }
    // A refresh launched after an operation began shares its operation epoch.
    // Advancing both counters at completion invalidates that late response.
    operationEpoch += 1;
    statusRequestToken += 1;
    stateRevision += 1;
    checking = false;
  }

  type BackendReconcileResult =
    | { readonly kind: "applied"; readonly running: boolean }
    | { readonly kind: "failed"; readonly error: string }
    | { readonly kind: "stale" };

  function applyBackendStatus(status: ProxyStatus): void {
    mitmdumpPath =
      typeof status.mitmdump === "string" && status.mitmdump.trim()
        ? status.mitmdump
        : null;
    if (typeof status.caPath === "string" && status.caPath.trim()) {
      caPath = status.caPath;
    }
    if (typeof status.systemProxyEnabled === "boolean") {
      systemProxyEnabled = status.systemProxyEnabled;
    }
    if (status.running) {
      runState = "running";
      activePort = status.port > 0 ? status.port : configuredPort;
      activeGeneration =
        typeof status.generation === "number" &&
        Number.isSafeInteger(status.generation) &&
        status.generation > 0
          ? status.generation
          : null;
    } else {
      runState = "idle";
      activePort = null;
      activeGeneration = null;
    }
  }

  async function reconcileBackendStateAfterFailure(
    failedOperationEpoch: number,
    fallbackPending: boolean,
  ): Promise<BackendReconcileResult> {
    if (failedOperationEpoch !== operationEpoch) {
      return { kind: "stale" };
    }
    const requestToken = ++statusRequestToken;
    try {
      const status = await port.status();
      if (
        disposed ||
        failedOperationEpoch !== operationEpoch ||
        requestToken !== statusRequestToken
      ) {
        return { kind: "stale" };
      }
      applyBackendStatus(status);
      if (typeof status.systemProxyEnabled !== "boolean" && fallbackPending) {
        systemProxyEnabled = true;
      }
      return { kind: "applied", running: status.running };
    } catch (err) {
      if (
        disposed ||
        failedOperationEpoch !== operationEpoch ||
        requestToken !== statusRequestToken
      ) {
        return { kind: "stale" };
      }
      if (fallbackPending) {
        systemProxyEnabled = true;
      }
      return { kind: "failed", error: formatError(err) };
    }
  }

  function appendFlow(raw: JsonValue): void {
    if (disposed) {
      return;
    }
    const normalized = normalizeProxyFlow(raw, flowSeq++);
    if (!normalized) {
      return;
    }
    flows = [normalized, ...flows];
    if (flows.length > maxFlows) {
      flows = flows.slice(0, maxFlows);
    }
    if (selectedFlowId && !flows.some((item) => item.id === selectedFlowId)) {
      selectedFlowId = null;
    }
    emit();
  }

  const store: ProxyStore = {
    subscribe(listener: () => void): () => void {
      if (disposed) {
        return () => {};
      }
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },

    getSnapshot(): ProxyStoreSnapshot {
      return snapshot;
    },

    async checkAvailable(): Promise<boolean> {
      if (disposed || !ensureDesktopRuntime()) {
        return false;
      }
      try {
        const result = Boolean(await port.available());
        if (!disposed) {
          available = result;
          emit();
        }
        return result;
      } catch (err) {
        if (!disposed) {
          available = false;
          lastError = formatError(err);
          emit();
        }
        return false;
      }
    },

    async fetchCaPath(): Promise<string | null> {
      if (disposed || !ensureDesktopRuntime()) {
        return null;
      }
      try {
        const result = await port.caPath();
        if (!disposed) {
          caPath = typeof result === "string" && result.trim() ? result : null;
          emit();
        }
        return caPath;
      } catch (err) {
        if (!disposed) {
          lastError = formatError(err);
          emit();
        }
        return null;
      }
    },

    async refreshStatus(): Promise<void> {
      if (disposed || !ensureDesktopRuntime()) {
        return;
      }
      if (
        busySystemProxy ||
        runState === "starting" ||
        runState === "stopping"
      ) {
        return;
      }
      const requestToken = ++statusRequestToken;
      const startedAtEpoch = operationEpoch;
      const startedAtRevision = stateRevision;
      checking = true;
      emit();

      const [availRes, caRes, statusRes] = await Promise.allSettled([
        port.available(),
        port.caPath(),
        port.status(),
      ]);

      if (
        disposed ||
        requestToken !== statusRequestToken ||
        startedAtEpoch !== operationEpoch ||
        startedAtRevision !== stateRevision
      ) {
        return;
      }

      const errors: string[] = [];

      if (availRes.status === "fulfilled") {
        available = Boolean(availRes.value);
      } else {
        errors.push(formatError(availRes.reason));
      }

      if (caRes.status === "fulfilled") {
        caPath = typeof caRes.value === "string" && caRes.value.trim() ? caRes.value : null;
      } else {
        errors.push(formatError(caRes.reason));
      }

      if (statusRes.status === "fulfilled") {
        applyBackendStatus(statusRes.value);
      } else {
        errors.push(formatError(statusRes.reason));
      }

      lastError = errors.length > 0 ? errors.join("；") : null;
      checking = false;
      emit();
    },

    setConfiguredPort(nextPort: number): boolean {
      if (disposed) {
        return false;
      }
      try {
        configuredPort = validateProxyPort(nextPort);
        lastError = null;
        emit();
        return true;
      } catch (err) {
        lastError = formatError(err);
        emit();
        return false;
      }
    },

    async startProxy(portOverride?: number): Promise<boolean> {
      return enqueueMutation(async () => {
        if (disposed || !ensureDesktopRuntime()) {
          return false;
        }
        if (runState === "starting" || runState === "running" || runState === "stopping") {
          lastError =
            runState === "stopping" ? "抓包代理正在停止，请稍候" : "抓包代理已在运行";
          emit();
          return false;
        }
        if (systemProxyEnabled) {
          lastError = "系统代理仍处于开启或待恢复状态，请先关闭系统代理后再启动抓包。";
          emit();
          return false;
        }

        let targetPort: number;
        try {
          targetPort = validateProxyPort(portOverride ?? configuredPort);
        } catch (err) {
          lastError = formatError(err);
          emit();
          return false;
        }

        configuredPort = targetPort;
        const startEpoch = beginOperation();
        runState = "starting";
        activeGeneration = null;
        lastError = null;
        emit();

        const onFlow = makeFlowChannel(appendFlow);
        let started = false;

        try {
          const generation = await port.start({ port: targetPort, onFlow });
          if (!disposed && startEpoch === operationEpoch) {
            if (
              typeof generation !== "number" ||
              !Number.isSafeInteger(generation) ||
              generation <= 0
            ) {
              throw new Error("抓包代理后端未返回有效运行代次");
            }
            runState = "running";
            activePort = targetPort;
            activeGeneration = generation;
            available = true;
            lastError = null;
            started = true;
          }
        } catch (err) {
          if (!disposed && startEpoch === operationEpoch) {
            const errorText = formatError(err);
            const pendingRestore =
              /(回滚失败|待恢复状态|恢复.*失败|restore failed)/i.test(errorText);
            const reconciled = await reconcileBackendStateAfterFailure(
              startEpoch,
              pendingRestore,
            );
            if (
              !disposed &&
              startEpoch === operationEpoch &&
              reconciled.kind !== "stale"
            ) {
              lastError = errorText;
              if (reconciled.kind === "failed") {
                runState = "error";
                activePort = null;
                activeGeneration = null;
                lastError =
                  `${errorText}；回读后端代理状态失败（${reconciled.error}），` +
                  "当前状态未知，请先刷新状态后再操作。";
              } else if (!reconciled.running && !systemProxyEnabled) {
                runState = "error";
                activePort = null;
                activeGeneration = null;
              }
            }
          }
        } finally {
          if (!disposed) {
            finishOperation(startEpoch);
            emit();
          }
        }
        return started;
      });
    },

    async stopProxy(): Promise<boolean> {
      return enqueueMutation(async () => {
        if (disposed || !ensureDesktopRuntime()) {
          return false;
        }
        const stopEpoch = beginOperation();
        runState = "stopping";
        lastError = null;
        emit();
        let stopped = false;

        try {
          await port.stop();
          if (!disposed && stopEpoch === operationEpoch) {
            runState = "idle";
            activePort = null;
            activeGeneration = null;
            // Rust 的 proxy_stop 已负责恢复并清掉原系统代理备份；这里只同步状态，
            // 绝不再调用一次 setSystemProxy(false)，否则会把刚恢复的用户原代理误关掉。
            systemProxyEnabled = false;
            lastError = null;
            stopped = true;
          }
        } catch (err) {
          if (!disposed && stopEpoch === operationEpoch) {
            const errorText = formatError(err);
            const pendingRestore =
              systemProxyEnabled ||
              /(回滚失败|待恢复状态|恢复.*失败|restore failed)/i.test(errorText);
            const reconciled = await reconcileBackendStateAfterFailure(
              stopEpoch,
              pendingRestore,
            );
            if (
              !disposed &&
              stopEpoch === operationEpoch &&
              reconciled.kind !== "stale"
            ) {
              if (reconciled.kind === "failed") {
                runState = "error";
                activePort = null;
                activeGeneration = null;
                lastError =
                  `${errorText}；回读后端代理状态失败（${reconciled.error}），` +
                  "当前状态未知，请先刷新状态后再操作。";
              } else {
                // reconcileBackendStateAfterFailure 已按后端回读结果设置 running/idle。
                // 后端仍运行时必须保留 running，让界面继续提供“停止代理”入口。
                lastError = errorText;
              }
            }
          }
        } finally {
          if (!disposed) {
            finishOperation(stopEpoch);
            emit();
          }
        }
        return stopped;
      });
    },

    async setSystemProxy(enable: boolean): Promise<boolean> {
      return enqueueMutation(async () => {
        if (disposed || !ensureDesktopRuntime()) {
          return false;
        }
        if (
          enable &&
          (runState !== "running" || activePort === null || activeGeneration === null)
        ) {
          lastError =
            runState === "running"
              ? "抓包代理运行代次尚未就绪，请刷新状态后重试。"
              : "请先启动抓包代理，再开启系统代理联动。";
          emit();
          return false;
        }
        let targetPort: number;
        try {
          targetPort = validateProxyPort(activePort ?? configuredPort);
        } catch (err) {
          lastError = formatError(err);
          emit();
          return false;
        }

        const currentEpoch = beginOperation();
        busySystemProxy = true;
        lastError = null;
        emit();
        let updated = false;

        try {
          await port.setSystemProxy({
            enable,
            port: targetPort,
            generation: enable ? activeGeneration! : 0,
          });
          if (!disposed && currentEpoch === operationEpoch) {
            systemProxyEnabled = enable;
            lastError = null;
            updated = true;
          }
        } catch (err) {
          if (!disposed) {
            const errorText = formatError(err);
            await reconcileBackendStateAfterFailure(
              currentEpoch,
              enable && /(回滚失败|待恢复状态)/.test(errorText),
            );
            if (!disposed && currentEpoch === operationEpoch) {
              lastError = errorText;
            }
          }
        } finally {
          if (!disposed) {
            busySystemProxy = false;
            finishOperation(currentEpoch);
            emit();
          }
        }
        return updated;
      });
    },

    selectFlow(flowId: string | null): void {
      if (disposed) {
        return;
      }
      selectedFlowId = flowId && flows.some((item) => item.id === flowId) ? flowId : null;
      emit();
    },

    clearFlows(): void {
      if (disposed) {
        return;
      }
      flows = [];
      selectedFlowId = null;
      emit();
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
      flows = [];
    },
  };

  return store;
}

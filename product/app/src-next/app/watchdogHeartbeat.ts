/**
 * Next 主界面的 UI 主线程心跳（`watchdog_beat`）宿主装配。
 *
 * 缺口（审核报告⑦第 1 步）：
 * Rust `watchdog.rs` 的 `spawn_watchdog()` 每 `CHECK_INTERVAL_MS`（2s）检查一次
 * `LAST_BEAT_MS`，超过 `STALL_THRESHOLD_MS`（8s）就写 `HOST MAIN THREAD STALLED`；
 * 但 Next 前端此前只有 SDK 声明与命令注册，没有任何业务调用点，`LAST_BEAT_MS`
 * 永远是 0（`stall_tick` 对 0 保持沉默），主线程卡死永远不会留下痕迹。
 *
 * 边界（只补 UI 主线程心跳，不碰原生熔断/采集）：
 * - WebView 终止已由 Rust `on_web_content_process_terminate` → `handle_webview_terminated`
 *   按 webview 记录并做 60s / 3 次崩溃风暴熔断；这里绝不调用
 *   `watchdog_webcontent_terminated`，不重复记录终止。
 * - 进程真实内存已由 `spawn_watchdog()` 每 ~5 分钟用 `getrusage` 采样并写 `footprint`；
 *   这里绝不调用 `watchdog_footprint`，不编造内存数。
 * - 心跳必须由 UI 主线程自己的定时器发出（页面主线程卡住时定时器停摆，Rust 才能看到）；
 *   不用 Web Worker / 后台线程代发，也不改 Rust 阈值。
 *
 * 节奏与生命周期：
 * - 只在受支持的 Tauri 桌面 WebView 中挂载；浏览器预览 / 非 Tauri 环境直接 no-op，
 *   不建定时器、不监听事件、不发 IPC。
 * - 首次挂载立即发一拍建立基线；之后每 `WATCHDOG_BEAT_INTERVAL_MS`（与 Rust 检查间隔
 *   同为 2s）发一拍。8s 阈值内正常有 4 拍，单拍定时抖动不会误报。
 * - 上一拍 IPC 未返回时跳过本拍（避免异步积压与重复请求覆盖）；失败通过 `onError`
 *   或 `console.warn` 报告后下一拍继续重试，绝不抛错阻塞 App 主流程。
 * - 隐藏不是主线程卡死：页面隐藏时继续按周期发心跳；恢复可见、`pageshow`、窗口重新
 *   获得焦点时立即补一拍，让 Rust 的墙上时钟尽快复位。系统休眠 / 平台挂起仍沿用 Rust
 *   现有墙上时钟语义（可能记一次 stall），本模块不声称解决平台挂起。
 * - 同窗口重复挂载用引用计数合并为单一定时器；每个窗口有独立 JS realm，各挂各的
 *   （Rust 侧 `LAST_BEAT_MS` 是进程级共享，任一存活窗口的拍都有效）。
 * - `dispose()` 幂等：清定时器、移除监听；在途 Promise 只在未卸载时上报错误，卸载后
 *   不再触发任何回调或重排定时器。
 */

import { createIpcClient, isTauriRuntime, type IpcTransport } from "../core/ipc";
import { toDisposable, type Disposable } from "../shared/disposable";

/** 与 Rust `watchdog.rs::CHECK_INTERVAL_MS` 对齐的 UI 心跳间隔。 */
export const WATCHDOG_BEAT_INTERVAL_MS = 2_000;
/** 与 Rust `watchdog.rs::STALL_THRESHOLD_MS` 对齐的主线程卡顿判定阈值。 */
export const WATCHDOG_STALL_THRESHOLD_MS = 8_000;

type TimerHandle = ReturnType<typeof setInterval>;

export interface WatchdogEventSource {
  addEventListener?(type: string, listener: () => void): void;
  removeEventListener?(type: string, listener: () => void): void;
}

export interface WatchdogDocumentLike extends WatchdogEventSource {
  readonly visibilityState?: string;
}

export interface WatchdogTimerApi {
  setInterval(handler: () => void, ms: number): TimerHandle;
  clearInterval(handle: TimerHandle): void;
}

export interface WatchdogHeartbeatOptions {
  /** 可注入 IPC 传输层，便于隔离测试记录 `watchdog_beat` 调用；缺省走真实 Tauri IPC。 */
  transport?: IpcTransport;
  /** 运行时探测作用域，缺省 `globalThis`；测试可传模拟宿主对象。 */
  scope?: unknown;
  /** 事件源，缺省取作用域上的 `document`；显式传 `null` 关闭。 */
  document?: WatchdogDocumentLike | null;
  /** 事件源，缺省取作用域上的 `window`；显式传 `null` 关闭。 */
  window?: WatchdogEventSource | null;
  /** 诊断错误上报回调；缺省 `console.warn`，回调自身异常也不会影响心跳。 */
  onError?: (error: unknown) => void;
  /** 定时器实现，缺省 `globalThis.setInterval/clearInterval`；测试可注入隔离假时钟。 */
  timers?: WatchdogTimerApi;
}

function resolveDocument(scope: unknown): WatchdogDocumentLike | null {
  const candidate = (scope as { document?: WatchdogDocumentLike | null } | null | undefined)
    ?.document;
  return candidate && typeof candidate.addEventListener === "function" ? candidate : null;
}

function resolveWindow(scope: unknown): WatchdogEventSource | null {
  const scopeRecord = scope as { window?: WatchdogEventSource | null } | null | undefined;
  const candidate = scopeRecord?.window ?? (scope as WatchdogEventSource | null | undefined);
  return candidate && typeof candidate.addEventListener === "function" ? candidate : null;
}

function defaultTimers(): WatchdogTimerApi {
  return {
    setInterval: (handler, ms) => globalThis.setInterval(handler, ms),
    clearInterval: (handle) => globalThis.clearInterval(handle),
  };
}

function createErrorReporter(onError?: (error: unknown) => void): (error: unknown) => void {
  return (error: unknown): void => {
    try {
      if (onError) {
        onError(error);
        return;
      }
      if (typeof console !== "undefined" && typeof console.warn === "function") {
        console.warn("[src-next] watchdog heartbeat failed:", error);
      }
    } catch {
      // 诊断上报本身失败不能反过来打断心跳或主流程。
    }
  };
}

/**
 * 创建一个独立的心跳控制器（每个窗口 / 独立 JS realm 一个）。
 * 主界面应通过 `mountWatchdogHeartbeat()` 挂载，以获得同窗口去重。
 */
export function createWatchdogHeartbeat(options: WatchdogHeartbeatOptions = {}): Disposable {
  const scope = options.scope ?? globalThis;
  if (!isTauriRuntime(scope)) {
    return toDisposable(() => {});
  }

  const doc = options.document !== undefined ? options.document : resolveDocument(scope);
  const win = options.window !== undefined ? options.window : resolveWindow(scope);
  const timers = options.timers ?? defaultTimers();
  const reportError = createErrorReporter(options.onError);

  let disposed = false;
  let inFlight = false;
  let timer: TimerHandle | null = null;
  let client: ReturnType<typeof createIpcClient> | null = null;

  const sendBeat = (): void => {
    if (disposed || inFlight) {
      return;
    }
    inFlight = true;
    let pending: Promise<unknown>;
    try {
      client ??= createIpcClient(options.transport);
      pending = Promise.resolve(client.watchdog.beat());
    } catch (error) {
      inFlight = false;
      reportError(error);
      return;
    }
    pending.then(
      () => {
        inFlight = false;
      },
      (error) => {
        inFlight = false;
        if (!disposed) {
          reportError(error);
        }
      },
    );
  };

  const canRecover = (): boolean =>
    !disposed && (doc?.visibilityState === undefined || doc.visibilityState === "visible");

  const onVisibilityChange = (): void => {
    if (canRecover()) {
      sendBeat();
    }
  };
  const onWindowRecover = (): void => {
    if (canRecover()) {
      sendBeat();
    }
  };

  const dispose = (): void => {
    if (disposed) {
      return;
    }
    disposed = true;
    if (timer !== null) {
      const pendingTimer = timer;
      timer = null;
      try {
        timers.clearInterval(pendingTimer);
      } catch (error) {
        reportError(error);
      }
    }
    try {
      doc?.removeEventListener?.("visibilitychange", onVisibilityChange);
    } catch {
      // 清理监听失败不阻断卸载。
    }
    try {
      win?.removeEventListener?.("pageshow", onWindowRecover);
      win?.removeEventListener?.("focus", onWindowRecover);
    } catch {
      // 清理监听失败不阻断卸载。
    }
  };

  try {
    doc?.addEventListener?.("visibilitychange", onVisibilityChange);
    win?.addEventListener?.("pageshow", onWindowRecover);
    win?.addEventListener?.("focus", onWindowRecover);
    timer = timers.setInterval(sendBeat, WATCHDOG_BEAT_INTERVAL_MS);
  } catch (error) {
    reportError(error);
    dispose();
  }

  if (!disposed) {
    // 立即建立基线，避免启动后第一拍要等满一个周期。
    sendBeat();
  }

  return toDisposable(dispose);
}

interface ActiveMount {
  controller: Disposable;
  refs: number;
}

// 以运行时作用域（真实宿主里即该窗口的 globalThis）为键去重：同窗口重复挂载共享
// 一个定时器；不同窗口 / 不同作用域互不干扰。
const activeMounts = new WeakMap<object, ActiveMount>();

/**
 * 在当前窗口（运行时作用域）挂载唯一的 UI 主线程心跳；非 Tauri 宿主或重复挂载都安全。
 * 同作用域重复挂载共享同一个定时器（引用计数），所有句柄释放后才停止心跳。
 */
export function mountWatchdogHeartbeat(options: WatchdogHeartbeatOptions = {}): Disposable {
  const scope = options.scope ?? globalThis;
  if (!isTauriRuntime(scope)) {
    return toDisposable(() => {});
  }
  if (typeof scope !== "object" && typeof scope !== "function") {
    return toDisposable(() => {});
  }
  const key = scope as object;

  const existing = activeMounts.get(key);
  if (existing) {
    existing.refs += 1;
    let released = false;
    return toDisposable(() => {
      if (released) {
        return;
      }
      released = true;
      existing.refs -= 1;
      if (existing.refs <= 0) {
        if (activeMounts.get(key) === existing) {
          activeMounts.delete(key);
        }
        existing.controller.dispose();
      }
    });
  }

  const controller = createWatchdogHeartbeat(options);
  const mount: ActiveMount = { controller, refs: 1 };
  activeMounts.set(key, mount);
  let released = false;
  return toDisposable(() => {
    if (released) {
      return;
    }
    released = true;
    mount.refs -= 1;
    if (mount.refs <= 0) {
      if (activeMounts.get(key) === mount) {
        activeMounts.delete(key);
      }
      mount.controller.dispose();
    }
  });
}

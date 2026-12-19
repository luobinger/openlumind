/**
 * Desktop application updater state machine (React-free, fully dependency-injected).
 * States: `idle` | `checking` | `available` | `up-to-date` | `downloading` | `ready` | `error` | `disabled`.
 *
 * Honesty contract:
 * - Reads `plugins.updater.endpoints` from `src-tauri/tauri.conf.json`.
 * - When no endpoints are configured (or outside Tauri desktop runtime), transitions
 *   to `disabled` with a clear explanation instead of faking "up-to-date" or mock updates.
 */

import tauriConfig from "../../../src-tauri/tauri.conf.json";
import {
  checkAppUpdate,
  isTauriRuntime,
  relaunchApp,
  type AppUpdateCheckOptions,
  type AppUpdateDownloadEvent,
  type AppUpdateHandle,
} from "../ipc";

export type UpdaterStatus =
  | "idle"
  | "checking"
  | "available"
  | "up-to-date"
  | "downloading"
  | "ready"
  | "error"
  | "disabled";

export interface UpdaterUpdateInfo {
  readonly currentVersion: string;
  readonly version: string;
  readonly date?: string;
  readonly body?: string;
}

export interface UpdaterProgress {
  readonly downloadedBytes: number;
  readonly totalBytes: number | null;
  readonly percent: number | null;
}

export interface UpdaterState {
  readonly status: UpdaterStatus;
  readonly currentVersion: string;
  readonly endpoints: readonly string[];
  readonly availableUpdate: UpdaterUpdateInfo | null;
  readonly progress: UpdaterProgress | null;
  readonly message: string | null;
  readonly error: string | null;
  readonly checkedAt: number | null;
}

export interface DesktopUpdaterOptions {
  readonly currentVersion?: string;
  readonly endpoints?: readonly string[];
  readonly getEndpoints?: () => readonly string[];
  readonly isNativeAvailable?: () => boolean;
  readonly checkUpdate?: (
    options?: AppUpdateCheckOptions
  ) => Promise<AppUpdateHandle | null>;
  readonly relaunch?: () => Promise<boolean>;
  readonly now?: () => number;
}

export interface DesktopUpdater {
  getState(): UpdaterState;
  subscribe(listener: (state: UpdaterState) => void): () => void;
  checkForUpdates(options?: AppUpdateCheckOptions): Promise<UpdaterState>;
  downloadAndInstall(): Promise<UpdaterState>;
  relaunch(): Promise<boolean>;
  reset(): Promise<UpdaterState>;
  dispose(): void;
}

function normalizeEndpoints(raw: unknown): readonly string[] {
  if (!Array.isArray(raw)) {
    return [];
  }
  return raw
    .filter((item): item is string => typeof item === "string")
    .map((item) => item.trim())
    .filter((item) => item.length > 0);
}

export const DEFAULT_APP_VERSION: string =
  typeof tauriConfig.version === "string" ? tauriConfig.version : "0.0.0";

export const DEFAULT_UPDATER_ENDPOINTS: readonly string[] = normalizeEndpoints(
  (tauriConfig as { plugins?: { updater?: { endpoints?: unknown } } }).plugins
    ?.updater?.endpoints
);

export const UPDATER_DISABLED_NO_ENDPOINT_MESSAGE =
  "未配置更新服务器端点（tauri.conf.json plugins.updater.endpoints 为空），自动检查更新已禁用。";

export const UPDATER_DISABLED_NON_DESKTOP_MESSAGE =
  "当前运行环境不支持桌面端自动更新检查。";

function formatErrorMessage(error: unknown): string {
  if (error instanceof Error && error.message.trim().length > 0) {
    return error.message;
  }
  if (typeof error === "string" && error.trim().length > 0) {
    return error;
  }
  return "检查更新失败，请稍后重试。";
}

function toUpdateInfo(handle: AppUpdateHandle): UpdaterUpdateInfo {
  return {
    currentVersion: handle.currentVersion,
    version: handle.version,
    date: handle.date,
    body: handle.body,
  };
}

export function createDesktopUpdater(
  options: DesktopUpdaterOptions = {}
): DesktopUpdater {
  const currentVersion = options.currentVersion ?? DEFAULT_APP_VERSION;
  const resolveEndpoints = (): readonly string[] => {
    if (options.getEndpoints) {
      return normalizeEndpoints(options.getEndpoints());
    }
    if (options.endpoints !== undefined) {
      return normalizeEndpoints(options.endpoints);
    }
    return DEFAULT_UPDATER_ENDPOINTS;
  };
  const isNativeAvailable = options.isNativeAvailable ?? (() => isTauriRuntime());
  const checkUpdate = options.checkUpdate ?? checkAppUpdate;
  const relaunch = options.relaunch ?? relaunchApp;
  const now = options.now ?? (() => Date.now());

  const listeners = new Set<(state: UpdaterState) => void>();
  let disposed = false;
  let generation = 0;
  let activeHandle: AppUpdateHandle | null = null;
  let state: UpdaterState = {
    status: "idle",
    currentVersion,
    endpoints: resolveEndpoints(),
    availableUpdate: null,
    progress: null,
    message: null,
    error: null,
    checkedAt: null,
  };

  function setState(next: UpdaterState): UpdaterState {
    if (disposed) return state;
    state = next;
    for (const listener of listeners) {
      listener(state);
    }
    return state;
  }

  async function releaseActiveHandle(): Promise<void> {
    if (!activeHandle) {
      return;
    }
    const handle = activeHandle;
    activeHandle = null;
    try {
      await handle.close();
    } catch {
      // Ignore resource cleanup errors
    }
  }

  async function checkForUpdates(
    checkOptions?: AppUpdateCheckOptions
  ): Promise<UpdaterState> {
    if (disposed || state.status === "checking" || state.status === "downloading") return state;
    const request = ++generation;
    const endpoints = resolveEndpoints();
    const checkedAt = now();

    if (endpoints.length === 0) {
      await releaseActiveHandle();
      return setState({
        status: "disabled",
        currentVersion,
        endpoints,
        availableUpdate: null,
        progress: null,
        message: UPDATER_DISABLED_NO_ENDPOINT_MESSAGE,
        error: null,
        checkedAt,
      });
    }

    if (!isNativeAvailable()) {
      await releaseActiveHandle();
      return setState({
        status: "disabled",
        currentVersion,
        endpoints,
        availableUpdate: null,
        progress: null,
        message: UPDATER_DISABLED_NON_DESKTOP_MESSAGE,
        error: null,
        checkedAt,
      });
    }

    setState({
      status: "checking",
      currentVersion,
      endpoints,
      availableUpdate: null,
      progress: null,
      message: "正在检查更新…",
      error: null,
      checkedAt,
    });

    try {
      await releaseActiveHandle();
      if (request !== generation) return state;
      const handle = await checkUpdate(checkOptions);
      if (request !== generation) {
        await handle?.close();
        return state;
      }
      if (!handle) {
        return setState({
          status: "up-to-date",
          currentVersion,
          endpoints,
          availableUpdate: null,
          progress: null,
          message: `当前已是最新版本（${currentVersion}）。`,
          error: null,
          checkedAt: now(),
        });
      }

      activeHandle = handle;
      return setState({
        status: "available",
        currentVersion: handle.currentVersion || currentVersion,
        endpoints,
        availableUpdate: toUpdateInfo(handle),
        progress: null,
        message: `发现新版本 ${handle.version}。`,
        error: null,
        checkedAt: now(),
      });
    } catch (error) {
      if (request !== generation) return state;
      return setState({
        status: "error",
        currentVersion,
        endpoints,
        availableUpdate: null,
        progress: null,
        message: null,
        error: formatErrorMessage(error),
        checkedAt: now(),
      });
    }
  }

  async function downloadAndInstall(): Promise<UpdaterState> {
    if (disposed || state.status !== "available" || !activeHandle) {
      return state;
    }
    const handle = activeHandle;
    const info = toUpdateInfo(handle);
    let totalBytes: number | null = null;
    let downloadedBytes = 0;

    setState({
      status: "downloading",
      currentVersion: state.currentVersion,
      endpoints: state.endpoints,
      availableUpdate: info,
      progress: { downloadedBytes: 0, totalBytes: null, percent: null },
      message: `正在下载 ${info.version}…`,
      error: null,
      checkedAt: state.checkedAt,
    });

    const onProgress = (event: AppUpdateDownloadEvent): void => {
      if (event.event === "Started") {
        totalBytes =
          typeof event.data.contentLength === "number" && event.data.contentLength > 0
            ? event.data.contentLength
            : null;
      } else if (event.event === "Progress") {
        downloadedBytes += event.data.chunkLength;
      } else if (event.event === "Finished" && totalBytes !== null) {
        downloadedBytes = totalBytes;
      }
      const percent =
        totalBytes !== null && totalBytes > 0
          ? Math.min(100, Math.round((downloadedBytes / totalBytes) * 100))
          : null;

      setState({
        status: "downloading",
        currentVersion: state.currentVersion,
        endpoints: state.endpoints,
        availableUpdate: info,
        progress: { downloadedBytes, totalBytes, percent },
        message:
          percent !== null
            ? `正在下载 ${info.version}（${percent}%）…`
            : `正在下载 ${info.version}…`,
        error: null,
        checkedAt: state.checkedAt,
      });
    };

    try {
      await handle.downloadAndInstall(onProgress);
      await releaseActiveHandle();
      return setState({
        status: "ready",
        currentVersion: state.currentVersion,
        endpoints: state.endpoints,
        availableUpdate: info,
        progress: {
          downloadedBytes: totalBytes ?? downloadedBytes,
          totalBytes,
          percent: 100,
        },
        message: `版本 ${info.version} 已安装完成，重启应用后生效。`,
        error: null,
        checkedAt: state.checkedAt,
      });
    } catch (error) {
      return setState({
        status: "error",
        currentVersion: state.currentVersion,
        endpoints: state.endpoints,
        availableUpdate: info,
        progress: state.progress,
        message: null,
        error: formatErrorMessage(error),
        checkedAt: state.checkedAt,
      });
    }
  }

  async function reset(): Promise<UpdaterState> {
    generation++;
    await releaseActiveHandle();
    return setState({
      status: "idle",
      currentVersion,
      endpoints: resolveEndpoints(),
      availableUpdate: null,
      progress: null,
      message: null,
      error: null,
      checkedAt: null,
    });
  }

  return {
    getState: () => state,
    subscribe(listener: (next: UpdaterState) => void): () => void {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
    checkForUpdates,
    downloadAndInstall,
    relaunch,
    reset,
    dispose() {
      disposed = true;
      generation++;
      listeners.clear();
      void releaseActiveHandle();
    },
  };
}

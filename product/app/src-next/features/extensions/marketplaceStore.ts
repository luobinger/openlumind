/**
 * 在线扩展市场状态存储（纯 TS，脱离 React）。
 * 兼容 `useSyncExternalStore`，通过 `MarketplaceIpcPort` 依赖注入对接 `core/ipc`：
 * - `marketplace_list`：拉取市场目录（Rust `marketplace.rs` 硬编码 HTTPS 注册表源，300s 内存缓存）；
 * - `marketplace_search`：按关键词检索市场目录；
 * - `marketplace_install`：下载并校验 `.zip`（HTTPS + `net_guard` 公网校验 + ID 一致性校验 + 64MB 上限）后安装；
 * - 注：Rust `marketplace.rs` **未注册** `marketplace_uninstall` 命令，也无自定义源地址或签名参数；
 *   卸载默认复用已注册的 `extensions.ext_uninstall({ id })`。
 * 依赖边界：仅依赖 `core/ipc` 与 `shared/disposable`；禁止依赖 React 或其他 `features/*`。
 */

import { ipc } from "../../core/ipc";
import type { MarketplaceEntry } from "../../core/ipc";
import { DisposableStore, type Disposable } from "../../shared/disposable";

export type MarketplaceInstallStatus = "idle" | "installing" | "installed" | "error";

export interface MarketplaceInstallFeedback {
  readonly status: MarketplaceInstallStatus;
  readonly message: string | null;
}

export interface MarketplaceStoreState {
  readonly entries: readonly MarketplaceEntry[];
  readonly query: string;
  readonly selectedTag: string | null;
  readonly loading: boolean;
  readonly searching: boolean;
  readonly busyId: string | null;
  readonly installStates: Readonly<Record<string, MarketplaceInstallFeedback>>;
  readonly error: string | null;
  readonly notice: string | null;
  readonly lastLoadedAt: number | null;
  readonly offline: boolean;
  /** 最近一次列表是否来自远程 `marketplace_search` 返回。 */
  readonly usingRemoteSearch: boolean;
}

export interface MarketplaceIpcPort {
  list(): Promise<MarketplaceEntry[]>;
  search(args: { query: string }): Promise<MarketplaceEntry[]>;
  install(args: { entry: MarketplaceEntry }): Promise<string>;
  /**
   * 卸载已安装扩展。Rust 侧无 `marketplace_uninstall` 命令，
   * 默认端口复用 `extensions.extUninstall`。
   */
  uninstall?(args: { id: string }): Promise<void>;
}

export interface MarketplaceStoreOptions {
  readonly port?: MarketplaceIpcPort;
  /** 安装或卸载成功后触发，便于联动刷新 `ExtensionsStore`。 */
  readonly onChanged?: () => void | Promise<void>;
}

export function createDefaultMarketplaceIpcPort(): MarketplaceIpcPort {
  return {
    list: () => ipc.marketplace.list(),
    search: (args) => ipc.marketplace.search(args),
    install: (args) => ipc.marketplace.install(args),
    uninstall: (args) => ipc.extensions.extUninstall(args),
  };
}

function toErrorMessage(error: unknown): string {
  if (error instanceof Error && error.message.trim()) {
    return error.message;
  }
  return String(error || "未知错误");
}

const OFFLINE_ERROR_PATTERN =
  /failed to fetch registry|error sending request|dns|timed out|timeout|offline|network|connection (?:refused|reset|aborted|closed)|unreachable|enotfound|econnrefused|tcp connect|no such host|status (?:502|503|504)\b/i;

export function isLikelyOfflineError(message: string): boolean {
  return OFFLINE_ERROR_PATTERN.test(message);
}

export function isMarketplaceEntryInstalled(
  id: string,
  installedIds: ReadonlySet<string> | readonly string[],
): boolean {
  return Array.isArray(installedIds)
    ? installedIds.includes(id)
    : (installedIds as ReadonlySet<string>).has(id);
}

export function extractMarketplaceTags(entries: readonly MarketplaceEntry[]): string[] {
  const tags = new Set<string>();
  for (const entry of entries) {
    if (!Array.isArray(entry.tags)) continue;
    for (const raw of entry.tags) {
      const cleaned = raw.trim();
      if (cleaned) {
        tags.add(cleaned);
      }
    }
  }
  return Array.from(tags).sort((a, b) =>
    a.toLowerCase().localeCompare(b.toLowerCase()),
  );
}

export function filterMarketplaceEntries(
  entries: readonly MarketplaceEntry[],
  query: string,
  selectedTag: string | null,
): MarketplaceEntry[] {
  const trimmedQuery = query.trim().toLowerCase();
  const trimmedTag = selectedTag?.trim().toLowerCase() || "";

  return entries.filter((entry) => {
    if (trimmedTag) {
      const hasTag =
        Array.isArray(entry.tags) &&
        entry.tags.some((tag) => tag.trim().toLowerCase() === trimmedTag);
      if (!hasTag) return false;
    }

    if (!trimmedQuery) {
      return true;
    }

    return (
      entry.name.toLowerCase().includes(trimmedQuery) ||
      entry.id.toLowerCase().includes(trimmedQuery) ||
      entry.description.toLowerCase().includes(trimmedQuery) ||
      entry.author.toLowerCase().includes(trimmedQuery) ||
      (Array.isArray(entry.tags) &&
        entry.tags.some((tag) => tag.toLowerCase().includes(trimmedQuery)))
    );
  });
}

export function formatDownloads(count: number): string {
  if (!Number.isFinite(count) || count <= 0) {
    return "0";
  }
  if (count >= 10000) {
    return `${(count / 1000).toFixed(1).replace(/\.0$/, "")}k`;
  }
  return Math.floor(count).toLocaleString("en-US");
}

function normalizeEntries(raw: unknown): MarketplaceEntry[] {
  if (!Array.isArray(raw)) {
    return [];
  }
  return raw.filter(
    (item): item is MarketplaceEntry =>
      typeof item === "object" &&
      item !== null &&
      typeof (item as MarketplaceEntry).id === "string" &&
      (item as MarketplaceEntry).id.trim().length > 0,
  );
}

function createInitialState(): MarketplaceStoreState {
  return {
    entries: [],
    query: "",
    selectedTag: null,
    loading: false,
    searching: false,
    busyId: null,
    installStates: {},
    error: null,
    notice: null,
    lastLoadedAt: null,
    offline: false,
    usingRemoteSearch: false,
  };
}

export class MarketplaceStore implements Disposable {
  private readonly port: MarketplaceIpcPort;
  private readonly onChanged?: () => void | Promise<void>;
  private readonly listeners = new Set<() => void>();
  private readonly disposables = new DisposableStore();
  private state: MarketplaceStoreState;
  private requestSeq = 0;
  private disposed = false;

  constructor(options: MarketplaceStoreOptions = {}) {
    this.port = options.port ?? createDefaultMarketplaceIpcPort();
    this.onChanged = options.onChanged;
    this.state = createInitialState();
    this.disposables.add({
      dispose: () => {
        this.disposed = true;
        this.listeners.clear();
      },
    });
  }

  dispose(): void {
    this.disposables.dispose();
  }

  readonly getSnapshot = (): MarketplaceStoreState => this.state;

  readonly subscribe = (listener: () => void): (() => void) => {
    if (this.disposed) {
      return () => {};
    }
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  };

  private emit(patch: Partial<MarketplaceStoreState>): void {
    if (this.disposed) {
      return;
    }
    this.state = { ...this.state, ...patch };
    for (const listener of Array.from(this.listeners)) {
      listener();
    }
  }

  private async notifyChanged(successNotice: string): Promise<void> {
    if (!this.onChanged) {
      this.emit({ notice: successNotice });
      return;
    }
    try {
      await this.onChanged();
      this.emit({ notice: successNotice });
    } catch (error) {
      this.emit({
        notice: successNotice,
        error: `刷新已安装扩展列表失败：${toErrorMessage(error)}`,
      });
    }
  }

  clearMessages(): void {
    this.emit({ error: null, notice: null });
  }

  setQuery(query: string): void {
    this.emit({ query });
  }

  setTag(tag: string | null): void {
    const normalized = tag?.trim() || null;
    this.emit({ selectedTag: normalized });
  }

  clearFilters(): void {
    const needsReload = this.state.usingRemoteSearch;
    this.emit({ query: "", selectedTag: null });
    if (needsReload) {
      void this.loadCatalog();
    }
  }

  async loadCatalog(): Promise<void> {
    const seq = ++this.requestSeq;
    this.emit({ loading: true, error: null, usingRemoteSearch: false });

    try {
      const result = await this.port.list();
      if (seq !== this.requestSeq || this.disposed) {
        return;
      }
      const entries = normalizeEntries(result);
      this.emit({
        entries,
        loading: false,
        offline: false,
        lastLoadedAt: Date.now(),
        usingRemoteSearch: false,
      });
    } catch (error) {
      if (seq !== this.requestSeq || this.disposed) {
        return;
      }
      const message = toErrorMessage(error);
      this.emit({
        loading: false,
        offline: isLikelyOfflineError(message),
        lastLoadedAt: Date.now(),
        error: `拉取在线市场目录失败：${message}`,
      });
    }
  }

  async search(rawQuery?: string): Promise<void> {
    const targetQuery = (rawQuery ?? this.state.query).trim();
    if (!targetQuery) {
      this.emit({ query: "" });
      await this.loadCatalog();
      return;
    }

    const seq = ++this.requestSeq;
    this.emit({ query: rawQuery ?? this.state.query, searching: true, error: null });

    try {
      const result = await this.port.search({ query: targetQuery });
      if (seq !== this.requestSeq || this.disposed) {
        return;
      }
      const entries = normalizeEntries(result);
      this.emit({
        entries,
        searching: false,
        offline: false,
        lastLoadedAt: Date.now(),
        usingRemoteSearch: true,
      });
    } catch (error) {
      if (seq !== this.requestSeq || this.disposed) {
        return;
      }
      const message = toErrorMessage(error);
      this.emit({
        searching: false,
        offline: isLikelyOfflineError(message),
        lastLoadedAt: Date.now(),
        error: `搜索在线市场失败：${message}`,
      });
    }
  }

  async install(entry: MarketplaceEntry): Promise<boolean> {
    const id = entry.id.trim();
    if (!id) {
      this.emit({ error: "扩展 ID 不能为空，无法安装。" });
      return false;
    }
    if (!entry.download_url || !entry.download_url.trim()) {
      const message = "扩展缺少下载地址（download_url），无法安装。";
      this.emit({
        installStates: {
          ...this.state.installStates,
          [id]: { status: "error", message },
        },
        error: `安装扩展「${entry.name || id}」失败：${message}`,
      });
      return false;
    }

    this.emit({
      busyId: id,
      error: null,
      notice: null,
      installStates: {
        ...this.state.installStates,
        [id]: { status: "installing", message: "正在下载并校验扩展包..." },
      },
    });

    try {
      const result = await this.port.install({ entry });
      const message =
        typeof result === "string" && result.trim()
          ? result.trim()
          : `已安装 ${entry.name || id}${entry.version ? ` v${entry.version}` : ""}`;
      this.emit({
        busyId: null,
        offline: false,
        installStates: {
          ...this.state.installStates,
          [id]: { status: "installed", message },
        },
      });
      await this.notifyChanged(message);
      return true;
    } catch (error) {
      const message = toErrorMessage(error);
      this.emit({
        busyId: null,
        offline: isLikelyOfflineError(message) ? true : this.state.offline,
        installStates: {
          ...this.state.installStates,
          [id]: { status: "error", message },
        },
        error: `安装扩展「${entry.name || id}」失败：${message}`,
      });
      return false;
    }
  }

  async uninstall(id: string, name?: string): Promise<boolean> {
    const trimmed = id.trim();
    const label = name?.trim() || trimmed;
    if (!trimmed) {
      this.emit({ error: "扩展 ID 不能为空，无法卸载。" });
      return false;
    }
    if (!this.port.uninstall) {
      this.emit({
        error: "当前通道未提供卸载接口，请切换到「已安装」标签页执行卸载。",
      });
      return false;
    }

    this.emit({ busyId: trimmed, error: null, notice: null });
    try {
      await this.port.uninstall({ id: trimmed });
      const nextStates = { ...this.state.installStates };
      delete nextStates[trimmed];
      this.emit({
        busyId: null,
        installStates: nextStates,
      });
      await this.notifyChanged(`已卸载扩展「${label}」。`);
      return true;
    } catch (error) {
      const message = toErrorMessage(error);
      this.emit({
        busyId: null,
        error: `卸载扩展「${label}」失败：${message}`,
      });
      return false;
    }
  }
}

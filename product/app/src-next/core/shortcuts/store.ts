/**
 * 快捷键持久化与订阅状态。
 * 桌面端读写原版 `settings.json` 的 `keybindings` 字段；浏览器隔离预览沿用原版的
 * `michael-ide.browser-store.settings.` 前缀，保证已有用户改键与重启行为不漂移。
 */

import { isTauriRuntime, openDesktopStore, type DesktopStoreHandle } from "../ipc";
import {
  removeKey,
  resolveBrowserStorage,
  writeString,
  type StorageLike,
} from "../storage";
import {
  KEYBINDINGS_BROWSER_STORAGE_KEY,
  KEYBINDINGS_STORE_KEY,
  applyShortcutRebind,
  getShortcutDefinition,
  normalizeShortcutCombo,
  serializeShortcutOverrides,
  type ShortcutPlatform,
  sanitizeShortcutOverrides,
} from "./keybindings";

export interface ShortcutPersistence {
  readonly kind: "browser" | "desktop";
  load(): Promise<unknown>;
  loadSync?(): unknown;
  save(overrides: Readonly<Record<string, string>>): Promise<void>;
  clear(): Promise<void>;
}

export interface ShortcutStoreSnapshot {
  readonly overrides: Readonly<Record<string, string>>;
  readonly hydrated: boolean;
  readonly error: string | null;
  readonly explorerEnabled: boolean;
}

export interface ShortcutMutationResult {
  readonly ok: boolean;
  readonly error: string | null;
  readonly overrides: Readonly<Record<string, string>>;
}

export const SHORTCUT_STORE_LOAD_ERROR =
  "读取快捷键设置失败，请检查存储后重试或恢复默认。";

function errorMessage(error: unknown): string {
  if (error instanceof Error && error.message) {
    return error.message;
  }
  return String(error || "未知错误");
}

function parseStoredBrowserValue(raw: string | null): unknown {
  if (raw === null) {
    return {};
  }
  return JSON.parse(raw);
}

export function createBrowserShortcutPersistence(
  storage?: StorageLike | null,
): ShortcutPersistence {
  const target = storage === undefined ? resolveBrowserStorage() : storage;
  // 区分无记录和读取异常，避免下一次录制意外覆盖不可读的历史配置。
  const read = (): unknown => {
    if (!target) throw new Error("浏览器存储不可用");
    return parseStoredBrowserValue(target.getItem(KEYBINDINGS_BROWSER_STORAGE_KEY));
  };

  return {
    kind: "browser",
    load: async () => read(),
    loadSync: read,
    async save(overrides) {
      const result = writeString(
        target,
        KEYBINDINGS_BROWSER_STORAGE_KEY,
        JSON.stringify(overrides),
      );
      if (!result.ok) {
        throw new Error(`浏览器存储写入失败（${result.reason}）`);
      }
    },
    async clear() {
      if (!target) {
        throw new Error("浏览器存储不可用");
      }
      if (removeKey(target, KEYBINDINGS_BROWSER_STORAGE_KEY)) {
        return;
      }
      const result = writeString(target, KEYBINDINGS_BROWSER_STORAGE_KEY, "{}");
      if (!result.ok) {
        throw new Error(`浏览器存储清理失败（${result.reason}）`);
      }
    },
  };
}

export function createDesktopShortcutPersistence(): ShortcutPersistence {
  let storePromise: Promise<DesktopStoreHandle | null> | null = null;
  const openStore = (): Promise<DesktopStoreHandle | null> => {
    if (!storePromise) {
      storePromise = openDesktopStore("settings.json");
    }
    return storePromise;
  };
  const requireStore = async (): Promise<DesktopStoreHandle> => {
    const store = await openStore();
    if (!store) {
      throw new Error("桌面端设置存储不可用");
    }
    return store;
  };

  return {
    kind: "desktop",
    async load() {
      const store = await requireStore();
      return await store.get<unknown>(KEYBINDINGS_STORE_KEY);
    },
    async save(overrides) {
      const store = await requireStore();
      await store.set(KEYBINDINGS_STORE_KEY, overrides);
      await store.save();
    },
    async clear() {
      const store = await requireStore();
      await store.delete(KEYBINDINGS_STORE_KEY);
      await store.save();
    },
  };
}

export function createRuntimeShortcutPersistence(): ShortcutPersistence {
  if (isTauriRuntime()) {
    return createDesktopShortcutPersistence();
  }
  return createBrowserShortcutPersistence();
}

export class ShortcutBindingStore {
  private hydrationPromise: Promise<void> | null = null;
  private writes: Promise<unknown> = Promise.resolve();
  private explorerHandlers = 0;
  private readonly listeners = new Set<() => void>();
  private snapshot: ShortcutStoreSnapshot = Object.freeze({
    overrides: Object.freeze({}),
    hydrated: false,
    error: null,
    explorerEnabled: false,
  });

  constructor(private readonly persistence: ShortcutPersistence) {
    if (persistence.loadSync) {
      try {
        this.applyLoaded(persistence.loadSync());
      } catch (error) {
        this.applyLoadFailure(error);
      }
    }
  }

  getSnapshot = (): ShortcutStoreSnapshot => this.snapshot;

  subscribe = (listener: () => void): (() => void) => {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  };

  getOverridesSync(): Readonly<Record<string, string>> {
    return this.snapshot.overrides;
  }

  ensureHydrated(): Promise<void> {
    if (this.snapshot.hydrated) {
      return Promise.resolve();
    }
    if (!this.hydrationPromise) {
      this.hydrationPromise = (async () => {
        try {
          const loaded = await this.persistence.load();
          this.applyLoaded(loaded);
        } catch (error) {
          this.applyLoadFailure(error);
        } finally {
          this.hydrationPromise = null;
        }
      })();
    }
    return this.hydrationPromise;
  }

  // 只有工作台能实际切到文件树时才暴露该命令，避免无处理器的空按钮。
  registerExplorerHandler(): () => void {
    this.explorerHandlers++;
    if (this.explorerHandlers === 1) this.publish({ explorerEnabled: true });
    return () => {
      this.explorerHandlers--;
      if (this.explorerHandlers === 0) this.publish({ explorerEnabled: false });
    };
  }

  rebindAction(actionId: string, combo: string, platform?: ShortcutPlatform) {
    return this.enqueue(async () => {
      if (this.snapshot.error) throw new Error(this.snapshot.error);
      if (!getShortcutDefinition(actionId) || !normalizeShortcutCombo(combo)) {
        throw new Error("无效的快捷键组合");
      }
      const next = applyShortcutRebind(this.snapshot.overrides, actionId, combo, platform);
      await this.persistence.save(serializeShortcutOverrides(next));
      return next;
    });
  }

  resetAll() {
    return this.enqueue(async () => {
      await this.persistence.clear();
      return {};
    });
  }

  // 快速关页再打开也可能产生并发操作，按发起顺序落盘。失败时不发布临时键位。
  private enqueue(change: () => Promise<Record<string, string>>): Promise<ShortcutMutationResult> {
    const operation = this.writes.then(async () => {
      await this.ensureHydrated();
      try {
        this.applyLoaded(await change());
        return { ok: true, error: null, overrides: this.snapshot.overrides };
      } catch (error) {
        return { ok: false, error: errorMessage(error), overrides: this.snapshot.overrides };
      }
    });
    this.writes = operation;
    return operation;
  }

  private applyLoaded(raw: unknown): void {
    if (raw != null && (typeof raw !== "object" || Array.isArray(raw))) {
      throw new Error("快捷键设置格式错误");
    }
    this.publish({
      overrides: Object.freeze(sanitizeShortcutOverrides(raw)),
      hydrated: true,
      error: null,
    });
  }

  private applyLoadFailure(_error: unknown): void {
    // JSON 解析错误可能包含配置原文，避免在界面上回显。
    this.publish({ hydrated: true, error: SHORTCUT_STORE_LOAD_ERROR });
  }

  private publish(patch: Partial<ShortcutStoreSnapshot>): void {
    this.snapshot = Object.freeze({ ...this.snapshot, ...patch });
    this.emit();
  }

  private emit(): void {
    for (const listener of [...this.listeners]) {
      listener();
    }
  }
}

let defaultStore: ShortcutBindingStore | null = null;

export function getDefaultShortcutBindingStore(): ShortcutBindingStore {
  if (!defaultStore) {
    defaultStore = new ShortcutBindingStore(createRuntimeShortcutPersistence());
  }
  return defaultStore;
}

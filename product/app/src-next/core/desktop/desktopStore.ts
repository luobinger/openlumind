/**
 * Unified desktop preference store adapter (React-free, fully dependency-injected).
 * Primary backend in Tauri: `@tauri-apps/plugin-store` (`openlumind-prefs.json`) via `core/ipc`.
 * Fallback backend outside Tauri or on plugin-store failure: `core/storage` `safeStorage`.
 */

import {
  isTauriRuntime,
  openDesktopStore,
  type DesktopStoreHandle,
  type DesktopStoreOptions,
} from "../ipc";
import {
  createStorageAdapter,
  type StorageAdapter,
  type StorageLike,
} from "../storage";

export const DEFAULT_DESKTOP_STORE_PATH = "openlumind-prefs.json";
export const DEFAULT_DESKTOP_STORAGE_PREFIX = "openlumind:prefs:";
const KEY_INDEX_SUFFIX = "__keys__";

export type DesktopStoreBackend = "plugin-store" | "storage" | "memory";

export interface DesktopPreferencesStoreOptions {
  readonly path?: string;
  readonly autoSave?: boolean | number;
  readonly defaults?: Record<string, unknown>;
  readonly storagePrefix?: string;
  readonly storage?: StorageLike | null;
  readonly openStore?: (
    path: string,
    options?: DesktopStoreOptions
  ) => Promise<DesktopStoreHandle | null>;
  readonly isNativeAvailable?: () => boolean;
  readonly onError?: (operation: string, error: unknown) => void;
}

export interface DesktopPreferencesStore {
  readonly path: string;
  readonly backend: DesktopStoreBackend;
  init(): Promise<DesktopStoreBackend>;
  get<T>(key: string, fallback: T): Promise<T>;
  getOptional<T>(key: string): Promise<T | undefined>;
  set<T>(key: string, value: T): Promise<boolean>;
  remove(key: string): Promise<boolean>;
  has(key: string): Promise<boolean>;
  keys(): Promise<string[]>;
  clear(): Promise<boolean>;
  flush(): Promise<boolean>;
  close(): Promise<void>;
}

export function createDesktopPreferencesStore(
  options: DesktopPreferencesStoreOptions = {}
): DesktopPreferencesStore {
  const path = options.path ?? DEFAULT_DESKTOP_STORE_PATH;
  const autoSave = options.autoSave ?? 100;
  const defaults = options.defaults;
  const prefix = options.storagePrefix ?? DEFAULT_DESKTOP_STORAGE_PREFIX;
  const indexKey = `${prefix}${KEY_INDEX_SUFFIX}`;
  const storageAdapter: StorageAdapter = createStorageAdapter(options.storage);
  const openStore = options.openStore ?? openDesktopStore;
  const isNativeAvailable = options.isNativeAvailable ?? (() => isTauriRuntime());

  const memoryFallback = new Map<string, unknown>();
  if (defaults) {
    for (const [k, v] of Object.entries(defaults)) {
      memoryFallback.set(k, v);
    }
  }

  let nativeHandle: DesktopStoreHandle | null = null;
  let activeBackend: DesktopStoreBackend = storageAdapter.available ? "storage" : "memory";
  let initPromise: Promise<DesktopStoreBackend> | null = null;

  const storageKeyFor = (key: string): string => `${prefix}${key}`;

  function readStorageIndex(): string[] {
    if (!storageAdapter.available) {
      return [];
    }
    return storageAdapter.readStringArray(indexKey);
  }

  function writeStorageIndex(keys: readonly string[]): void {
    if (!storageAdapter.available) {
      return;
    }
    storageAdapter.writeJson(indexKey, Array.from(new Set(keys)));
  }

  function trackStorageKey(key: string): void {
    const existing = readStorageIndex();
    if (!existing.includes(key)) {
      writeStorageIndex([...existing, key]);
    }
  }

  function untrackStorageKey(key: string): void {
    const existing = readStorageIndex();
    if (existing.includes(key)) {
      writeStorageIndex(existing.filter((item) => item !== key));
    }
  }

  function readFallbackOptional<T>(key: string): T | undefined {
    if (storageAdapter.available) {
      const sentinel = Symbol("missing");
      const value = storageAdapter.readJson<T | typeof sentinel>(
        storageKeyFor(key),
        sentinel
      );
      if (value !== sentinel) {
        return value;
      }
    }
    if (memoryFallback.has(key)) {
      return memoryFallback.get(key) as T;
    }
    return undefined;
  }

  function writeFallback<T>(key: string, value: T): boolean {
    memoryFallback.set(key, value);
    if (!storageAdapter.available) {
      return true;
    }
    const result = storageAdapter.writeJson(storageKeyFor(key), value);
    if (result.ok) {
      trackStorageKey(key);
      return true;
    }
    options.onError?.("fallback.set", result.error ?? result.reason);
    return false;
  }

  function removeFallback(key: string): boolean {
    const hadMemory = memoryFallback.delete(key);
    if (!storageAdapter.available) {
      return hadMemory;
    }
    const removed = storageAdapter.remove(storageKeyFor(key));
    untrackStorageKey(key);
    return removed || hadMemory;
  }

  function listFallbackKeys(): string[] {
    const merged = new Set<string>(memoryFallback.keys());
    for (const key of readStorageIndex()) {
      merged.add(key);
    }
    return Array.from(merged);
  }

  function init(): Promise<DesktopStoreBackend> {
    if (initPromise) {
      return initPromise;
    }
    initPromise = (async () => {
      if (!isNativeAvailable()) {
        activeBackend = storageAdapter.available ? "storage" : "memory";
        return activeBackend;
      }
      try {
        const handle = await openStore(path, {
          autoSave,
          defaults,
        });
        if (handle) {
          nativeHandle = handle;
          activeBackend = "plugin-store";
          return activeBackend;
        }
      } catch (error) {
        options.onError?.("init", error);
      }
      activeBackend = storageAdapter.available ? "storage" : "memory";
      return activeBackend;
    })();
    return initPromise;
  }

  async function getOptional<T>(key: string): Promise<T | undefined> {
    await init();
    if (nativeHandle) {
      try {
        const val = await nativeHandle.get<T>(key);
        if (val !== undefined) {
          return val;
        }
      } catch (error) {
        options.onError?.("get", error);
      }
    }
    return readFallbackOptional<T>(key);
  }

  async function get<T>(key: string, fallback: T): Promise<T> {
    const value = await getOptional<T>(key);
    return value !== undefined ? value : fallback;
  }

  async function set<T>(key: string, value: T): Promise<boolean> {
    await init();
    if (nativeHandle) {
      try {
        await nativeHandle.set(key, value);
        memoryFallback.set(key, value);
        return true;
      } catch (error) {
        options.onError?.("set", error);
      }
    }
    return writeFallback(key, value);
  }

  async function remove(key: string): Promise<boolean> {
    await init();
    let removedNative = false;
    if (nativeHandle) {
      try {
        removedNative = await nativeHandle.delete(key);
      } catch (error) {
        options.onError?.("remove", error);
      }
    }
    const removedFallback = removeFallback(key);
    return removedNative || removedFallback;
  }

  async function has(key: string): Promise<boolean> {
    await init();
    if (nativeHandle) {
      try {
        if (await nativeHandle.has(key)) {
          return true;
        }
      } catch (error) {
        options.onError?.("has", error);
      }
    }
    return readFallbackOptional(key) !== undefined;
  }

  async function keys(): Promise<string[]> {
    await init();
    const merged = new Set<string>(listFallbackKeys());
    if (nativeHandle) {
      try {
        for (const key of await nativeHandle.keys()) {
          merged.add(key);
        }
      } catch (error) {
        options.onError?.("keys", error);
      }
    }
    return Array.from(merged);
  }

  async function clear(): Promise<boolean> {
    await init();
    let ok = true;
    if (nativeHandle) {
      try {
        await nativeHandle.clear();
      } catch (error) {
        ok = false;
        options.onError?.("clear", error);
      }
    }
    const fallbackKeys = listFallbackKeys();
    memoryFallback.clear();
    if (storageAdapter.available) {
      for (const key of fallbackKeys) {
        if (!storageAdapter.remove(storageKeyFor(key))) {
          ok = false;
        }
      }
      storageAdapter.remove(indexKey);
    }
    return ok;
  }

  async function flush(): Promise<boolean> {
    await init();
    if (!nativeHandle) {
      return true;
    }
    try {
      await nativeHandle.save();
      return true;
    } catch (error) {
      options.onError?.("flush", error);
      return false;
    }
  }

  async function close(): Promise<void> {
    if (nativeHandle) {
      const handle = nativeHandle;
      nativeHandle = null;
      try {
        await handle.close?.();
      } catch (error) {
        options.onError?.("close", error);
      }
    }
    initPromise = null;
    activeBackend = storageAdapter.available ? "storage" : "memory";
  }

  return {
    path,
    get backend() {
      return activeBackend;
    },
    init,
    get,
    getOptional,
    set,
    remove,
    has,
    keys,
    clear,
    flush,
    close,
  };
}

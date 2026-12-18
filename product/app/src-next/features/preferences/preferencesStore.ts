/**
 * 脱离 React 的 V3 主题与阅读偏好状态引擎。
 * - 兼容 useSyncExternalStore（getSnapshot 返回稳定冻结引用）；
 * - 持久化到 openlumind.reading.v1 / michael-ide.ui-theme / openlumind.followSystem；
 * - 通过 core/events 发布 theme:changed 事件；
 * - 监听 prefers-color-scheme 与跨标签页 storage 事件，dispose() 彻底回收。
 */

import {
  createAppEventBus,
  type AppEventMap,
  type TypedEventBus,
} from "../../core/events";
import {
  FOLLOW_SYSTEM_THEME_KEY,
  READING_PREFERENCES_KEY,
  UI_THEME_KEY,
  createStorageAdapter,
  type StorageLike,
  type StorageWriteResult,
} from "../../core/storage";
import { DisposableStore, toDisposable, type Disposable } from "../../shared/disposable";
import { applyPreferencesToDocument, type DocumentRootLike } from "./domSync";
import {
  areReadingPreferencesEqual,
  normalizeReadingPreferences,
  normalizeThemeState,
  resolveDensityPreset,
} from "./normalize";
import {
  DEFAULT_READING_PREFERENCES,
  READING_DENSITIES,
  type PreferencesSnapshot,
  type ReadingDensityPreset,
  type ReadingPreferences,
  type ReadingPreferencesPatch,
  type ResolvedTheme,
  type ThemeMode,
} from "./types";

export interface MediaQueryListLike {
  readonly matches: boolean;
  addEventListener(type: "change", listener: () => void): void;
  removeEventListener(type: "change", listener: () => void): void;
}

export interface StorageEventLike {
  readonly key: string | null;
  readonly newValue?: string | null;
}

export interface WindowEventTargetLike {
  addEventListener(type: "storage", listener: (event: StorageEventLike) => void): void;
  removeEventListener(type: "storage", listener: (event: StorageEventLike) => void): void;
}

export interface CreatePreferencesStoreOptions {
  readonly storage?: StorageLike | null;
  readonly root?: DocumentRootLike | null;
  readonly eventBus?: TypedEventBus<AppEventMap>;
  readonly mediaQuery?: MediaQueryListLike | null;
  readonly windowTarget?: WindowEventTargetLike | null;
}

export interface PreferencesStore extends Disposable {
  getSnapshot(): PreferencesSnapshot;
  subscribe(listener: () => void): Disposable;
  update(patch: ReadingPreferencesPatch): StorageWriteResult;
  setDensity(preset: ReadingDensityPreset): StorageWriteResult;
  reset(): StorageWriteResult;
  setThemeMode(mode: ThemeMode): StorageWriteResult;
  listenerCount(): number;
}

function defaultRoot(): DocumentRootLike | null {
  const doc = (globalThis as { document?: { documentElement?: DocumentRootLike } }).document;
  return doc?.documentElement ?? null;
}

function defaultMediaQuery(): MediaQueryListLike | null {
  const matchMediaFn = (globalThis as { matchMedia?: (q: string) => MediaQueryListLike })
    .matchMedia;
  if (typeof matchMediaFn !== "function") {
    return null;
  }
  try {
    return matchMediaFn("(prefers-color-scheme: dark)");
  } catch {
    return null;
  }
}

function defaultWindowTarget(): WindowEventTargetLike | null {
  const win = (globalThis as { window?: WindowEventTargetLike }).window;
  if (
    win &&
    typeof win.addEventListener === "function" &&
    typeof win.removeEventListener === "function"
  ) {
    return win;
  }
  return null;
}

export function createPreferencesStore(
  options: CreatePreferencesStoreOptions = {},
): PreferencesStore {
  const adapter = createStorageAdapter(options.storage);
  const root = options.root !== undefined ? options.root : defaultRoot();
  const eventBus = options.eventBus ?? createAppEventBus();
  const mediaQuery = options.mediaQuery !== undefined ? options.mediaQuery : defaultMediaQuery();
  const windowTarget =
    options.windowTarget !== undefined ? options.windowTarget : defaultWindowTarget();

  const disposables = new DisposableStore();
  const listeners = new Set<() => void>();
  let disposed = false;

  const prefersDark = (): boolean => Boolean(mediaQuery?.matches);

  const readInitialReading = (): ReadingPreferences =>
    normalizeReadingPreferences(adapter.readJson<unknown>(READING_PREFERENCES_KEY, null));

  const readInitialTheme = (): { themeMode: ThemeMode; resolvedTheme: ResolvedTheme } =>
    normalizeThemeState(
      adapter.getString(UI_THEME_KEY),
      adapter.getString(FOLLOW_SYSTEM_THEME_KEY),
      prefersDark(),
    );

  let reading: ReadingPreferences = readInitialReading();
  let { themeMode, resolvedTheme } = readInitialTheme();

  const buildSnapshot = (): PreferencesSnapshot =>
    Object.freeze({
      reading,
      density: resolveDensityPreset(reading),
      themeMode,
      resolvedTheme,
    });

  let snapshot: PreferencesSnapshot = buildSnapshot();
  applyPreferencesToDocument(reading, root, resolvedTheme);

  const notify = (): void => {
    for (const listener of Array.from(listeners)) {
      listener();
    }
  };

  const commit = (
    nextReading: ReadingPreferences,
    nextThemeMode: ThemeMode,
    nextResolvedTheme: ResolvedTheme,
    emitThemeEvent: boolean,
  ): boolean => {
    const changed =
      !areReadingPreferencesEqual(reading, nextReading) ||
      themeMode !== nextThemeMode ||
      resolvedTheme !== nextResolvedTheme;

    if (!changed) {
      return false;
    }

    reading = nextReading;
    themeMode = nextThemeMode;
    resolvedTheme = nextResolvedTheme;
    snapshot = buildSnapshot();
    applyPreferencesToDocument(reading, root, resolvedTheme);
    notify();

    if (emitThemeEvent) {
      eventBus.emit("theme:changed", {
        theme: themeMode,
        palette: reading.palette,
      });
    }
    return true;
  };

  const onSystemSchemeChange = (): void => {
    if (disposed || themeMode !== "system") {
      return;
    }
    const nextResolved: ResolvedTheme = prefersDark() ? "dark" : "light";
    if (commit(reading, "system", nextResolved, true)) {
      adapter.setString(UI_THEME_KEY, nextResolved);
    }
  };

  if (mediaQuery && typeof mediaQuery.addEventListener === "function") {
    mediaQuery.addEventListener("change", onSystemSchemeChange);
    disposables.add(
      toDisposable(() => {
        mediaQuery.removeEventListener("change", onSystemSchemeChange);
      }),
    );
  }

  const onStorageEvent = (event: StorageEventLike): void => {
    if (disposed || !event.key) {
      return;
    }
    if (event.key === READING_PREFERENCES_KEY) {
      const nextReading = readInitialReading();
      commit(nextReading, themeMode, resolvedTheme, true);
      return;
    }
    if (event.key === UI_THEME_KEY || event.key === FOLLOW_SYSTEM_THEME_KEY) {
      const nextTheme = readInitialTheme();
      commit(reading, nextTheme.themeMode, nextTheme.resolvedTheme, true);
    }
  };

  if (windowTarget) {
    windowTarget.addEventListener("storage", onStorageEvent);
    disposables.add(
      toDisposable(() => {
        windowTarget.removeEventListener("storage", onStorageEvent);
      }),
    );
  }

  return {
    getSnapshot(): PreferencesSnapshot {
      return snapshot;
    },

    subscribe(listener: () => void): Disposable {
      if (disposed) {
        return toDisposable(() => {});
      }
      listeners.add(listener);
      const sub = toDisposable(() => {
        listeners.delete(listener);
      });
      disposables.add(sub);
      return sub;
    },

    update(patch: ReadingPreferencesPatch): StorageWriteResult {
      const merged = normalizeReadingPreferences({ ...reading, ...patch });
      commit(merged, themeMode, resolvedTheme, true);
      return adapter.writeJson(READING_PREFERENCES_KEY, merged);
    },

    setDensity(preset: ReadingDensityPreset): StorageWriteResult {
      const [leading, gap] = READING_DENSITIES[preset];
      return this.update({ leading, gap });
    },

    reset(): StorageWriteResult {
      commit(DEFAULT_READING_PREFERENCES, themeMode, resolvedTheme, true);
      return adapter.writeJson(READING_PREFERENCES_KEY, DEFAULT_READING_PREFERENCES);
    },

    setThemeMode(mode: ThemeMode): StorageWriteResult {
      const follow = mode === "system";
      const nextResolved: ResolvedTheme = follow
        ? prefersDark()
          ? "dark"
          : "light"
        : mode;

      commit(reading, mode, nextResolved, true);
      const themeWrite = adapter.setString(UI_THEME_KEY, nextResolved);
      const followWrite = adapter.setString(FOLLOW_SYSTEM_THEME_KEY, follow ? "1" : "0");
      return !themeWrite.ok ? themeWrite : followWrite;
    },

    listenerCount(): number {
      return listeners.size;
    },

    dispose(): void {
      if (disposed) {
        return;
      }
      disposed = true;
      listeners.clear();
      disposables.dispose();
    },
  };
}

export const preferencesStore: PreferencesStore = createPreferencesStore();

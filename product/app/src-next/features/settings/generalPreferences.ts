import type { DesktopPreferencesStore } from "../../core/desktop/desktopStore";
import type { StorageLike } from "../../core/storage";
import {
  applyUiZoomToDocument, GENERAL_SETTINGS_KEY, readGeneralSettings, writeGeneralSettings,
  type GeneralSettingsState,
} from "./settingsPrefs";

// Only mirror display/window preferences. Proxy URLs can contain credentials,
// and language has a separate host API.
const desktopKeys = [
  "notificationsEnabled", "showTimeline", "closeToBackground", "autoRecoverOnCrash", "uiZoom",
] as const;

export function createGeneralPreferences(
  desktop: DesktopPreferencesStore | null,
  apply: (snapshot: GeneralSettingsState) => void,
  storage?: StorageLike | null,
) {
  let state = readGeneralSettings(storage);
  const listeners = new Set<() => void>();
  const changed = new Set<string>();
  let disposed = false;
  let restored = false;

  function commit(patch: Partial<GeneralSettingsState>) {
    const before = state;
    state = writeGeneralSettings({ ...before, ...patch }, storage);
    if (before.uiZoom !== state.uiZoom) applyUiZoomToDocument(state.uiZoom, storage);
    apply(state);
    for (const listener of listeners) listener();
  }

  function mirror() {
    return Object.fromEntries(desktopKeys.map(key => [key, state[key]]));
  }

  async function save() {
    if (!desktop) return;
    if (!await desktop.set(GENERAL_SETTINGS_KEY, mirror()) || !await desktop.flush()) {
      console.warn("[settings] 通用偏好未同步到桌面存储。");
    }
  }

  async function restore() {
    if (!desktop) return;
    const saved = await desktop.getOptional<Record<string, unknown>>(GENERAL_SETTINGS_KEY);
    if (disposed && changed.size === 0) return;
    // The tab may already be interactive. A late read must not undo even a
    // toggle that the user has changed twice back to its original value.
    const patch: Record<string, unknown> = {};
    for (const key of desktopKeys) {
      const value = saved?.[key];
      if (changed.has(key)) continue;
      if (key === "uiZoom" ? typeof value === "number" && Number.isFinite(value)
        : typeof value === "boolean") patch[key] = value;
    }
    // A missing native snapshot is not a user decision to save default zoom and language.
    if (!disposed && Object.keys(patch).length) commit(patch);
    else state = { ...state, ...patch };
    restored = true;
    if (changed.size) await save();
  }

  apply(state);
  let writes = restore();
  return {
    getSnapshot: () => state,
    subscribe(listener: () => void) {
      listeners.add(listener);
      return () => { listeners.delete(listener); };
    },
    update(patch: Partial<GeneralSettingsState>) {
      if (disposed) return;
      const keys = desktopKeys.filter(key => Object.hasOwn(patch, key));
      if (!restored) for (const key of keys) changed.add(key);
      commit(patch);
      if (restored && keys.length) writes = writes.then(save);
    },
    flush: () => writes,
    dispose() {
      disposed = true;
      listeners.clear();
      void writes.finally(() => desktop?.close());
    },
  };
}

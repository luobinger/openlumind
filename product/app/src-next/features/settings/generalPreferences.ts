import type { DesktopPreferencesStore } from "../../core/desktop/desktopStore";
import { readEditorPreferences } from "../../core/storage/editorPreferences";
import type { StorageLike } from "../../core/storage";
import {
  UI_ZOOM_KEY,
  applyUiZoomToDocument,
  GENERAL_SETTINGS_KEY,
  readGeneralSettings,
  readUiZoom,
  writeGeneralSettings,
  normalizeCountryPreference,
  normalizeGitApprovalLevel,
  normalizeMcpPolicies,
  normalizeNewTaskPolicy,
  normalizeProactivity,
  normalizeVoiceStyle,
  normalizeWorkflowScale,
  type GeneralSettingsState,
} from "./settingsPrefs";

// Only mirror display/window preferences. Proxy URLs can contain credentials,
// and language has a separate host API.
const desktopKeys = [
  "notificationsEnabled", "showTimeline", "showSendTime", "closeToBackground",
  "autoRecoverOnCrash", "liveFollow", "agentTeam", "country", "uiZoom", "editor", "voiceStyle",
  "riskReview", "newTaskPolicy", "proactivity", "gitApproval", "commitAttribution",
  "dynamicWorkflows", "ultracodeKeyword", "workflowScale", "dailyBrief", "mcpPolicies",
] as const;

export interface GeneralStorageEventLike {
  readonly key: string | null;
  readonly newValue?: string | null;
}

export interface GeneralStorageWindowLike {
  addEventListener(type: "storage", listener: (event: GeneralStorageEventLike) => void): void;
  removeEventListener(type: "storage", listener: (event: GeneralStorageEventLike) => void): void;
}

export interface CreateGeneralPreferencesOptions {
  readonly windowTarget?: GeneralStorageWindowLike | null;
}

function resolveDefaultGeneralWindowTarget(): GeneralStorageWindowLike | null {
  const win = (globalThis as { window?: GeneralStorageWindowLike }).window;
  if (
    win &&
    typeof win.addEventListener === "function" &&
    typeof win.removeEventListener === "function"
  ) {
    return win;
  }
  return null;
}

export function createGeneralPreferences(
  desktop: DesktopPreferencesStore | null,
  apply: (snapshot: GeneralSettingsState) => void,
  storage?: StorageLike | null,
  options: CreateGeneralPreferencesOptions = {},
) {
  let state = readGeneralSettings(storage);
  const listeners = new Set<() => void>();
  const changed = new Set<string>();
  let disposed = false;
  let restored = false;

  const windowTarget =
    options.windowTarget !== undefined
      ? options.windowTarget
      : storage === undefined
        ? resolveDefaultGeneralWindowTarget()
        : null;

  function onStorageEvent(event: GeneralStorageEventLike) {
    if (disposed) return;
    if (event.key !== null && event.key !== GENERAL_SETTINGS_KEY && event.key !== UI_ZOOM_KEY) {
      return;
    }
    const before = state;
    const loaded = readGeneralSettings(storage);
    const next: GeneralSettingsState =
      event.key === UI_ZOOM_KEY && event.newValue !== undefined
        ? { ...loaded, uiZoom: readUiZoom(storage) }
        : loaded;
    state = next;
    // 绝不回写 storage 或 desktop.set，避免多窗口写风暴或覆盖对端写入。
    if (before.uiZoom !== state.uiZoom) applyUiZoomToDocument(state.uiZoom, null);
    apply(state);
    for (const listener of listeners) listener();
  }

  if (windowTarget) {
    windowTarget.addEventListener("storage", onStorageEvent);
  }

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
      if (key === "uiZoom") {
        if (typeof value === "number" && Number.isFinite(value)) patch[key] = value;
      } else if (key === "editor") {
        if (value && typeof value === "object" && !Array.isArray(value)) {
          patch[key] = readEditorPreferences(value);
        }
      } else if (key === "country") {
        if (typeof value === "string") patch[key] = normalizeCountryPreference(value);
      } else if (key === "voiceStyle") {
        if (typeof value === "string") patch[key] = normalizeVoiceStyle(value);
      } else if (key === "newTaskPolicy") {
        if (typeof value === "string") patch[key] = normalizeNewTaskPolicy(value);
      } else if (key === "proactivity") {
        if (typeof value === "string") patch[key] = normalizeProactivity(value);
      } else if (key === "gitApproval") {
        if (typeof value === "string") patch[key] = normalizeGitApprovalLevel(value);
      } else if (key === "workflowScale") {
        if (typeof value === "string") patch[key] = normalizeWorkflowScale(value);
      } else if (key === "mcpPolicies") {
        if (value && typeof value === "object" && !Array.isArray(value)) {
          patch[key] = normalizeMcpPolicies(value);
        }
      } else if (typeof value === "boolean") {
        patch[key] = value;
      }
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
      if (disposed) return;
      disposed = true;
      if (windowTarget) {
        windowTarget.removeEventListener("storage", onStorageEvent);
      }
      listeners.clear();
      void writes.finally(() => desktop?.close());
    },
  };
}

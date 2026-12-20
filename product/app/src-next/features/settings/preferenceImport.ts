/** Only opened for an explicitly selected, offline JSON copy. Never enumerate
 * live storage: another app's keys, permissions and conversations are not input. */
import {
  FOLLOW_SYSTEM_THEME_KEY, MODE_KEY, READING_PREFERENCES_KEY, SETTINGS_GROUPS_KEY,
  SETTINGS_NAV_COLLAPSED_KEY, SIDEBAR_GROUP_KEY, SIDEBAR_SORT_KEY,
  SIDEBAR_TIME_COLLAPSED_KEY, UI_THEME_KEY, UI_ZOOM_KEY,
} from "../../core/storage/preferenceKeys";
import { resolveBrowserStorage, type StorageLike } from "../../core/storage/safeStorage";
import {
  KEYBINDINGS_STORE_KEY, normalizeShortcutCombo, sanitizeShortcutOverrides,
  type ShortcutBindingStore,
} from "../../core/shortcuts";
import { LOCALE_STORAGE_KEY, normalizeLocale } from "../../shared/i18n/locales";
import { GENERAL_SETTINGS_KEY, UI_ZOOM_MAX, UI_ZOOM_MIN } from "./settingsPrefs";
import { SETTINGS_READING_CODE_THEMES, SETTINGS_READING_FONTS, SETTINGS_READING_PALETTES } from "./types";

export const MAX_PREFERENCE_BYTES = 512 * 1024;

function invalid(): never { throw new Error("Invalid preference copy"); }

function object(value: unknown): Record<string, unknown> {
  const parsed = typeof value === "string" ? JSON.parse(value) : value;
  if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) invalid();
  return parsed as Record<string, unknown>;
}

function choice(value: unknown, allowed: readonly string[]) {
  if (typeof value !== "string" || !allowed.includes(value)) invalid();
  return value;
}

function bindings(value: unknown) {
  const raw = object(value);
  for (const [combo, action] of Object.entries(raw)) {
    if (!normalizeShortcutCombo(combo) || typeof action !== "string" || !action.trim()) invalid();
  }
  const normalized = sanitizeShortcutOverrides(raw);
  if (Object.keys(normalized).length !== Object.keys(raw).length) invalid();
  return JSON.stringify(normalized);
}

function reading(value: unknown) {
  const raw = object(value);
  const fields: Record<string, string | number> = {};
  for (const [key, options] of [
    ["font", SETTINGS_READING_FONTS], ["palette", SETTINGS_READING_PALETTES], ["code", SETTINGS_READING_CODE_THEMES],
  ] as const) {
    if (key in raw) fields[key] = choice(raw[key], options);
  }
  for (const key of ["size", "width", "leading", "gap"]) {
    const n = key === "size" ? raw.size ?? raw.fontSize : raw[key];
    if (n === undefined) continue;
    if (typeof n !== "number" || !Number.isFinite(n)) invalid();
    fields[key] = n;
  }
  if (!Object.keys(fields).length) invalid();
  return JSON.stringify(fields);
}

// Support flat storage exports and the desktop shortcut file. Recognise field
// semantics only in the selected copy; two namespaces claiming a field are ambiguous.
function parseCopy(text: string) {
  if (text.length > MAX_PREFERENCE_BYTES || new TextEncoder().encode(text).length > MAX_PREFERENCE_BYTES) invalid();
  const entries = new Map<string, string>();
  const add = (key: string, value: string) => {
    if (entries.has(key)) invalid();
    entries.set(key, value);
  };
  for (const [field, value] of Object.entries(object(text))) {
    if (/^[\w-]+\.ui-theme$/.test(field)) add(UI_THEME_KEY, choice(value, ["light", "dark"]));
    else if (/^[\w-]+\.ui-mode$/.test(field)) add(MODE_KEY, choice(value, ["desktop", "ide"]));
    else if (/^[\w-]+\.ui-zoom$/.test(field)) {
      if (typeof value !== "number" && typeof value !== "string") invalid();
      const zoom = Number(value);
      if (!Number.isFinite(zoom) || zoom < UI_ZOOM_MIN || zoom > UI_ZOOM_MAX) invalid();
      add(UI_ZOOM_KEY, String(zoom));
    } else if (/^[\w-]+\.desk-group$/.test(field)) {
      const group = choice(value, ["folder", "open", "none", "chat", "recent"]);
      add(SIDEBAR_GROUP_KEY, group === "none" ? "open" : group === "chat" ? "recent" : group);
    } else if (/^[\w-]+\.desk-sort$/.test(field)) add(SIDEBAR_SORT_KEY, choice(value, ["name", "recent"]));
    else if (field === LOCALE_STORAGE_KEY || /^[\w-]+-locale$/.test(field)) {
      if (typeof value !== "string" || !/^(en|zh)([-_]\w+)*$/i.test(value.trim())) invalid();
      add(LOCALE_STORAGE_KEY, normalizeLocale(value));
    } else if (field === KEYBINDINGS_STORE_KEY || field === "keybindings" || /^[\w-]+\.browser-store\.settings\.keybindings$/.test(field)) {
      add(KEYBINDINGS_STORE_KEY, bindings(value));
    } else if (field === READING_PREFERENCES_KEY) add(field, reading(value));
    else if (field === FOLLOW_SYSTEM_THEME_KEY) add(field, choice(value, ["0", "1"]));
    else if (field === SIDEBAR_TIME_COLLAPSED_KEY || field === "ol_sidebar_time_collapsed_v1") {
      const list = typeof value === "string" ? JSON.parse(value) : value;
      if (!Array.isArray(list)) invalid();
      add(SIDEBAR_TIME_COLLAPSED_KEY, JSON.stringify(list.map(key => choice(key, ["today", "yesterday", "week", "earlier"]))));
    } else if ([SETTINGS_GROUPS_KEY, SETTINGS_NAV_COLLAPSED_KEY, "ol_settings_groups_v1", "ol_settings_nav_collapsed_v1"].includes(field)) {
      const flags = object(value);
      if (Object.values(flags).some(flag => typeof flag !== "boolean")) invalid();
      const nav = field === SETTINGS_NAV_COLLAPSED_KEY || field === "ol_settings_nav_collapsed_v1";
      add(nav ? SETTINGS_NAV_COLLAPSED_KEY : SETTINGS_GROUPS_KEY, JSON.stringify(flags));
    }
  }
  if (!entries.size) invalid();
  return entries;
}

// Validate the whole copy first. Writes are insert-only and verified individually:
// after interruption, the copy itself is the retry log. No second copy of private
// data, rollback of a concurrent choice, or irreversible "done" flag is needed.
export async function importPreferenceCopy(
  text: string,
  storage?: StorageLike | null,
  options: { shortcuts?: Pick<ShortcutBindingStore, "importIfAbsent">; hostLanguage?: string | null } = {},
) {
  const entries = parseCopy(text);
  const target = resolveBrowserStorage(storage);
  if (!target) throw new Error("Storage unavailable");
  let written = 0, conflicts = 0;
  const shortcutCopy = entries.get(KEYBINDINGS_STORE_KEY);
  if (options.shortcuts) entries.delete(KEYBINDINGS_STORE_KEY);
  for (const [key, value] of entries) {
    let current = target.getItem(key);
    if (current === null && (key === UI_ZOOM_KEY || key === LOCALE_STORAGE_KEY)) {
      const saved = object(target.getItem(GENERAL_SETTINGS_KEY) ?? "{}");
      const mirror = key === UI_ZOOM_KEY ? saved.uiZoom : options.hostLanguage ?? saved.language;
      if (mirror !== undefined && mirror !== null) current = String(mirror);
    }
    if (current !== null) {
      if (current !== value) conflicts++;
      continue;
    }
    target.setItem(key, value);
    if (target.getItem(key) !== value) throw new Error("Storage write failed");
    written++;
  }
  if (shortcutCopy && options.shortcuts) {
    const result = await options.shortcuts.importIfAbsent(JSON.parse(shortcutCopy));
    if (result === "written") written++;
    if (result === "conflict") conflicts++;
  }
  return { written, conflicts };
}

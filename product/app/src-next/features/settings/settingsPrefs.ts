/**
 * 通用与安全设置持久化及脱敏辅助（纯 TS，脱离 React）。
 * 依赖边界：仅依赖 `core/storage`；禁止依赖 React 或其他 `features/*`。
 */

import {
  UI_ZOOM_KEY,
  readJson,
  readString,
  resolveBrowserStorage,
  writeJson,
  writeString,
  type StorageLike,
} from "../../core/storage";

export const GENERAL_SETTINGS_KEY = "openlumind.general.v1" as const;
export const SECURITY_SETTINGS_KEY = "openlumind.security.v1" as const;
export const UI_ZOOM_MIN = 0.5;
export const UI_ZOOM_MAX = 2;
export const UI_ZOOM_PRESETS = [0.75, 0.9, 1, 1.1, 1.25, 1.5] as const;

export type UiLanguage = "zh-CN" | "en-US";
export type ApprovalMode = "auto" | "ask" | "strict";

export interface GeneralSettingsState {
  readonly language: UiLanguage;
  readonly uiZoom: number;
  readonly closeToBackground: boolean;
  readonly autoRecoverOnCrash: boolean;
  readonly showTimeline: boolean;
  readonly notificationsEnabled: boolean;
  readonly proxyEnabled: boolean;
  readonly proxyUrl: string;
  readonly proxyPort: number;
}

export interface SecuritySettingsState {
  readonly defaultApprovalMode: ApprovalMode;
  readonly blockDangerousCommands: boolean;
}

export interface SecretVaultRefItem {
  readonly name: string;
  readonly note: string;
  readonly hint: string;
  readonly configured: true;
}

export const DEFAULT_GENERAL_SETTINGS: GeneralSettingsState = Object.freeze({
  language: "zh-CN",
  uiZoom: 1,
  closeToBackground: true,
  autoRecoverOnCrash: true,
  showTimeline: true,
  notificationsEnabled: true,
  proxyEnabled: false,
  proxyUrl: "",
  proxyPort: 8899,
});

export const DEFAULT_SECURITY_SETTINGS: SecuritySettingsState = Object.freeze({
  defaultApprovalMode: "ask",
  blockDangerousCommands: true,
});

export function clampUiZoom(value: number): number {
  if (!Number.isFinite(value)) {
    return 1;
  }
  const clamped = Math.min(UI_ZOOM_MAX, Math.max(UI_ZOOM_MIN, value));
  return Math.round(clamped * 100) / 100;
}

export function normalizeUiLanguage(raw: unknown): UiLanguage {
  const s = String(raw ?? "").trim().toLowerCase();
  if (s.startsWith("en")) {
    return "en-US";
  }
  return "zh-CN";
}

export function normalizeApprovalMode(raw: unknown): ApprovalMode {
  if (raw === "auto" || raw === "ask" || raw === "strict") {
    return raw;
  }
  return "ask";
}

function clampPort(value: unknown, fallback: number): number {
  const num = Number(value);
  if (!Number.isFinite(num)) {
    return fallback;
  }
  const intPort = Math.trunc(num);
  if (intPort < 1 || intPort > 65535) {
    return fallback;
  }
  return intPort;
}

export function readUiZoom(storage?: StorageLike | null): number {
  const target = resolveBrowserStorage(storage);
  const raw = readString(target, UI_ZOOM_KEY);
  if (raw === null || raw.trim() === "") {
    return 1;
  }
  return clampUiZoom(Number(raw));
}

export interface ZoomStyleTarget {
  style: {
    zoom: string;
    setProperty(name: string, value: string): void;
  };
}

/**
 * 同步写入 `michael-ide.ui-zoom` 与根节点 `--ui-zoom` / `style.zoom`。
 */
export function applyUiZoomToDocument(
  zoom: number,
  storage?: StorageLike | null,
  rootElement?: ZoomStyleTarget | null,
): number {
  const clamped = clampUiZoom(zoom);
  const targetStorage = resolveBrowserStorage(storage);
  if (targetStorage) {
    writeString(targetStorage, UI_ZOOM_KEY, String(clamped));
  }
  const styleTarget =
    rootElement ??
    (typeof document !== "undefined" ? (document.documentElement as unknown as ZoomStyleTarget) : null);
  if (styleTarget?.style) {
    const valueText = String(clamped);
    styleTarget.style.zoom = clamped === 1 ? "" : valueText;
    styleTarget.style.setProperty("--ui-zoom", valueText);
  }
  return clamped;
}

export function readGeneralSettings(storage?: StorageLike | null): GeneralSettingsState {
  const target = resolveBrowserStorage(storage);
  const raw = readJson<Partial<Record<string, unknown>>>(target, GENERAL_SETTINGS_KEY, {}) ?? {};
  const storedZoom = readUiZoom(target);
  const zoom =
    typeof raw.uiZoom === "number" && Number.isFinite(raw.uiZoom)
      ? clampUiZoom(raw.uiZoom)
      : storedZoom;

  return {
    language: normalizeUiLanguage(raw.language ?? DEFAULT_GENERAL_SETTINGS.language),
    uiZoom: zoom,
    closeToBackground:
      typeof raw.closeToBackground === "boolean"
        ? raw.closeToBackground
        : DEFAULT_GENERAL_SETTINGS.closeToBackground,
    autoRecoverOnCrash:
      typeof raw.autoRecoverOnCrash === "boolean"
        ? raw.autoRecoverOnCrash
        : DEFAULT_GENERAL_SETTINGS.autoRecoverOnCrash,
    showTimeline:
      typeof raw.showTimeline === "boolean"
        ? raw.showTimeline
        : DEFAULT_GENERAL_SETTINGS.showTimeline,
    notificationsEnabled:
      typeof raw.notificationsEnabled === "boolean"
        ? raw.notificationsEnabled
        : DEFAULT_GENERAL_SETTINGS.notificationsEnabled,
    proxyEnabled:
      typeof raw.proxyEnabled === "boolean"
        ? raw.proxyEnabled
        : DEFAULT_GENERAL_SETTINGS.proxyEnabled,
    proxyUrl: typeof raw.proxyUrl === "string" ? raw.proxyUrl : "",
    proxyPort: clampPort(raw.proxyPort, DEFAULT_GENERAL_SETTINGS.proxyPort),
  };
}

export function writeGeneralSettings(
  next: GeneralSettingsState,
  storage?: StorageLike | null,
): GeneralSettingsState {
  const normalized: GeneralSettingsState = {
    language: normalizeUiLanguage(next.language),
    uiZoom: clampUiZoom(next.uiZoom),
    closeToBackground: Boolean(next.closeToBackground),
    autoRecoverOnCrash: Boolean(next.autoRecoverOnCrash),
    showTimeline: Boolean(next.showTimeline),
    notificationsEnabled: Boolean(next.notificationsEnabled),
    proxyEnabled: Boolean(next.proxyEnabled),
    proxyUrl: String(next.proxyUrl ?? "").trim(),
    proxyPort: clampPort(next.proxyPort, DEFAULT_GENERAL_SETTINGS.proxyPort),
  };
  const target = resolveBrowserStorage(storage);
  if (target) {
    writeJson(target, GENERAL_SETTINGS_KEY, normalized);
    writeString(target, UI_ZOOM_KEY, String(normalized.uiZoom));
  }
  return normalized;
}

export function readSecuritySettings(storage?: StorageLike | null): SecuritySettingsState {
  const target = resolveBrowserStorage(storage);
  const raw = readJson<Partial<Record<string, unknown>>>(target, SECURITY_SETTINGS_KEY, {});
  return {
    defaultApprovalMode: normalizeApprovalMode(raw.defaultApprovalMode),
    blockDangerousCommands:
      typeof raw.blockDangerousCommands === "boolean"
        ? raw.blockDangerousCommands
        : DEFAULT_SECURITY_SETTINGS.blockDangerousCommands,
  };
}

export function writeSecuritySettings(
  next: SecuritySettingsState,
  storage?: StorageLike | null,
): SecuritySettingsState {
  const normalized: SecuritySettingsState = {
    defaultApprovalMode: normalizeApprovalMode(next.defaultApprovalMode),
    blockDangerousCommands: Boolean(next.blockDangerousCommands),
  };
  const target = resolveBrowserStorage(storage);
  if (target) {
    writeJson(target, SECURITY_SETTINGS_KEY, normalized);
  }
  return normalized;
}

/**
 * 将 `secret_vault_list` 原始 JSON 投影为仅包含 key 元数据的安全引用列表。
 * 严格丢弃任何潜在的 value / secret / token / password 明文字段。
 */
export function maskSecretVaultItems(raw: unknown): SecretVaultRefItem[] {
  const items =
    raw && typeof raw === "object" && Array.isArray((raw as { items?: unknown }).items)
      ? (raw as { items: unknown[] }).items
      : [];
  const out: SecretVaultRefItem[] = [];
  for (const entry of items) {
    if (!entry || typeof entry !== "object" || Array.isArray(entry)) {
      continue;
    }
    const rec = entry as Record<string, unknown>;
    const name = typeof rec.name === "string" ? rec.name.trim() : "";
    if (!name) {
      continue;
    }
    out.push({
      name,
      note: typeof rec.note === "string" ? rec.note.trim() : "",
      hint: typeof rec.hint === "string" ? rec.hint.trim() : "",
      configured: true,
    });
  }
  out.sort((a, b) => a.name.localeCompare(b.name));
  return out;
}

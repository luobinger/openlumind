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
import { defaultEditor, readEditorPreferences, type EditorPreferences } from "../../core/storage/editorPreferences";

export { UI_ZOOM_KEY };

export const GENERAL_SETTINGS_KEY = "openlumind.general.v1" as const;
export const SECURITY_SETTINGS_KEY = "openlumind.security.v1" as const;
export const UI_ZOOM_MIN = 0.5;
export const UI_ZOOM_MAX = 2;
export const UI_ZOOM_PRESETS = [0.75, 0.9, 1, 1.1, 1.25, 1.5] as const;

export type UiLanguage = "zh-CN" | "en-US";
export type ApprovalMode = "auto" | "ask" | "strict";
export type NewTaskPolicy = "ask" | "here" | "new-session";
export type Proactivity = "default" | "high";
export type GitApprovalLevel = "every-step" | "before-push" | "never";
export type WorkflowScale = "unrestricted" | "small" | "medium" | "large";
export type McpServerPolicy = "read" | "ask" | "act";
export const COUNTRY_CHOICES = [
  "auto", "CN", "US", "GB", "JP", "KR", "DE", "ES", "PT", "BR", "RU", "CA", "AU", "SG",
] as const;
export type CountryPreference = (typeof COUNTRY_CHOICES)[number];

export interface GeneralSettingsState {
  readonly language: UiLanguage;
  readonly country: CountryPreference;
  readonly uiZoom: number;
  readonly closeToBackground: boolean;
  readonly autoRecoverOnCrash: boolean;
  readonly showTimeline: boolean;
  readonly showSendTime: boolean;
  readonly liveFollow: boolean;
  readonly agentTeam: boolean;
  readonly editor: EditorPreferences;
  readonly voiceStyle: "default" | "professional" | "natural" | "playful";
  readonly notificationsEnabled: boolean;
  readonly proxyEnabled: boolean;
  readonly proxyUrl: string;
  readonly proxyPort: number;
  readonly riskReview: boolean;
  readonly newTaskPolicy: NewTaskPolicy;
  readonly proactivity: Proactivity;
  readonly gitApproval: GitApprovalLevel;
  readonly commitAttribution: boolean;
  readonly dynamicWorkflows: boolean;
  readonly ultracodeKeyword: boolean;
  readonly workflowScale: WorkflowScale;
  readonly dailyBrief: boolean;
  readonly mcpPolicies: Readonly<Record<string, McpServerPolicy>>;
}

export interface SecuritySettingsState {
  readonly defaultApprovalMode: ApprovalMode;
  readonly blockDangerousCommands: boolean;
}

export interface SecurityStorageEventLike {
  readonly key: string | null;
  readonly newValue?: string | null;
}

export interface SecurityStorageWindowLike {
  addEventListener(type: "storage", listener: (event: SecurityStorageEventLike) => void): void;
  removeEventListener(type: "storage", listener: (event: SecurityStorageEventLike) => void): void;
}

export interface SubscribeSecuritySettingsOptions {
  readonly storage?: StorageLike | null;
  readonly windowTarget?: SecurityStorageWindowLike | null;
}

interface SecuritySubscriberEntry {
  readonly storage: StorageLike | null;
  readonly listener: (next: SecuritySettingsState) => void;
}

const securitySubscribers = new Set<SecuritySubscriberEntry>();

function resolveDefaultSecurityWindowTarget(): SecurityStorageWindowLike | null {
  const win = (globalThis as { window?: SecurityStorageWindowLike }).window;
  if (
    win &&
    typeof win.addEventListener === "function" &&
    typeof win.removeEventListener === "function"
  ) {
    return win;
  }
  return null;
}

function notifySecuritySubscribers(
  target: StorageLike | null,
  next: SecuritySettingsState,
): void {
  for (const entry of [...securitySubscribers]) {
    if (entry.storage !== target) {
      continue;
    }
    try {
      entry.listener(next);
    } catch {
      // 隔离单个订阅者异常，确保同窗口其他设置页继续同步。
    }
  }
}

export function subscribeSecuritySettings(
  listener: (next: SecuritySettingsState) => void,
  options: SubscribeSecuritySettingsOptions = {},
): () => void {
  const target = resolveBrowserStorage(options.storage);
  const entry: SecuritySubscriberEntry = { storage: target, listener };
  securitySubscribers.add(entry);

  const windowTarget =
    options.windowTarget !== undefined
      ? options.windowTarget
      : options.storage === undefined
        ? resolveDefaultSecurityWindowTarget()
        : null;

  const onStorageEvent = (event: SecurityStorageEventLike): void => {
    if (event.key !== null && event.key !== SECURITY_SETTINGS_KEY) {
      return;
    }
    try {
      listener(readSecuritySettings(options.storage));
    } catch {
      // 忽略异常监听回调，不破坏浏览器 storage 事件分发。
    }
  };

  if (windowTarget) {
    windowTarget.addEventListener("storage", onStorageEvent);
  }

  return () => {
    securitySubscribers.delete(entry);
    if (windowTarget) {
      windowTarget.removeEventListener("storage", onStorageEvent);
    }
  };
}

export interface SecretVaultRefItem {
  readonly name: string;
  readonly note: string;
  readonly hint: string;
  readonly configured: true;
}

export const DEFAULT_GENERAL_SETTINGS: GeneralSettingsState = Object.freeze({
  language: "zh-CN",
  country: "auto",
  uiZoom: 1,
  closeToBackground: true,
  autoRecoverOnCrash: true,
  showTimeline: false,
  showSendTime: false,
  liveFollow: true,
  agentTeam: true,
  editor: defaultEditor,
  voiceStyle: "default",
  notificationsEnabled: true,
  proxyEnabled: false,
  proxyUrl: "",
  proxyPort: 8899,
  riskReview: false,
  newTaskPolicy: "ask",
  proactivity: "default",
  gitApproval: "never",
  commitAttribution: true,
  dynamicWorkflows: true,
  ultracodeKeyword: true,
  workflowScale: "medium",
  dailyBrief: false,
  mcpPolicies: Object.freeze({}),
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

export function normalizeCountryPreference(raw: unknown): CountryPreference {
  const text = String(raw ?? "").trim();
  if (text.toLowerCase() === "auto") {
    return "auto";
  }
  const value = text.toUpperCase();
  return COUNTRY_CHOICES.includes(value as CountryPreference)
    ? value as CountryPreference
    : "auto";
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
 * 同步写入 `openlumind.ui-zoom` 与根节点 `--ui-zoom` / `style.zoom`。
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

export function normalizeVoiceStyle(value: unknown): GeneralSettingsState["voiceStyle"] {
  return value === "professional" || value === "natural" || value === "playful" ? value : "default";
}

export function normalizeNewTaskPolicy(value: unknown): NewTaskPolicy {
  return value === "here" || value === "new-session" ? value : "ask";
}

export function normalizeProactivity(value: unknown): Proactivity {
  return value === "high" ? "high" : "default";
}

export function normalizeGitApprovalLevel(value: unknown): GitApprovalLevel {
  return value === "every-step" || value === "before-push" ? value : "never";
}

export function normalizeWorkflowScale(value: unknown): WorkflowScale {
  if (value === "unrestricted" || value === "small" || value === "large") return value;
  return "medium";
}

export function normalizeMcpPolicies(value: unknown): Readonly<Record<string, McpServerPolicy>> {
  if (!value || typeof value !== "object" || Array.isArray(value)) return Object.freeze({});
  const out: Record<string, McpServerPolicy> = {};
  for (const [server, policy] of Object.entries(value as Record<string, unknown>)) {
    const name = server.trim();
    if (!name) continue;
    if (policy === "read" || policy === "ask" || policy === "act") out[name] = policy;
  }
  return Object.freeze(out);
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
    country: normalizeCountryPreference(
      raw.country ?? readString(target, "lumind-ide-country") ?? DEFAULT_GENERAL_SETTINGS.country,
    ),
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
    showSendTime: raw.showSendTime === true,
    liveFollow:
      typeof raw.liveFollow === "boolean"
        ? raw.liveFollow
        : DEFAULT_GENERAL_SETTINGS.liveFollow,
    agentTeam:
      typeof raw.agentTeam === "boolean"
        ? raw.agentTeam
        : DEFAULT_GENERAL_SETTINGS.agentTeam,
    editor: readEditorPreferences(raw.editor),
    voiceStyle: normalizeVoiceStyle(raw.voiceStyle),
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
    riskReview: raw.riskReview === true,
    newTaskPolicy: normalizeNewTaskPolicy(raw.newTaskPolicy),
    proactivity: normalizeProactivity(raw.proactivity),
    gitApproval: normalizeGitApprovalLevel(raw.gitApproval),
    commitAttribution:
      typeof raw.commitAttribution === "boolean"
        ? raw.commitAttribution
        : DEFAULT_GENERAL_SETTINGS.commitAttribution,
    dynamicWorkflows:
      typeof raw.dynamicWorkflows === "boolean"
        ? raw.dynamicWorkflows
        : DEFAULT_GENERAL_SETTINGS.dynamicWorkflows,
    ultracodeKeyword:
      typeof raw.ultracodeKeyword === "boolean"
        ? raw.ultracodeKeyword
        : DEFAULT_GENERAL_SETTINGS.ultracodeKeyword,
    workflowScale: normalizeWorkflowScale(raw.workflowScale),
    dailyBrief: raw.dailyBrief === true,
    mcpPolicies: normalizeMcpPolicies(raw.mcpPolicies),
  };
}

export function writeGeneralSettings(
  next: GeneralSettingsState,
  storage?: StorageLike | null,
): GeneralSettingsState {
  const normalized: GeneralSettingsState = {
    language: normalizeUiLanguage(next.language),
    country: normalizeCountryPreference(next.country),
    uiZoom: clampUiZoom(next.uiZoom),
    closeToBackground: Boolean(next.closeToBackground),
    autoRecoverOnCrash: Boolean(next.autoRecoverOnCrash),
    showTimeline: Boolean(next.showTimeline),
    showSendTime: Boolean(next.showSendTime),
    liveFollow: Boolean(next.liveFollow),
    agentTeam: Boolean(next.agentTeam),
    editor: readEditorPreferences(next.editor),
    voiceStyle: normalizeVoiceStyle(next.voiceStyle),
    notificationsEnabled: Boolean(next.notificationsEnabled),
    proxyEnabled: Boolean(next.proxyEnabled),
    proxyUrl: String(next.proxyUrl ?? "").trim(),
    proxyPort: clampPort(next.proxyPort, DEFAULT_GENERAL_SETTINGS.proxyPort),
    riskReview: Boolean(next.riskReview),
    newTaskPolicy: normalizeNewTaskPolicy(next.newTaskPolicy),
    proactivity: normalizeProactivity(next.proactivity),
    gitApproval: normalizeGitApprovalLevel(next.gitApproval),
    commitAttribution: Boolean(next.commitAttribution),
    dynamicWorkflows: Boolean(next.dynamicWorkflows),
    ultracodeKeyword: Boolean(next.ultracodeKeyword),
    workflowScale: normalizeWorkflowScale(next.workflowScale),
    dailyBrief: Boolean(next.dailyBrief),
    mcpPolicies: normalizeMcpPolicies(next.mcpPolicies),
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
  notifySecuritySubscribers(target, normalized);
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

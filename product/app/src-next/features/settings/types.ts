/**
 * 全窗口设置页契约与解耦 Port 类型定义。
 * 依赖边界：仅依赖 core/registry 与 react 类型，严禁导入 features/preferences 或任何其他 features/*。
 */

import type { ReactNode } from "react";
import type { PermissionStatus, ProxyStatus } from "../../core/ipc";
import type { SettingsTabContribution } from "../../core/registry";
import type { StorageLike } from "../../core/storage";
import type {
  GeneralSettingsState,
  McpServerPolicy,
  SecuritySettingsState,
  UiLanguage,
} from "./settingsPrefs";

export const SETTINGS_THEME_MODES = ["system", "light", "dark"] as const;
export const SETTINGS_RESOLVED_THEMES = ["light", "dark"] as const;

export const SETTINGS_READING_FONTS = ["系统黑体", "宋体", "楷体"] as const;
export const SETTINGS_READING_SIZES = [14, 15, 16, 17, 18, 19, 20] as const;
export const SETTINGS_READING_WIDTHS = [34, 38, 42, 48, 56] as const;
export const SETTINGS_READING_LEADINGS = [1.5, 1.6, 1.7, 1.8, 1.9, 2] as const;
export const SETTINGS_READING_GAPS = [8, 10, 12, 14, 16, 18, 20, 24] as const;
export const SETTINGS_READING_PALETTES = [
  "松烟玫瑰",
  "千里青绿",
  "羊绒焦糖",
  "单色",
] as const;
export const SETTINGS_READING_CODE_THEMES = ["跟随界面", "瓷白", "石墨"] as const;

export const SETTINGS_READING_DENSITIES = Object.freeze({
  紧凑: [1.6, 10] as const,
  标准: [1.7, 12] as const,
  舒适: [2, 18] as const,
});

export type ThemeMode = (typeof SETTINGS_THEME_MODES)[number];
export type ResolvedTheme = (typeof SETTINGS_RESOLVED_THEMES)[number];

export type ReadingFont = (typeof SETTINGS_READING_FONTS)[number];
export type ReadingSize = (typeof SETTINGS_READING_SIZES)[number];
export type ReadingWidth = (typeof SETTINGS_READING_WIDTHS)[number];
export type ReadingLeading = (typeof SETTINGS_READING_LEADINGS)[number];
export type ReadingGap = (typeof SETTINGS_READING_GAPS)[number];
export type ReadingPalette = (typeof SETTINGS_READING_PALETTES)[number];
export type ReadingCodeTheme = (typeof SETTINGS_READING_CODE_THEMES)[number];
export type ReadingDensityPreset = keyof typeof SETTINGS_READING_DENSITIES;
export type ReadingDensityValue = ReadingDensityPreset | "自定义";

export interface ReadingPreferencesSnapshot {
  readonly font: ReadingFont;
  readonly size: ReadingSize;
  readonly width: ReadingWidth;
  readonly leading: ReadingLeading;
  readonly gap: ReadingGap;
  readonly palette: ReadingPalette;
  readonly code: ReadingCodeTheme;
}

export interface AppearanceSnapshot {
  readonly reading: ReadingPreferencesSnapshot;
  readonly density: ReadingDensityValue;
  readonly themeMode: ThemeMode;
  readonly resolvedTheme: ResolvedTheme;
}

export type ReadingPreferencesPatch = Partial<ReadingPreferencesSnapshot>;

/**
 * 由 app/ 装配层注入的外观与阅读偏好端口，彻底隔离 features/settings 与 features/preferences。
 */
export interface AppearanceSettingsPort {
  readonly layout?: "ide" | "desktop";
  readonly onLayout?: (layout: "ide" | "desktop") => void;
  readonly entry?: "layout" | "reading";
  readonly request?: number;
  readonly snapshot: AppearanceSnapshot;
  readonly materialActive?: boolean;
  readonly storageStatus?: string;
  readonly onUpdate: (patch: ReadingPreferencesPatch) => void;
  readonly onApplyDensity?: (preset: ReadingDensityPreset) => void;
  readonly onReset: () => void;
  readonly onSetThemeMode: (mode: ThemeMode) => void;
}

/**
 * 由 app/ 装配层注入的应用元信息（版本号禁止在 features/settings 内硬编码）。
 */
export interface SettingsAppMetadata {
  readonly brandName: string;
  readonly version: string;
  readonly track: string;
  readonly developer?: string;
  readonly platform?: string;
}

/**
 * 由 app/ 装配层注入的通用设置端口（全部字段可选，支持单独依赖注入与测试）。
 */
export interface GeneralSettingsPort {
  readonly editor?: GeneralSettingsState["editor"];
  readonly voiceStyle?: GeneralSettingsState["voiceStyle"];
  readonly preferences?: Pick<ReturnType<typeof import("./generalPreferences").createGeneralPreferences>,
    "subscribe" | "getSnapshot" | "update"> & { flush?(): Promise<void> };
  readonly readUiLanguage?: () => Promise<unknown>;
  readonly saveUiLanguage?: (language: UiLanguage) => Promise<unknown>;
  readonly readCountry?: () => Promise<unknown>;
  readonly getProxyStatus?: () => Promise<ProxyStatus>;
  readonly setSystemProxy?: (args: {
    enable: boolean;
    port: number;
    generation: number;
  }) => Promise<void>;
  readonly onChange?: (next: GeneralSettingsState) => void;
}

/**
 * 由 app/ 装配层注入的安全设置端口（凭据库仅暴露引用名与状态，绝不传递明文）。
 */
export interface SecuritySettingsPort {
  readonly workspaceRoots?: readonly string[];
  readonly listSecretVault?: () => Promise<unknown>;
  readonly getPermissionStatus?: () => Promise<PermissionStatus>;
  readonly isSandboxAvailable?: () => Promise<boolean>;
  readonly onChange?: (next: SecuritySettingsState) => void;
}

export interface AgentMcpServerView {
  readonly name: string;
  readonly enabled: boolean;
  readonly connected: boolean;
  readonly toolCount: number;
  readonly readOnlyCount: number;
  readonly policy: McpServerPolicy;
}

export interface AgentWorktreeView {
  readonly path: string;
  readonly name: string;
  readonly branch: string;
  readonly kind: string;
  readonly locked: boolean;
  readonly uncommitted: number;
  readonly ahead: number;
  readonly bytes: number;
}

export interface AgentPendingDraftView {
  readonly sessionId: string;
  readonly sessionTitle?: string;
  readonly preview: string;
}

export interface AgentBackgroundScheduleView {
  readonly state: string;
  readonly enabled: boolean;
  readonly wakeAt: number | null;
  readonly reason?: string | null;
}

/**
 * 智能体页运行态端口：MCP 连接权限与留下来的工作树来自真实宿主，
 * features/settings 不直接依赖 McpStore / GitStore。
 */
export interface AgentSettingsPort {
  readonly mcpServers?: readonly AgentMcpServerView[];
  readonly onSetMcpPolicy?: (server: string, policy: McpServerPolicy) => void;
  readonly onOpenMcpTab?: () => void;
  readonly worktrees?: readonly AgentWorktreeView[];
  readonly worktreesStatus?: "idle" | "loading" | "ready" | "no-repo" | "error";
  readonly worktreesError?: string | null;
  readonly worktreeBusy?: string | null;
  readonly onRefreshWorktrees?: () => void | Promise<unknown>;
  readonly onRemoveWorktree?: (worktree: AgentWorktreeView) => void | Promise<unknown>;
  /** 断流草稿；undefined 表示当前环境无法读取（如浏览器预览）。 */
  readonly pendingDrafts?: readonly AgentPendingDraftView[];
  readonly onResumePendingDraft?: (sessionId: string) => void | Promise<unknown>;
  /** OL8 后台定时槽真实状态；undefined 表示不可用，null 表示读取失败。 */
  readonly backgroundSchedule?: AgentBackgroundScheduleView | null;
}

export interface UpdaterSettingsViewState {
  readonly status:
    | "idle"
    | "checking"
    | "available"
    | "up-to-date"
    | "downloading"
    | "ready"
    | "error"
    | "disabled";
  readonly currentVersion: string;
  readonly message: string | null;
  readonly error: string | null;
  readonly availableVersion?: string | null;
  readonly progressPercent?: number | null;
}

/**
 * 由 app/ 装配层注入的应用更新状态机端口（诚实展示 disabled / up-to-date / available / error）。
 */
export interface UpdaterSettingsPort {
  readonly state: UpdaterSettingsViewState;
  readonly onCheckUpdates: () => void | Promise<unknown>;
  readonly onDownloadAndInstall?: () => void | Promise<unknown>;
  readonly onRelaunch?: () => void | Promise<unknown>;
}

export interface SettingsTabComponentProps {
  readonly tab: SettingsTabContribution;
  readonly appearancePort?: AppearanceSettingsPort;
  readonly generalPort?: GeneralSettingsPort;
  readonly securityPort?: SecuritySettingsPort;
  readonly agentPort?: AgentSettingsPort;
  readonly updaterPort?: UpdaterSettingsPort;
  readonly mcpSlot?: ReactNode;
  readonly skillsSlot?: ReactNode;
  readonly extensionsSlot?: ReactNode;
  readonly workspaceRoots?: readonly string[];
  readonly storage?: StorageLike | null;
  readonly appMetadata?: SettingsAppMetadata;
  /** 仅在同一设置全窗口内跳转到另一个真实页签；旧 tab id / 别名由 SettingsPage 统一归一化。 */
  readonly onOpenTab?: (tabId: string) => void;
}

export const DEFAULT_APPEARANCE_SNAPSHOT: AppearanceSnapshot = Object.freeze({
  reading: Object.freeze({
    font: "系统黑体",
    size: 16,
    width: 42,
    leading: 1.7,
    gap: 12,
    palette: "松烟玫瑰",
    code: "跟随界面",
  }),
  density: "标准",
  themeMode: "system",
  resolvedTheme: "light",
});

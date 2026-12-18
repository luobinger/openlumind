/**
 * 不可更改的既有 localStorage 键名常量。
 *
 * 兼容性红线（见 15_前端纯源码化重构架构与开发指南 §3.3）：
 * 纯源码前端必须无缝读取并写回老用户本地已有偏好与折叠状态，严禁擅自修改下列键名。
 */

/** 阅读排版与 V3 配色偏好 JSON（ui/preferences.js） */
export const READING_PREFERENCES_KEY = "openlumind.reading.v1" as const;

/** 是否跟随系统深浅主题（"1" | "0"，ui/preferences.js） */
export const FOLLOW_SYSTEM_THEME_KEY = "openlumind.followSystem" as const;

/** 已解析的界面深浅主题（"light" | "dark"，ui/preferences.js 与基线共用） */
export const UI_THEME_KEY = "michael-ide.ui-theme" as const;

/** 界面整体缩放比例（0.5 ~ 2，app/firstFrame.ts & boot.jsx） */
export const UI_ZOOM_KEY = "michael-ide.ui-zoom" as const;

/** Agent 侧栏「近期对话」时间分段折叠集合 JSON string[]（ui/sidebar.js） */
export const SIDEBAR_TIME_COLLAPSED_KEY = "ol_sidebar_time_collapsed_v1" as const;

/** 设置页内容分组折叠映射 JSON Record<string, boolean>（ui/settings.js） */
export const SETTINGS_GROUPS_KEY = "ol_settings_groups_v1" as const;

/** 设置页左栏导航分组折叠映射 JSON Record<string, boolean>（ui/settings.js） */
export const SETTINGS_NAV_COLLAPSED_KEY = "ol_settings_nav_collapsed_v1" as const;

export const LEGACY_STORAGE_KEYS = Object.freeze({
  readingPreferences: READING_PREFERENCES_KEY,
  followSystemTheme: FOLLOW_SYSTEM_THEME_KEY,
  uiTheme: UI_THEME_KEY,
  uiZoom: UI_ZOOM_KEY,
  sidebarTimeCollapsed: SIDEBAR_TIME_COLLAPSED_KEY,
  settingsGroups: SETTINGS_GROUPS_KEY,
  settingsNavCollapsed: SETTINGS_NAV_COLLAPSED_KEY,
});

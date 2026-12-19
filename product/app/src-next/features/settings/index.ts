/**
 * 全窗口设置页对外导出桶。
 * 依赖边界：严禁导入 features/preferences 或任何其他 features/*。
 */

export {
  DEFAULT_APPEARANCE_SNAPSHOT,
  SETTINGS_READING_CODE_THEMES,
  SETTINGS_READING_DENSITIES,
  SETTINGS_READING_FONTS,
  SETTINGS_READING_GAPS,
  SETTINGS_READING_LEADINGS,
  SETTINGS_READING_PALETTES,
  SETTINGS_READING_SIZES,
  SETTINGS_READING_WIDTHS,
  SETTINGS_RESOLVED_THEMES,
  SETTINGS_THEME_MODES,
  type AppearanceSettingsPort,
  type AppearanceSnapshot,
  type GeneralSettingsPort,
  type ReadingCodeTheme,
  type ReadingDensityPreset,
  type ReadingDensityValue,
  type ReadingFont,
  type ReadingGap,
  type ReadingLeading,
  type ReadingPalette,
  type ReadingPreferencesPatch,
  type ReadingPreferencesSnapshot,
  type ReadingSize,
  type ReadingWidth,
  type ResolvedTheme,
  type SecuritySettingsPort,
  type SettingsAppMetadata,
  type SettingsTabComponentProps,
  type ThemeMode,
  type UpdaterSettingsPort,
  type UpdaterSettingsViewState,
} from "./types";

export {
  DEFAULT_GENERAL_SETTINGS,
  DEFAULT_SECURITY_SETTINGS,
  GENERAL_SETTINGS_KEY,
  SECURITY_SETTINGS_KEY,
  UI_ZOOM_MAX,
  UI_ZOOM_MIN,
  UI_ZOOM_PRESETS,
  applyUiZoomToDocument,
  clampUiZoom,
  maskSecretVaultItems,
  normalizeApprovalMode,
  normalizeUiLanguage,
  readGeneralSettings,
  readSecuritySettings,
  readUiZoom,
  writeGeneralSettings,
  writeSecuritySettings,
  type ApprovalMode,
  type GeneralSettingsState,
  type SecretVaultRefItem,
  type SecuritySettingsState,
  type UiLanguage,
  type ZoomStyleTarget,
} from "./settingsPrefs";

export {
  DEFAULT_COLLAPSED_GROUP_TITLES,
  SETTINGS_RAIL_COLLAPSED_KEY,
  filterSettingsTabs,
  makeSettingsGroupKey,
  readSettingsGroupsState,
  readSettingsNavCollapsedState,
  readSettingsRailCollapsed,
  resolveNavGroupCollapsed,
  setSettingsGroupCollapsedState,
  setSettingsNavGroupCollapsedState,
  setSettingsRailCollapsed,
  shouldDefaultCollapseSettingsGroup,
  writeSettingsGroupsState,
  writeSettingsNavCollapsedState,
  type SettingsFilterResult,
  type SettingsNavGroup,
  type SettingsTabDescriptor,
} from "./settingsModel";

export {
  DEFAULT_SETTINGS_TAB_SPECS,
  createSettingsTabLoader,
  getSettingsTabVisualSpec,
  registerDefaultSettingsTabs,
  type SettingsTabVisualSpec,
} from "./defaultSettingsTabs";

export { AppearanceTab } from "./AppearanceTab";
export { createGeneralPreferences } from "./generalPreferences";
export { GeneralTab } from "./GeneralTab";
export { SecurityTab } from "./SecurityTab";
export { ShortcutsTab } from "./ShortcutsTab";
export { ExtensionsTab, type ExtensionsTabProps } from "./ExtensionsTab";
export { AboutTab } from "./AboutTab";
export { PlaceholderTab } from "./PlaceholderTab";
export { SettingsPage, type SettingsPageProps } from "./SettingsPage";

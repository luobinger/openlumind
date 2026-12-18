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
  type SettingsAppMetadata,
  type SettingsTabComponentProps,
  type ThemeMode,
} from "./types";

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
  getSettingsTabVisualSpec,
  registerDefaultSettingsTabs,
  type SettingsTabVisualSpec,
} from "./defaultSettingsTabs";

export { AppearanceTab } from "./AppearanceTab";
export { AboutTab } from "./AboutTab";
export { PlaceholderTab } from "./PlaceholderTab";
export { SettingsPage, type SettingsPageProps } from "./SettingsPage";

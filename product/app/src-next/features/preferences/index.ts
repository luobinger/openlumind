/**
 * features/preferences 聚合导出入口。
 */

export {
  DEFAULT_READING_PREFERENCES,
  READING_CODE_THEMES,
  READING_DENSITIES,
  READING_FONTS,
  READING_GAPS,
  READING_LEADINGS,
  READING_PALETTES,
  READING_SIZES,
  READING_WIDTHS,
  RESOLVED_THEMES,
  THEME_MODES,
  type PreferencesSnapshot,
  type ReadingCodeTheme,
  type ReadingDensityPreset,
  type ReadingDensityValue,
  type ReadingFont,
  type ReadingGap,
  type ReadingLeading,
  type ReadingPalette,
  type ReadingPreferences,
  type ReadingPreferencesPatch,
  type ReadingSize,
  type ReadingWidth,
  type ResolvedTheme,
  type ThemeMode,
} from "./types";

export {
  areReadingPreferencesEqual,
  clampToAllowedNumber,
  normalizeReadingPreferences,
  normalizeThemeState,
  resolveDensityPreset,
} from "./normalize";

export { applyPreferencesToDocument, type DocumentRootLike } from "./domSync";

export {
  createPreferencesStore,
  preferencesStore,
  type CreatePreferencesStoreOptions,
  type MediaQueryListLike,
  type PreferencesStore,
  type StorageEventLike,
  type WindowEventTargetLike,
} from "./preferencesStore";

export {
  createWindowMaterialSync,
  normalizeMaterialState,
  resolveMaterialTheme,
  shouldEnableMaterial,
  type MaterialRootLike,
  type MaterialSyncInvoker,
  type MaterialSyncState,
  type WindowFocusTargetLike,
  type WindowMaterialController,
  type WindowMaterialSyncOptions,
} from "./windowMaterialSync";

export {
  readSettingsGroupsCollapsed,
  readSettingsNavCollapsed,
  readSidebarTimeCollapsed,
  setSettingsGroupCollapsed,
  setSettingsNavCollapsed,
  toggleSidebarTimeBucket,
  writeSettingsGroupsCollapsed,
  writeSettingsNavCollapsed,
  writeSidebarTimeCollapsed,
} from "./uiStateStores";

export { usePreferences } from "./usePreferences";

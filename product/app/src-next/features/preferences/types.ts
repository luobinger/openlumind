/**
 * V3 阅读排版与界面主题强类型定义（100% 对齐 ui/preferences.js 与 ui/reading.css）。
 */

export const READING_FONTS = ["系统黑体", "宋体", "楷体"] as const;
export const READING_SIZES = [14, 15, 16, 17, 18, 19, 20] as const;
export const READING_WIDTHS = [34, 38, 42, 48, 56] as const;
export const READING_LEADINGS = [1.5, 1.6, 1.7, 1.8, 1.9, 2] as const;
export const READING_GAPS = [8, 10, 12, 14, 16, 18, 20, 24] as const;
export const READING_PALETTES = ["松烟玫瑰", "千里青绿", "羊绒焦糖", "单色"] as const;
export const READING_CODE_THEMES = ["跟随界面", "瓷白", "石墨"] as const;

export const READING_DENSITIES = Object.freeze({
  紧凑: [1.6, 10] as const,
  标准: [1.7, 12] as const,
  舒适: [2, 18] as const,
});

export const THEME_MODES = ["system", "light", "dark"] as const;
export const RESOLVED_THEMES = ["light", "dark"] as const;

export type ReadingFont = (typeof READING_FONTS)[number];
export type ReadingSize = (typeof READING_SIZES)[number];
export type ReadingWidth = (typeof READING_WIDTHS)[number];
export type ReadingLeading = (typeof READING_LEADINGS)[number];
export type ReadingGap = (typeof READING_GAPS)[number];
export type ReadingPalette = (typeof READING_PALETTES)[number];
export type ReadingCodeTheme = (typeof READING_CODE_THEMES)[number];
export type ReadingDensityPreset = keyof typeof READING_DENSITIES;
export type ReadingDensityValue = ReadingDensityPreset | "自定义";

export type ThemeMode = (typeof THEME_MODES)[number];
export type ResolvedTheme = (typeof RESOLVED_THEMES)[number];

export interface ReadingPreferences {
  readonly font: ReadingFont;
  readonly size: ReadingSize;
  readonly width: ReadingWidth;
  readonly leading: ReadingLeading;
  readonly gap: ReadingGap;
  readonly palette: ReadingPalette;
  readonly code: ReadingCodeTheme;
}

export type ReadingPreferencesPatch = Partial<ReadingPreferences>;

export interface PreferencesSnapshot {
  readonly reading: ReadingPreferences;
  readonly density: ReadingDensityValue;
  readonly themeMode: ThemeMode;
  readonly resolvedTheme: ResolvedTheme;
}

export const DEFAULT_READING_PREFERENCES: ReadingPreferences = Object.freeze({
  font: "系统黑体",
  size: 16,
  width: 42,
  leading: 1.7,
  gap: 12,
  palette: "松烟玫瑰",
  code: "跟随界面",
});

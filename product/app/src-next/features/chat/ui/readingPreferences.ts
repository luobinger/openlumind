import {
  READING_PREFERENCES_KEY,
  createStorageAdapter,
  type StorageLike,
} from "../../../core/storage";

export const READING_DIALOG_FONTS = ["系统黑体", "宋体", "楷体"] as const;
export const READING_DIALOG_SIZES = [14, 15, 16, 17, 18, 19, 20] as const;
export const READING_DIALOG_WIDTHS = [34, 38, 42, 48, 56] as const;
export const READING_DIALOG_LEADINGS = [1.5, 1.6, 1.7, 1.8, 1.9, 2] as const;
export const READING_DIALOG_GAPS = [8, 10, 12, 14, 16, 18, 20, 24] as const;
export const READING_DIALOG_PALETTES = [
  "松烟玫瑰",
  "千里青绿",
  "羊绒焦糖",
  "单色",
] as const;
export const READING_DIALOG_CODE_THEMES = ["跟随界面", "瓷白", "石墨"] as const;

export const READING_DIALOG_DENSITIES = Object.freeze({
  紧凑: [1.6, 10],
  标准: [1.7, 12],
  舒适: [2, 18],
} as const);

export type ReadingDialogFont = (typeof READING_DIALOG_FONTS)[number];
export type ReadingDialogSize = (typeof READING_DIALOG_SIZES)[number];
export type ReadingDialogWidth = (typeof READING_DIALOG_WIDTHS)[number];
export type ReadingDialogLeading = (typeof READING_DIALOG_LEADINGS)[number];
export type ReadingDialogGap = (typeof READING_DIALOG_GAPS)[number];
export type ReadingDialogPalette = (typeof READING_DIALOG_PALETTES)[number];
export type ReadingDialogCodeTheme = (typeof READING_DIALOG_CODE_THEMES)[number];
export type ReadingDialogDensityPreset = keyof typeof READING_DIALOG_DENSITIES;
export type ReadingDialogDensityValue = ReadingDialogDensityPreset | "自定义";
export const READING_DIALOG_DENSITY_PRESETS = Object.keys(
  READING_DIALOG_DENSITIES,
) as readonly ReadingDialogDensityPreset[];

export interface ReadingDialogPreferences {
  readonly font: ReadingDialogFont;
  readonly size: ReadingDialogSize;
  readonly width: ReadingDialogWidth;
  readonly leading: ReadingDialogLeading;
  readonly gap: ReadingDialogGap;
  readonly palette: ReadingDialogPalette;
  readonly code: ReadingDialogCodeTheme;
}

export const DEFAULT_READING_DIALOG_PREFERENCES: ReadingDialogPreferences =
  Object.freeze({
    font: "系统黑体",
    size: 16,
    width: 42,
    leading: 1.7,
    gap: 12,
    palette: "松烟玫瑰",
    code: "跟随界面",
  });

export interface ReadingDialogRootLike {
  readonly dataset: Record<string, string | undefined>;
  readonly style: {
    setProperty(name: string, value: string): void;
  };
}

export interface ReadingDialogSaveResult {
  readonly ok: boolean;
  readonly status: string;
  readonly preferences: ReadingDialogPreferences;
}

function pickAllowed<T>(value: unknown, allowed: readonly T[], fallback: T): T {
  return allowed.includes(value as T) ? (value as T) : fallback;
}

export function normalizeReadingDialogPreferences(
  raw: unknown,
): ReadingDialogPreferences {
  const source =
    raw && typeof raw === "object" && !Array.isArray(raw)
      ? (raw as Record<string, unknown>)
      : {};
  return {
    font: pickAllowed(
      source.font,
      READING_DIALOG_FONTS,
      DEFAULT_READING_DIALOG_PREFERENCES.font,
    ),
    size: pickAllowed(
      source.size,
      READING_DIALOG_SIZES,
      DEFAULT_READING_DIALOG_PREFERENCES.size,
    ),
    width: pickAllowed(
      source.width,
      READING_DIALOG_WIDTHS,
      DEFAULT_READING_DIALOG_PREFERENCES.width,
    ),
    leading: pickAllowed(
      source.leading,
      READING_DIALOG_LEADINGS,
      DEFAULT_READING_DIALOG_PREFERENCES.leading,
    ),
    gap: pickAllowed(
      source.gap,
      READING_DIALOG_GAPS,
      DEFAULT_READING_DIALOG_PREFERENCES.gap,
    ),
    palette: pickAllowed(
      source.palette,
      READING_DIALOG_PALETTES,
      DEFAULT_READING_DIALOG_PREFERENCES.palette,
    ),
    code: pickAllowed(
      source.code,
      READING_DIALOG_CODE_THEMES,
      DEFAULT_READING_DIALOG_PREFERENCES.code,
    ),
  };
}

export function resolveReadingDialogDensity(
  preferences: ReadingDialogPreferences,
): ReadingDialogDensityValue {
  for (const [name, [leading, gap]] of Object.entries(
    READING_DIALOG_DENSITIES,
  ) as Array<[ReadingDialogDensityPreset, readonly [number, number]]>) {
    if (preferences.leading === leading && preferences.gap === gap) {
      return name;
    }
  }
  return "自定义";
}

export function applyReadingDialogDensity(
  preferences: ReadingDialogPreferences,
  preset: ReadingDialogDensityPreset,
): ReadingDialogPreferences {
  const [leading, gap] = READING_DIALOG_DENSITIES[preset];
  return normalizeReadingDialogPreferences({ ...preferences, leading, gap });
}

export function applyReadingDialogPreferencesToDocument(
  preferences: ReadingDialogPreferences,
  root: ReadingDialogRootLike | null | undefined = (
    globalThis as { document?: { documentElement?: ReadingDialogRootLike } }
  ).document?.documentElement,
): void {
  if (!root) {
    return;
  }
  root.style.setProperty("--ol-size", `${preferences.size}px`);
  root.style.setProperty("--ol-leading", String(preferences.leading));
  root.style.setProperty("--ol-gap", `${preferences.gap}px`);
  root.style.setProperty("--ol-width", `${preferences.width}em`);
  root.dataset.olFont = preferences.font;
  root.dataset.olPalette = preferences.palette;
  root.dataset.olCode = preferences.code;
}

export function readReadingDialogPreferences(
  storage?: StorageLike | null,
): ReadingDialogPreferences {
  const adapter = createStorageAdapter(storage);
  return normalizeReadingDialogPreferences(
    adapter.readJson<unknown>(READING_PREFERENCES_KEY, null),
  );
}

function notifyPreferencesChanged(
  preferences: ReadingDialogPreferences,
): void {
  const scope = globalThis as {
    dispatchEvent?: (event: Event) => boolean;
    StorageEvent?: typeof StorageEvent;
  };
  if (
    typeof scope.dispatchEvent !== "function" ||
    typeof scope.StorageEvent !== "function"
  ) {
    return;
  }
  scope.dispatchEvent(
    new scope.StorageEvent("storage", {
      key: READING_PREFERENCES_KEY,
      newValue: JSON.stringify(preferences),
    }),
  );
}

export function saveReadingDialogPreferences(
  preferences: ReadingDialogPreferences,
  options: {
    readonly storage?: StorageLike | null;
    readonly root?: ReadingDialogRootLike | null;
  } = {},
): ReadingDialogSaveResult {
  const normalized = normalizeReadingDialogPreferences(preferences);
  applyReadingDialogPreferencesToDocument(normalized, options.root);
  const adapter = createStorageAdapter(options.storage);
  const written = adapter.writeJson(READING_PREFERENCES_KEY, normalized);
  if (!written.ok) {
    return {
      ok: false,
      status: "无法保存，仅本次生效",
      preferences: normalized,
    };
  }
  notifyPreferencesChanged(normalized);
  return {
    ok: true,
    status: "已保存到本机",
    preferences: normalized,
  };
}

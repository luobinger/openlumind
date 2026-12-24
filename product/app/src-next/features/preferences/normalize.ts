/**
 * 边界防腐蚀归一化：把老用户 openlumind.reading.v1、越界数值或损坏对象安全收敛为合法 ReadingPreferences。
 */

import {
  DEFAULT_READING_PREFERENCES,
  READING_CODE_THEMES,
  READING_DENSITIES,
  READING_FONTS,
  READING_GAPS,
  READING_LEADINGS,
  READING_PALETTES,
  READING_SIZES,
  READING_WIDTHS,
  type ReadingDensityPreset,
  type ReadingDensityValue,
  type ReadingPreferences,
  type ResolvedTheme,
  type ThemeMode,
} from "./types";

function pickStringOption<T extends string>(
  value: unknown,
  allowed: readonly T[],
  fallback: T,
): T {
  return typeof value === "string" && (allowed as readonly string[]).includes(value)
    ? (value as T)
    : fallback;
}

/**
 * 将有限数字夹紧并吸附到最近的合法档位；非数字 / NaN / Infinity 回退默认值。
 */
export function clampToAllowedNumber<T extends number>(
  value: unknown,
  allowed: readonly T[],
  fallback: T,
): T {
  if (typeof value !== "number" || !Number.isFinite(value) || allowed.length === 0) {
    return fallback;
  }
  if ((allowed as readonly number[]).includes(value)) {
    return value as T;
  }

  let best = allowed[0]!;
  let bestDist = Math.abs(value - best);
  for (let i = 1; i < allowed.length; i += 1) {
    const candidate = allowed[i]!;
    const dist = Math.abs(value - candidate);
    if (dist < bestDist) {
      best = candidate;
      bestDist = dist;
    }
  }
  return best;
}

export function normalizeReadingPreferences(raw: unknown): ReadingPreferences {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) {
    return DEFAULT_READING_PREFERENCES;
  }
  const obj = raw as Record<string, unknown>;
  const rawSize = obj.size !== undefined ? obj.size : obj.fontSize;

  return Object.freeze({
    font: pickStringOption(obj.font, READING_FONTS, DEFAULT_READING_PREFERENCES.font),
    size: clampToAllowedNumber(rawSize, READING_SIZES, DEFAULT_READING_PREFERENCES.size),
    width: clampToAllowedNumber(obj.width, READING_WIDTHS, DEFAULT_READING_PREFERENCES.width),
    leading: clampToAllowedNumber(
      obj.leading,
      READING_LEADINGS,
      DEFAULT_READING_PREFERENCES.leading,
    ),
    gap: clampToAllowedNumber(obj.gap, READING_GAPS, DEFAULT_READING_PREFERENCES.gap),
    palette: pickStringOption(
      obj.palette,
      READING_PALETTES,
      DEFAULT_READING_PREFERENCES.palette,
    ),
    code: pickStringOption(obj.code, READING_CODE_THEMES, DEFAULT_READING_PREFERENCES.code),
  });
}

export function resolveDensityPreset(
  reading: Pick<ReadingPreferences, "leading" | "gap">,
): ReadingDensityValue {
  const entries = Object.entries(READING_DENSITIES) as Array<
    [ReadingDensityPreset, readonly [number, number]]
  >;
  for (const [name, [leading, gap]] of entries) {
    if (reading.leading === leading && reading.gap === gap) {
      return name;
    }
  }
  return "自定义";
}

export function normalizeThemeState(
  rawTheme: unknown,
  rawFollowSystem: unknown,
  systemPrefersDark: boolean,
): { readonly themeMode: ThemeMode; readonly resolvedTheme: ResolvedTheme } {
  const followSystem = rawFollowSystem === "1" || rawFollowSystem === true;
  if (followSystem) {
    return {
      themeMode: "system",
      resolvedTheme: systemPrefersDark ? "dark" : "light",
    };
  }
  // 原版 main@6dc2a70e 首次启动默认深色外观。只有显式存过 "light" 才回浅色，
  // 空值视为尚未选择，跟随原版默认深色。
  const explicit: ResolvedTheme = rawTheme === "light" ? "light" : "dark";
  return {
    themeMode: explicit,
    resolvedTheme: explicit,
  };
}

export function areReadingPreferencesEqual(
  a: ReadingPreferences,
  b: ReadingPreferences,
): boolean {
  return (
    a.font === b.font &&
    a.size === b.size &&
    a.width === b.width &&
    a.leading === b.leading &&
    a.gap === b.gap &&
    a.palette === b.palette &&
    a.code === b.code
  );
}

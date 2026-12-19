/**
 * 界面语言目录与首帧初始值解析。
 *
 * 为什么只有 zh-CN / en-US：src-next 目前只发布了这两套完整词条，老前端的
 * ja/ko/de/es/pt/ru 语言包不能拿来冒充「已接入」——选了却还是中文/英文，
 * 比明确只提供两种语言更糟。
 *
 * 为什么默认不是跟随 navigator：原版曾用 `systemPreferredLocale()` 跟随系统，
 * 但 next 的通用设置页一直把「默认简体中文」写成用户可见承诺，且很多面板尚未翻译；
 * 系统语言是 en 时若自动切英文，用户会打开一个半中半英的界面。这里只恢复用户
 * 明确存过的偏好，没有存值就保持 zh-CN。用户在设置页选择后会立即落盘。
 */

export const SUPPORTED_LOCALES = ["zh-CN", "en-US"] as const;
export type UiLocale = (typeof SUPPORTED_LOCALES)[number];

/** 与老前端 `setLocale`/`initLocale` 共用的 localStorage 键。 */
export const LOCALE_STORAGE_KEY = "lumind-ide-locale" as const;

/**
 * 通用设置 JSON 的键（与 `features/settings/settingsPrefs.ts` 的 GENERAL_SETTINGS_KEY
 * 相同）。shared 层不能反向 import features，故在这里显式声明兼容键名。
 */
export const GENERAL_SETTINGS_STORAGE_KEY = "openlumind.general.v1" as const;

export interface LocaleStorageLike {
  getItem(key: string): string | null;
  setItem?(key: string, value: string): void;
}

/**
 * 把历史值 / 地区变体收敛到两套真实支持的界面语言：
 * `en`、`en_US`、`en-GB` → `en-US`；`zh`、`zh_CN`、`zh-TW` → `zh-CN`。
 * 其它值（例如老前端的 ja）回落到 fallback，绝不透传成「已支持」。
 */
export function normalizeLocale(raw: unknown, fallback: UiLocale = "zh-CN"): UiLocale {
  if (typeof raw !== "string") {
    return fallback;
  }
  const normalized = raw.trim().replace(/_/g, "-").toLowerCase();
  if (!normalized) {
    return fallback;
  }
  if (normalized === "en" || normalized.startsWith("en-")) {
    return "en-US";
  }
  if (normalized === "zh" || normalized.startsWith("zh-")) {
    return "zh-CN";
  }
  return fallback;
}

export function isSupportedLocale(raw: unknown): raw is UiLocale {
  if (typeof raw !== "string") {
    return false;
  }
  const normalized = raw.trim().replace(/_/g, "-").toLowerCase();
  return (
    normalized === "zh" ||
    normalized === "zh-cn" ||
    normalized === "en" ||
    normalized === "en-us"
  );
}

export function resolveStorage(storage?: LocaleStorageLike | null): LocaleStorageLike | null {
  if (storage !== undefined) {
    return storage;
  }
  try {
    const candidate = (globalThis as { localStorage?: LocaleStorageLike }).localStorage;
    return candidate ?? null;
  } catch {
    return null;
  }
}

function readStoredString(storage: LocaleStorageLike | null, key: string): string | null {
  if (!storage) {
    return null;
  }
  try {
    return storage.getItem(key);
  } catch {
    return null;
  }
}

function readGeneralLanguage(storage: LocaleStorageLike | null): string | null {
  const raw = readStoredString(storage, GENERAL_SETTINGS_STORAGE_KEY);
  if (!raw) {
    return null;
  }
  try {
    const parsed = JSON.parse(raw) as { language?: unknown };
    return typeof parsed?.language === "string" ? parsed.language : null;
  } catch {
    return null;
  }
}

export interface ResolvedInitialLocale {
  readonly locale: UiLocale;
  /** 来源说明，供测试与诊断核对“恢复的是哪一份落盘值”。 */
  readonly source: "locale-key" | "general-settings" | "default";
  /** 原始存储值；用于判断是否需要把别名规整后写回。 */
  readonly raw: string | null;
}

/**
 * 首帧同步解析顺序：
 * 1) `lumind-ide-locale`（老前端与 next 切换语言时都会写）；
 * 2) `openlumind.general.v1.language`（旧 next 设置页只写了这里，必须能恢复）；
 * 3) 默认 `zh-CN`。
 */
export function resolveInitialLocale(
  storage?: LocaleStorageLike | null,
): ResolvedInitialLocale {
  const target = resolveStorage(storage);
  const rawLocale = readStoredString(target, LOCALE_STORAGE_KEY);
  if (rawLocale && rawLocale.trim()) {
    return {
      locale: normalizeLocale(rawLocale, "zh-CN"),
      source: "locale-key",
      raw: rawLocale,
    };
  }
  const generalLang = readGeneralLanguage(target);
  if (generalLang && generalLang.trim()) {
    return {
      locale: normalizeLocale(generalLang, "zh-CN"),
      source: "general-settings",
      raw: generalLang,
    };
  }
  return { locale: "zh-CN", source: "default", raw: null };
}

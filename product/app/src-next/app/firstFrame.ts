/**
 * First-frame startup contract helpers.
 *
 * Kept pure/framework-agnostic so both `main.tsx` and Node unit tests can
 * verify zoom clamping, locale hydration and startup hook ordering directly.
 */
import {
  initLocale as initAppLocale,
  type InitLocaleOptions,
  type LocaleDocumentRoot,
  type LocaleStorageLike,
  type UiLocale,
} from "../shared/i18n";
import {
  loadMonacoNls as loadMonacoNlsForLocale,
  type LoadMonacoNlsOptions,
} from "../shared/i18n/nlsPack";
import { UI_ZOOM_KEY } from "../core/storage/preferenceKeys";

export const UI_ZOOM_STORAGE_KEY = UI_ZOOM_KEY;
export const UI_ZOOM_MIN = 0.5;
export const UI_ZOOM_MAX = 2;

export interface StorageLike {
  getItem(key: string): string | null;
}

export interface RootStyleTarget {
  style: {
    zoom: string;
    setProperty(name: string, value: string): void;
  };
}

export type { InitLocaleOptions, LocaleDocumentRoot, LocaleStorageLike, UiLocale };

/**
 * Synchronously reads the saved zoom and applies it to both `style.zoom`
 * and `--ui-zoom` before the first React commit so macOS traffic-light spacing
 * (`calc(84px / var(--ui-zoom))`) never shifts on frame 1.
 */
export function syncInitialUiZoom(
  storage: StorageLike | null | undefined,
  rootElement: RootStyleTarget,
): number {
  let parsed = 1;
  try {
    const raw = storage?.getItem(UI_ZOOM_STORAGE_KEY);
    if (raw !== null && raw !== undefined && raw.trim() !== "") {
      const candidate = Number(raw);
      if (Number.isFinite(candidate) && candidate >= UI_ZOOM_MIN && candidate <= UI_ZOOM_MAX) {
        parsed = candidate;
      }
    }
  } catch {
    parsed = 1;
  }

  const zoomValue = String(parsed);
  rootElement.style.zoom = parsed === 1 ? "" : zoomValue;
  rootElement.style.setProperty("--ui-zoom", zoomValue);
  try {
    const savedTheme = storage?.getItem("openlumind.ui-theme");
    const theme = savedTheme === "light" ? "light" : "dark";
    (rootElement as RootStyleTarget & { dataset?: Record<string, string> }).dataset?.setProperty
      ? (rootElement as unknown as HTMLElement).dataset.theme = theme
      : null;
    if (!("dataset" in rootElement)) {
      (rootElement as RootStyleTarget & { setAttribute?: (k: string, v: string) => void })
        .setAttribute?.("data-theme", theme);
    }
  } catch {
    // 存储被禁用时保留 index.html 的默认深色 data-theme。
  }
  return parsed;
}

/**
 * 首帧同步恢复界面语言（落盘偏好 → 默认 zh-CN），设置 `<html lang>` 并更新内存 store。
 * 必须在 React 首帧提交之前同步调用——它不返回 Promise，调用方不需要也不应该 await。
 */
export function initLocale(options: InitLocaleOptions = {}): UiLocale {
  return initAppLocale(options);
}

/**
 * 把 Monaco 自带菜单文案语言包灌进全局。必须排在 `import("monaco-editor")` 之前，
 * 否则菜单标题在模块求值时就被定死成英文。缺资源时返回 "" 并回退英文兜底。
 */
export async function loadMonacoNls(
  locale?: UiLocale | string,
  options: LoadMonacoNlsOptions = {},
): Promise<string> {
  return loadMonacoNlsForLocale(locale, options);
}

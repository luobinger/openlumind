/**
 * 纯 DOM 同步函数：将已归一化的阅读偏好与主题精确写入根元素属性及 CSS 变量。
 * 100% 对齐 ui/preferences.js、ui/reading.css 与 ui/material.css。
 */

import type { ReadingPreferences, ResolvedTheme } from "./types";

export interface DocumentRootLike {
  dataset: Record<string, string | undefined>;
  style: {
    setProperty(name: string, value: string): void;
  };
  classList?: {
    toggle(token: string, force?: boolean): boolean;
  };
}

export function applyPreferencesToDocument(
  prefs: ReadingPreferences,
  root: DocumentRootLike | null | undefined,
  resolvedTheme?: ResolvedTheme,
): void {
  if (!root) {
    return;
  }

  root.style.setProperty("--ol-size", `${prefs.size}px`);
  root.style.setProperty("--ol-leading", String(prefs.leading));
  root.style.setProperty("--ol-gap", `${prefs.gap}px`);
  root.style.setProperty("--ol-width", `${prefs.width}em`);

  root.dataset.olFont = prefs.font;
  root.dataset.olPalette = prefs.palette;
  root.dataset.olCode = prefs.code;

  if (resolvedTheme) {
    root.dataset.theme = resolvedTheme;
    root.classList?.toggle("dark", resolvedTheme === "dark");
  }
}

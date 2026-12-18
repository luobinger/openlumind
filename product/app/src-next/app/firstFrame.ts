/**
 * First-frame startup contract helpers.
 *
 * Kept pure/framework-agnostic so both `main.tsx` and Node unit tests can
 * verify zoom clamping and startup hook ordering directly.
 */

export const UI_ZOOM_STORAGE_KEY = "michael-ide.ui-zoom" as const;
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

/**
 * Synchronously reads `michael-ide.ui-zoom` and applies it to both `style.zoom`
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
  return parsed;
}

export async function initLocale(): Promise<void> {
  // Phase 1 will hydrate built-in zh-CN / en-US translations synchronously here.
}

export async function loadMonacoNls(): Promise<void> {
  // Phase 3 will inject Monaco localization bundles before `import("monaco-editor")`.
}

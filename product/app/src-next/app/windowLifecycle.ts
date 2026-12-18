/**
 * Window lifecycle contract (Phase 0-A placeholder).
 *
 * Redline (15_前端纯源码化重构架构与开发指南.md §5.3):
 * Main window close requests must route through the host `MainHideCoordinator`
 * (exit macOS native fullscreen first, then hide to background) rather than
 * calling `window.destroy()` directly.
 */

export type WindowCloseAction = "hide-to-background" | "quit";

export interface WindowLifecycleHooks {
  onCloseRequested: () => Promise<WindowCloseAction>;
  onFocusRecheck: () => Promise<void>;
}

export function createWindowLifecyclePlaceholder(): WindowLifecycleHooks {
  return {
    async onCloseRequested() {
      return "hide-to-background";
    },
    async onFocusRecheck() {
      // Phase 1 will wire Tauri focus + window_material_sync recheck here.
    },
  };
}

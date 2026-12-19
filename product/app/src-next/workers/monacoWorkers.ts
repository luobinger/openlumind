import EditorWorker from "monaco-editor/esm/vs/editor/editor.worker?worker";
import JsonWorker from "monaco-editor/esm/vs/language/json/json.worker?worker";
import CssWorker from "monaco-editor/esm/vs/language/css/css.worker?worker";
import HtmlWorker from "monaco-editor/esm/vs/language/html/html.worker?worker";
import TsWorker from "monaco-editor/esm/vs/language/typescript/ts.worker?worker";
import { loadMonacoRuntimeGuarded } from "../shared/i18n/nlsPack";

export interface MonacoEnvironmentConfig {
  getWorker: (_moduleId: string, label: string) => Worker;
}

/**
 * Registers `MonacoEnvironment.getWorker` with per-language worker factories so
 * Monaco's 5 language/editor workers stay out of the main entry chunk.
 */
export function installMonacoEnvironment(): void {
  const globalTarget = globalThis as typeof globalThis & {
    MonacoEnvironment?: MonacoEnvironmentConfig;
  };

  globalTarget.MonacoEnvironment = {
    getWorker(_moduleId: string, label: string): Worker {
      switch (label) {
        case "json":
          return new JsonWorker();
        case "css":
        case "scss":
        case "less":
          return new CssWorker();
        case "html":
        case "handlebars":
        case "razor":
          return new HtmlWorker();
        case "typescript":
        case "javascript":
          return new TsWorker();
        default:
          return new EditorWorker();
      }
    },
  };
}

/**
 * Lazy-loads `monaco-editor` on demand so the editor bundle is split into the
 * `monaco` chunk and never pulled into initial startup.
 *
 * Language packs must be in `globalThis` before monaco evaluates: its action and menu
 * titles are localized at module evaluation time. `loadMonacoRuntimeGuarded` awaits
 * `ensureMonacoNlsLoaded()` first (shared promise with the boot-time `loadMonacoNls()`),
 * so a user who opens the editor immediately still gets localized menus and a missing
 * pack falls back to English without breaking the editor.
 */
export async function loadMonacoRuntime() {
  return loadMonacoRuntimeGuarded(() => import("monaco-editor"));
}

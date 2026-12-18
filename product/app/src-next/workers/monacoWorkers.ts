import EditorWorker from "monaco-editor/esm/vs/editor/editor.worker?worker";
import JsonWorker from "monaco-editor/esm/vs/language/json/json.worker?worker";
import CssWorker from "monaco-editor/esm/vs/language/css/css.worker?worker";
import HtmlWorker from "monaco-editor/esm/vs/language/html/html.worker?worker";
import TsWorker from "monaco-editor/esm/vs/language/typescript/ts.worker?worker";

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
 */
export async function loadMonacoRuntime() {
  return import("monaco-editor");
}

import "./styles/index.css";
import { flushSync } from "react-dom";
import { createRoot } from "react-dom/client";
import { App } from "@/app/App";
import { initLocale, loadMonacoNls, syncInitialUiZoom } from "@/app/firstFrame";
import { resolveBrowserStorage } from "@/core/storage/safeStorage";
import { installMonacoEnvironment } from "@/workers/monacoWorkers";

const host = document.getElementById("root");
if (!host) {
  throw new Error("src-next boot: #root element not found in index.html");
}

// First-frame redline: apply zoom and locale synchronously before React commits so
// `--ui-zoom`, `<html lang>` and the first rendered strings are already correct on frame 1.
syncInitialUiZoom(resolveBrowserStorage(), document.documentElement);
initLocale();

async function bootstrap(): Promise<void> {
  // Monaco's own menus freeze their titles at module evaluation time. Awaiting the NLS
  // bundle here (and again in loadMonacoRuntime before import("monaco-editor")) keeps
  // the language pack ahead of every Monaco evaluation; missing resources resolve to
  // the built-in English fallback instead of blocking startup.
  await loadMonacoNls();
  installMonacoEnvironment();

  const root = createRoot(host!);
  flushSync(() => {
    root.render(<App />);
  });
}

void bootstrap();

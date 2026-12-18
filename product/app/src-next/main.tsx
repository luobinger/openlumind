import "@/styles/tokens.css";
import { flushSync } from "react-dom";
import { createRoot } from "react-dom/client";
import { App } from "@/app/App";
import { initLocale, loadMonacoNls, syncInitialUiZoom } from "@/app/firstFrame";
import { createWindowLifecyclePlaceholder } from "@/app/windowLifecycle";
import { installMonacoEnvironment } from "@/workers/monacoWorkers";

const host = document.getElementById("root");
if (!host) {
  throw new Error("src-next boot: #root element not found in index.html");
}

// First-frame redline: apply zoom synchronously before React commits so
// `--ui-zoom` and `style.zoom` are active on frame 1.
syncInitialUiZoom(globalThis.localStorage, document.documentElement);

const root = createRoot(host);
flushSync(() => {
  root.render(<App />);
});

async function bootstrapRuntime(): Promise<void> {
  await initLocale();
  await loadMonacoNls();
  installMonacoEnvironment();
  createWindowLifecyclePlaceholder();
}

void bootstrapRuntime();

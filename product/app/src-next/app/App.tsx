import { APP_VERSION, BRAND_NAME, FRONTEND_TRACK } from "@/app/brand";
import { loadMonacoRuntime } from "@/workers/monacoWorkers";
import { loadTerminalRuntime, loadThreeRuntime } from "@/workers/lazyHeavyModules";

export function App() {
  return (
    <main className="flex h-full w-full flex-col items-center justify-center gap-4 p-6">
      <h1 className="text-xl font-semibold">{BRAND_NAME}</h1>
      <p className="text-sm opacity-75">
        v{APP_VERSION} · track: {FRONTEND_TRACK}
      </p>
      <div className="flex gap-2">
        <button type="button" onClick={() => void loadMonacoRuntime()}>
          Monaco
        </button>
        <button type="button" onClick={() => void loadTerminalRuntime()}>
          Terminal
        </button>
        <button type="button" onClick={() => void loadThreeRuntime()}>
          3D
        </button>
      </div>
    </main>
  );
}

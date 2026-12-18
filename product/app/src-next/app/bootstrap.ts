/**
 * OpenLumind Phase 1 微内核装配引导层（app/bootstrap.ts）。
 * 负责实例化并托管注册表、事件总线、V3 偏好引擎、窗口材质同步与生命周期钩子，
 * 通过 DisposableStore 统一管理销毁，严禁向 features/* 反向暴露内部状态。
 */

import { APP_VERSION, BRAND_NAME, FRONTEND_TRACK } from "@/app/brand";
import { ChatOrchestrator } from "@/app/chatOrchestrator";
import { installCloseToBackgroundLifecycle } from "@/app/windowLifecycle";
import {
  createAppEventBus,
  type AppEventMap,
  type TypedEventBus,
} from "@/core/events";
import {
  createContributionRegistries,
  type ContributionRegistries,
} from "@/core/registry";
import { registerDefaultCardRenderers } from "@/features/chat";
import {
  createPreferencesStore,
  createWindowMaterialSync,
  type PreferencesStore,
  type WindowMaterialController,
} from "@/features/preferences";
import {
  registerDefaultSettingsTabs,
  type AppearanceSettingsPort,
  type SettingsAppMetadata,
} from "@/features/settings";
import type { SidebarSessionItem } from "@/features/sidebar";
import { registerDefaultModes } from "@/features/workbench";
import { DisposableStore, type Disposable } from "@/shared/disposable";
import { loadTerminalRuntime, loadThreeRuntime } from "@/workers/lazyHeavyModules";
import { loadMonacoRuntime } from "@/workers/monacoWorkers";

export interface AppKernel extends Disposable {
  readonly registries: ContributionRegistries;
  readonly eventBus: TypedEventBus<AppEventMap>;
  readonly preferences: PreferencesStore;
  readonly materialSync: WindowMaterialController;
  readonly chatOrchestrator: ChatOrchestrator;
  readonly lazyRuntimes: {
    readonly loadMonaco: typeof loadMonacoRuntime;
    readonly loadTerminal: typeof loadTerminalRuntime;
    readonly loadThree: typeof loadThreeRuntime;
  };
  mountWindowLifecycle(onFocusRecheck?: () => void | Promise<void>): Promise<Disposable>;
}

export function createAppKernel(): AppKernel {
  const store = new DisposableStore();
  let disposed = false;

  const registries = createContributionRegistries();
  store.add(registerDefaultModes(registries.modes));
  store.add(registerDefaultSettingsTabs(registries.settingsTabs));
  store.add(registerDefaultCardRenderers(registries.cardRenderers));

  const eventBus = createAppEventBus({
    onError(error, event) {
      console.error(`[src-next] eventBus handler failed on "${String(event)}":`, error);
    },
  });
  store.add(eventBus);

  const preferences = createPreferencesStore({ eventBus });
  store.add(preferences);

  const materialSync = createWindowMaterialSync({ eventBus });
  store.add(materialSync);

  const chatOrchestrator = new ChatOrchestrator({
    sessionId: "demo-reading-v3",
    eventBus,
  });
  store.add(chatOrchestrator);

  let lastResolvedTheme = preferences.getSnapshot().resolvedTheme;
  store.add(
    preferences.subscribe(() => {
      const nextTheme = preferences.getSnapshot().resolvedTheme;
      if (nextTheme !== lastResolvedTheme) {
        lastResolvedTheme = nextTheme;
        void materialSync.sync();
      }
    }),
  );

  // 首帧挂载后异步同步一次窗口材质（浏览器预览下自动降级为实底，不报错）
  void materialSync.sync();

  return {
    registries,
    eventBus,
    preferences,
    materialSync,
    chatOrchestrator,
    lazyRuntimes: {
      loadMonaco: loadMonacoRuntime,
      loadTerminal: loadTerminalRuntime,
      loadThree: loadThreeRuntime,
    },
    async mountWindowLifecycle(onFocusRecheck) {
      const lifecycle = await installCloseToBackgroundLifecycle({
        onFocusRecheck: onFocusRecheck ?? (async () => {
          await materialSync.sync(true);
        }),
        onError(error) {
          console.warn("[src-next] window lifecycle warning:", error);
        },
      });
      if (disposed) {
        lifecycle.dispose();
        return lifecycle;
      }
      store.add(lifecycle);
      return lifecycle;
    },
    dispose() {
      if (disposed) {
        return;
      }
      disposed = true;
      store.dispose();
    },
  };
}

export function createAppearanceSettingsPort(
  preferences: PreferencesStore,
  materialActive: boolean,
): AppearanceSettingsPort {
  const snapshot = preferences.getSnapshot();
  return {
    snapshot,
    materialActive,
    onUpdate(patch) {
      preferences.update(patch);
    },
    onApplyDensity(preset) {
      preferences.setDensity(preset);
    },
    onReset() {
      preferences.reset();
    },
    onSetThemeMode(mode) {
      preferences.setThemeMode(mode);
    },
  };
}

export function getAppMetadata(): SettingsAppMetadata {
  return {
    brandName: BRAND_NAME,
    version: APP_VERSION,
    track: FRONTEND_TRACK,
    platform: typeof navigator !== "undefined" ? navigator.platform : "macOS",
  };
}

export function createDemoSessions(now = Date.now()): SidebarSessionItem[] {
  const hour = 3_600_000;
  const day = 86_400_000;
  return [
    {
      id: "demo-reading-v3",
      title: "V3 四色阅读排版与信息卡片验收",
      preview: "松烟玫瑰 / 晴岚 / 琥珀金 / 墨玉四色层级",
      updatedAt: now - 15 * 60_000,
    },
    {
      id: "demo-microkernel-shell",
      title: "Phase 1 微内核外壳装配",
      preview: "WindowFrame + Sidebar + WorkbenchCanvas + Settings",
      updatedAt: now - 3 * hour,
    },
    {
      id: "demo-macos-lifecycle",
      title: "macOS 红绿灯关闭隐藏与材质同步",
      preview: "hide_main_window & window_material_sync",
      updatedAt: now - day - 2 * hour,
    },
    {
      id: "demo-ipc-codegen",
      title: "556 条 Rust IPC 契约与类型生成",
      preview: "verify-ipc-manifest 全量校验通过",
      updatedAt: now - 3 * day,
    },
    {
      id: "demo-monaco-lazy",
      title: "Monaco / xterm / Three.js 首屏零泄漏",
      preview: "dynamicImportGuard 与分包体积基线",
      updatedAt: now - 12 * day,
    },
  ];
}

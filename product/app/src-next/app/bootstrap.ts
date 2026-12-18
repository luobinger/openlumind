/**
 * OpenLumind 微内核装配引导层（app/bootstrap.ts）。
 * 负责实例化并托管注册表、事件总线、V3 偏好引擎、窗口材质同步、领域 Store 与生命周期钩子，
 * 通过 DisposableStore 统一管理销毁，严禁向 features/* 反向暴露内部状态。
 *
 * 注意：此文件禁止静态导入 monaco-editor / @xterm/* / three 及对应重型面板组件，
 * 以保证首屏拆包 0 字节泄漏。
 */

import { APP_VERSION, BRAND_NAME, FRONTEND_TRACK } from "@/app/brand";
import { ChatOrchestrator } from "@/app/chatOrchestrator";
import {
  DEFAULT_GATEWAY_HEALTH_URL,
  resolveGatewayAutoProbeTarget,
} from "@/app/gatewayProbe";
import { installCloseToBackgroundLifecycle } from "@/app/windowLifecycle";
import type { ReaModuleState } from "@/core/ipc";
import {
  createAppEventBus,
  type AppEventMap,
  type TypedEventBus,
} from "@/core/events";
import {
  createContributionRegistries,
  type ContributionRegistries,
} from "@/core/registry";
import {
  createAgentBarModel,
  type AgentBarModel,
  type AgentWorkspaceMode,
} from "@/features/agentbar";
import { registerDefaultBrowserPanel } from "@/features/browser";
import { registerDefaultCardRenderers } from "@/features/chat";
import {
  computeSha256Hex,
  createEditorStore,
  registerDefaultEditorPanel,
  type EditorFilePort,
  type EditorStore,
} from "@/features/editor";
import {
  createDefaultGitIpcPort,
  createGitStore,
  registerDefaultGitPanel,
  type GitIpcPort,
  type GitStore,
} from "@/features/git";
import {
  createModelStore,
  type ModelDefinition,
  type ModelStore,
} from "@/features/models";
import {
  createPreferencesStore,
  createWindowMaterialSync,
  type PreferencesStore,
  type WindowMaterialController,
} from "@/features/preferences";
import {
  REA_DEFAULT_PINNED_VERSION,
  createDefaultReaIpcPort,
  createReaStore,
  registerDefaultReaPlugin,
  type ReaIpcPort,
  type ReaStore,
} from "@/features/rea";
import {
  registerDefaultSettingsTabs,
  type AppearanceSettingsPort,
  type SettingsAppMetadata,
} from "@/features/settings";
import type { SidebarSessionItem } from "@/features/sidebar";
import {
  detectTauriDesktopRuntime,
  registerDefaultTerminalPanel,
  TerminalStore,
} from "@/features/terminal";
import { registerDefaultModes } from "@/features/workbench";
import { registerDefaultWorkflowPanel } from "@/features/workflow";
import { DisposableStore, type Disposable } from "@/shared/disposable";
import { loadTerminalRuntime, loadThreeRuntime } from "@/workers/lazyHeavyModules";
import { loadMonacoRuntime } from "@/workers/monacoWorkers";

export { DEFAULT_GATEWAY_HEALTH_URL, resolveGatewayAutoProbeTarget };

export interface AppKernel extends Disposable {
  readonly registries: ContributionRegistries;
  readonly eventBus: TypedEventBus<AppEventMap>;
  readonly preferences: PreferencesStore;
  readonly materialSync: WindowMaterialController;
  readonly chatOrchestrator: ChatOrchestrator;
  readonly modelStore: ModelStore;
  readonly agentBarModel: AgentBarModel;
  readonly editorStore: EditorStore;
  readonly terminalStore: TerminalStore;
  readonly gitStore: GitStore;
  readonly reaStore: ReaStore;
  readonly lazyRuntimes: {
    readonly loadMonaco: typeof loadMonacoRuntime;
    readonly loadTerminal: typeof loadTerminalRuntime;
    readonly loadThree: typeof loadThreeRuntime;
  };
  mountWindowLifecycle(onFocusRecheck?: () => void | Promise<void>): Promise<Disposable>;
}

const DEMO_MODELS: readonly ModelDefinition[] = [
  {
    id: "openlumind-pro-960k",
    displayName: "Lumind Pro",
    provider: "openlumind",
    baseUrl: "http://127.0.0.1:8787/v1",
    protocol: "openai",
    hasSecret: true,
    credentialRef: "cred_openlumind_hosted",
    reportedContext: 960000,
    context: 960000,
    managed: true,
    source: "managed",
    isLocal: false,
    group: "托管主力",
  },
  {
    id: "custom:deepseek-v4-flash",
    displayName: "DeepSeek V4.1 Flash",
    provider: "deepseek",
    baseUrl: "http://127.0.0.1:8787/v1",
    protocol: "openai",
    hasSecret: false,
    credentialRef: "cred_custom_deepseek_v4_flash",
    reportedContext: 128000,
    context: 128000,
    managed: false,
    source: "custom",
    isLocal: false,
    group: "自定义模型",
  },
];

const DEMO_EDITOR_FILES: Readonly<Record<string, string>> = {
  "src-next/app/App.tsx": `// OpenLumind 纯源码化微内核主壳层预览\nimport { createAppKernel } from "@/app/bootstrap";\n\nexport function bootPreview() {\n  const kernel = createAppKernel();\n  return kernel.registries.panels.list();\n}\n`,
  "src-next/core/gateway/client.ts": `// 8787 本地大脑网关客户端（SSE / Abort / 重试）\nexport const GATEWAY_DEFAULT_BASE_URL = "http://127.0.0.1:8787";\n\nexport async function pingGatewayHealth(baseUrl = GATEWAY_DEFAULT_BASE_URL) {\n  const res = await fetch(\`\${baseUrl}/health\`);\n  return res.ok;\n}\n`,
};

function createDemoAwareEditorFilePort(): EditorFilePort {
  const memoryFiles = new Map<string, string>(Object.entries(DEMO_EDITOR_FILES));
  return {
    async readTextFile(path) {
      if (memoryFiles.has(path)) {
        return memoryFiles.get(path)!;
      }
      if (detectTauriDesktopRuntime()) {
        const { ipc } = await import("@/core/ipc");
        return ipc.files.readTextFile({ path });
      }
      const fallback = `// 离线预览只读示例：${path}\n`;
      memoryFiles.set(path, fallback);
      return fallback;
    },
    async writeTextFileIfUnchangedHashed({ path, expectedSha256, content }) {
      memoryFiles.set(path, content);
      if (detectTauriDesktopRuntime()) {
        const { ipc } = await import("@/core/ipc");
        return ipc.files.writeTextFileIfUnchangedHashed({
          path,
          expectedSha256: expectedSha256 ?? null,
          content,
        });
      }
      return computeSha256Hex(content);
    },
  };
}

function createDemoAwareGitIpcPort(): GitIpcPort {
  if (detectTauriDesktopRuntime()) {
    return createDefaultGitIpcPort();
  }
  const stagedFiles = new Set<string>(["product/app/src-next/app/bootstrap.ts"]);
  const unstagedFiles = new Set<string>([
    "product/app/src-next/app/App.tsx",
    "product/app/src-next/features/workbench/WorkbenchCanvas.tsx",
  ]);
  const untrackedFiles = ["product/app/src-next/features/rea/ReaPanel.tsx"];

  return {
    async status() {
      const toGitFile = (rel: string, code: string, label: string, staged: boolean) => ({
        path: rel,
        name: rel.split("/").pop() ?? rel,
        rel,
        code,
        label,
        staged,
        deleted: false,
      });
      return {
        is_repo: true,
        branch: "feat/frontend-pure-source",
        files: [
          ...Array.from(stagedFiles).map((rel) => toGitFile(rel, "M", "modified", true)),
          ...Array.from(unstagedFiles).map((rel) => toGitFile(rel, "M", "modified", false)),
          ...untrackedFiles.map((rel) => toGitFile(rel, "??", "untracked", false)),
        ],
      };
    },
    async diff({ rel }) {
      return [
        `--- a/${rel ?? "src-next/app/App.tsx"}`,
        `+++ b/${rel ?? "src-next/app/App.tsx"}`,
        "@@ -1,4 +1,6 @@",
        " // Phase 3 微内核工作台装配",
        "+import { lazy, Suspense } from 'react';",
        "+const EditorPanel = lazy(() => import('@/features/editor/EditorPanel'));",
        " export function App() {}",
      ].join("\n");
    },
    async stage({ rel }) {
      unstagedFiles.delete(rel);
      stagedFiles.add(rel);
    },
    async unstage({ rel }) {
      stagedFiles.delete(rel);
      unstagedFiles.add(rel);
    },
    async commit({ message }) {
      stagedFiles.clear();
      return `[preview] committed: ${message}`;
    },
    async worktreeList() {
      return [
        "worktree /Users/luobinger/projects/10.openlumind",
        "HEAD 1308b2e1",
        "branch refs/heads/feat/frontend-pure-source",
      ].join("\n");
    },
    async worktreeRemove() {
      return "ok";
    },
    async fetchIncoming() {
      return {
        upstream: "origin/feat/frontend-pure-source",
        ahead: 1,
        behind: 0,
        commits: [],
      };
    },
    async worktreeStale() {
      return [];
    },
  };
}

export function createDemoAwareReaIpcPort(): ReaIpcPort {
  if (detectTauriDesktopRuntime()) {
    return createDefaultReaIpcPort();
  }
  let previewState: ReaModuleState = {
    schema_version: 1,
    enabled: false,
    compliance_accepted_version: "",
    require_confirm_non_readonly: true,
    auto_disable_on_exit: true,
    active_session_dirty: false,
    source_mode: "managed",
    custom_entry_path: "",
    pinned_version: REA_DEFAULT_PINNED_VERSION,
  };
  return {
    async getState() {
      return { ...previewState };
    },
    async saveState(patch) {
      previewState = {
        ...previewState,
        enabled: patch.enabled ?? previewState.enabled,
        compliance_accepted_version:
          patch.compliance_accepted_version ?? previewState.compliance_accepted_version,
        require_confirm_non_readonly:
          patch.require_confirm_non_readonly ?? previewState.require_confirm_non_readonly,
        auto_disable_on_exit:
          patch.auto_disable_on_exit ?? previewState.auto_disable_on_exit,
        active_session_dirty:
          patch.active_session_dirty ?? previewState.active_session_dirty,
        source_mode: patch.source_mode ?? previewState.source_mode,
        custom_entry_path: patch.custom_entry_path ?? previewState.custom_entry_path,
        pinned_version: patch.pinned_version ?? previewState.pinned_version,
      };
      return { ...previewState };
    },
    async probeEnv() {
      return {
        node_supported: false,
        node_requirement: ">=20.0.0",
        managed_installed: false,
        custom_valid: false,
        custom_error: "浏览器纯预览模式；桌面端可探测/安装/体检 REA",
      };
    },
    async installManaged() {
      return {
        ok: false,
        stdout_tail: "",
        stderr_tail: "",
        error: "浏览器纯预览模式；桌面端可探测/安装/体检 REA",
      };
    },
    async uninstallManaged() {},
    async runDoctor() {
      return {
        ok: false,
        raw_stdout: "",
        raw_stderr: "",
        error: "浏览器纯预览模式；桌面端可探测/安装/体检 REA",
      };
    },
  };
}

export function createAppKernel(): AppKernel {
  const store = new DisposableStore();
  let disposed = false;

  const registries = createContributionRegistries();
  store.add(registerDefaultModes(registries.modes));
  store.add(registerDefaultSettingsTabs(registries.settingsTabs));
  store.add(registerDefaultCardRenderers(registries.cardRenderers));

  // Phase 3 工作台面板与可选扩展插件注册（全部纳入 kernel.disposables 统一回收）
  store.add(registerDefaultEditorPanel(registries.panels));
  store.add(registerDefaultTerminalPanel(registries.panels));
  store.add(registerDefaultGitPanel(registries.panels));
  store.add(registerDefaultBrowserPanel(registries.panels));
  store.add(registerDefaultWorkflowPanel(registries.panels));
  store.add(registerDefaultReaPlugin(registries));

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

  const modelStore = createModelStore();
  store.add(modelStore);
  const cachedModels = modelStore.getSnapshot().models;
  if (cachedModels.length === 0) {
    modelStore.replaceModels(DEMO_MODELS, DEMO_MODELS[0]!.id);
  } else if (
    cachedModels.some(
      (m) => m.id === "openlumind-pro-960k" && m.displayName !== "Lumind Pro",
    )
  ) {
    const migrated = cachedModels.map((m) =>
      m.id === "openlumind-pro-960k" && m.displayName !== "Lumind Pro"
        ? { ...m, displayName: "Lumind Pro" }
        : m,
    );
    modelStore.replaceModels(migrated, modelStore.getSnapshot().activeModelId);
  }

  const isTauriRuntime = detectTauriDesktopRuntime();
  const activeModel = modelStore.getActiveModel();
  const agentBarModel = createAgentBarModel({
    activeModelName: activeModel?.displayName ?? "Lumind Pro",
    contextWindowTokens: modelStore.resolveContextWindow(),
    gatewayStatus: isTauriRuntime ? "connected" : "offline",
    workspaceMode: "ide",
  });
  store.add(agentBarModel);

  const gatewayProbeTarget = resolveGatewayAutoProbeTarget();
  if (gatewayProbeTarget && typeof fetch === "function") {
    const controller = typeof AbortController !== "undefined" ? new AbortController() : null;
    const timerId = setTimeout(() => {
      controller?.abort();
    }, 1500);
    store.add({
      dispose() {
        clearTimeout(timerId);
        controller?.abort();
      },
    });
    void fetch(gatewayProbeTarget, {
      method: "GET",
      signal: controller?.signal,
    })
      .then((res) => {
        if (!disposed && res.status === 200) {
          agentBarModel.update({ gatewayStatus: "connected" });
        }
      })
      .catch(() => {
        // 浏览器预览或网关未就绪时静默保持当前状态
      })
      .finally(() => {
        clearTimeout(timerId);
      });
  }

  const syncAgentBarFromModel = () => {
    const current = modelStore.getActiveModel();
    agentBarModel.update({
      activeModelName: current?.displayName ?? current?.id ?? "未选择模型",
      contextWindowTokens: modelStore.resolveContextWindow(),
    });
  };
  store.add({ dispose: modelStore.subscribe(syncAgentBarFromModel) });
  store.add(
    eventBus.on("mode:changed", ({ mode }) => {
      agentBarModel.update({ workspaceMode: mode as AgentWorkspaceMode });
    }),
  );

  const editorStore = createEditorStore({ filePort: createDemoAwareEditorFilePort() });
  store.add(editorStore);
  void editorStore
    .openFile("src-next/core/gateway/client.ts")
    .then(() => editorStore.openFile("src-next/app/App.tsx"))
    .catch(() => {});

  const terminalStore = new TerminalStore();
  store.add(terminalStore);
  void terminalStore
    .createSession({ label: "zsh · preview", cwd: "~/openlumind" })
    .catch(() => {});

  const gitStore = createGitStore(createDemoAwareGitIpcPort(), "openlumind");
  store.add(gitStore);
  void gitStore.refresh().catch(() => {});

  // ADR-006：REA 默认关闭，零轮询、零启动开销（浏览器纯预览下使用安全兜底端口，0 原始 IPC 报错）
  const reaStore = createReaStore(createDemoAwareReaIpcPort());
  store.add(reaStore);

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
    modelStore,
    agentBarModel,
    editorStore,
    terminalStore,
    gitStore,
    reaStore,
    lazyRuntimes: {
      loadMonaco: loadMonacoRuntime,
      loadTerminal: loadTerminalRuntime,
      loadThree: loadThreeRuntime,
    },
    async mountWindowLifecycle(onFocusRecheck) {
      const lifecycle = await installCloseToBackgroundLifecycle({
        onFocusRecheck:
          onFocusRecheck ??
          (async () => {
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
      title: "Phase 3 微内核全量工作台装配",
      preview: "Editor / Terminal / Git / Browser / Workflow / REA",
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

/**
 * OpenLumind 微内核装配引导层（app/bootstrap.ts）。
 * 负责实例化并托管注册表、事件总线、V3 偏好引擎、窗口材质同步、真实领域 Store 与生命周期钩子，
 * 通过 DisposableStore 统一管理销毁，严禁向 features/* 反向暴露内部状态。
 *
 * 零假数据铁律：Tauri 桌面运行时（`detectTauriDesktopRuntime() === true`）下严禁注入任何
 * DEMO_MODELS / DEMO_EDITOR_FILES / memoryFiles / createDemoSessions / 写死仓库名或模拟工具。
 *
 * 注意：此文件禁止静态导入 monaco-editor / @xterm/* / three 及对应重型面板组件，
 * 以保证首屏拆包 0 字节泄漏。
 */

import { APP_VERSION, BRAND_NAME, FRONTEND_TRACK } from "@/app/brand";
import { createAgentLspPort } from "@/app/agentLspPort";
import {
  ChatOrchestrator,
  createDefaultSessionsPersist,
} from "@/app/chatOrchestrator";
import { createEditorAiPort } from "@/app/editorAiPort";
import { createAskUserQueue, type AskUserQueueController } from "@/app/askUserQueue";
import {
  createGatewayProbe,
  DEFAULT_GATEWAY_HEALTH_URL,
  resolveGatewayAutoProbeTarget,
} from "@/app/gatewayProbe";
import {
  createApprovalQueue,
  createDesktopAgent,
  createDesktopEditorFilePort,
  createRuntimeDiagnosticsIpcPort,
  createRuntimeExtensionsIpcPort,
  createRuntimeGitIpcPort,
  createRuntimeMarketplaceIpcPort,
  createRuntimeMcpIpcPort,
  createRuntimeMemoryIpcPort,
  createRuntimeReaIpcPort,
  createRuntimeSearchIpcPort,
  createRuntimeSkillsIpcPort,
  isBrowserDemoPreviewEnabled,
  type ApprovalQueueController,
} from "@/app/runtimeWiring";
import { bindSessionResume } from "@/app/sessionResume";
import { bindSessionPresence } from "@/app/sessionPresence";
import { createDesktopTranscriptLoader } from "@/app/sessionHistory";
import { installCloseToBackgroundLifecycle } from "@/app/windowLifecycle";
import {
  createDesktopNotificationIssueReporter,
  createDesktopNotificationController,
  createDesktopPreferencesStore,
  createDesktopUpdater,
  createWindowFileDropController,
  type DesktopNotificationController,
  type DesktopNotificationIssueHandler,
  type DesktopPreferencesStore,
  type DesktopUpdater,
  type WindowFileDropController,
} from "@/core/desktop";
import {
  createAppEventBus,
  type AppEventMap,
  type TypedEventBus,
} from "@/core/events";
import { createRuntimeGatewayClient, type GatewayClient } from "@/core/gateway";
import { ipc, type IpcCommandArgs, type IpcCommandName } from "@/core/ipc";
import {
  createContributionRegistries,
  type ContributionRegistries,
} from "@/core/registry";
import {
  buildDynamicMcpTools,
  createDefaultDesktopToolIpcPorts,
  type AgentToolCall,
  type DynamicMcpToolSpec,
  type SubagentRunner,
} from "@/features/agent";
import {
  createAgentBarModel,
  type AgentBarModel,
  type AgentWorkspaceMode,
} from "@/features/agentbar";
import { registerDefaultBrowserPanel } from "@/features/browser";
import { registerDefaultCardRenderers } from "@/features/chat";
import { createDatabaseStore, type DatabaseStore } from "@/features/database";
import { createDebugStore, type DebugStore } from "@/features/debug";
import {
  createDiagnosticsStore,
  type DiagnosticsStore,
} from "@/features/diagnostics";
import { readWave3SettingsSnapshot } from "@/features/context";
import {
  createEditorStore,
  registerDefaultEditorPanel,
  type EditorStore,
} from "@/features/editor";
import type { EditorAiPort } from "@/features/editor/editorAi";
import { ExtensionsStore, MarketplaceStore } from "@/features/extensions";
import {
  createGitStore,
  registerDefaultGitPanel,
  type GitStore,
} from "@/features/git";
import { McpStore } from "@/features/mcp";
import { createMemoryStore, type MemoryStore } from "@/features/memory";
import {
  createIpcModelVaultPort,
  createModelStore,
  syncModelsFromGateway,
  type ModelStore,
} from "@/features/models";
import {
  createPreferencesStore,
  createWindowMaterialSync,
  type PreferencesStore,
  type WindowMaterialController,
} from "@/features/preferences";
import { createProxyStore, type ProxyStore } from "@/features/proxy";
import {
  createReaStore,
  registerDefaultReaPlugin,
  type ReaStore,
} from "@/features/rea";
import { createSearchStore, type SearchStore } from "@/features/search";
import {
  createDefaultSessionsIpcPort,
  createSessionsStore,
  generateSessionId,
  type SessionsStore,
} from "@/features/sessions";
import {
  createGeneralPreferences,
  readSecuritySettings,
  registerDefaultSettingsTabs,
  type AppearanceSettingsPort,
  type SettingsAppMetadata,
} from "@/features/settings";
import { SkillsStore } from "@/features/skills";
import { createSshStore, type SshStore } from "@/features/ssh";
import {
  detectTauriDesktopRuntime,
  registerDefaultTerminalPanel,
  TerminalStore,
} from "@/features/terminal";
import { registerDefaultModes } from "@/features/workbench";
import {
  createDefaultWorkflowFilePort,
  createDesktopWorkflowExecutor,
  registerDefaultWorkflowPanel,
  type WorkflowFilePort,
  type WorkflowStepExecutor,
} from "@/features/workflow";
import {
  createDefaultWorkspaceIpcPort,
  createWorkspaceStore,
  type WorkspaceStore,
} from "@/features/workspace";
import { DisposableStore, type Disposable } from "@/shared/disposable";
import { loadTerminalRuntime, loadThreeRuntime } from "@/workers/lazyHeavyModules";
import { loadMonacoRuntime } from "@/workers/monacoWorkers";

export { DEFAULT_GATEWAY_HEALTH_URL, resolveGatewayAutoProbeTarget };

export interface AppKernel extends Disposable {
  readonly isTauriRuntime: boolean;
  readonly gatewayClient: GatewayClient;
  readonly registries: ContributionRegistries;
  readonly eventBus: TypedEventBus<AppEventMap>;
  readonly preferences: PreferencesStore;
  readonly generalPreferences: ReturnType<typeof createGeneralPreferences>;
  readonly desktopPreferencesStore: DesktopPreferencesStore;
  readonly notificationController: DesktopNotificationController;
  readonly updater: DesktopUpdater;
  readonly fileDropController: WindowFileDropController;
  readonly materialSync: WindowMaterialController;
  readonly chatOrchestrator: ChatOrchestrator;
  readonly editorAiPort: EditorAiPort;
  readonly modelStore: ModelStore;
  readonly agentBarModel: AgentBarModel;
  readonly workspaceStore: WorkspaceStore;
  readonly sessionsStore: SessionsStore;
  readonly editorStore: EditorStore;
  readonly terminalStore: TerminalStore;
  readonly gitStore: GitStore;
  readonly dbStore: DatabaseStore;
  readonly sshStore: SshStore;
  readonly proxyStore: ProxyStore;
  readonly debugStore: DebugStore;
  readonly diagnosticsStore: DiagnosticsStore;
  readonly extensionsStore: ExtensionsStore;
  readonly marketplaceStore: MarketplaceStore;
  readonly searchStore: SearchStore;
  readonly mcpStore: McpStore;
  readonly memoryStore: MemoryStore;
  readonly skillsStore: SkillsStore;
  readonly subagentRunner?: SubagentRunner;
  readonly workflowFilePort?: WorkflowFilePort;
  readonly workflowExecutor?: WorkflowStepExecutor;
  readonly reaStore: ReaStore;
  readonly approvalQueue: ApprovalQueueController;
  readonly askUserQueue: AskUserQueueController;
  readonly setNotificationIssueHandler: (
    handler: DesktopNotificationIssueHandler,
  ) => () => void;
  readonly setFileDropUiHooks: (hooks: {
    readonly onAttachFiles?: (paths: readonly string[]) => void;
    readonly onEditorFileDropped?: (paths: readonly string[]) => void;
    readonly onWorkspaceDropped?: (paths: readonly string[]) => void;
    readonly onError?: (message: string) => void;
  }) => () => void;
  readonly refreshModels: () => Promise<void>;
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

  const isTauriRuntime = detectTauriDesktopRuntime();
  const demoPreview = isBrowserDemoPreviewEnabled();
  const gatewayClient = createRuntimeGatewayClient();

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

  const desktopPreferencesStore = createDesktopPreferencesStore({
    onError: (operation) => console.warn("[settings] 桌面偏好操作失败", operation),
  });
  let notificationIssueHandler: DesktopNotificationIssueHandler | null = null;
  const notificationController = createDesktopNotificationController({
    enabled: false,
    onlyWhenUnfocused: true,
    fallbackToWeb: false,
    onNotify: createDesktopNotificationIssueReporter(() => notificationIssueHandler),
  });
  store.add(notificationController);
  const generalPreferences = createGeneralPreferences(
    isTauriRuntime ? desktopPreferencesStore : null,
    (settings) => notificationController.setEnabled(isTauriRuntime && settings.notificationsEnabled),
  );
  store.add(generalPreferences);

  const updater = createDesktopUpdater({
    currentVersion: APP_VERSION,
  });
  store.add(updater);

  const materialSync = createWindowMaterialSync({ eventBus });
  store.add(materialSync);

  const approvalQueue = createApprovalQueue();
  store.add(approvalQueue);
  const askUserQueue = createAskUserQueue();
  store.add(askUserQueue);

  const requestApprovalWithNotify: ApprovalQueueController["requestApproval"] = (
    call,
    decision,
    signal,
  ) => {
    if (disposed || signal.aborted) return Promise.resolve(false);
    void notificationController.notifyApprovalRequired(
      "OpenLumind 等待安全审批",
      `工具 ${call.type} 需要人工确认。`,
    );
    return approvalQueue.requestApproval(call, decision, signal);
  };

  const modelStore = createModelStore({
    vaultPort: isTauriRuntime ? createIpcModelVaultPort(ipc) : undefined,
  });
  store.add(modelStore);

  let editorStoreRef: EditorStore | null = null;
  const workspaceStore = createWorkspaceStore({
    ipc: isTauriRuntime ? createDefaultWorkspaceIpcPort() : undefined,
    onPathRenamed: (from, to) => {
      editorStoreRef?.syncPathRenamed(from, to);
    },
    onPathDeleted: (target) => {
      editorStoreRef?.syncPathDeleted(target);
    },
  });
  store.add(workspaceStore);

  const sessionsStore = createSessionsStore({
    port: isTauriRuntime ? createDefaultSessionsIpcPort() : undefined,
  });
  store.add(sessionsStore);

  const initialRoot = workspaceStore.getSnapshot().rootPath ?? "";

  const mcpStore = new McpStore({
    port: createRuntimeMcpIpcPort(),
    workspaceRoot: initialRoot,
  });
  store.add(mcpStore);

  const memoryStore = createMemoryStore({
    port: createRuntimeMemoryIpcPort(),
    workspaceRoot: initialRoot,
  });
  store.add(memoryStore);

  const skillsStore = new SkillsStore({
    port: createRuntimeSkillsIpcPort(),
    workspaceRoot: initialRoot,
  });
  store.add(skillsStore);

  const extensionsStore = new ExtensionsStore({
    port: createRuntimeExtensionsIpcPort(),
  });
  store.add(extensionsStore);

  const marketplaceStore = new MarketplaceStore({
    port: createRuntimeMarketplaceIpcPort(),
    onChanged: () => extensionsStore.loadAll(),
  });
  store.add(marketplaceStore);

  const dbStore = createDatabaseStore({
    isDesktopRuntime: isTauriRuntime,
  });
  store.add(dbStore);

  const sshStore = createSshStore({
    isDesktopRuntime: isTauriRuntime,
  });
  store.add(sshStore);

  const proxyStore = createProxyStore({
    isDesktopRuntime: isTauriRuntime,
  });
  store.add({
    dispose() {
      const snap = proxyStore.getSnapshot();
      if (snap.desktopRuntime && (snap.runState === "running" || snap.runState === "starting")) {
        void proxyStore.stopProxy().catch(() => {});
      }
      proxyStore.dispose();
    },
  });

  const diagnosticsStore = createDiagnosticsStore({
    port: createRuntimeDiagnosticsIpcPort(),
  });
  store.add(diagnosticsStore);

  const searchStore = createSearchStore({
    ipc: createRuntimeSearchIpcPort(),
    initialWorkspaceRoot: initialRoot || null,
    onFilesReplaced: (_summary, paths) => {
      void editorStoreRef?.reloadCleanTabs(paths).catch(() => {});
    },
  });
  store.add(searchStore);

  const mcpDynamicTools = (): DynamicMcpToolSpec[] =>
    buildDynamicMcpTools(
      mcpStore.getSnapshot().servers.map((entry) => ({
        name: entry.config.name,
        enabled: entry.enabled && entry.state === "connected",
        tools: entry.tools.map((tool) => ({
          name: tool.name,
          description: tool.description,
          input_schema: tool.input_schema,
          annotations: tool.annotations,
          frozen: tool.frozen === true,
        })),
        frozenTools: entry.toolPins.filter((pin) => pin.frozen).map((pin) => pin.tool),
      })),
    );
  const resolveMcpToolName = (publicName: string): { server: string; tool: string } | null => {
    const hit = mcpDynamicTools().find((tool) => tool.publicName === publicName);
    return hit ? { server: hit.server, tool: hit.tool } : null;
  };

  // 工具分发器先于编排器创建；会话归属在运行期从当前编排器读取，供 update_plan 等宿主绑定使用。
  let resolveHostSessionId: () => string | null | undefined = () => null;
  const { subagentRunner, desktopToolDispatch } = isTauriRuntime
    ? createDesktopAgent({
        gatewayClient,
        ipcPorts: { ...createDefaultDesktopToolIpcPorts(), lsp: createAgentLspPort() },
        resolveModel: () => modelStore.getActiveModel()?.id ?? null,
        getWorkspaceRoot: () => workspaceStore.getSnapshot().rootPath,
        getSessionId: () => resolveHostSessionId(),
        readSecuritySettings,
        requestApproval: requestApprovalWithNotify,
        resolveMcpToolName,
        askUserQueue,
        getCommitAttribution: () => generalPreferences.getSnapshot().commitAttribution,
      })
    : { subagentRunner: undefined, desktopToolDispatch: undefined };
  if (subagentRunner) store.add(subagentRunner);

  const workflowFilePort = isTauriRuntime ? createDefaultWorkflowFilePort() : undefined;
  const workflowExecutor = desktopToolDispatch
    ? createDesktopWorkflowExecutor({
        dispatchTool: async (call, signal) => {
          const receipt = await desktopToolDispatch(call as AgentToolCall, signal);
          return {
            ok: receipt.ok,
            toolName: receipt.toolName,
            content: receipt.content,
            exitCode: receipt.exitCode ?? null,
            firstError: receipt.firstError,
            failure: receipt.failure
              ? {
                  code: String(receipt.failure.code),
                  message: String(receipt.failure.message),
                }
              : undefined,
            raw: receipt,
          };
        },
      })
    : undefined;

  const initialSessionId = isTauriRuntime ? generateSessionId(Date.now()) : "session-default";
  const chatOrchestrator = new ChatOrchestrator({
    sessionId: initialSessionId,
    eventBus,
    gatewayClient,
    modelProvider: () => modelStore.getActiveModel()?.id ?? null,
    readGeneralSettings: () => generalPreferences.getSnapshot(),
    workspaceRoot: initialRoot,
    toolDispatch: desktopToolDispatch,
    interactiveQuestionHost: Boolean(desktopToolDispatch && askUserQueue),
    toolSettingsProvider: () => {
      const settings = readWave3SettingsSnapshot();
      return {
        ...(typeof settings.advisor === "boolean" ? { advisor: settings.advisor } : {}),
        ...(typeof settings.wallAutoAdvisor === "boolean" ? { wallAutoAdvisor: settings.wallAutoAdvisor } : {}),
        agentTeam: generalPreferences.getSnapshot().agentTeam,
      };
    },
    mcpToolsProvider: mcpDynamicTools,
    machineProbe: isTauriRuntime ? (args) => ipc.machine.probeCommand(args) : undefined,
    readSecuritySettings,
    requestApproval: requestApprovalWithNotify,
    transcriptLoader: isTauriRuntime
      ? createDesktopTranscriptLoader((id) => {
          const state = sessionsStore.getSnapshot();
          const row = state.sessions.find((item) => item.id === id);
          return state.jumpTarget?.sessionId === id || Boolean(row?.totalTurns || row?.preview);
        })
      : undefined,
    sessionsPersist: isTauriRuntime
      ? createDefaultSessionsPersist(() => {
          if (!disposed) void sessionsStore.loadSessions();
        })
      : undefined,
    onTitleSuggested: (sessionId, title) => {
      if (isTauriRuntime && sessionId && title) {
        const initial = sessionId === initialSessionId
          ? { initialProject: workspaceStore.getSnapshot().rootPath ?? "" } : undefined;
        void sessionsStore.renameSession(sessionId, title, initial).catch(() => {
          console.warn("会话标题保存失败，转录仍保留在本机。");
        });
      }
    },
    onTurnComplete: ({ outcome, durationMs }) => {
      if (disposed || outcome === "cancelled" || durationMs < 10_000) {
        return;
      }
      const title =
        outcome === "success"
          ? "OpenLumind 回复已完成"
          : outcome === "incomplete"
            ? "OpenLumind 任务待核验"
            : "OpenLumind 回复已结束";
      void notificationController.notifyTaskComplete(title);
    },
    onDispose: () => {
      subagentRunner?.cancelAll("orchestrator_disposed");
    },
    wave3Deps: {
      invoke: isTauriRuntime
        ? (command, args) =>
            ipc.invoke(
              command as IpcCommandName,
              args as IpcCommandArgs<IpcCommandName>,
            )
        : undefined,
      contextLimit: () => modelStore.resolveContextWindow(),
      skillsChanged: () => {
        if (isTauriRuntime) {
          void skillsStore.scanSkills().catch(() => {});
        }
      },
    },
    offlineDemoOnGatewayUnavailable: demoPreview,
  });
  store.add(chatOrchestrator);
  resolveHostSessionId = () => chatOrchestrator.getState().sessionId;
  sessionsStore.setActiveSession(chatOrchestrator.getState().sessionId);
  if (isTauriRuntime) store.add(bindSessionPresence(chatOrchestrator, sessionsStore));

  const editorAiPort = createEditorAiPort({
    gatewayClient,
    getModel: () => modelStore.getActiveModel()?.id ?? null,
    contextWindow: () => modelStore.resolveContextWindow(),
    sessionId: () => chatOrchestrator.getState().sessionId,
  });

  const initialActiveModel = modelStore.getActiveModel();
  const agentBarModel = createAgentBarModel({
    activeModelName: initialActiveModel?.displayName ?? initialActiveModel?.id ?? "未选择模型",
    contextWindowTokens: modelStore.resolveContextWindow(),
    gatewayStatus: "offline",
    gatewayBaseUrl: gatewayClient.baseUrl,
    workspaceMode: "ide",
  });
  store.add(agentBarModel);

  const probe = createGatewayProbe(resolveGatewayAutoProbeTarget(), (gatewayOnline, gatewayBaseUrl) => {
    agentBarModel.update({
      gatewayStatus: gatewayOnline ? "connected" : "offline",
      gatewayBaseUrl,
    });
  });
  store.add(probe);
  if (!isTauriRuntime) void probe.check();

  // 列表权限和服务健康是两件事。探活既不能把列表错误变成成功，也不阻塞同步。
  const refreshModels = async (): Promise<void> => {
    if (disposed) return;
    if (!isTauriRuntime) throw new Error("请在桌面端刷新模型列表。");
    void probe.check();
    const result = await syncModelsFromGateway({ client: gatewayClient, store: modelStore });
    if (!disposed && !result.ok) throw new Error(result.error);
  };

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

  const editorStore = createEditorStore({ filePort: createDesktopEditorFilePort() });
  editorStoreRef = editorStore;
  store.add(editorStore);

  let fileDropUiHooks: {
    readonly onAttachFiles?: (paths: readonly string[]) => void;
    readonly onEditorFileDropped?: (paths: readonly string[]) => void;
    readonly onWorkspaceDropped?: (paths: readonly string[]) => void;
    readonly onError?: (message: string) => void;
  } = {};

  const fileDropController = createWindowFileDropController({
    pathKinds: (paths) => ipc.files.pathKinds({ paths }),
    grantReadPath: (path) => ipc.files.grantReadPath({ path }),
    onOpenWorkspace: async (paths) => {
      const target = paths[0];
      if (!target) return;
      await workspaceStore.openWorkspace(target);
      fileDropUiHooks.onWorkspaceDropped?.(paths);
      if (paths.length > 1) fileDropUiHooks.onError?.("一次只能打开一个工作区，已打开首个目录。");
    },
    onAttachFiles: (paths) => {
      fileDropUiHooks.onAttachFiles?.(paths);
    },
    onOpenInEditor: async (paths) => {
      fileDropUiHooks.onEditorFileDropped?.(paths);
      for (const filePath of paths) {
        if (disposed) return;
        try {
          await editorStore.openFile(filePath);
        } catch (error) {
          fileDropUiHooks.onError?.("无法打开拖入的文件：" + String(error));
        }
      }
    },
    onError: (error) => {
      fileDropUiHooks.onError?.("拖放失败：" + String(error));
    },
  });
  store.add(fileDropController);

  const terminalStore = new TerminalStore({ defaultCwd: initialRoot });
  store.add(terminalStore);

  const gitStore = createGitStore(createRuntimeGitIpcPort(), initialRoot);
  store.add(gitStore);

  const debugStore = createDebugStore({ isDesktopRuntime: isTauriRuntime });
  store.add(debugStore);

  let lastWorkspaceRoot = workspaceStore.getSnapshot().rootPath;
  store.add({
    dispose: workspaceStore.subscribe(() => {
      const nextRoot = workspaceStore.getSnapshot().rootPath;
      if (nextRoot === lastWorkspaceRoot) {
        return;
      }
      const previousRoot = lastWorkspaceRoot;
      lastWorkspaceRoot = nextRoot;
      const normalized = nextRoot ?? "";
      subagentRunner?.cancelAll("workspace_changed");
      if (previousRoot) {
        editorStore.pruneWorkspaceTabs(previousRoot, nextRoot);
      }
      chatOrchestrator.setWorkspaceRoot(normalized);
      gitStore.setRoot(normalized);
      terminalStore.setDefaultCwd(normalized);
      searchStore.setWorkspaceRoot(nextRoot ?? null);
      mcpStore.setWorkspaceRoot(normalized);
      memoryStore.setWorkspaceRoot(normalized);
      skillsStore.setWorkspaceRoot(normalized);
      if (nextRoot && isTauriRuntime) {
        void gitStore.refresh().catch(() => {});
        void gitStore.refreshBranches().catch(() => {});
        void gitStore.refreshCommits().catch(() => {});
        void gitStore.refreshWorktrees().catch(() => {});
      }
    }),
  });

  // ADR-006：REA 默认关闭，零轮询、零启动开销
  const reaStore = createReaStore(createRuntimeReaIpcPort());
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

  if (isTauriRuntime) {
    void refreshModels().catch(() => {});
    store.add(bindSessionResume(chatOrchestrator, sessionsStore, workspaceStore));
    void chatOrchestrator.checkPendingDrafts().catch(() => {});
  }

  // 首帧挂载后异步同步一次窗口材质（非桌面环境下自动降级为实底，不报错）
  void materialSync.sync();

  return {
    isTauriRuntime,
    gatewayClient,
    registries,
    eventBus,
    preferences,
    desktopPreferencesStore,
    generalPreferences,
    notificationController,
    updater,
    fileDropController,
    materialSync,
    chatOrchestrator,
    editorAiPort,
    modelStore,
    agentBarModel,
    workspaceStore,
    sessionsStore,
    editorStore,
    terminalStore,
    gitStore,
    dbStore,
    sshStore,
    proxyStore,
    debugStore,
    diagnosticsStore,
    extensionsStore,
    marketplaceStore,
    searchStore,
    mcpStore,
    memoryStore,
    skillsStore,
    subagentRunner,
    workflowFilePort,
    workflowExecutor,
    reaStore,
    approvalQueue,
    askUserQueue,
    setNotificationIssueHandler: (handler) => {
      notificationIssueHandler = handler;
      return () => {
        if (notificationIssueHandler === handler) {
          notificationIssueHandler = null;
        }
      };
    },
    setFileDropUiHooks: (hooks) => {
      fileDropUiHooks = hooks;
      if (isTauriRuntime) void fileDropController.start();
      return () => {
        if (fileDropUiHooks === hooks) {
          fileDropUiHooks = {};
        }
      };
    },
    refreshModels,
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

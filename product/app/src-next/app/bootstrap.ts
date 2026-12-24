import { createMemoryWorkspaceIpc, createMemoryEditorFilePort, getRequestedDemoProject, isDemoWorkspaceEnabled } from "./previewWorkspaceDemo";
import { demoStorage } from "./demoStorage";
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
  checkToolCapability,
  createDefaultDesktopToolIpcPorts,
  type AgentToolCall,
  type DynamicMcpToolSpec,
  type SubagentRunner,
  type TestFlowToolHandlerRequest,
  type TestFlowToolHandlerResult,
  type WorkflowToolHandlerRequest,
  type WorkflowToolHandlerResult,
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
  type WorkflowPanelRuntimePort,
  type WorkflowStepExecutor,
} from "@/features/workflow";
import {
  createWorkflowToolAuthorizer,
  type WorkflowToolContext,
} from "@/app/workflowToolGuard";
import {
  createAuthorizedTestFlowPanelExecutor,
  type TestFlowPanelExecutionPort,
} from "@/app/testFlowPanelRunner";
import { createDesktopTestFlowHost } from "@/app/testFlowHost";
import {
  toTestFlowServiceRequest,
  toTestFlowToolHandlerResult,
} from "@/app/testFlowResultAdapter";
import { prepareTestFlowApproval } from "@/app/testFlowApproval";
import { prepareWorkflowApproval } from "@/app/workflowApproval";
import { clearWorkflowRunApproval } from "@/app/workflowApprovalRegistry";
import { createWorkflowRunRegistry } from "@/app/workflowRunRegistry";
import { createWorkflowRuntimeWiring } from "@/app/workflowRuntimeWiring";
import { createWorkflowPanelRunPreparer } from "@/app/workflowPanelRunPreparation";
import { prepareWorkflowExecution } from "./workflowStepPreflight";
import type { WorkflowRunContextSnapshot } from "@/core/security/workflowRunContext";
import { parseTestFlowArgs } from "@/features/agent/testFlowToolCapability";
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
  readonly workflowPanelRuntime: WorkflowPanelRuntimePort;
  readonly testFlowPanelExecutor?: TestFlowPanelExecutionPort;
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
    correlation,
    approvalContext,
  ) => {
    if (disposed || signal.aborted) return Promise.resolve(false);
    void notificationController.notifyApprovalRequired(
      "OpenLumind 等待安全审批",
      `工具 ${call.type} 需要人工确认。`,
    );
    return approvalQueue.requestApproval(
      call,
      decision,
      signal,
      correlation,
      approvalContext,
    );
  };

  const modelStore = createModelStore({
    vaultPort: isTauriRuntime ? createIpcModelVaultPort(ipc) : undefined,
    useGatewayCredentialVault: isTauriRuntime,
  });
  store.add(modelStore);

  let editorStoreRef: EditorStore | null = null;
  const workspaceStore = createWorkspaceStore({
    ipc: isDemoWorkspaceEnabled(isTauriRuntime)
      ? createMemoryWorkspaceIpc(getRequestedDemoProject())
      : isTauriRuntime ? createDefaultWorkspaceIpcPort() : undefined,
    storage: isDemoWorkspaceEnabled(isTauriRuntime) ? demoStorage : undefined,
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

  const workflowRunRegistry = createWorkflowRunRegistry();

  // 工具分发器先于编排器创建；会话归属在运行期从当前编排器读取，供 update_plan 等宿主绑定使用。
  let resolveHostSessionId: () => string | null | undefined = () => null;
  type WorkflowToolHandler = (
    request: WorkflowToolHandlerRequest,
  ) => Promise<WorkflowToolHandlerResult>;
  type TestFlowToolHandler = (
    request: TestFlowToolHandlerRequest,
  ) => Promise<TestFlowToolHandlerResult>;
  let loadAgentWorkflowTool: () => Promise<WorkflowToolHandler | undefined> =
    async () => undefined;
  let loadAgentTestFlowTool: () => Promise<TestFlowToolHandler | undefined> =
    async () => undefined;
  const testFlowHost = isTauriRuntime ? createDesktopTestFlowHost() : null;
  if (testFlowHost) store.add(testFlowHost);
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
        runWorkflowTool: async (request) => {
          const handler = await loadAgentWorkflowTool();
          return handler
            ? handler(request)
            : {
                ok: false,
                code: "WORKFLOW_UNAVAILABLE",
                content: "Workflow 执行器尚未完成装配，未执行。",
                attempted: false,
              };
        },
        runTestFlowTool: async (request) => {
          const handler = await loadAgentTestFlowTool();
          return handler
            ? handler(request)
            : {
                ok: false,
                code: "TEST_FLOW_UNAVAILABLE",
                content: "test_flow 执行器尚未完成装配，未执行。",
                attempted: false,
              };
        },
      })
    : { subagentRunner: undefined, desktopToolDispatch: undefined };
  if (subagentRunner) store.add(subagentRunner);

  const workflowFilePort = isTauriRuntime ? createDefaultWorkflowFilePort() : undefined;
  if (testFlowHost) {
    let testFlowHandler: Promise<TestFlowToolHandler> | undefined;
    loadAgentTestFlowTool = () => {
      testFlowHandler ??= import("@/app/testFlowTool").then(
        ({ createTestFlowAgentToolHandler }) =>
          createTestFlowAgentToolHandler({
            getWorkspaceRoot: () => workspaceStore.getSnapshot().rootPath,
            getSessionId: () => resolveHostSessionId(),
            async execute(execution) {
              if (!execution.workspaceRoot) {
                return {
                  ok: false,
                  code: "TEST_FLOW_WORKSPACE_REQUIRED",
                  content: "test_flow 只能在已打开的隔离项目内运行，未执行。",
                  attempted: false,
                };
              }
              const service = testFlowHost.resolveService(
                execution.workspaceRoot,
              );
              if (!service) {
                return {
                  ok: false,
                  code: "TEST_FLOW_UNAVAILABLE",
                  content: "当前桌面宿主尚未接通 test_flow 执行器，未执行。",
                  attempted: false,
                };
              }
              const result = await service.execute(
                toTestFlowServiceRequest(execution),
                {
                  signal: execution.signal,
                  ...(execution.approvedExecution
                    ? { approvedExecution: execution.approvedExecution }
                    : {}),
                  ...(execution.networkApproved
                    ? { networkApproved: true }
                    : {}),
                },
              );
              return toTestFlowToolHandlerResult(result);
            },
          }),
      );
      return testFlowHandler;
    };
  }
  let resolveWorkflowToolContext: () => WorkflowToolContext = () => ({
    mode: "ask",
    sessionId: null,
    workspaceRoot: workspaceStore.getSnapshot().rootPath,
  });
  const authorizeWorkflowToolCall = createWorkflowToolAuthorizer({
    getContext: () => resolveWorkflowToolContext(),
    getAgentTeamEnabled: () =>
      generalPreferences.getSnapshot().agentTeam,
    readSecuritySettings,
    requestApproval: requestApprovalWithNotify,
  });
  const workflowRuntime = createWorkflowRuntimeWiring({
    captureRunContext: () =>
      authorizeWorkflowToolCall.captureRunContext(),
    registry: workflowRunRegistry,
    invokeJournal: (request) =>
      ipc.agentRuntime.journal({ request }),
  });
  const testFlowPanelExecutor = testFlowHost
    ? createAuthorizedTestFlowPanelExecutor({
        getContext: () => resolveWorkflowToolContext(),
        getRunContext: workflowRuntime.captureRunContext,
        trackPendingAbort: workflowRuntime.trackPendingAbort,
        resolveService: (root) => testFlowHost.resolveService(root),
        authorize: (call, signal, approvalContext, runContext) =>
          authorizeWorkflowToolCall(call, signal, undefined, approvalContext, runContext),
      })
    : undefined;
  const workflowExecutor = desktopToolDispatch
    ? createDesktopWorkflowExecutor({
        validateRun: () => {
          const context = resolveWorkflowToolContext();
          if (context.mode === "ask") {
            return {
              allowed: false,
              code: "ASK_MODE_NO_TOOLS",
              message: "Ask 模式不执行 Workflow。",
            };
          }
          if (context.mode === "plan") {
            return {
              allowed: false,
              code: "PLAN_MODE_READ_ONLY",
              message: "Plan 不允许执行 Workflow，即使步骤看起来只读也不能启动流程。",
            };
          }
          if (context.mode !== "agent") {
            return {
              allowed: false,
              code: "UNKNOWN_EXECUTION_MODE",
              message: "无法确认当前执行模式，未执行 Workflow。",
            };
          }
          if (!context.sessionId || !context.workspaceRoot) {
            return {
              allowed: false,
              code: "WORKFLOW_CONTEXT_UNAVAILABLE",
              message: "Workflow 需要有效的会话与项目，当前上下文不完整，未执行。",
            };
          }
          return { allowed: true };
        },
        validateToolCall: (call) =>
          checkToolCapability(call, {
            gatewayMode: "agent",
            agentTeamEnabled:
              generalPreferences.getSnapshot().agentTeam,
          }),
        dispatchTool: async (
          call,
          signal,
          correlation,
          onDispatchStart,
          runContext,
        ) => {
          let frozenContext: WorkflowRunContextSnapshot | undefined;
          try {
            frozenContext =
              runContext === undefined
                ? undefined
                : workflowRuntime.freezeRunContext(runContext);
          } catch (error) {
            return {
              ok: false,
              toolName: String(call.type ?? "workflow"),
              attempted: false,
              blocked: true,
              originalCode: "APPROVAL_CONTEXT_CHANGED",
              failure: {
                code: "APPROVAL_CONTEXT_CHANGED",
                message:
                  `Workflow 步骤运行上下文无效：${
                    error instanceof Error ? error.message : String(error)
                  }。未执行。`,
              },
              content:
                `Workflow 步骤运行上下文无效：${
                  error instanceof Error ? error.message : String(error)
                }。未执行。`,
              exitCode: null,
              correlation,
            };
          }
          const authorization = await authorizeWorkflowToolCall(
            call as AgentToolCall,
            signal,
            correlation,
            undefined,
            frozenContext,
          );
          if (!authorization.allowed) return authorization.receipt;
          const verified =
            authorization.verifyDispatch?.() ?? authorization;
          if (!verified.allowed) return verified.receipt;
          onDispatchStart?.();
          const receipt = await desktopToolDispatch(
            call as AgentToolCall,
            signal,
            undefined,
            frozenContext
              ? {
                  workspaceRoot: frozenContext.workspaceRoot,
                  sessionId: frozenContext.sessionId,
                }
              : undefined,
          );
          return {
            ok: receipt.ok,
            toolName: receipt.toolName,
            status: receipt.status,
            operationId: receipt.operationId,
            attempted: receipt.attempted,
            denied: receipt.status === "denied",
            blocked:
              receipt.failure?.code === "SANDBOX_BLOCKED" ||
              receipt.failure?.code === "APPROVAL_CONTEXT_CHANGED",
            cancelled: receipt.status === "cancelled",
            resultUnknown: receipt.recheckRequired === true,
            recheckRequired: receipt.recheckRequired === true,
            originalCode: receipt.failure?.code,
            mutated: receipt.mutated,
            changedFiles: receipt.changedFiles,
            mutatedPaths: receipt.mutatedPaths,
            fileSummary: receipt.fileSummary,
            content: receipt.content,
            exitCode: receipt.exitCode ?? null,
            firstError: receipt.firstError,
            failure: receipt.failure
              ? {
                  code: String(receipt.failure.code),
                  message: String(receipt.failure.message),
                }
              : undefined,
            correlation,
            raw: receipt,
          };
        },
      })
    : undefined;
  if (workflowExecutor) {
    let handler: Promise<WorkflowToolHandler> | undefined;
    loadAgentWorkflowTool = () => {
      handler ??= import("@/app/workflowAgentTool").then(
        ({ createWorkflowAgentToolHandler }) =>
          createWorkflowAgentToolHandler({
            executor: workflowExecutor,
            createJournal: workflowRuntime.createJournal,
            onRunStart: (registration) =>
              workflowRunRegistry.register(registration),
          }),
      );
      return handler;
    };
  }

  const prepareAgentToolApproval = async (
    call: AgentToolCall,
    signal: AbortSignal,
  ) => {
    const type = String(call.type ?? "").trim().toLowerCase();
    if (type !== "workflow" && type !== "test_flow") return null;
    if (signal.aborted) {
      return {
        allowed: false as const,
        code: "CANCELLED",
        message: `${type} 在审批前已取消，未执行。`,
      };
    }

    let runContext: WorkflowRunContextSnapshot;
    try {
      runContext = authorizeWorkflowToolCall.captureRunContext();
    } catch (error) {
      return {
        allowed: false as const,
        code: "WORKFLOW_CONTEXT_UNAVAILABLE",
        message: `无法确认当前会话、项目或安全策略：${
          error instanceof Error ? error.message : String(error)
        }。未执行。`,
      };
    }
    const getRunContext = () => authorizeWorkflowToolCall.captureRunContext();

    if (type === "workflow") {
      if (!workflowExecutor) {
        return {
          allowed: false as const,
          code: "WORKFLOW_UNAVAILABLE",
          message: "当前宿主尚未接通 Workflow 执行器，未执行。",
        };
      }
      const raw = call as Record<string, unknown>;
      return prepareWorkflowApproval({
        call,
        script: typeof raw.script === "string" ? raw.script : "",
        ...(raw.args !== undefined
          ? { args: raw.args as Readonly<Record<string, unknown>> }
          : {}),
        workspaceRoot: runContext.workspaceRoot ?? "",
        executor: workflowExecutor,
        runContext, getRunContext, initiator: "agent",
        checkPendingConflict: workflowRuntime.checkPendingConflict,
      });
    }

    const parsed = parseTestFlowArgs(call);
    if (!parsed.allowed) {
      return {
        allowed: false as const,
        code: parsed.code,
        message: parsed.message,
      };
    }
    const root = runContext.workspaceRoot;
    if (!root) {
      return {
        allowed: false as const,
        code: "TEST_FLOW_WORKSPACE_REQUIRED",
        message: "test_flow 只能在已打开的隔离项目内运行，当前没有工作区，未执行。",
      };
    }
    const service = testFlowHost?.resolveService(root);
    if (!service) {
      return {
        allowed: false as const,
        code: "TEST_FLOW_UNAVAILABLE",
        message: "当前桌面宿主尚未接通 test_flow 执行器，未执行。",
      };
    }
    return prepareTestFlowApproval({
      service, request: { ...parsed.command }, workspaceRoot: root,
      call, runContext, getRunContext, initiator: "agent",
    });
  };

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
    prepareApproval: prepareAgentToolApproval,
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
      workflowRunRegistry.cancelAll("orchestrator_disposed");
      testFlowHost?.abortAll();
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
  resolveWorkflowToolContext = () => ({
    mode: chatOrchestrator.getExecutionMode(),
    sessionId: chatOrchestrator.getState().sessionId ?? null,
    workspaceRoot: workspaceStore.getSnapshot().rootPath,
  });
  const workflowPanelRuntime: WorkflowPanelRuntimePort = {
    ...workflowRuntime.panelRuntime,
    prepareExecution: prepareWorkflowExecution,
    prepareRun: createWorkflowPanelRunPreparer({
      freezeRunContext: workflowRuntime.freezeRunContext,
      getRunContext: workflowRuntime.captureRunContext,
      trackPendingAbort: workflowRuntime.trackPendingAbort,
      checkPendingConflict: workflowRuntime.checkPendingConflict,
      authorize: (call, signal, approvalContext, runContext) =>
        authorizeWorkflowToolCall(
          call,
          signal,
          undefined,
          approvalContext,
          runContext,
        ),
      getExecutor: () => workflowExecutor,
    }),
    clearRunApproval: (runId) => clearWorkflowRunApproval(runId),
  };
  store.add(eventBus.on("session:selected", () => {
    workflowRunRegistry.cancelAll("session_changed");
    testFlowHost?.abortAll();
  }));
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

  const editorStore = createEditorStore({
    filePort: isDemoWorkspaceEnabled(isTauriRuntime)
      ? createMemoryEditorFilePort(getRequestedDemoProject())
      : createDesktopEditorFilePort(),
  });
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
      workflowRunRegistry.cancelAll("workspace_changed");
      subagentRunner?.cancelAll("workspace_changed");
      testFlowHost?.abortProject(previousRoot);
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
    store.add(bindSessionResume(chatOrchestrator, sessionsStore, workspaceStore, isDemoWorkspaceEnabled(isTauriRuntime) ? demoStorage : undefined));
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
    workflowPanelRuntime,
    testFlowPanelExecutor,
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

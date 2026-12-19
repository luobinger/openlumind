import {
  lazy,
  Suspense,
  useCallback,
  useEffect,
  useMemo,
  useState,
  useSyncExternalStore,
} from "react";
import { BRAND_NAME } from "@/app/brand";
import {
  createAppKernel,
  createAppearanceSettingsPort,
  getAppMetadata,
} from "@/app/bootstrap";
import type { MenuActionId } from "@/app/menus";
import { installGlobalShortcuts, type ShortcutActionId } from "@/app/shortcuts";
import { WindowFrame } from "@/app/WindowFrame";
import type { AppModeId } from "@/core/registry";
import { AgentBar } from "@/features/agentbar";
import { EmbeddedBrowserPanel } from "@/features/browser/EmbeddedBrowserPanel";
import {
  ApprovalDialog,
  ChatStreamView,
  loadAttachmentsFromPaths,
} from "@/features/chat";
import { GitPanel } from "@/features/git/GitPanel";
import { McpSettingsView } from "@/features/mcp";
import { MemoryRulesView } from "@/features/memory";
import { ModelDialog, ModelsSettingsView } from "@/features/models";
import { ReaPanel } from "@/features/rea";
import { QuickOpenDialog, SearchPanel } from "@/features/search";
import {
  SettingsPage,
  type GeneralSettingsPort,
  type UpdaterSettingsPort,
} from "@/features/settings";
import { generateSessionId } from "@/features/sessions";
import { Sidebar, type SidebarSessionItem } from "@/features/sidebar";
import { SkillsSettingsView } from "@/features/skills";
import {
  WorkbenchCanvas,
  type IdeCenterTab,
  type IdeLeftTab,
  type IdeRightTab,
} from "@/features/workbench";
import { WorkflowPanel } from "@/features/workflow";
import { FileTreePanel } from "@/features/workspace";
import { ErrorBoundary } from "@/shared/ErrorBoundary";
import { DisposableStore } from "@/shared/disposable";

// 首屏拆包绝对红线：Monaco / xterm / Three.js 所属面板全部使用 React.lazy 按需拆包，禁止静态导入
const LazyEditorPanel = lazy(() =>
  import("@/features/editor/EditorPanel").then((m) => ({ default: m.EditorPanel })),
);
const LazyTerminalPanel = lazy(() =>
  import("@/features/terminal/TerminalPanel").then((m) => ({ default: m.TerminalPanel })),
);

function LazyPanelFallback({ label }: { label: string }) {
  return (
    <div className="flex flex-1 items-center justify-center p-6 text-[12.5px] text-[var(--ol-muted)]">
      正在按需加载 {label}...
    </div>
  );
}

// Fast Refresh 重新运行清理函数后，旧内核已释放。仅在开发热更新时重挂载持有它的根组件，
// 保留生产环境的稳定挂载及同步 dispose 语义。
const hot = import.meta.hot;
const kernelKey = hot ? (hot.data.kernelKey = (hot.data.kernelKey ?? 0) + 1) : 0;

export function App() {
  return <KernelApp key={kernelKey} />;
}

function KernelApp() {
  const [kernel] = useState(() => createAppKernel());
  const [activeMode, setActiveMode] = useState<AppModeId>("ide");
  const [sidebarOpen, setSidebarOpen] = useState(true);
  const [rightPanelOpen, setRightPanelOpen] = useState(false);
  const [leftTab, setLeftTab] = useState<IdeLeftTab>("files");
  const [centerTab, setCenterTab] = useState<IdeCenterTab>("editor");
  const [rightTab, setRightTab] = useState<IdeRightTab>("browser");
  const [terminalOpen, setTerminalOpen] = useState(false);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [settingsRequest, setSettingsRequest] = useState(0);
  const [settingsTabId, setSettingsTabId] = useState<string>("appearance");
  const [modelDialogOpen, setModelDialogOpen] = useState(false);
  const [materialActive, setMaterialActive] = useState(false);
  const [chatMeta, setChatMeta] = useState(() => kernel.chatOrchestrator.getState());
  const [dropError, setDropError] = useState<string | null>(null);
  const [droppedAttachmentPaths, setDroppedAttachmentPaths] = useState<readonly string[] | null>(
    null,
  );

  const subscribePrefs = useCallback(
    (onStoreChange: () => void) => {
      const disposable = kernel.preferences.subscribe(onStoreChange);
      return () => disposable.dispose();
    },
    [kernel],
  );

  const prefsSnapshot = useSyncExternalStore(
    subscribePrefs,
    () => kernel.preferences.getSnapshot(),
    () => kernel.preferences.getSnapshot(),
  );

  const sessionsSnapshot = useSyncExternalStore(
    kernel.sessionsStore.subscribe,
    kernel.sessionsStore.getSnapshot,
    kernel.sessionsStore.getSnapshot,
  );

  const workspaceSnapshot = useSyncExternalStore(
    kernel.workspaceStore.subscribe,
    kernel.workspaceStore.getSnapshot,
    kernel.workspaceStore.getSnapshot,
  );

  const gitSnapshot = useSyncExternalStore(
    kernel.gitStore.subscribe,
    kernel.gitStore.getSnapshot,
    kernel.gitStore.getSnapshot,
  );

  const searchSnapshot = useSyncExternalStore(
    kernel.searchStore.subscribe,
    kernel.searchStore.getSnapshot,
    kernel.searchStore.getSnapshot,
  );

  const accountProfile = useSyncExternalStore(
    kernel.subscribeAccount,
    kernel.getAccountProfile,
    kernel.getAccountProfile,
  );

  const approvalQueue = useSyncExternalStore(
    kernel.approvalQueue.subscribe,
    kernel.approvalQueue.getQueue,
    kernel.approvalQueue.getQueue,
  );

  const updaterState = useSyncExternalStore(
    kernel.updater.subscribe,
    kernel.updater.getState,
    kernel.updater.getState,
  );

  const activeSessionId = sessionsSnapshot.jumpTarget?.sessionId ?? sessionsSnapshot.activeSessionId;
  const [sessionError, setSessionError] = useState<string | null>(null);
  const sidebarSessions = useMemo<SidebarSessionItem[]>(
    () => kernel.sessionsStore.getVisibleSessions().map((session) => ({
      ...session,
      matches: sessionsSnapshot.searchHits.filter((hit) => hit.sessionId === session.id),
    })),
    [kernel.sessionsStore, sessionsSnapshot],
  );

  useEffect(() => {
    const scopeStore = new DisposableStore();

    scopeStore.add(
      kernel.eventBus.on("mode:changed", ({ mode }) => {
        setActiveMode(mode as AppModeId);
      }),
    );

    scopeStore.add(
      kernel.chatOrchestrator.subscribeMeta(() => {
        setChatMeta(kernel.chatOrchestrator.getState());
      }),
    );

    scopeStore.add(
      kernel.eventBus.on("theme:changed", () => {
        // 主题快照已由 useSyncExternalStore 实时驱动，此处保留微内核事件观测点
      }),
    );

    scopeStore.add(
      kernel.eventBus.on("panel:toggle", ({ panelId, visible }) => {
        if (panelId === "sidebar") {
          setSidebarOpen((prev) => (typeof visible === "boolean" ? visible : !prev));
        } else if (panelId === "right-panel") {
          setRightPanelOpen((prev) => (typeof visible === "boolean" ? visible : !prev));
        } else if (panelId === "settings") {
          setSettingsOpen((prev) => (typeof visible === "boolean" ? visible : !prev));
        }
      }),
    );

    scopeStore.add(
      kernel.eventBus.on("material:synced", ({ material, reduceTransparency }) => {
        setMaterialActive(material && !reduceTransparency);
      }),
    );

    scopeStore.add({
      dispose: kernel.setFileDropUiHooks({
        onError: setDropError,
        onAttachFiles(paths) {
          if (paths.length === 0) return;
          setSettingsOpen(false);
          setCenterTab((prev) => (prev === "split" ? prev : "chat"));
          setDroppedAttachmentPaths((prev) =>
            prev ? Array.from(new Set([...prev, ...paths])) : [...paths],
          );
        },
        onEditorFileDropped() {
          setSettingsOpen(false);
          setActiveMode("ide");
          setCenterTab((prev) => (prev === "split" || prev === "chat" ? "split" : "editor"));
        },
        onWorkspaceDropped() {
          setSettingsOpen(false);
          setActiveMode("ide");
          setSidebarOpen(true);
          setLeftTab("files");
        },
      }),
    });

    void kernel.mountWindowLifecycle();

    return () => {
      scopeStore.dispose();
    };
  }, [kernel]);

  // 侧栏、新建、分叉和命中定位只提交一次选择。session:selected 是完成通知，不能再回调切换。
  useEffect(() => {
    if (!activeSessionId) return;
    let current = true;
    void kernel.chatOrchestrator.switchSession(activeSessionId).catch((error) => {
      if (!current || kernel.sessionsStore.getSnapshot().activeSessionId !== activeSessionId) return;
      kernel.sessionsStore.setActiveSession(kernel.chatOrchestrator.getState().sessionId);
      setSessionError(`无法打开会话：${String(error)}`);
    });
    return () => { current = false; };
  }, [activeSessionId, kernel]);

  useEffect(() => {
    return () => {
      kernel.dispose();
    };
  }, [kernel]);

  const handleSelectMode = useCallback(
    (modeId: AppModeId) => {
      const previousMode = activeMode;
      setActiveMode(modeId);
      setSettingsOpen(false);
      kernel.eventBus.emit("mode:changed", { mode: modeId, previousMode });
    },
    [activeMode, kernel],
  );

  const handleToggleSidebar = useCallback(() => {
    setSidebarOpen((prev) => {
      const next = !prev;
      kernel.eventBus.emit("panel:toggle", { panelId: "sidebar", visible: next });
      return next;
    });
  }, [kernel]);

  const handleToggleRightPanel = useCallback(() => {
    setRightPanelOpen((prev) => {
      const next = !prev;
      kernel.eventBus.emit("panel:toggle", { panelId: "right-panel", visible: next });
      return next;
    });
  }, [kernel]);

  const handleToggleTheme = useCallback(() => {
    const nextMode = prefsSnapshot.resolvedTheme === "dark" ? "light" : "dark";
    kernel.preferences.setThemeMode(nextMode);
  }, [kernel, prefsSnapshot.resolvedTheme]);

  const handleNewSession = useCallback(() => {
    setSettingsOpen(false);
    if (!kernel.isTauriRuntime) {
      setSessionError("网页预览无法访问本机会话库，请在桌面端新建对话。");
      return;
    }
    setSessionError(null);
    if (activeMode === "ide") setCenterTab((tab) => tab === "split" ? tab : "chat");
    const project = workspaceSnapshot.rootPath ?? "";
    void kernel.sessionsStore
      .createSession({ project, mode: activeMode === "ide" ? "ide" : "chat" })
      .catch((error) => setSessionError(`无法新建对话：${String(error)}`));
  }, [activeMode, kernel, workspaceSnapshot.rootPath]);

  const handleSelectSession = useCallback(
    (sessionId: string, sequence?: number) => {
      setSettingsOpen(false);
      setSessionError(null);
      const snap = kernel.sessionsStore.getSnapshot();
      const hit = snap.searchHits.find((candidate) =>
        candidate.sessionId === sessionId && (sequence === undefined || candidate.index === sequence),
      );
      if (hit) kernel.sessionsStore.requestJumpToHit(hit);
      else kernel.sessionsStore.setActiveSession(sessionId);
    },
    [kernel],
  );

  const handleRenameSession = useCallback(
    (sessionId: string, nextTitle: string) => {
      return kernel.sessionsStore.renameSession(sessionId, nextTitle);
    },
    [kernel],
  );

  const handleDeleteSession = useCallback(
    (sessionId: string) => {
      return kernel.sessionsStore.deleteSession(sessionId).then(() => {
        if (!kernel.sessionsStore.getSnapshot().activeSessionId) {
          kernel.sessionsStore.setActiveSession(generateSessionId(Date.now()));
        }
      });
    },
    [kernel],
  );

  const handleForkSession = useCallback(
    (sessionId: string) => {
      return kernel.sessionsStore.forkSession(sessionId).then(() => {});
    },
    [kernel],
  );

  const handleSearchSessions = useCallback(
    (query: string) => {
      void kernel.sessionsStore.searchSessions(query);
    },
    [kernel],
  );

  const handleRetrySessions = useCallback(() => {
    void kernel.sessionsStore.loadSessions();
  }, [kernel]);

  const handleOpenSettingsTab = useCallback((tabId = "appearance") => {
    setSettingsRequest((request) => request + 1);
    setSettingsTabId(tabId);
    setSettingsOpen(true);
  }, []);

  const handleOpenFile = useCallback(
    (absPath: string) => {
      setSettingsOpen(false);
      setActiveMode("ide");
      setCenterTab((prev) => (prev === "split" ? prev : "editor"));
      void kernel.editorStore.openFile(absPath);
    },
    [kernel],
  );

  const handleOpenLocation = useCallback(
    (absPath: string, line: number, column: number) => {
      setSettingsOpen(false);
      setActiveMode("ide");
      setCenterTab((prev) => (prev === "split" ? prev : "editor"));
      void kernel.editorStore.revealLocation(absPath, line, column);
    },
    [kernel],
  );

  const handleAction = useCallback(
    (actionId: ShortcutActionId | MenuActionId) => {
      switch (actionId) {
        case "file.openFolder":
          void kernel.workspaceStore.pickAndOpenWorkspace().catch(() => {});
          break;
        case "file.newChat":
          handleNewSession();
          break;
        case "file.save": {
          const activeTabId = kernel.editorStore.getSnapshot().activeTabId;
          if (activeTabId) {
            void kernel.editorStore.saveTab(activeTabId);
          }
          break;
        }
        case "file.closeTab": {
          const activeTabId = kernel.editorStore.getSnapshot().activeTabId;
          if (activeTabId) {
            kernel.editorStore.closeTab(activeTabId);
          }
          break;
        }
        case "file.settings":
          setSettingsOpen((prev) => !prev);
          break;
        case "view.toggleMode":
          handleSelectMode(activeMode === "ide" ? "desktop" : "ide");
          break;
        case "view.toggleSidebar":
          handleToggleSidebar();
          break;
        case "view.toggleRightPanel":
          handleToggleRightPanel();
          break;
        case "view.toggleTerminal":
          setSettingsOpen(false);
          if (activeMode !== "ide") {
            handleSelectMode("ide");
            setTerminalOpen(true);
          } else {
            setTerminalOpen((prev) => !prev);
          }
          break;
        case "view.quickOpen":
          kernel.searchStore.setQuickOpenOpen(true);
          break;
        case "view.globalSearch":
          setSettingsOpen(false);
          if (activeMode !== "ide") {
            handleSelectMode("ide");
          }
          setSidebarOpen(true);
          setLeftTab("search");
          break;
        case "view.toggleTheme":
          handleToggleTheme();
          break;
        case "tools.refreshModels":
          void kernel.refreshAccountAndModels().catch(() => {});
          break;
        case "tools.openGit":
          setSettingsOpen(false);
          if (activeMode !== "ide") {
            handleSelectMode("ide");
          }
          setSidebarOpen(true);
          setLeftTab("git");
          break;
        case "tools.openWorkflow":
          setSettingsOpen(false);
          if (activeMode !== "ide") {
            handleSelectMode("ide");
          }
          setCenterTab("workflow");
          break;
        case "tools.openExtensions":
          handleOpenSettingsTab("extensions");
          break;
        case "tools.openRea":
          setSettingsOpen(false);
          if (activeMode !== "ide") {
            handleSelectMode("ide");
          }
          setCenterTab("rea");
          break;
        case "help.shortcuts":
          handleOpenSettingsTab("shortcuts");
          break;
        case "help.about":
          handleOpenSettingsTab("about");
          break;
        case "help.checkUpdates":
          handleOpenSettingsTab("about");
          void kernel.updater.checkForUpdates();
          break;
        case "ui.escape":
          if (searchSnapshot.quickOpenOpen) {
            kernel.searchStore.setQuickOpenOpen(false);
          } else if (modelDialogOpen) {
            setModelDialogOpen(false);
          } else if (settingsOpen) {
            setSettingsOpen(false);
          }
          break;
        default:
          break;
      }
    },
    [
      activeMode,
      handleNewSession,
      handleOpenSettingsTab,
      handleSelectMode,
      handleToggleRightPanel,
      handleToggleSidebar,
      handleToggleTheme,
      kernel,
      modelDialogOpen,
      searchSnapshot.quickOpenOpen,
      settingsOpen,
    ],
  );

  useEffect(() => {
    const sub = installGlobalShortcuts({
      onAction: (actionId) => {
        handleAction(actionId);
      },
    });
    return () => sub.dispose();
  }, [handleAction]);

  const handleQuickAction = useCallback(
    (actionId: string) => {
      if (actionId === "open-settings") {
        handleOpenSettingsTab("appearance");
      } else if (actionId === "ide" || actionId === "desktop") {
        handleSelectMode(actionId);
      } else if (actionId === "load-monaco") {
        void kernel.lazyRuntimes.loadMonaco();
      } else if (actionId === "load-terminal") {
        void kernel.lazyRuntimes.loadTerminal();
      } else if (actionId === "load-3d") {
        void kernel.lazyRuntimes.loadThree();
      }
    },
    [handleOpenSettingsTab, handleSelectMode, kernel],
  );

  const appearancePort = useMemo(
    () => createAppearanceSettingsPort(kernel.preferences, materialActive),
    [kernel.preferences, materialActive, prefsSnapshot],
  );

  const appMetadata = useMemo(() => getAppMetadata(), []);

  const customSettingsRenderers = useMemo(
    () => ({
      models: () => (
        <ModelsSettingsView
          store={kernel.modelStore}
          gatewayClient={kernel.gatewayClient}
          onRefreshModels={kernel.refreshAccountAndModels}
        />
      ),
      memory: () => <MemoryRulesView store={kernel.memoryStore} />,
      "rea-module": () => <ReaPanel store={kernel.reaStore} />,
      rea: () => <ReaPanel store={kernel.reaStore} />,
    }),
    [
      kernel.gatewayClient,
      kernel.memoryStore,
      kernel.modelStore,
      kernel.reaStore,
      kernel.refreshAccountAndModels,
    ],
  );

  const generalPort = useMemo<GeneralSettingsPort>(
    () => ({ preferences: kernel.generalPreferences }),
    [kernel.generalPreferences],
  );

  const updaterPort = useMemo<UpdaterSettingsPort>(
    () => ({
      state: {
        status: updaterState.status,
        currentVersion: updaterState.currentVersion,
        message: updaterState.message,
        error: updaterState.error,
        availableVersion: updaterState.availableUpdate?.version ?? null,
        progressPercent: updaterState.progress?.percent ?? null,
      },
      onCheckUpdates: () => kernel.updater.checkForUpdates(),
      onDownloadAndInstall: () => kernel.updater.downloadAndInstall(),
      onRelaunch: () => kernel.updater.relaunch(),
    }),
    [kernel.updater, updaterState],
  );

  const handleJumpTargetHandled = useCallback(() => {
    if (kernel.sessionsStore.getSnapshot().jumpTarget === sessionsSnapshot.jumpTarget) {
      kernel.sessionsStore.clearJumpTarget();
    }
  }, [kernel.sessionsStore, sessionsSnapshot.jumpTarget]);

  const handleExternalAttachmentsHandled = useCallback(() => {
    setDroppedAttachmentPaths(null);
  }, []);

  const activeJumpTarget =
    sessionsSnapshot.jumpTarget && sessionsSnapshot.jumpTarget.sessionId === chatMeta.sessionId
      ? sessionsSnapshot.jumpTarget
      : null;

  const accountLabel =
    accountProfile?.displayName ||
    accountProfile?.email ||
    (kernel.isTauriRuntime ? "未登录" : "预览模式");

  const activeGitBranch = gitSnapshot.isRepo ? gitSnapshot.branch || null : null;

  const showDemo = useMemo(() => {
    if (kernel.isTauriRuntime) return false;
    if (typeof window === "undefined") return false;
    try {
      return new URLSearchParams(window.location.search).get("demo") === "1";
    } catch {
      return false;
    }
  }, [kernel.isTauriRuntime]);

  const mcpSlot = useMemo(
    () => <McpSettingsView store={kernel.mcpStore} />,
    [kernel.mcpStore],
  );

  const skillsSlot = useMemo(
    () => <SkillsSettingsView store={kernel.skillsStore} />,
    [kernel.skillsStore],
  );

  const workspaceRoots = useMemo(
    () => (workspaceSnapshot.rootPath ? [workspaceSnapshot.rootPath] : []),
    [workspaceSnapshot.rootPath],
  );

  const loadAttachmentPaths = useMemo(
    () =>
      kernel.isTauriRuntime
        ? (paths: readonly string[]) => loadAttachmentsFromPaths(paths)
        : undefined,
    [kernel.isTauriRuntime],
  );

  const currentApproval = approvalQueue[0] ?? null;
  const overlayObscured =
    settingsOpen ||
    modelDialogOpen ||
    searchSnapshot.quickOpenOpen ||
    currentApproval !== null;

  return (
    <ErrorBoundary scope="app-root">
      <div className="flex h-screen w-screen flex-col overflow-hidden bg-[var(--ol-bg)] text-[var(--ol-ink)]">
        <ErrorBoundary scope="window-frame">
          <WindowFrame
            modesRegistry={kernel.registries.modes}
            activeMode={activeMode}
            onSelectMode={handleSelectMode}
            sidebarOpen={sidebarOpen}
            onToggleSidebar={handleToggleSidebar}
            rightPanelOpen={rightPanelOpen}
            onToggleRightPanel={handleToggleRightPanel}
            resolvedTheme={prefsSnapshot.resolvedTheme}
            onToggleTheme={handleToggleTheme}
            onOpenSettings={() => setSettingsOpen((prev) => !prev)}
            onMenuAction={(actionId) => handleAction(actionId)}
            agentBarSlot={
              <AgentBar
                model={kernel.agentBarModel}
                hideModeToggle
                onOpenModels={() => setModelDialogOpen(true)}
                onToggleWorkspaceMode={(mode) => handleSelectMode(mode)}
              />
            }
            title={BRAND_NAME}
          />
        </ErrorBoundary>

        {dropError && (
          <div role="alert" className="flex items-center gap-3 bg-[var(--ol-danger-bg)] px-4 py-2 text-xs text-[var(--ol-danger)]">
            <span className="max-h-20 flex-1 overflow-auto break-all">{dropError}</span>
            <button type="button" onClick={() => setDropError(null)}>关闭</button>
          </div>
        )}
        {sessionError && (
          <div role="alert" className="flex items-center gap-3 bg-[var(--ol-danger-bg)] px-4 py-2 text-xs text-[var(--ol-danger)]">
            <span className="max-h-20 flex-1 overflow-auto break-all">{sessionError}</span>
            <button type="button" onClick={() => setSessionError(null)}>关闭</button>
          </div>
        )}
        <main className="flex min-h-0 flex-1 overflow-hidden">
          {settingsOpen ? (
            <ErrorBoundary scope="settings-page">
              <SettingsPage
                registry={kernel.registries.settingsTabs}
                appearancePort={appearancePort}
                generalPort={generalPort}
                updaterPort={updaterPort}
                appMetadata={appMetadata}
                initialTabId={settingsTabId}
                tabRequest={settingsRequest}
                workspaceRoots={workspaceRoots}
                mcpSlot={mcpSlot}
                skillsSlot={skillsSlot}
                customTabRenderers={customSettingsRenderers}
                onClose={() => setSettingsOpen(false)}
                className="flex-1"
              />
            </ErrorBoundary>
          ) : (
            <>
              {activeMode === "desktop" && sidebarOpen ? (
                <ErrorBoundary scope="sidebar">
                  <Sidebar
                    sessions={sidebarSessions}
                    activeSessionId={activeSessionId}
                    loading={sessionsSnapshot.loading || sessionsSnapshot.searching}
                    initialQuery={sessionsSnapshot.searchQuery}
                    error={sessionsSnapshot.error}
                    accountLabel={accountLabel}
                    onSelectSession={handleSelectSession}
                    onNewSession={handleNewSession}
                    onRenameSession={handleRenameSession}
                    onDeleteSession={handleDeleteSession}
                    onForkSession={handleForkSession}
                    onSearchChange={kernel.isTauriRuntime ? handleSearchSessions : undefined}
                    onRetry={handleRetrySessions}
                    onOpenSettings={() => setSettingsOpen(true)}
                  />
                </ErrorBoundary>
              ) : null}

              <ErrorBoundary scope="workbench-canvas">
                <WorkbenchCanvas
                  activeMode={activeMode}
                  sidebarOpen={sidebarOpen}
                  rightPanelOpen={rightPanelOpen}
                  onToggleRightPanel={handleToggleRightPanel}
                  onQuickAction={handleQuickAction}
                  gitBranch={activeGitBranch}
                  leftTab={leftTab}
                  onLeftTabChange={setLeftTab}
                  centerTab={centerTab}
                  onCenterTabChange={setCenterTab}
                  rightTab={rightTab}
                  onRightTabChange={setRightTab}
                  terminalOpen={terminalOpen}
                  onTerminalOpenChange={setTerminalOpen}
                  chatSlot={
                    activeSessionId && chatMeta.sessionId !== activeSessionId ? (
                      <LazyPanelFallback label="会话历史" />
                    ) : <ChatStreamView
                      key={chatMeta.sessionId}
                      store={kernel.chatOrchestrator.store}
                      cardRegistry={kernel.registries.cardRenderers}
                      voiceStyle={chatMeta.voiceStyle}
                      contextUsedTokens={chatMeta.contextUsedTokens}
                      contextWindowTokens={chatMeta.contextWindowTokens}
                      gateBanner={
                        chatMeta.lastCompletionGate && !chatMeta.lastCompletionGate.allow
                          ? {
                              status: chatMeta.lastCompletionGate.status,
                              reason: chatMeta.lastCompletionGate.blockedReason,
                              missingChecks: chatMeta.lastCompletionGate.missingChecks,
                            }
                          : null
                      }
                      compactSummary={chatMeta.lastCompactSummary}
                      pendingDraft={chatMeta.activePendingDraft}
                      onRestoreDraft={(sessionId) =>
                        void kernel.chatOrchestrator.restoreDraft(sessionId)
                      }
                      onDiscardDraft={(sessionId) =>
                        void kernel.chatOrchestrator.discardDraft(sessionId)
                      }
                      jumpTarget={activeJumpTarget}
                      onJumpTargetHandled={handleJumpTargetHandled}
                      externalAttachmentPaths={droppedAttachmentPaths}
                      onExternalAttachmentPathsHandled={handleExternalAttachmentsHandled}
                      onSend={(text, attachments) =>
                        void kernel.chatOrchestrator.sendMessage(text, attachments)
                      }
                      onEditAndResend={(messageId, newText) =>
                        void kernel.chatOrchestrator.editAndResend(messageId, newText)
                      }
                      onRegenerate={(assistantMessageId) =>
                        void kernel.chatOrchestrator.regenerateMessage(assistantMessageId)
                      }
                      loadAttachmentPaths={loadAttachmentPaths}
                      onStop={() => kernel.chatOrchestrator.stop()}
                      onChangeVoiceStyle={(style) => kernel.chatOrchestrator.setVoiceStyle(style)}
                      onCompact={() => void kernel.chatOrchestrator.compact()}
                      showDemoButton={showDemo}
                      onRunDemo={
                        showDemo ? () => void kernel.chatOrchestrator.runDemoSequence() : undefined
                      }
                    />
                  }
                  fileTreeSlot={
                    <FileTreePanel
                      store={kernel.workspaceStore}
                      onOpenFile={handleOpenFile}
                    />
                  }
                  searchSlot={
                    <SearchPanel
                      store={kernel.searchStore}
                      workspaceRoot={workspaceSnapshot.rootPath}
                      onOpenLocation={handleOpenLocation}
                    />
                  }
                  editorSlot={
                    <Suspense fallback={<LazyPanelFallback label="Monaco 代码编辑器" />}>
                      <LazyEditorPanel
                        store={kernel.editorStore}
                        loadMonaco={kernel.lazyRuntimes.loadMonaco}
                        theme={prefsSnapshot.resolvedTheme}
                      />
                    </Suspense>
                  }
                  terminalSlot={
                    <Suspense fallback={<LazyPanelFallback label="xterm 集成终端" />}>
                      <LazyTerminalPanel
                        store={kernel.terminalStore}
                        loadRuntime={kernel.lazyRuntimes.loadTerminal}
                      />
                    </Suspense>
                  }
                  gitSlot={<GitPanel store={kernel.gitStore} />}
                  browserSlot={
                    <EmbeddedBrowserPanel
                      scope={{ sessionId: activeSessionId ?? "embedded-pane-default" }}
                      overlayObscured={overlayObscured}
                    />
                  }
                  workflowSlot={
                    <WorkflowPanel
                      workspaceRoot={workspaceSnapshot.rootPath}
                      filePort={kernel.workflowFilePort}
                      executor={kernel.workflowExecutor}
                    />
                  }
                  reaSlot={<ReaPanel store={kernel.reaStore} />}
                />
              </ErrorBoundary>
            </>
          )}
        </main>

        <QuickOpenDialog
          store={kernel.searchStore}
          workspaceRoot={workspaceSnapshot.rootPath}
          onOpenFile={handleOpenFile}
        />

        <ModelDialog
          open={modelDialogOpen}
          onOpenChange={setModelDialogOpen}
          store={kernel.modelStore}
          gatewayClient={kernel.gatewayClient}
          onRefreshModels={kernel.refreshAccountAndModels}
        />

        <ApprovalDialog
          request={currentApproval}
          pendingCount={approvalQueue.length}
          onResolve={(approved) => {
            if (currentApproval) {
              kernel.approvalQueue.resolveApproval(currentApproval.id, approved);
            }
          }}
        />
      </div>
    </ErrorBoundary>
  );
}

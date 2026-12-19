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
import { ModelDialog, ModelsSettingsView } from "@/features/models";
import { ReaPanel } from "@/features/rea";
import { QuickOpenDialog, SearchPanel } from "@/features/search";
import { SettingsPage } from "@/features/settings";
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

export function App() {
  const [kernel] = useState(() => createAppKernel());
  const [activeMode, setActiveMode] = useState<AppModeId>("ide");
  const [sidebarOpen, setSidebarOpen] = useState(true);
  const [rightPanelOpen, setRightPanelOpen] = useState(false);
  const [leftTab, setLeftTab] = useState<IdeLeftTab>("files");
  const [centerTab, setCenterTab] = useState<IdeCenterTab>("editor");
  const [rightTab, setRightTab] = useState<IdeRightTab>("browser");
  const [terminalOpen, setTerminalOpen] = useState(false);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [settingsTabId, setSettingsTabId] = useState<string>("appearance");
  const [modelDialogOpen, setModelDialogOpen] = useState(false);
  const [materialActive, setMaterialActive] = useState(false);
  const [chatMeta, setChatMeta] = useState(() => kernel.chatOrchestrator.getState());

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

  const activeSessionId = sessionsSnapshot.activeSessionId;

  const sidebarSessions = useMemo<SidebarSessionItem[]>(() => {
    const query = sessionsSnapshot.searchQuery.trim();
    if (query && sessionsSnapshot.searchHits.length > 0) {
      const hitMap = new Map(sessionsSnapshot.searchHits.map((h) => [h.sessionId, h]));
      return sessionsSnapshot.sessions
        .filter((s) => hitMap.has(s.id))
        .map((s) => ({
          id: s.id,
          title: s.title,
          preview: hitMap.get(s.id)?.snippet || s.preview,
          updatedAt: s.updatedAt,
        }));
    }
    return sessionsSnapshot.sessions.map((s) => ({
      id: s.id,
      title: s.title,
      preview: s.preview,
      updatedAt: s.updatedAt,
    }));
  }, [sessionsSnapshot.sessions, sessionsSnapshot.searchQuery, sessionsSnapshot.searchHits]);

  useEffect(() => {
    const scopeStore = new DisposableStore();

    scopeStore.add(
      kernel.eventBus.on("mode:changed", ({ mode }) => {
        setActiveMode(mode as AppModeId);
      }),
    );

    scopeStore.add(
      kernel.eventBus.on("session:selected", ({ sessionId }) => {
        setSettingsOpen(false);
        if (sessionId) {
          void kernel.chatOrchestrator.switchSession(sessionId);
        }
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

    void kernel.mountWindowLifecycle();

    return () => {
      scopeStore.dispose();
    };
  }, [kernel]);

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
    const project = workspaceSnapshot.rootPath ?? "";
    void kernel.sessionsStore
      .createSession({ project, mode: activeMode === "ide" ? "ide" : "chat" })
      .then((created) => {
        void kernel.chatOrchestrator.switchSession(created.id);
      })
      .catch(() => {});
  }, [activeMode, kernel, workspaceSnapshot.rootPath]);

  const handleSelectSession = useCallback(
    (sessionId: string) => {
      setSettingsOpen(false);
      void kernel.chatOrchestrator.switchSession(sessionId);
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
      return kernel.sessionsStore.deleteSession(sessionId).then(() => {});
    },
    [kernel],
  );

  const handleForkSession = useCallback(
    (sessionId: string) => {
      return kernel.sessionsStore.forkSession(sessionId).then((newId) => {
        if (newId) {
          void kernel.chatOrchestrator.switchSession(newId);
        }
      });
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
        case "help.checkUpdates":
          handleOpenSettingsTab("about");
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
      "rea-module": () => <ReaPanel store={kernel.reaStore} />,
      rea: () => <ReaPanel store={kernel.reaStore} />,
    }),
    [kernel.gatewayClient, kernel.modelStore, kernel.reaStore, kernel.refreshAccountAndModels],
  );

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

        <main className="flex min-h-0 flex-1 overflow-hidden">
          {settingsOpen ? (
            <ErrorBoundary scope="settings-page">
              <SettingsPage
                registry={kernel.registries.settingsTabs}
                appearancePort={appearancePort}
                appMetadata={appMetadata}
                initialTabId={settingsTabId}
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
                    loading={sessionsSnapshot.loading}
                    error={sessionsSnapshot.error}
                    accountLabel={accountLabel}
                    onSelectSession={handleSelectSession}
                    onNewSession={handleNewSession}
                    onRenameSession={handleRenameSession}
                    onDeleteSession={handleDeleteSession}
                    onForkSession={handleForkSession}
                    onSearchChange={handleSearchSessions}
                    onRetry={handleRetrySessions}
                    onOpenSettings={() => setSettingsOpen(true)}
                    eventBus={kernel.eventBus}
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
                    <ChatStreamView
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

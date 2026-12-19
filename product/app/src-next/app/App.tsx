import {
  lazy,
  Suspense,
  useCallback,
  useEffect,
  useMemo,
  useState,
  useSyncExternalStore,
} from "react";
import { AssistantHeader, Commands, QuickSettings } from "./WorkbenchActions";
import { useAssistantSessionState } from "./assistantSessionState";
import { readLayout, saveLayout, type LayoutMode } from "./layoutPreference";
import {
  createAppKernel,
  createAppearanceSettingsPort,
  getAppMetadata,
} from "@/app/bootstrap";
import type { MenuActionId } from "@/app/menus";
import {
  getRunUnsupportedMessage,
  resolveRunCommandForFile,
} from "@/app/runFile";
import { installGlobalShortcuts } from "@/app/shortcuts";
import { mountWatchdogHeartbeat } from "@/app/watchdogHeartbeat";
import { WindowFrame, type WindowNotification } from "@/app/WindowFrame";
import { useWindowMenuActions } from "@/app/useWindowMenuActions";

import { openDirectoryDialog, openFileDialog } from "@/core/ipc";
import { AgentBar } from "@/features/agentbar";
import {
  ApprovalDialog,
  AskUserDialogHost,
  ChatStreamView,
  loadAttachmentsFromPaths,
} from "@/features/chat";
import { DatabasePanel } from "@/features/database";
import { DebugPanel } from "@/features/debug";
import { DiagnosticsView } from "@/features/diagnostics";
import { ExtensionsMarketView } from "@/features/extensions";
import { McpSettingsView } from "@/features/mcp";
import { MemoryRulesView } from "@/features/memory";
import { ProxyPanel } from "@/features/proxy";
import { QuickOpenDialog, SearchPanel } from "@/features/search";
import {
  SettingsPage,
  type GeneralSettingsPort,
  type SecuritySettingsPort,
  type UpdaterSettingsPort,
} from "@/features/settings";
import { generateSessionId } from "@/features/sessions";
import { Sidebar, type SidebarSessionItem } from "@/features/sidebar";
import { SkillsSettingsView } from "@/features/skills";
import { SshPanel } from "@/features/ssh";
import {
  WorkbenchCanvas,
  type IdeCenterTab,
  type IdeLeftTab,
  type IdeRightTab,
} from "@/features/workbench";
import { syncDesktopDocument } from "@/features/workbench/desktopState";
import { FileTreePanel } from "@/features/workspace";
import { ErrorBoundary } from "@/shared/ErrorBoundary";
import { useI18n } from "@/shared/i18n";
import { DisposableStore } from "@/shared/disposable";

// 首屏拆包绝对红线：Monaco / xterm / Three.js 所属面板全部使用 React.lazy 按需拆包，禁止静态导入
const LazyEditorPanel = lazy(() =>
  import("@/features/editor/EditorPanel").then((m) => ({ default: m.EditorPanel })),
);
const LazyTerminalPanel = lazy(() =>
  import("@/features/terminal/TerminalPanel").then((m) => ({ default: m.TerminalPanel })),
);
// 以下面板在 App 中按入口懒加载；不要从 feature 桶静态重导出，否则动态 import 退化为主包内联。
const LazyGitPanel = lazy(() =>
  import("@/features/git/GitPanel").then((m) => ({ default: m.GitPanel })),
);
const LazyEmbeddedBrowserPanel = lazy(() =>
  import("@/features/browser/EmbeddedBrowserPanel").then((m) => ({ default: m.EmbeddedBrowserPanel })),
);
const LazyWorkflowPanel = lazy(() =>
  import("@/features/workflow/WorkflowPanel").then((m) => ({ default: m.WorkflowPanel })),
);
const LazyReaPanel = lazy(() =>
  import("@/features/rea/ReaPanel").then((m) => ({ default: m.ReaPanel })),
);
const LazyModelDialog = lazy(() =>
  import("@/features/models/ModelDialog").then((m) => ({ default: m.ModelDialog })),
);
const LazyModelsSettingsView = lazy(() =>
  import("@/features/models/ModelDialog").then((m) => ({ default: m.ModelsSettingsView })),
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
  const { locale, t } = useI18n();
  const [kernel] = useState(() => createAppKernel());
  const [activeMode, setActiveMode] = useState<LayoutMode>(() => readLayout());
  const [sidebarOpen, setSidebarOpen] = useState(() => window.innerWidth >= 648);
  const [commands, setCommands] = useState(false);
  const [popup, setPopup] = useState(false);
  const [diagnostics, setDiagnostics] = useState({ error: 0, warning: 0 });
  const [entry, setEntry] = useState<"layout" | "reading" | undefined>();
  const [createFileRequest, setCreateFileRequest] = useState(0);
  const subscribeEditor = useCallback((notify: () => void) => {
    const sub = kernel.editorStore.subscribe(notify);
    return () => sub.dispose();
  }, [kernel]);
  const activeTab = useSyncExternalStore(
    subscribeEditor,
    () => kernel.editorStore.getSnapshot().activeTab,
    () => kernel.editorStore.getSnapshot().activeTab,
  );
  const activeFilePath = activeTab?.path ?? null;
  const hasDocument = Boolean(activeFilePath);
  const editorStatus = useMemo(
    () =>
      activeTab
        ? {
            line: activeTab.cursorLine,
            col: activeTab.cursorColumn,
            language: activeTab.language,
            eol: activeTab.content.includes("\r\n") ? "CRLF" : "LF",
          }
        : undefined,
    [activeTab],
  );
  useEffect(() => {
    const media = matchMedia("(min-width: 648px)");
    const adjust = () => setSidebarOpen(media.matches);
    media.addEventListener("change", adjust);
    return () => media.removeEventListener("change", adjust);
  }, []);
  const [rightPanelOpen, setRightPanelOpen] = useState(false);
  const [leftTab, setLeftTab] = useState<IdeLeftTab>("files");
  const [centerTab, setCenterTab] = useState<IdeCenterTab>("split");
  const [rightTab, setRightTab] = useState<IdeRightTab>("browser");
  const [terminalOpen, setTerminalOpen] = useState(false);
  useEffect(() => {
    syncDesktopDocument(document.documentElement, activeMode, terminalOpen, sidebarOpen);
    kernel.agentBarModel.update({ workspaceMode: activeMode });
  }, [activeMode, terminalOpen, sidebarOpen, kernel]);
  const [databaseOpen, setDatabaseOpen] = useState(false);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [settingsRequest, setSettingsRequest] = useState(0);
  const [settingsTabId, setSettingsTabId] = useState<string>("general");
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

  const askUserPending = useSyncExternalStore(kernel.askUserQueue.subscribe, kernel.askUserQueue.getQueue, kernel.askUserQueue.getQueue).length;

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
          setRightPanelOpen(false);
          setCenterTab("split");
          setDroppedAttachmentPaths((prev) =>
            prev ? Array.from(new Set([...prev, ...paths])) : [...paths],
          );
        },
        onEditorFileDropped() {
          setSettingsOpen(false);
          setCenterTab(window.innerWidth <= 720 ? "editor" : "split");
          if (window.innerWidth < 648) setSidebarOpen(false);
        },
        onWorkspaceDropped() {
          setSettingsOpen(false);
          setSidebarOpen(true);
          setLeftTab("files");
        },
      }),
    });

    // UI 主线程心跳（watchdog_beat）随 App 挂载/卸载启停；仅 Tauri 桌面宿主生效。
    scopeStore.add(mountWatchdogHeartbeat());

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
      setSessionError(t("app.loadOpenSessionFailed", { error: String(error) }));
    });
    return () => { current = false; };
  }, [activeSessionId, kernel]);

  useEffect(() => {
    return () => {
      kernel.dispose();
    };
  }, [kernel]);

  const handleSelectMode = useCallback(
    (modeId: LayoutMode) => {
      const previousMode = activeMode;
      const result = saveLayout(modeId);
      if (!result.ok) setSessionError(t("app.layoutSaveFailed"));
      setActiveMode(modeId);
      setRightPanelOpen(false);
      setCenterTab("split");
      setSidebarOpen(window.innerWidth >= 648);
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

  const handleNewSessionInFolder = useCallback((project: string) => {
    setSettingsOpen(false);
    if (!kernel.isTauriRuntime) {
      setSessionError(t("app.previewNoLocalSessions"));
      return;
    }
    setSessionError(null);
    if (activeMode === "ide") {
      setRightPanelOpen(false);
      setCenterTab("split");
    }
    if (window.innerWidth < 648) setSidebarOpen(false);
    // 分组路径来自会话历史，不能直接拿它授予项目访问权限。
    void (async () => {
      if (project && project !== kernel.workspaceStore.getSnapshot().rootPath) {
        const selected = await openDirectoryDialog({ title: t("app.chooseSessionFolder"), defaultPath: project });
        if (!selected) return;
        if (selected !== project) throw new Error(t("app.sessionFolderMismatch"));
        await kernel.workspaceStore.openWorkspace(selected);
      }
      await kernel.sessionsStore.createSession({ project, mode: activeMode === "ide" ? "ide" : "chat" });
    })().catch((error) => setSessionError(t("app.newChatFailed", { error: String(error) })));
  }, [activeMode, kernel]);

  const handleNewSession = useCallback(
    () => handleNewSessionInFolder(workspaceSnapshot.rootPath ?? ""),
    [handleNewSessionInFolder, workspaceSnapshot.rootPath],
  );

  const handleSelectSession = useCallback(
    (sessionId: string, sequence?: number) => {
      if (sessionId === "current") return;
      setSettingsOpen(false);
      setSessionError(null);
      if (window.innerWidth < 648) setSidebarOpen(false);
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

  const handleOpenSettingsTab = useCallback((tabId = "general") => {
    setDatabaseOpen(false);
    setSettingsRequest((request) => request + 1);
    const section = tabId === "layout" || tabId === "reading" ? tabId : undefined;
    setEntry(section);
    setSettingsTabId(section ? "appearance" : tabId);
    setSettingsOpen(true);
  }, []);

  const handleToggleDatabase = useCallback(() => {
    setSettingsOpen(false);
    setDatabaseOpen((prev) => !prev);
  }, []);

  const handleToggleDebug = useCallback(() => {
    setSettingsOpen(false);
    if (activeMode !== "ide") {
      handleSelectMode("ide");
      setSidebarOpen(true);
      setLeftTab("debug");
      return;
    }
    if (sidebarOpen && leftTab === "debug") {
      setSidebarOpen(false);
      return;
    }
    setSidebarOpen(true);
    setLeftTab("debug");
  }, [activeMode, handleSelectMode, leftTab, sidebarOpen]);

  const handleRunActiveFile = useCallback(() => {
    if (activeMode !== "ide") {
      handleSelectMode("ide");
    }
    const filePath = kernel.editorStore.getSnapshot().activeTab?.path ?? null;
    if (!filePath) {
      setSessionError(getRunUnsupportedMessage(null, locale));
      return;
    }
    const command = resolveRunCommandForFile(filePath);
    if (!command) {
      setSessionError(getRunUnsupportedMessage(filePath, locale));
      return;
    }
    setSessionError(null);
    setSettingsOpen(false);
    if (window.innerWidth <= 720) {
      setCenterTab("editor");
      setSidebarOpen(false);
      setRightPanelOpen(false);
    } else if (centerTab === "chat") {
      setCenterTab("split");
    }
    setTerminalOpen(true);

    void (async () => {
      try {
        const root = kernel.workspaceStore.getSnapshot().rootPath;
        if (root) {
          kernel.terminalStore.setDefaultCwd(root);
        }
        await kernel.terminalStore.bootstrap();
        const termSnap = kernel.terminalStore.getSnapshot();
        let targetId = termSnap.activeSessionId ?? termSnap.sessions[0]?.id ?? null;
        const activeSession = targetId
          ? termSnap.sessions.find((session) => session.id === targetId)
          : undefined;
        if (
          !targetId ||
          activeSession?.exited ||
          (kernel.isTauriRuntime && activeSession?.backendId === null)
        ) {
          targetId = await kernel.terminalStore.createSession(root ? { cwd: root } : {});
        }
        if (!kernel.isTauriRuntime) {
          setSessionError(t("app.previewTerminalUnsupported", { command }));
          return;
        }
        const created = kernel.terminalStore
          .getSnapshot()
          .sessions.find((session) => session.id === targetId);
        if (created && created.backendId === null) {
          setSessionError(created.error ? t("app.terminalStartFailed", { error: created.error }) : t("app.terminalNotReady"));
          return;
        }
        await kernel.terminalStore.writeInput(targetId, `${command}\r`);
      } catch (err) {
        setSessionError(t("app.runFileFailed", { error: err instanceof Error ? err.message : String(err) }));
      }
    })();
  }, [activeMode, centerTab, handleSelectMode, kernel, locale, t]);

  const handleOpenFile = useCallback(
    (absPath: string) => {
      setSettingsOpen(false);
      setCenterTab(window.innerWidth <= 720 ? "editor" : "split");
      if (window.innerWidth < 648) setSidebarOpen(false);
      void kernel.editorStore.openFile(absPath).catch(e => setSessionError(String(e)));
    },
    [kernel],
  );

  const handleOpenLocation = useCallback(
    (absPath: string, line: number, column: number) => {
      setSettingsOpen(false);
      setCenterTab(window.innerWidth <= 720 ? "editor" : "split");
      if (window.innerWidth < 648) setSidebarOpen(false);
      void kernel.editorStore.revealLocation(absPath, line, column).catch(e => setSessionError(String(e)));
    },
    [kernel],
  );

  const handleAction = useWindowMenuActions({
    kernel,
    activeMode,
    centerTab,
    rightPanelOpen,
    settingsOpen,
    databaseOpen,
    commands,
    modelDialogOpen,
    quickOpenOpen: searchSnapshot.quickOpenOpen,
    workspaceRoot: workspaceSnapshot.rootPath,
    handleSelectMode,
    handleOpenSettingsTab,
    handleToggleDatabase,
    handleToggleRightPanel,
    handleToggleSidebar,
    handleToggleTheme,
    handleNewSession,
    handleRunActiveFile,
    setCommands,
    setSettingsOpen,
    setCenterTab,
    setRightPanelOpen,
    setSidebarOpen,
    setLeftTab,
    setCreateFileRequest,
    setTerminalOpen,
    setModelDialogOpen,
    setDatabaseOpen,
    setSessionError,
  });

  useEffect(() => {
    const focusFromWelcome = (event: KeyboardEvent) => {
      if (event.key !== "Enter" || event.isComposing || event.defaultPrevented ||
          event.altKey || event.metaKey || event.ctrlKey || event.shiftKey || event.target !== document.body ||
          settingsOpen || modelDialogOpen || commands || popup || searchSnapshot.quickOpenOpen ||
          !document.querySelector(".wb-welcome")) return;
      event.preventDefault();
      handleAction("view.focusChat");
    };
    window.addEventListener("keydown", focusFromWelcome);
    const sub = installGlobalShortcuts({
      onAction: (actionId) => {
        handleAction(actionId);
      },
    });
    return () => {
      sub.dispose();
      window.removeEventListener("keydown", focusFromWelcome);
    };
  }, [handleAction, settingsOpen, modelDialogOpen, commands, popup, searchSnapshot.quickOpenOpen]);

  const handleQuickAction = useCallback((id: string) => handleAction(id as MenuActionId), [handleAction]);
  const appearancePort = useMemo(() => ({
    ...createAppearanceSettingsPort(kernel.preferences, materialActive),
    layout: activeMode, onLayout: handleSelectMode, entry, request: settingsRequest,
  }), [kernel, materialActive, prefsSnapshot, activeMode, handleSelectMode, entry, settingsRequest]);

  const quickSettings = useMemo(
    () => (
      <QuickSettings
        port={appearancePort}
        open={(id) => handleOpenSettingsTab(id === "appearance" ? "general" : id)}
      />
    ),
    [appearancePort, handleOpenSettingsTab],
  );

  const appMetadata = useMemo(() => getAppMetadata(), []);

  const customSettingsRenderers = useMemo(
    () => ({
      models: () => (
        <Suspense fallback={<LazyPanelFallback label={t("settings.tab.models.title")} />}>
          <LazyModelsSettingsView
            store={kernel.modelStore}
            gatewayClient={kernel.gatewayClient}
            onRefreshModels={kernel.refreshAccountAndModels}
          />
        </Suspense>
      ),
      memory: () => <MemoryRulesView store={kernel.memoryStore} />,
      ssh: () => <SshPanel store={kernel.sshStore} />,
      proxy: () => <ProxyPanel store={kernel.proxyStore} />,
      diagnostics: () => <DiagnosticsView store={kernel.diagnosticsStore} />,
      "rea-module": () => (
        <Suspense fallback={<LazyPanelFallback label={t("settings.tab.rea-module.title")} />}>
          <LazyReaPanel store={kernel.reaStore} />
        </Suspense>
      ),
      rea: () => (
        <Suspense fallback={<LazyPanelFallback label={t("workbench.tab.rea")} />}>
          <LazyReaPanel store={kernel.reaStore} />
        </Suspense>
      ),
    }),
    [
      kernel.diagnosticsStore,
      kernel.gatewayClient,
      kernel.memoryStore,
      kernel.modelStore,
      kernel.proxyStore,
      kernel.reaStore,
      kernel.refreshAccountAndModels,
      kernel.sshStore,
      t,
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

  const handleOpenTeam = useCallback(() => {
    setSettingsOpen(false);
    if (activeMode === "ide") { setRightPanelOpen(false); setCenterTab("workflow"); return; }
    handleOpenSettingsTab("layout");
  }, [activeMode, handleOpenSettingsTab]);
  const assistantState = useAssistantSessionState({
    sessions: sessionsSnapshot.sessions,
    activeSessionId,
    feedbackSessionId: chatMeta.sessionId,
    onSelectSession: handleSelectSession,
    onCollapseAssistant: useCallback(() => handleAction("view.assistant"), [handleAction]),
  });
  const handleSelectSessionWithTab = useCallback(
    (sessionId: string, sequence?: number) => {
      if (sessionId !== "current") assistantState.reopenSessionTab(sessionId);
      handleSelectSession(sessionId, sequence);
    },
    [assistantState, handleSelectSession],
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
    (kernel.isTauriRuntime ? t("app.notLoggedIn") : t("app.previewMode"));
  const accountPlan = accountProfile?.plan?.trim() || undefined;
  const accountHint = accountProfile
    ? accountProfile.isLocal && accountProfile.isAdmin
      ? t("app.loggedInLocalAdmin")
      : accountProfile.isAuthenticated
        ? t("app.loggedIn")
        : ""
    : "";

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

  const handlePickExtensionZip = useMemo(
    () =>
      kernel.isTauriRuntime
        ? () =>
            openFileDialog({
              title: t("app.chooseExtensionZip"),
              filters: [{ name: t("app.extensionZipLabel"), extensions: ["zip"] }],
            })
        : undefined,
    [kernel.isTauriRuntime, t],
  );

  const handlePickDbFile = useMemo(
    () =>
      kernel.isTauriRuntime
        ? () =>
            openFileDialog({
              title: t("app.chooseSqlite"),
              filters: [
                { name: t("app.sqliteLabel"), extensions: ["sqlite", "sqlite3", "db"] },
              ],
            })
        : undefined,
    [kernel.isTauriRuntime, t],
  );

  const extensionsSlot = useMemo(
    () => (
      <ExtensionsMarketView
        store={kernel.extensionsStore}
        marketplaceStore={kernel.marketplaceStore}
        onPickZip={handlePickExtensionZip}
      />
    ),
    [handlePickExtensionZip, kernel.extensionsStore, kernel.marketplaceStore],
  );

  const handleRepositoryCloned = useCallback(
    (targetPath: string) => {
      const normalized = targetPath.trim();
      if (!normalized) return;
      setSettingsOpen(false);
      setSidebarOpen(true);
      setLeftTab("files");
      void kernel.workspaceStore.openWorkspace(normalized).catch((error) => {
        setSessionError(t("app.cloneSwitchWorkspaceFailed", { error: String(error) }));
      });
    },
    [kernel],
  );

  const handleOpenRecentWorkspace = useCallback((targetPath: string) => {
    if (!kernel.isTauriRuntime) { setSessionError(t("app.previewOpenLocalProjectUnsupported")); return; }
    setSettingsOpen(false); setSidebarOpen(true); setLeftTab("files");
    void kernel.workspaceStore.openWorkspace(targetPath).catch((error) => setSessionError(String(error)));
  }, [kernel, t]);
  const handleCreateFileInRoot = useCallback(() => {
    if (!workspaceSnapshot.rootPath) return;
    setSettingsOpen(false); setSidebarOpen(true); setLeftTab("files"); setCreateFileRequest((c) => c + 1);
  }, [workspaceSnapshot.rootPath]);

  const workspaceRoots = useMemo(
    () => (workspaceSnapshot.rootPath ? [workspaceSnapshot.rootPath] : []),
    [workspaceSnapshot.rootPath],
  );

  const securityPort = useMemo<SecuritySettingsPort>(
    () => ({ workspaceRoots }),
    [workspaceRoots],
  );

  const loadAttachmentPaths = useMemo(
    () =>
      kernel.isTauriRuntime
        ? (paths: readonly string[]) => loadAttachmentsFromPaths(paths)
        : undefined,
    [kernel.isTauriRuntime],
  );

  const updaterMessage = updaterState.error || updaterState.message;
  const [clearedUpdate, setClearedUpdate] = useState<string | null>(null);
  useEffect(() => setClearedUpdate(null), [updaterMessage, updaterState.status]);
  const notifications = useMemo<WindowNotification[]>(() => {
    const items: WindowNotification[] = [];
    if (sessionError) items.push({ id: "session-error", message: sessionError, tone: "error" });
    if (dropError) items.push({ id: "drop-error", message: dropError, tone: "error" });
    if (updaterMessage && updaterMessage !== clearedUpdate) {
      items.push({
        id: `updater:${updaterState.status}:${updaterMessage}`,
        message: updaterMessage,
        tone: updaterState.error ? "error" : "info",
      });
    }
    return items;
  }, [clearedUpdate, dropError, sessionError, updaterState.error, updaterMessage, updaterState.status]);
  const handleClearNotifications = useCallback(() => {
    setSessionError(null);
    setDropError(null);
    setClearedUpdate(updaterMessage || null);
  }, [updaterMessage]);
  const sidebarProps = {
    sessions: sidebarSessions,
    activeSessionId,
    loading: sessionsSnapshot.loading || sessionsSnapshot.searching,
    initialQuery: sessionsSnapshot.searchQuery,
    error: sessionsSnapshot.error,
    accountLabel,
    accountHint,
    accountPlan,
    showLocalAvatar: accountProfile?.isLocal && accountProfile.isAdmin,
    onSelectSession: handleSelectSessionWithTab,
    onNewSession: handleNewSession,
    onNewSessionInFolder: handleNewSessionInFolder,
    onOpenFolder: () => handleAction("file.openFolder"),
    workspaceRoot: workspaceSnapshot.rootPath,
    recentWorkspaces: workspaceSnapshot.recentWorkspaces,
    onRenameSession: handleRenameSession,
    onDeleteSession: handleDeleteSession,
    onForkSession: handleForkSession,
    onSearchChange: kernel.isTauriRuntime ? handleSearchSessions : undefined,
    onRetry: handleRetrySessions,
    onOpenSettings: () => handleOpenSettingsTab(),
    onOpenShortcuts: () => handleOpenSettingsTab("shortcuts"),
    quickSettings,
  };
  const sidebar = (
    <ErrorBoundary scope="sidebar">
      <Sidebar {...sidebarProps} />
    </ErrorBoundary>
  );
  const historySidebar = (
    <ErrorBoundary scope="sidebar">
      <Sidebar {...sidebarProps} variant="history" />
    </ErrorBoundary>
  );
  const currentApproval = approvalQueue[0] ?? null;
  const overlayObscured = popup || commands ||
    settingsOpen ||
    databaseOpen ||
    modelDialogOpen ||
    searchSnapshot.quickOpenOpen ||
    currentApproval !== null ||
    askUserPending > 0;

  const activeRunCommand = useMemo(
    () => resolveRunCommandForFile(activeFilePath),
    [activeFilePath],
  );
  const runFileTooltip = !activeFilePath
    ? getRunUnsupportedMessage(null, locale)
    : activeRunCommand
      ? t("app.runActiveFileTitle", { command: activeRunCommand })
      : getRunUnsupportedMessage(activeFilePath, locale);

  return (
    <ErrorBoundary scope="app-root">
      <div className="flex h-screen w-screen flex-col overflow-hidden bg-[var(--ol-bg)] text-[var(--ol-ink)]">
        <ErrorBoundary scope="window-frame">
          <WindowFrame
            mode={activeMode}
            onSelectMode={handleSelectMode}
            isMacOs={kernel.isTauriRuntime && /Mac/.test(navigator.platform)}
            settingsOpen={settingsOpen}
            hasDocument={activeMode === "ide" && hasDocument}
            hasWorkspace={Boolean(workspaceSnapshot.rootPath)}
            recentWorkspaces={workspaceSnapshot.recentWorkspaces}
            onOpenRecentWorkspace={handleOpenRecentWorkspace}
            debugOpen={activeMode === "ide" && sidebarOpen && leftTab === "debug"}
            onToggleDebug={handleToggleDebug}
            canRunActiveFile={activeMode === "ide" && Boolean(activeRunCommand)}
            runFileTooltip={runFileTooltip}
            onRunActiveFile={handleRunActiveFile}
            databaseOpen={databaseOpen}
            onToggleDatabase={handleToggleDatabase}
            sidebarOpen={sidebarOpen}
            onToggleSidebar={handleToggleSidebar}
            assistantOpen={activeMode === "desktop" ? sidebarOpen : !rightPanelOpen && (centerTab === "split" || centerTab === "chat")}
            rightPanelOpen={rightPanelOpen}
            terminalOpen={terminalOpen}
            themeMode={prefsSnapshot.themeMode}
            notifications={notifications}
            onClearNotifications={handleClearNotifications}
            onPopupChange={setPopup}
            onMenuAction={handleAction}
            quickSettings={quickSettings}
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
        <main className="relative flex min-h-0 flex-1 overflow-hidden">
          {settingsOpen ? (
            <ErrorBoundary scope="settings-page">
              <SettingsPage
                registry={kernel.registries.settingsTabs}
                appearancePort={appearancePort}
                generalPort={generalPort}
                securityPort={securityPort}
                updaterPort={updaterPort}
                appMetadata={appMetadata}
                initialTabId={settingsTabId}
                tabRequest={settingsRequest}
                workspaceRoots={workspaceRoots}
                mcpSlot={mcpSlot}
                skillsSlot={skillsSlot}
                extensionsSlot={extensionsSlot}
                customTabRenderers={customSettingsRenderers}
                onClose={() => setSettingsOpen(false)}
                className="flex-1"
              />
            </ErrorBoundary>
          ) : null}
          {databaseOpen && !settingsOpen ? (
            <ErrorBoundary scope="database-panel">
              <aside
                aria-label={t("app.databaseTool")}
                data-ol-database-drawer="true"
                className="absolute inset-y-0 right-0 z-20 flex w-[min(760px,94vw)] flex-col border-l border-[var(--ol-line)] bg-[var(--ol-paper)] shadow-[var(--ol-shadow)]"
              >
                <DatabasePanel
                  store={kernel.dbStore}
                  onPickDbFile={handlePickDbFile}
                  onClose={() => setDatabaseOpen(false)}
                  className="h-full min-h-0 flex-1"
                />
              </aside>
            </ErrorBoundary>
          ) : null}
          {/* 设置覆盖工作台，保持编辑器、会话和未发附件的组件身份。 */}
          <div className="wb-stage" inert={settingsOpen} aria-hidden={settingsOpen}>
              <ErrorBoundary scope="workbench-canvas">
                <WorkbenchCanvas
                  activeMode={activeMode}
                  sidebarOpen={sidebarOpen}
                  rightPanelOpen={rightPanelOpen}
                  onToggleRightPanel={handleToggleRightPanel}
                  onQuickAction={handleQuickAction}
                  gitBranch={activeGitBranch}
                  hasDocument={hasDocument}
                  diagnostics={hasDocument ? diagnostics : undefined}
                  workspaceName={workspaceSnapshot.rootName}
                  workspaceRoot={workspaceSnapshot.rootPath}
                  recentWorkspaces={workspaceSnapshot.recentWorkspaces}
                  onOpenRecentWorkspace={handleOpenRecentWorkspace}
                  onCreateFileInRoot={handleCreateFileInRoot}
                  editorStatus={editorStatus}
                  onToggleSidebar={handleToggleSidebar} sidebarSlot={activeMode === "desktop" && sidebarOpen ? sidebar : null}
                  assistantHeader={<AssistantHeader variant={activeMode === "desktop" ? "desktop" : "default"}
                    title={sessionsSnapshot.sessions.find(s => s.id === activeSessionId)?.title || t("app.newSession")}
                    tabs={assistantState.assistantTabs} onSelectTab={handleSelectSessionWithTab}
                    onCloseTab={assistantState.handleCloseTab} onOpenTeam={handleOpenTeam}
                    projectName={workspaceSnapshot.rootName} terminalOpen={terminalOpen} onToggleTerminal={() => handleAction("view.toggleTerminal")}
                    history={historySidebar} onNew={handleNewSession} onClose={() => handleAction("view.assistant")}
                    open={handleOpenSettingsTab}
                  />}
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
                      <LazyPanelFallback label={t("app.sessionHistory")} />
                    ) : <ChatStreamView
                      key={chatMeta.sessionId}
                      store={kernel.chatOrchestrator.store}
                      modelSlot={
                        <AgentBar
                          model={kernel.agentBarModel}
                          hideModeToggle compact
                          onOpenModels={() => setModelDialogOpen(true)}
                        />
                      }
                      execution={chatMeta.executionMode}
                      onExecution={next => kernel.chatOrchestrator.setExecutionMode(next)}
                      onExecutePlan={chatMeta.canExecutePlan ? (messageId, content) => { void kernel.chatOrchestrator.executePlan(messageId, chatMeta.sessionId, content); } : undefined}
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
                      feedbackByMessageId={assistantState.feedbackByMessageId}
                      onFeedback={assistantState.handleFeedback}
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
                      onOpenFolder={() => handleAction("file.openFolder")}
                      onOpenFile={handleOpenFile}
                      createFileRequest={createFileRequest}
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
                    <Suspense fallback={<LazyPanelFallback label={t("app.loadingMonaco")} />}>
                      <LazyEditorPanel
                        store={kernel.editorStore}
                        workspace={workspaceSnapshot.rootPath ?? undefined}
                        enableLspBridge={kernel.isTauriRuntime && Boolean(workspaceSnapshot.rootPath)}
                        onDiagnostics={setDiagnostics}
                        loadMonaco={kernel.lazyRuntimes.loadMonaco}
                        theme={prefsSnapshot.resolvedTheme}
                      />
                    </Suspense>
                  }
                  terminalSlot={
                    <Suspense fallback={<LazyPanelFallback label={t("app.loadingTerminal")} />}>
                      <LazyTerminalPanel
                        store={kernel.terminalStore} loadRuntime={kernel.lazyRuntimes.loadTerminal}
                        onClose={() => setTerminalOpen(false)}
                      />
                    </Suspense>
                  }
                  gitSlot={
                    <Suspense fallback={<LazyPanelFallback label="Git" />}>
                      <LazyGitPanel store={kernel.gitStore} onCloned={handleRepositoryCloned} />
                    </Suspense>
                  }
                  debugSlot={
                    <DebugPanel
                      store={kernel.debugStore}
                      activeFilePath={activeFilePath}
                      workspaceRoot={workspaceSnapshot.rootPath}
                    />
                  }
                  browserSlot={
                    <Suspense fallback={<LazyPanelFallback label={t("workbench.tab.browser")} />}>
                      <LazyEmbeddedBrowserPanel
                        scope={{ sessionId: activeSessionId ?? "embedded-pane-default" }}
                        overlayObscured={overlayObscured}
                      />
                    </Suspense>
                  }
                  workflowSlot={
                    <Suspense fallback={<LazyPanelFallback label={t("workbench.tab.workflow")} />}>
                      <LazyWorkflowPanel
                        workspaceRoot={workspaceSnapshot.rootPath}
                        filePort={kernel.workflowFilePort}
                        executor={kernel.workflowExecutor}
                      />
                    </Suspense>
                  }
                  reaSlot={
                    <Suspense fallback={<LazyPanelFallback label={t("workbench.tab.rea")} />}>
                      <LazyReaPanel store={kernel.reaStore} />
                    </Suspense>
                  }
                />
              </ErrorBoundary>
          </div>
        </main>
        {commands && <Commands close={() => setCommands(false)} run={handleAction} />}

        <QuickOpenDialog
          store={kernel.searchStore}
          workspaceRoot={workspaceSnapshot.rootPath}
          onOpenFile={handleOpenFile}
        />

        {modelDialogOpen && (
          <Suspense fallback={null}>
            <LazyModelDialog
              open={modelDialogOpen}
              onOpenChange={setModelDialogOpen}
              store={kernel.modelStore}
              gatewayClient={kernel.gatewayClient}
              onRefreshModels={kernel.refreshAccountAndModels}
            />
          </Suspense>
        )}

        <ApprovalDialog
          request={currentApproval}
          pendingCount={approvalQueue.length}
          onResolve={(approved) => {
            if (currentApproval) {
              kernel.approvalQueue.resolveApproval(currentApproval.id, approved);
            }
          }}
        />

        <AskUserDialogHost controller={kernel.askUserQueue} />
      </div>
    </ErrorBoundary>
  );
}

import { WorkflowRecovery } from "./WorkflowRecovery";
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
import { WindowFrame, type WindowNotification } from "@/app/WindowFrame";
import { useWindowMenuActions } from "@/app/useWindowMenuActions";
import { buildDailyBriefItems } from "@/app/dailyBrief";
import { createAgentSettingsPort } from "@/app/agentSettingsPort";
import { buildCustomSettingsRenderers, LazyReaPanel } from "@/app/customSettingsRenderers";
import { useKernelEventBridge } from "@/app/useKernelEventBridge";
import { runCommandInTerminal } from "@/app/runActiveFile";
import { useSessionActions } from "@/app/useSessionActions";
import { useWindowNotifications } from "@/app/useWindowNotifications";
import { loadSettingsWorktrees } from "@/app/settingsWorktrees";
import { useDraftAutoResume } from "@/app/useDraftAutoResume";
import { useAppFilePickers } from "@/app/useAppFilePickers";
import {
  discardPendingDraftOrThrow,
  formatUiError,
  regenerateReplyOrThrow,
  restorePendingDraftOrThrow,
} from "@/app/pendingDraftActions";
import { AppErrorBanners } from "@/app/AppErrorBanners";
import { DatabaseDrawer, useDatabaseDrawer } from "@/app/DatabaseDrawer";
import type { McpServerPolicy } from "@/features/settings/settingsPrefs";

import { ipc } from "@/core/ipc";
import { AgentBar } from "@/features/agentbar";
import {
  ApprovalDialog,
  AskUserDialogHost,
  ChatStreamView,
  loadAttachmentsFromPaths,
} from "@/features/chat";
import { DebugPanel } from "@/features/debug";
import { ExtensionsMarketView } from "@/features/extensions";
import { McpSettingsView } from "@/features/mcp";
import { QuickOpenDialog, SearchPanel } from "@/features/search";
import {
  SettingsPage,
  type AgentBackgroundScheduleView,
  type AgentSettingsPort,
  type GeneralSettingsPort,
  type SecuritySettingsPort,
  type UpdaterSettingsPort,
} from "@/features/settings";
import { Sidebar, type SidebarSessionItem } from "@/features/sidebar";
import { SkillsSettingsView } from "@/features/skills";
import {
  WorkbenchCanvas,
  type IdeCenterTab,
  type IdeLeftTab,
  type IdeRightTab,
} from "@/features/workbench";
import { syncDesktopDocument } from "@/features/workbench/desktopState";
import {
  readWorkbenchLayout,
  saveWorkbenchLayout,
} from "@/features/workbench/workbenchLayout";
import { FileTreePanel, joinPath } from "@/features/workspace";
import { ErrorBoundary } from "@/shared/ErrorBoundary";
import { subscribeLocaleStorage, useI18n } from "@/shared/i18n"; import { isImeComposing } from "@/shared/keyboard";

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
const LazyModelDialog = lazy(() =>
  import("@/features/models/ModelDialog").then((m) => ({ default: m.ModelDialog })),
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
  const [initialWorkbenchLayout] = useState(() => readWorkbenchLayout());
  const [rightPanelOpen, setRightPanelOpen] = useState(
    initialWorkbenchLayout.rightPanelOpen,
  );
  const [leftTab, setLeftTab] = useState<IdeLeftTab>(initialWorkbenchLayout.leftTab);
  const [centerTab, setCenterTab] = useState<IdeCenterTab>(initialWorkbenchLayout.centerTab);
  const [rightTab, setRightTab] = useState<IdeRightTab>(initialWorkbenchLayout.rightTab);
  const [terminalOpen, setTerminalOpen] = useState(initialWorkbenchLayout.terminalOpen);
  useEffect(() => {
    saveWorkbenchLayout({ leftTab, centerTab, rightTab, terminalOpen, rightPanelOpen });
  }, [centerTab, leftTab, rightPanelOpen, rightTab, terminalOpen]);
  useEffect(() => {
    syncDesktopDocument(document.documentElement, activeMode, terminalOpen, sidebarOpen);
    kernel.agentBarModel.update({ workspaceMode: activeMode });
  }, [activeMode, terminalOpen, sidebarOpen, kernel]);
  const { open: databaseOpen, setOpen: setDatabaseOpen, close: closeDatabase } = useDatabaseDrawer();
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [settingsRequest, setSettingsRequest] = useState(0);
  const [settingsTabId, setSettingsTabId] = useState<string>("general");
  const [modelDialogOpen, setModelDialogOpen] = useState(false);
  const [materialActive, setMaterialActive] = useState(false);
  const [chatMeta, setChatMeta] = useState(() => kernel.chatOrchestrator.getState());
  const [sessionError, setSessionError] = useState<string | null>(null);
  const [dropError, setDropError] = useState<string | null>(null);
  const [notificationError, setNotificationError] = useState<string | null>(null);
  const [droppedAttachmentPaths, setDroppedAttachmentPaths] = useState<readonly string[] | null>(
    null,
  );
  const [settingsWorktreesStatus, setSettingsWorktreesStatus] = useState<
    "idle" | "loading" | "ready" | "no-repo" | "error"
  >("idle");
  const [settingsWorktreesError, setSettingsWorktreesError] = useState<string | null>(null);
  const [settingsWorktreeBusy, setSettingsWorktreeBusy] = useState<string | null>(null);
  const [backgroundSchedule, setBackgroundSchedule] = useState<
    AgentBackgroundScheduleView | null | undefined
  >(undefined);

  const subscribePrefs = useCallback(
    (onStoreChange: () => void) => {
      const disposable = kernel.preferences.subscribe(onStoreChange);
      return () => disposable.dispose();
    },
    [kernel],
  );

  const general = useSyncExternalStore(
    kernel.generalPreferences.subscribe, kernel.generalPreferences.getSnapshot, kernel.generalPreferences.getSnapshot,
  );
  useEffect(() => {
    if (!kernel.isTauriRuntime) {
      setBackgroundSchedule(undefined);
      return;
    }
    if (!settingsOpen && !general.dailyBrief) {
      return;
    }
    let cancelled = false;
    void ipc.openlumindAgent
      .ol8AgentSchedule()
      .then((raw) => {
        if (cancelled) return;
        if (!raw || typeof raw !== "object" || Array.isArray(raw)) {
          setBackgroundSchedule(null);
          return;
        }
        const record = raw as Record<string, unknown>;
        const wakeRaw = record.wake_at ?? record.wakeAt;
        setBackgroundSchedule({
          state: typeof record.state === "string" ? record.state : "unknown",
          enabled: record.enabled === true,
          wakeAt:
            typeof wakeRaw === "number" && Number.isFinite(wakeRaw) ? wakeRaw : null,
          reason: typeof record.reason === "string" ? record.reason : null,
        });
      })
      .catch(() => {
        if (!cancelled) setBackgroundSchedule(null);
      });
    return () => {
      cancelled = true;
    };
  }, [general.dailyBrief, kernel.isTauriRuntime, settingsOpen]);
  useEffect(() => {
    kernel.chatOrchestrator.setVoiceStyle(general.voiceStyle);
  }, [kernel, general.voiceStyle]);
  useDraftAutoResume(
    kernel,
    general.autoRecoverOnCrash,
    chatMeta.activePendingDraft,
    setSessionError,
  );
  const { handlePickExtensionZip, handlePickDbFile } = useAppFilePickers({
    isTauriRuntime: kernel.isTauriRuntime,
    t,
  });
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

  const dailyBriefItems = useMemo(() => {
    return buildDailyBriefItems({
      enabled: general.dailyBrief,
      isDesktop: kernel.isTauriRuntime,
      pendingDrafts: chatMeta.pendingDrafts,
      sessions: sessionsSnapshot.sessions,
      schedule: backgroundSchedule,
      locale,
      t,
    });
  }, [
    backgroundSchedule,
    chatMeta.pendingDrafts,
    general.dailyBrief,
    kernel.isTauriRuntime,
    locale,
    sessionsSnapshot.sessions,
    t,
  ]);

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

  const mcpSnapshot = useSyncExternalStore(
    kernel.mcpStore.subscribe,
    kernel.mcpStore.getSnapshot,
    kernel.mcpStore.getSnapshot,
  );

  const searchSnapshot = useSyncExternalStore(
    kernel.searchStore.subscribe,
    kernel.searchStore.getSnapshot,
    kernel.searchStore.getSnapshot,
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
  const sidebarSessions = useMemo<SidebarSessionItem[]>(
    () => kernel.sessionsStore.getVisibleSessions().map((session) => ({
      ...session,
      matches: sessionsSnapshot.searchHits.filter((hit) => hit.sessionId === session.id),
    })),
    [kernel.sessionsStore, sessionsSnapshot],
  );

  useKernelEventBridge({
    kernel,
    setChatMeta,
    setSidebarOpen,
    setRightPanelOpen,
    setSettingsOpen,
    setMaterialActive,
    setDropError,
    setNotificationError,
    setCenterTab,
    setLeftTab,
    setDroppedAttachmentPaths,
  });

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
    const disposeLocale = subscribeLocaleStorage();
    return () => { disposeLocale(); kernel.dispose(); };
  }, [kernel]);

  const handleSelectMode = useCallback(
    (modeId: LayoutMode) => {
      const previousMode = activeMode;
      const result = saveLayout(modeId);
      if (!result.ok) setSessionError(t("app.layoutSaveFailed"));
      setActiveMode(modeId);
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

  const {
    handleNewSessionInFolder,
    handleNewSession,
    handleSelectSession,
    handleRenameSession,
    handleDeleteSession,
    handleForkSession,
    handleSearchSessions,
    handleRetrySessions,
  } = useSessionActions({
    kernel,
    activeMode,
    workspaceRoot: workspaceSnapshot.rootPath,
    t,
    setSettingsOpen,
    setSessionError,
    setRightPanelOpen,
    setCenterTab,
    setSidebarOpen,
  });

  const handleOpenSettingsTab = useCallback((tabId = "general") => {
    setDatabaseOpen(false);
    setSettingsRequest((request) => request + 1);
    const section = tabId === "layout" || tabId === "reading" ? tabId : undefined;
    setEntry(section);
    setSettingsTabId(section ? "appearance" : tabId);
    setSettingsOpen(true);
  }, []);

  const refreshSettingsWorktrees = useCallback(async () => {
    const root = kernel.workspaceStore.getSnapshot().rootPath;
    if (!root || !kernel.isTauriRuntime) {
      setSettingsWorktreesStatus("no-repo");
      setSettingsWorktreesError(null);
      return;
    }
    setSettingsWorktreesStatus("loading");
    setSettingsWorktreesError(null);
    const result = await loadSettingsWorktrees(kernel);
    setSettingsWorktreesStatus(result.status);
    setSettingsWorktreesError(result.error);
  }, [kernel]);

  const updateMcpPolicies = useCallback(
    (next: Readonly<Record<string, McpServerPolicy>>) => {
      kernel.generalPreferences.update({ mcpPolicies: { ...next } });
    },
    [kernel],
  );
  const removeSettingsWorktree = useCallback(async (path: string) => {
    setSettingsWorktreeBusy(path);
    try {
      await kernel.gitStore.removeWorktree(path);
      await kernel.gitStore.loadKeptWorktrees().catch(() => {});
      setSettingsWorktreesStatus("ready");
    } finally {
      setSettingsWorktreeBusy(null);
    }
  }, [kernel]);
  const restorePendingDraft = useCallback(async (sessionId: string) => {
    await restorePendingDraftOrThrow(kernel.chatOrchestrator, sessionId);
  }, [kernel]);
  const resumePendingDraft = useCallback(async (sessionId: string) => {
    setSettingsOpen(false);
    try {
      await kernel.chatOrchestrator.switchSession(sessionId);
      await restorePendingDraft(sessionId);
      kernel.sessionsStore.setActiveSession(sessionId);
    } catch (error) {
      setSessionError(formatUiError(error));
    }
  }, [kernel, restorePendingDraft]);
  const agentSettingsPort = useMemo<AgentSettingsPort>(() => createAgentSettingsPort({
    isDesktop: kernel.isTauriRuntime,
    mcp: mcpSnapshot,
    git: gitSnapshot,
    sessions: sessionsSnapshot,
    pendingDrafts: chatMeta.pendingDrafts,
    mcpPolicies: general.mcpPolicies,
    backgroundSchedule,
    worktreesStatus: settingsWorktreesStatus,
    worktreesError: settingsWorktreesError,
    worktreeBusy: settingsWorktreeBusy,
    refreshWorktrees: refreshSettingsWorktrees,
    openMcpTab: () => handleOpenSettingsTab("mcp"),
    updateMcpPolicies,
    removeWorktree: removeSettingsWorktree,
    resumePendingDraft,
  }), [
    mcpSnapshot,
    general.mcpPolicies,
    gitSnapshot,
    chatMeta.pendingDrafts,
    sessionsSnapshot,
    backgroundSchedule,
    settingsWorktreesStatus,
    settingsWorktreesError,
    settingsWorktreeBusy,
    refreshSettingsWorktrees,
    handleOpenSettingsTab,
    kernel.isTauriRuntime,
    updateMcpPolicies,
    removeSettingsWorktree,
    resumePendingDraft,
  ]);

  const handleToggleDatabase = useCallback(() => {
    setSettingsOpen(false);
    setDatabaseOpen((prev) => !prev);
  }, [setDatabaseOpen]);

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
      const error = await runCommandInTerminal(kernel, command, t);
      if (error) setSessionError(error);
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

  useEffect(() => {
    if (!general.liveFollow) {
      return;
    }
    const filedTools = new Set([
      "write",
      "write_file",
      "write_to_file",
      "write_text_file",
      "edit",
      "edit_file",
      "edit_text_file",
      "multiedit",
    ]);
    const subscription = kernel.eventBus.on("agent:tool", (activity) => {
      if (activity.terminal && activity.phase === "start") {
        setTerminalOpen(true);
        return;
      }
      if (activity.paths.length === 0) {
        return;
      }
      for (const filePath of activity.paths) {
        kernel.workspaceStore.selectPath(filePath);
      }
      if (activity.phase !== "end" || !filedTools.has(activity.tool)) {
        return;
      }
      const editorFocused = document.activeElement?.closest(
        "[data-ol-editor-panel='true']",
      );
      if (editorFocused) {
        return;
      }
      const targetPath = activity.paths[0];
      if (!targetPath) {
        return;
      }
      if (activeMode === "ide") {
        setSettingsOpen(false);
        setCenterTab(window.innerWidth <= 720 ? "editor" : "split");
        if (window.innerWidth < 648) {
          setSidebarOpen(false);
        }
      }
      void kernel.editorStore.openFile(targetPath).catch(() => {
        // 写入失败或文件被并发删除时，保持当前编辑器内容不变。
      });
    });
    return () => subscription.dispose();
  }, [activeMode, general.liveFollow, kernel]);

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
      if (event.key !== "Enter" || isImeComposing(event) || event.defaultPrevented ||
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
    () => buildCustomSettingsRenderers(kernel, t),
    [kernel, t],
  );

  const generalPort = useMemo<GeneralSettingsPort>(
    () => ({ preferences: kernel.generalPreferences, voiceStyle: general.voiceStyle, editor: general.editor }),
    [kernel.generalPreferences, general.voiceStyle, general.editor],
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

  const { notifications, clear: handleClearNotifications } = useWindowNotifications({
    updaterState,
    sessionError,
    dropError,
    notificationError,
    setSessionError,
    setDropError,
    setNotificationError,
  });
  const sidebarProps = {
    sessions: sidebarSessions,
    activeSessionId,
    loading: sessionsSnapshot.loading || sessionsSnapshot.searching,
    initialQuery: sessionsSnapshot.searchQuery,
    error: sessionsSnapshot.error,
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
    defaultGrouping: activeMode === "desktop" ? ("recent" as const) : ("folder" as const),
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
      <div className="flex h-full w-full flex-col overflow-hidden bg-[var(--ol-bg)] text-[var(--ol-ink)]">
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

        <AppErrorBanners
          dropError={dropError}
          notificationError={notificationError}
          sessionError={sessionError}
          onDismissDrop={() => setDropError(null)}
          onDismissNotification={() => setNotificationError(null)}
          onDismissSession={() => setSessionError(null)}
        />
        <main className="relative flex min-h-0 flex-1 overflow-hidden">
          {settingsOpen ? (
            <ErrorBoundary scope="settings-page">
              <SettingsPage
                registry={kernel.registries.settingsTabs}
                appearancePort={appearancePort}
                generalPort={generalPort}
                securityPort={securityPort}
                agentPort={agentSettingsPort}
                updaterPort={updaterPort}
                appMetadata={appMetadata}
                initialTabId={settingsTabId}
                tabRequest={settingsRequest}
                workspaceRoots={workspaceRoots}
                mcpSlot={mcpSlot}
                skillsSlot={skillsSlot}
                extensionsSlot={extensionsSlot}
                customTabRenderers={customSettingsRenderers}
                onClose={() => {
                  setSettingsOpen(false);
                  requestAnimationFrame(() => {
                    if (document.activeElement === document.body) {
                      document.querySelector<HTMLElement>(".wb-stage:not([inert]) [data-chat-input]")?.focus({ preventScroll: true });
                    }
                  });
                }}
                className="flex-1"
              />
            </ErrorBoundary>
          ) : null}
          <DatabaseDrawer
            open={databaseOpen && !settingsOpen}
            label={t("app.databaseTool")}
            store={kernel.dbStore}
            onPickDbFile={handlePickDbFile}
            onClose={closeDatabase}
          />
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
                    onRenameTab={handleRenameSession}
                    onForkTab={handleForkSession}
                    onDeleteTab={handleDeleteSession}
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
                      showTimeline={activeMode === "desktop" && general.showTimeline}
                      showSendTime={general.showSendTime}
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
                      voiceStyle={general.voiceStyle}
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
                      dailyBrief={general.dailyBrief}
                      dailyBriefItems={dailyBriefItems}
                      onRestoreDraft={restorePendingDraft}
                      onDiscardDraft={(sessionId) =>
                        discardPendingDraftOrThrow(
                          kernel.chatOrchestrator,
                          sessionId,
                        )}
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
                        regenerateReplyOrThrow(
                          kernel.chatOrchestrator,
                          assistantMessageId,
                        )}
                      feedbackByMessageId={assistantState.feedbackByMessageId}
                      onFeedback={assistantState.handleFeedback}
                      loadAttachmentPaths={loadAttachmentPaths}
                      onStop={() => kernel.chatOrchestrator.stop()}
                      onChangeVoiceStyle={(voiceStyle) => kernel.generalPreferences.update({ voiceStyle })}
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
                        preferences={general.editor}
                        store={kernel.editorStore}
                        aiPort={kernel.editorAiPort}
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
                        preferences={general.editor}
                        store={kernel.terminalStore} loadRuntime={kernel.lazyRuntimes.loadTerminal}
                        onClose={() => setTerminalOpen(false)}
                      />
                    </Suspense>
                  }
                  gitSlot={
                    <Suspense fallback={<LazyPanelFallback label="Git" />}>
                      <LazyGitPanel
                        store={kernel.gitStore}
                        onCloned={handleRepositoryCloned}
                        onOpenFile={(relPath) => {
                          const root = workspaceSnapshot.rootPath;
                          if (root) handleOpenFile(joinPath(root, relPath));
                        }}
                      />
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
                        workspaceRoot={workspaceSnapshot.rootPath} sessionId={activeSessionId}
                        filePort={kernel.workflowFilePort} executor={kernel.workflowExecutor}
                        runtime={kernel.workflowPanelRuntime} testFlow={kernel.testFlowPanelExecutor}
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
        {kernel.isTauriRuntime && workspaceSnapshot.rootPath && <WorkflowRecovery key={workspaceSnapshot.rootPath} root={workspaceSnapshot.rootPath} />}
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
              onRefreshModels={kernel.refreshModels}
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

import { useCallback, type Dispatch, type SetStateAction } from "react";
import { flushSync } from "react-dom";
import { resolveTerminalToggleTarget } from "@/features/workbench/desktopState";
import type { MenuActionId } from "./menus";
import type { createAppKernel } from "./bootstrap";
import type { LayoutMode } from "./layoutPreference";
import type { ShortcutActionId } from "./shortcuts";
import type { IdeCenterTab, IdeLeftTab } from "@/features/workbench";

type AppKernel = ReturnType<typeof createAppKernel>;

export interface UseWindowMenuActionsOptions {
  readonly kernel: AppKernel;
  readonly activeMode: LayoutMode;
  readonly centerTab: IdeCenterTab;
  readonly rightPanelOpen: boolean;
  readonly settingsOpen: boolean;
  readonly databaseOpen: boolean;
  readonly commands: boolean;
  readonly modelDialogOpen: boolean;
  readonly quickOpenOpen: boolean;
  readonly workspaceRoot: string | null;
  readonly handleSelectMode: (mode: LayoutMode) => void;
  readonly handleOpenSettingsTab: (tabId?: string) => void;
  readonly handleToggleDatabase: () => void;
  readonly handleToggleRightPanel: () => void;
  readonly handleToggleSidebar: () => void;
  readonly handleToggleTheme: () => void;
  readonly handleNewSession: (projectOverride?: string) => void;
  readonly handleRunActiveFile: () => void;
  readonly setCommands: Dispatch<SetStateAction<boolean>>;
  readonly setSettingsOpen: Dispatch<SetStateAction<boolean>>;
  readonly setCenterTab: Dispatch<SetStateAction<IdeCenterTab>>;
  readonly setRightPanelOpen: Dispatch<SetStateAction<boolean>>;
  readonly setSidebarOpen: Dispatch<SetStateAction<boolean>>;
  readonly setLeftTab: Dispatch<SetStateAction<IdeLeftTab>>;
  readonly setCreateFileRequest: Dispatch<SetStateAction<number>>;
  readonly setTerminalOpen: Dispatch<SetStateAction<boolean>>;
  readonly setModelDialogOpen: Dispatch<SetStateAction<boolean>>;
  readonly setDatabaseOpen: Dispatch<SetStateAction<boolean>>;
  readonly setSessionError: Dispatch<SetStateAction<string | null>>;
}

export function useWindowMenuActions(options: UseWindowMenuActionsOptions) {
  const {
    kernel,
    activeMode,
    centerTab,
    rightPanelOpen,
    settingsOpen,
    databaseOpen,
    commands,
    modelDialogOpen,
    quickOpenOpen,
    workspaceRoot,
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
  } = options;

  const edit = useCallback(async (id: Extract<MenuActionId, `edit.${string}`>) => {
    const action = id.slice(5);
    const find = id === "edit.find" || id === "edit.replace";
    const focused = document.activeElement;
    const outsideEditor = focused?.closest("input, textarea, [contenteditable=true]") &&
      !focused.closest(".monaco-editor");
    if (!find && (outsideEditor || !kernel.editorStore.getSnapshot().activeTab)) {
      if (!document.execCommand(action)) setSessionError("请先聚焦可编辑的文本。");
      return;
    }
    if (activeMode !== "ide" || settingsOpen || !kernel.editorStore.getSnapshot().activeTab) {
      setSessionError("请先在编辑器中打开文件。");
      return;
    }
    // 查找和替换只作用于当前文档。项目级替换另走搜索面板的确认流程。
    const monaco = await kernel.lazyRuntimes.loadMonaco();
    const editor = monaco.editor.getEditors().find(instance => instance.getDomNode()?.offsetWidth);
    if (!editor) throw new Error("请先切回代码编辑器。");
    editor.focus();
    const command = id === "edit.find" ? "actions.find" :
      id === "edit.replace" ? "editor.action.startFindReplaceAction" :
      id === "edit.selectAll" ? "editor.action.selectAll" : action;
    editor.trigger("menu", command, null);
  }, [activeMode, kernel, setSessionError, settingsOpen]);

  return useCallback(
    (actionId: ShortcutActionId | MenuActionId) => {
      setCommands(false);
      switch (actionId) {
        case "edit.undo":
        case "edit.redo":
        case "edit.selectAll":
        case "edit.find":
        case "edit.replace":
          void edit(actionId).catch(error => setSessionError(String(error)));
          break;
        case "view.explorer":
        case "view.files":
          if (activeMode !== "ide") break;
          setSettingsOpen(false);
          setSidebarOpen(true);
          setLeftTab("files");
          break;
        case "view.commands":
          setCommands(true);
          break;
        case "view.editor":
          if (activeMode !== "ide") handleSelectMode("ide");
          setSettingsOpen(false);
          setCenterTab(window.innerWidth <= 720 ? "editor" : "split");
          setRightPanelOpen(false);
          break;
        case "view.focusChat":
          setRightPanelOpen(false);
          setSettingsOpen(false);
          setCenterTab("split");
          if (window.innerWidth < 940) setSidebarOpen(false);
          requestAnimationFrame(() =>
            document.querySelector<HTMLTextAreaElement>("[data-chat-input]")?.focus(),
          );
          break;
        case "view.assistant":
          if (activeMode === "desktop") {
            handleToggleSidebar();
            break;
          }
          setRightPanelOpen(false);
          setCenterTab((tab) =>
            rightPanelOpen || (tab !== "split" && tab !== "chat") ? "split" : "editor",
          );
          break;
        case "file.openFolder":
          if (!kernel.isTauriRuntime) {
            setSessionError("网页预览无法打开本地项目，请在桌面端选择文件夹。");
            break;
          }
          void kernel.workspaceStore
            .pickAndOpenWorkspace()
            .then((root) => {
              if (root) {
                setSidebarOpen(true);
                setLeftTab("files");
              }
            })
            .catch((error) => setSessionError(String(error)));
          break;
        case "file.newFile":
          if (!workspaceRoot) {
            setSessionError("请先打开文件夹，再新建文件。");
            break;
          }
          // 文件树首次挂载会记录初始请求编号，必须先挂载再发新建请求。
          flushSync(() => {
            setSettingsOpen(false);
            if (activeMode !== "ide") handleSelectMode("ide");
            setSidebarOpen(true);
            setLeftTab("files");
          });
          setCreateFileRequest((count) => count + 1);
          break;
        case "file.connectRemote":
          handleOpenSettingsTab("ssh");
          break;
        case "file.newChat":
          handleNewSession();
          break;
        case "file.save": {
          if (activeMode !== "ide" || settingsOpen) break;
          const activeTabId = kernel.editorStore.getSnapshot().activeTabId;
          if (activeTabId) {
            void kernel.editorStore.saveTab(activeTabId).then(result => {
              if (result.status === "conflict") setSessionError(result.message);
            }).catch(error => setSessionError(String(error)));
          }
          break;
        }
        case "file.closeTab": {
          if (activeMode !== "ide" || settingsOpen) break;
          const activeTabId = kernel.editorStore.getSnapshot().activeTabId;
          if (activeTabId) {
            if (kernel.editorStore.getSnapshot().activeTab?.dirty) {
              setSessionError("当前文件有未保存的修改，请先保存再关闭。");
              break;
            }
            kernel.editorStore.closeTab(activeTabId);
          }
          break;
        }
        case "file.settings":
          if (settingsOpen) setSettingsOpen(false);
          else handleOpenSettingsTab("general");
          break;
        case "view.toggleMode":
          handleOpenSettingsTab("layout");
          break;
        case "view.toggleSidebar":
          handleToggleSidebar();
          break;
        case "view.toggleRightPanel":
          if (activeMode !== "ide") {
            handleSelectMode("ide");
            setRightPanelOpen(true);
          } else {
            handleToggleRightPanel();
          }
          break;
        case "view.toggleTerminal":
          setSettingsOpen(false);
          if (resolveTerminalToggleTarget(activeMode) === "desktop-panel") {
            setTerminalOpen((prev) => !prev);
            break;
          }
          if (window.innerWidth <= 720) {
            setCenterTab("editor");
            setSidebarOpen(false);
            setRightPanelOpen(false);
          } else if (centerTab === "chat") {
            setCenterTab("split");
          }
          setTerminalOpen((prev) => !prev);
          break;
        case "view.quickOpen":
          if (activeMode !== "ide") handleSelectMode("ide");
          kernel.searchStore.setQuickOpenOpen(true);
          break;
        case "view.globalSearch":
          setSettingsOpen(false);
          if (activeMode !== "ide") handleSelectMode("ide");
          setSidebarOpen(true);
          setLeftTab("search");
          break;
        case "view.toggleTheme":
          handleToggleTheme();
          break;
        case "tools.refreshModels":
          void kernel.refreshAccountAndModels().catch(error => setSessionError(String(error)));
          break;
        case "tools.runActiveFile":
          handleRunActiveFile();
          break;
        case "tools.openGit":
          setSettingsOpen(false);
          if (activeMode !== "ide") handleSelectMode("ide");
          setSidebarOpen(true);
          setLeftTab("git");
          break;
        case "tools.openWorkflow":
          setSettingsOpen(false);
          if (activeMode !== "ide") handleSelectMode("ide");
          setRightPanelOpen(false);
          setCenterTab("workflow");
          break;
        case "tools.openExtensions":
          handleOpenSettingsTab("extensions");
          break;
        case "tools.openRea":
          setSettingsOpen(false);
          if (activeMode !== "ide") handleSelectMode("ide");
          setRightPanelOpen(false);
          setCenterTab("rea");
          break;
        case "tools.openDatabase":
          handleToggleDatabase();
          break;
        case "tools.openSsh":
          handleOpenSettingsTab("ssh");
          break;
        case "tools.openProxy":
          handleOpenSettingsTab("proxy");
          break;
        case "help.shortcuts":
          handleOpenSettingsTab("shortcuts");
          break;
        case "help.diagnostics":
          handleOpenSettingsTab("diagnostics");
          break;
        case "help.about":
          handleOpenSettingsTab("about");
          break;
        case "help.checkUpdates":
          handleOpenSettingsTab("about");
          void kernel.updater.checkForUpdates();
          break;
        case "ui.escape":
          if (commands) break;
          if (quickOpenOpen) {
            kernel.searchStore.setQuickOpenOpen(false);
          } else if (modelDialogOpen) {
            setModelDialogOpen(false);
          } else if (settingsOpen) {
            setSettingsOpen(false);
          } else if (databaseOpen) {
            setDatabaseOpen(false);
          }
          break;
        default:
          break;
      }
    },
    [
      activeMode,
      centerTab,
      commands,
      databaseOpen,
      handleNewSession,
      handleOpenSettingsTab,
      handleRunActiveFile,
      handleSelectMode,
      handleToggleDatabase,
      handleToggleRightPanel,
      handleToggleSidebar,
      handleToggleTheme,
      kernel,
      modelDialogOpen,
      edit,
      quickOpenOpen,
      rightPanelOpen,
      setCenterTab,
      setCommands,
      setCreateFileRequest,
      setDatabaseOpen,
      setLeftTab,
      setModelDialogOpen,
      setRightPanelOpen,
      setSessionError,
      setSettingsOpen,
      setSidebarOpen,
      setTerminalOpen,
      settingsOpen,
      workspaceRoot,
    ],
  );
}

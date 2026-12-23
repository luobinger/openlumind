/**
 * 会话操作回调（新建、切换、重命名、删除、分叉、搜索、重试）。
 * 从 App.tsx 拆出的纯宿主接线；所有读写仍走真实 SessionsStore。
 */

import { useCallback, type Dispatch, type SetStateAction } from "react";
import type { AppKernel } from "@/app/bootstrap";
import type { LayoutMode } from "./layoutPreference";
import type { IdeCenterTab } from "@/features/workbench";
import type { TranslateParams } from "@/shared/i18n";
import { openDirectoryDialog } from "@/core/ipc";
import { generateSessionId } from "@/features/sessions";

export interface SessionActionsOptions {
  readonly kernel: AppKernel;
  readonly activeMode: LayoutMode;
  readonly workspaceRoot: string | null;
  readonly t: (key: string, params?: TranslateParams) => string;
  readonly setSettingsOpen: Dispatch<SetStateAction<boolean>>;
  readonly setSessionError: Dispatch<SetStateAction<string | null>>;
  readonly setRightPanelOpen: Dispatch<SetStateAction<boolean>>;
  readonly setCenterTab: Dispatch<SetStateAction<IdeCenterTab>>;
  readonly setSidebarOpen: Dispatch<SetStateAction<boolean>>;
}

export function useSessionActions(options: SessionActionsOptions) {
  const {
    kernel,
    activeMode,
    workspaceRoot,
    t,
    setSettingsOpen,
    setSessionError,
    setRightPanelOpen,
    setCenterTab,
    setSidebarOpen,
  } = options;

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
    () => handleNewSessionInFolder(workspaceRoot ?? ""),
    [handleNewSessionInFolder, workspaceRoot],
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

  return {
    handleNewSessionInFolder,
    handleNewSession,
    handleSelectSession,
    handleRenameSession,
    handleDeleteSession,
    handleForkSession,
    handleSearchSessions,
    handleRetrySessions,
  };
}

/**
 * App 与微内核之间的运行态事件桥：元状态、面板开关、材质、文件拖放与看门狗心跳。
 * 从 App.tsx 抽出的纯副作用接线，不持有业务判断。
 */

import { useEffect, type Dispatch, type SetStateAction } from "react";
import type { AppKernel } from "@/app/bootstrap";
import type {
  IdeCenterTab,
  IdeLeftTab,
} from "@/features/workbench";
import { DisposableStore } from "@/shared/disposable";
import { mountWatchdogHeartbeat } from "@/app/watchdogHeartbeat";
import type { ChatOrchestratorMetaState } from "./chatOrchestratorTypes";

export interface KernelEventBridgeOptions {
  readonly kernel: AppKernel;
  readonly setChatMeta: (state: ChatOrchestratorMetaState) => void;
  readonly setSidebarOpen: Dispatch<SetStateAction<boolean>>;
  readonly setRightPanelOpen: Dispatch<SetStateAction<boolean>>;
  readonly setSettingsOpen: Dispatch<SetStateAction<boolean>>;
  readonly setMaterialActive: Dispatch<SetStateAction<boolean>>;
  readonly setDropError: Dispatch<SetStateAction<string | null>>;
  readonly setNotificationError: Dispatch<SetStateAction<string | null>>;
  readonly setCenterTab: Dispatch<SetStateAction<IdeCenterTab>>;
  readonly setLeftTab: Dispatch<SetStateAction<IdeLeftTab>>;
  readonly setDroppedAttachmentPaths: Dispatch<SetStateAction<readonly string[] | null>>;
}

export function useKernelEventBridge(options: KernelEventBridgeOptions): void {
  const {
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
  } = options;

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
    scopeStore.add({
      dispose: kernel.setNotificationIssueHandler((message) => {
        setNotificationError(message);
      }),
    });

    // UI 主线程心跳（watchdog_beat）随 App 挂载/卸载启停；仅 Tauri 桌面宿主生效。
    scopeStore.add(mountWatchdogHeartbeat());

    void kernel.mountWindowLifecycle();

    return () => {
      scopeStore.dispose();
    };
  }, [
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
  ]);
}

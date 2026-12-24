import { lazy, Suspense, useCallback, useEffect, useState, type ComponentProps } from "react";
import type { AppKernel } from "./bootstrap";
import { LayoutOnboardingDialog } from "./LayoutOnboardingDialog";
import { seedPreviewWorkspaceDemo } from "./seedPreviewWorkspaceDemo";
import {
  getPersistedDemoProjectId,
  isDemoWorkspaceEnabled,
  setPersistedDemoProjectId,
} from "./previewWorkspaceDemo";
import { saveLayout, type LayoutMode } from "./layoutPreference";
import { MODE_KEY } from "@/core/storage";
import { ApprovalDialog } from "@/features/chat";

const LazyModelDialog = lazy(() =>
  import("@/features/models/ModelDialog").then(m => ({ default: m.ModelDialog })),
);
const LazyModelQuickMenu = lazy(() =>
  import("@/features/models/ModelDialog").then(m => ({ default: m.ModelQuickMenu })),
);

const LAYOUT_CHOSEN_KEY = "openlumind.layoutChosen.v1";

export function shouldShowInitialLayoutPicker(storage?: Storage | null): boolean {
  try {
    const target = storage ?? (typeof localStorage !== "undefined" ? localStorage : null);
    if (!target) return false;
    if (target.getItem(LAYOUT_CHOSEN_KEY) === "1") return false;
    // 已经显式保存过布局的既有用户不打扰；全新环境首启选择编辑器或智能体。
    return target.getItem(MODE_KEY) === null;
  } catch {
    return false;
  }
}

export interface ParityShellOverlaysProps {
  readonly kernel: AppKernel;
  readonly onSelectMode: (mode: LayoutMode) => void;
  readonly modelMenuOpen: boolean;
  readonly onModelMenuOpenChange: (open: boolean) => void;
  readonly modelDialogOpen: boolean;
  readonly onModelDialogOpenChange: (open: boolean) => void;
  readonly currentApproval: ComponentProps<typeof ApprovalDialog>["request"];
  readonly approvalPendingCount: number;
}

export function ParityShellOverlays({
  kernel,
  onSelectMode,
  modelMenuOpen,
  onModelMenuOpenChange,
  modelDialogOpen,
  onModelDialogOpenChange,
  currentApproval,
  approvalPendingCount,
}: ParityShellOverlaysProps) {
  const [layoutPickerOpen, setLayoutPickerOpen] = useState(() => shouldShowInitialLayoutPicker());
  const [demoBannerDismissed, setDemoBannerDismissed] = useState(false);

  useEffect(() => {
    if (!isDemoWorkspaceEnabled(kernel.isTauriRuntime)) return;
    const timer = window.setTimeout(() => {
      seedPreviewWorkspaceDemo(kernel).catch(() => {});
    }, 350);
    return () => window.clearTimeout(timer);
  }, [kernel]);

  useEffect(() => {
    const onLoadDemo = (event: Event) => {
      const requested = (event as CustomEvent<{ project?: string }>).detail?.project;
      const projectId = requested === "desktop" ? "desktop" : "website";
      setPersistedDemoProjectId(projectId);
      try {
        localStorage.setItem(LAYOUT_CHOSEN_KEY, "1");
        localStorage.setItem(MODE_KEY, "ide");
      } catch {
        // 忽略存储写入异常。
      }
      window.location.reload();
    };
    window.addEventListener("openlumind:load-demo-workspace", onLoadDemo);
    return () => window.removeEventListener("openlumind:load-demo-workspace", onLoadDemo);
  }, []);

  const handleDialogOpenChange = (open: boolean) => {
    onModelDialogOpenChange(open);
    if (!open) {
      requestAnimationFrame(() => {
        const trigger = document.querySelector<HTMLButtonElement>(".wb-composer .wb-model");
        trigger?.focus({ preventScroll: true });
      });
    }
  };

  const exitDemoMode = useCallback(() => {
    setPersistedDemoProjectId(null);
    try {
      localStorage.removeItem("ol_recent_workspaces_v1");
      localStorage.removeItem("ol_last_workspace_v1");
      localStorage.removeItem("openlumind.last-session.v1");
    } catch {
      // 忽略存储写入异常。
    }
    window.location.reload();
  }, []);

  const confirmLayout = useCallback((mode: LayoutMode) => {
    saveLayout(mode);
    onSelectMode(mode);
    try {
      localStorage.setItem(LAYOUT_CHOSEN_KEY, "1");
    } catch {
      // 忽略存储写入异常。
    }
    setLayoutPickerOpen(false);
  }, [onSelectMode]);

  return (
    <>
      {!demoBannerDismissed && isDemoWorkspaceEnabled(kernel.isTauriRuntime) && (
        <div className="ol-demo-banner" role="status">
          <span>
            {kernel.isTauriRuntime && getPersistedDemoProjectId()
              ? "演示模式：当前展示内置示例项目与对话，文件更改只保存在内存中，不会写入真实磁盘。"
              : "演示工作区：当前展示内置示例项目与对话，文件更改只保存在内存中，不会写入真实磁盘。"}
          </span>
          {kernel.isTauriRuntime && getPersistedDemoProjectId() ? (
            <button type="button" className="ol-demo-exit" onClick={exitDemoMode}>
              退出演示模式
            </button>
          ) : null}
          <button type="button" aria-label="关闭演示提示" onClick={() => setDemoBannerDismissed(true)}>×</button>
        </div>
      )}
      <LayoutOnboardingDialog
        open={layoutPickerOpen}
        initialMode={currentInitialMode()}
        onConfirm={confirmLayout}
      />
      {(modelMenuOpen || modelDialogOpen) && (
        <Suspense fallback={null}>
          <LazyModelQuickMenu
            open={modelMenuOpen}
            onOpenChange={onModelMenuOpenChange}
            store={kernel.modelStore}
            gatewayClient={kernel.gatewayClient}
            onRefreshModels={kernel.refreshModels}
            onOpenCustomModels={() => {
              onModelMenuOpenChange(false);
              onModelDialogOpenChange(true);
            }}
          />
          <LazyModelDialog
            open={modelDialogOpen}
            onOpenChange={handleDialogOpenChange}
            store={kernel.modelStore}
            gatewayClient={kernel.gatewayClient}
            onRefreshModels={kernel.refreshModels}
          />
        </Suspense>
      )}
      <ApprovalDialog
        request={currentApproval}
        pendingCount={approvalPendingCount}
        onResolve={(approved) => {
          if (currentApproval) {
            kernel.approvalQueue.resolveApproval(currentApproval.id, approved);
          }
        }}
      />
    </>
  );
}

function currentInitialMode(): LayoutMode {
  try {
    return localStorage.getItem(MODE_KEY) === "desktop" ? "desktop" : "ide";
  } catch {
    return "ide";
  }
}

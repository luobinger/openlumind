/**
 * 顶栏 AgentBar 紧凑胶囊组件（React）。
 * - 显示当前活跃模型 + 上下文档位（如 960K / 128K）+ 8787 网关健康灯 + 运行中工具/门禁徽章；
 * - 一键打开模型配置弹窗 / 切换工作区模式；
 * - 全部颜色消费语义 CSS 变量（0 硬编码十六进制，禁止不安全 HTML 注入）；
 * - 零跨 feature 导入（所有状态与回调经 props 注入），外包 <ErrorBoundary scope="agent-bar" />。
 */

import { useMemo, useSyncExternalStore } from "react";
import { ErrorBoundary } from "../../shared/ErrorBoundary";
import { SolarIcon } from "../../shared/icons";
import { Badge, Button, Separator } from "../../shared/ui";
import {
  AgentBarModel,
  createAgentBarModel,
  formatContextWindowLabel,
  getGatewayStatusMeta,
  type AgentBarInputState,
  type AgentWorkspaceMode,
} from "./agentBarModel";

export interface AgentBarProps extends AgentBarInputState {
  readonly model?: AgentBarModel;
  readonly hideModeToggle?: boolean;
  readonly onOpenModels?: () => void;
  readonly onToggleWorkspaceMode?: (nextMode: AgentWorkspaceMode) => void;
  readonly onOpenActivity?: () => void;
  readonly className?: string;
}

const MODE_LABELS: Readonly<Record<string, string>> = {
  ide: "IDE",
  desktop: "Desktop",
  game: "Game",
};

function AgentBarInner({
  model: externalModel,
  hideModeToggle = false,
  activeModelName,
  contextWindowTokens,
  gatewayStatus,
  activeToolsCount,
  pendingGatesCount,
  workspaceMode,
  onOpenModels,
  onToggleWorkspaceMode,
  onOpenActivity,
  className = "",
}: AgentBarProps) {
  const internalModel = useMemo(
    () =>
      externalModel ??
      createAgentBarModel(
        {
          activeModelName,
          contextWindowTokens,
          gatewayStatus,
          activeToolsCount,
          pendingGatesCount,
          workspaceMode,
        },
        { onOpenModels, onToggleWorkspaceMode, onOpenActivity },
      ),
    [externalModel],
  );

  const snapshot = useSyncExternalStore(
    internalModel.subscribe,
    internalModel.getSnapshot,
    internalModel.getSnapshot,
  );

  // 若使用外部 props 驱动（未传 externalModel），以最新 props 优先展示
  const effectiveModelName =
    externalModel ? snapshot.activeModelName : (activeModelName ?? snapshot.activeModelName);
  const effectiveContextLabel = externalModel
    ? snapshot.contextWindowLabel
    : formatContextWindowLabel(contextWindowTokens ?? snapshot.contextWindowTokens);
  const effectiveGatewayStatus =
    externalModel ? snapshot.gatewayStatus : (gatewayStatus ?? snapshot.gatewayStatus);
  const gatewayMeta = getGatewayStatusMeta(effectiveGatewayStatus);
  const effectiveToolsCount = externalModel
    ? snapshot.activeToolsCount
    : Math.max(0, Math.round(Number(activeToolsCount ?? snapshot.activeToolsCount) || 0));
  const effectiveGatesCount = externalModel
    ? snapshot.pendingGatesCount
    : Math.max(0, Math.round(Number(pendingGatesCount ?? snapshot.pendingGatesCount) || 0));
  const effectiveBadgeCount = effectiveToolsCount + effectiveGatesCount;
  const effectiveMode = externalModel ? snapshot.workspaceMode : (workspaceMode ?? snapshot.workspaceMode);
  const modeLabel = MODE_LABELS[effectiveMode] ?? String(effectiveMode).toUpperCase();

  return (
    <div
      data-testid="agent-bar-capsule"
      className={`inline-flex items-center gap-1.5 rounded-full border border-[var(--border-subtle)] bg-[var(--surface-card)] px-2.5 py-1 text-xs shadow-sm ${className}`.trim()}
    >
      <span
        className="inline-flex items-center gap-1.5 whitespace-nowrap"
        title={gatewayMeta.label}
        aria-label={gatewayMeta.label}
      >
        <span
          aria-hidden="true"
          className="inline-block h-2 w-2 rounded-full"
          style={{ backgroundColor: gatewayMeta.dotCssVar }}
        />
        <span className="hidden text-[11px] text-[var(--text-muted)] sm:inline">
          {gatewayMeta.label}
        </span>
      </span>

      <Separator orientation="vertical" className="h-3.5" />

      <Button
        type="button"
        size="sm"
        variant="ghost"
        className="h-6 gap-1.5 rounded-full px-2 text-xs font-medium text-[var(--text-primary)]"
        onClick={() => (onOpenModels ? onOpenModels() : internalModel.openModelDialog())}
        title="配置模型与 0600 凭据库"
      >
        <SolarIcon name="models" size={14} />
        <span className="max-w-[140px] truncate">{effectiveModelName}</span>
        <Badge variant="accent" className="px-1.5 py-0 text-[10px]">
          {effectiveContextLabel}
        </Badge>
      </Button>

      {effectiveBadgeCount > 0 && (
        <>
          <Separator orientation="vertical" className="h-3.5" />
          <Button
            type="button"
            size="sm"
            variant="ghost"
            className="h-6 gap-1 rounded-full px-2 text-xs"
            onClick={() => (onOpenActivity ? onOpenActivity() : internalModel.openActivity())}
            title={`运行中工具 ${effectiveToolsCount}，待确认门禁 ${effectiveGatesCount}`}
          >
            <SolarIcon name="shield" size={13} />
            <Badge variant={effectiveGatesCount > 0 ? "warning" : "default"}>
              {effectiveBadgeCount}
            </Badge>
          </Button>
        </>
      )}

      {!hideModeToggle && (
        <>
          <Separator orientation="vertical" className="h-3.5" />

          <Button
            type="button"
            size="sm"
            variant="ghost"
            className="h-6 rounded-full px-2 text-[11px] font-medium text-[var(--text-secondary)]"
            onClick={() => {
              if (onToggleWorkspaceMode) {
                const next: AgentWorkspaceMode =
                  effectiveMode === "ide" ? "desktop" : effectiveMode === "desktop" ? "game" : "ide";
                onToggleWorkspaceMode(next);
              } else {
                internalModel.cycleWorkspaceMode();
              }
            }}
            title="切换工作区模式"
          >
            {modeLabel}
          </Button>
        </>
      )}
    </div>
  );
}

export function AgentBar(props: AgentBarProps) {
  return (
    <ErrorBoundary scope="agent-bar">
      <AgentBarInner {...props} />
    </ErrorBoundary>
  );
}

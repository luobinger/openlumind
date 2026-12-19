/**
 * 顶栏 AgentBar 紧凑胶囊组件（React）。
 * - 显示当前活跃模型 + 上下文档位（如 960K / 128K）+ 本地网关健康灯 + 运行中工具/门禁徽章；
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
  readonly compact?: boolean;
  readonly hideModeToggle?: boolean;
  readonly onOpenModels?: () => void;
  readonly onToggleWorkspaceMode?: (nextMode: AgentWorkspaceMode) => void;
  readonly onOpenActivity?: () => void;
  readonly className?: string;
}

const MODE_LABELS: Readonly<Record<string, string>> = {
  ide: "IDE",
  desktop: "Desktop",
};

function AgentBarInner({
  model: externalModel,
  compact,
  hideModeToggle = false,
  activeModelName,
  contextWindowTokens,
  gatewayStatus,
  gatewayBaseUrl,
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
          gatewayBaseUrl,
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
  const effectiveGatewayBaseUrl =
    externalModel ? snapshot.gatewayBaseUrl : (gatewayBaseUrl ?? snapshot.gatewayBaseUrl);
  const gatewayMeta = getGatewayStatusMeta(effectiveGatewayStatus, effectiveGatewayBaseUrl);
  const effectiveToolsCount = externalModel
    ? snapshot.activeToolsCount
    : Math.max(0, Math.round(Number(activeToolsCount ?? snapshot.activeToolsCount) || 0));
  const effectiveGatesCount = externalModel
    ? snapshot.pendingGatesCount
    : Math.max(0, Math.round(Number(pendingGatesCount ?? snapshot.pendingGatesCount) || 0));
  const effectiveBadgeCount = effectiveToolsCount + effectiveGatesCount;
  const effectiveMode = externalModel ? snapshot.workspaceMode : (workspaceMode ?? snapshot.workspaceMode);
  const modeLabel = MODE_LABELS[effectiveMode] ?? String(effectiveMode).toUpperCase();

  if (compact) {
    const label = effectiveModelName === "未选择模型" ? "选择模型" : effectiveModelName;
    return <button className="wb-model" type="button" aria-haspopup="dialog"
      title={`${label} · ${effectiveContextLabel} · ${gatewayMeta.label} · 工具 ${effectiveToolsCount} · 待确认 ${effectiveGatesCount}`}
      onClick={(event) => {
        // WebKit 默认不把鼠标点按的按钮设为 activeElement。让弹层有可靠的定位和焦点返回点。
        event.currentTarget.focus({ preventScroll: true });
        onOpenModels ? onOpenModels() : internalModel.openModelDialog();
      }}>
      <SolarIcon name="cpu" size={14} /><span className="truncate">{label}</span><SolarIcon name="caret" size={14} />
      {effectiveBadgeCount > 0 && <Badge>{effectiveBadgeCount}</Badge>}
    </button>;
  }

  return (
    <div
      data-testid="agent-bar-capsule"
      className={`inline-flex items-center gap-1 rounded-full border border-[var(--ol-line)] bg-transparent px-1.5 py-0.5 text-xs ${className}`.trim()}
    >
      <Button
        type="button"
        size="sm"
        variant="ghost"
        className="h-6 gap-1.5 rounded-full px-1.5 text-[11.5px] font-medium text-[var(--ol-ink)] hover:bg-[var(--ol-hover)]"
        onClick={() => (onOpenModels ? onOpenModels() : internalModel.openModelDialog())}
        title={`配置模型与 0600 凭据库 · ${gatewayMeta.label}`}
        aria-label={`${effectiveModelName} · ${effectiveContextLabel} · ${gatewayMeta.label}`}
      >
        <span
          aria-hidden="true"
          className="inline-block h-1.5 w-1.5 shrink-0 rounded-full"
          style={{ backgroundColor: gatewayMeta.dotCssVar }}
        />
        <span className="max-w-[120px] truncate">{effectiveModelName}</span>
        <span className="text-[10.5px] font-normal tabular-nums text-[var(--ol-muted)]">
          {effectiveContextLabel}
        </span>
      </Button>

      {effectiveBadgeCount > 0 && (
        <Button
          type="button"
          size="sm"
          variant="ghost"
          className="h-6 gap-1 rounded-full px-1.5 text-xs"
          onClick={() => (onOpenActivity ? onOpenActivity() : internalModel.openActivity())}
          title={`运行中工具 ${effectiveToolsCount}，待确认门禁 ${effectiveGatesCount}`}
        >
          <SolarIcon name="shield" size={13} />
          <Badge variant={effectiveGatesCount > 0 ? "warning" : "default"}>
            {effectiveBadgeCount}
          </Badge>
        </Button>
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
                  effectiveMode === "ide" ? "desktop" : "ide";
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

/**
 * 顶栏 AgentBar 胶囊状态模型（脱离 React，支持 useSyncExternalStore + DisposableStore）。
 *
 * 依赖边界：仅依赖 core/* 与 shared/disposable，严禁导入 features/models 或任何其他 features/*。
 */

import { DisposableStore, type Disposable } from "../../shared/disposable";

export type GatewayHealthStatus = "connected" | "offline" | "degraded";

export type AgentWorkspaceMode = "ide" | "desktop" | (string & {});

export interface AgentBarInputState {
  readonly activeModelName?: string | null;
  readonly contextWindowTokens?: number | null;
  readonly gatewayStatus?: GatewayHealthStatus;
  readonly gatewayBaseUrl?: string | null;
  readonly activeToolsCount?: number;
  readonly pendingGatesCount?: number;
  readonly workspaceMode?: AgentWorkspaceMode;
}

export interface AgentBarSnapshot {
  readonly activeModelName: string;
  readonly contextWindowTokens: number;
  readonly contextWindowLabel: string;
  readonly gatewayStatus: GatewayHealthStatus;
  readonly gatewayBaseUrl: string | null;
  readonly gatewayLabel: string;
  readonly activeToolsCount: number;
  readonly pendingGatesCount: number;
  readonly badgeCount: number;
  readonly workspaceMode: AgentWorkspaceMode;
}

export interface GatewayStatusMeta {
  readonly status: GatewayHealthStatus;
  readonly label: string;
  readonly badgeVariant: "success" | "warning" | "danger";
  readonly dotCssVar: string;
}

export const DEFAULT_AGENT_BAR_CONTEXT_TOKENS = 128_000;

/**
 * 将上下文窗口 token 数格式化为顶栏胶囊档位标签：
 * - `960000` -> `"960K"`
 * - `128000` -> `"128K"`
 * - `1000000` -> `"1M"`
 * - `1500000` -> `"1.5M"`
 */
export function formatContextWindowLabel(tokens: number | null | undefined): string {
  const num = Number(tokens);
  const safeTokens =
    Number.isFinite(num) && num >= 1024 ? Math.round(num) : DEFAULT_AGENT_BAR_CONTEXT_TOKENS;

  if (safeTokens >= 1_000_000) {
    const millions = safeTokens / 1_000_000;
    const formatted = Number.isInteger(millions) ? String(millions) : millions.toFixed(1).replace(/\.0$/, "");
    return `${formatted}M`;
  }
  return `${Math.round(safeTokens / 1000)}K`;
}

function resolveGatewayEndpointLabel(baseUrl?: string | null): string {
  const trimmed = typeof baseUrl === "string" ? baseUrl.trim() : "";
  if (!trimmed) {
    return "本地网关";
  }
  try {
    const parsed = new URL(trimmed);
    if (parsed.port) {
      return parsed.port;
    }
    return parsed.hostname || "本地网关";
  } catch {
    return "本地网关";
  }
}

export function getGatewayStatusMeta(
  status: GatewayHealthStatus,
  baseUrl?: string | null,
): GatewayStatusMeta {
  const endpointLabel = resolveGatewayEndpointLabel(baseUrl);
  switch (status) {
    case "connected":
      return {
        status,
        label: `${endpointLabel} 已连接`,
        badgeVariant: "success",
        dotCssVar: "var(--ol-success)",
      };
    case "degraded":
      return {
        status,
        label: `${endpointLabel} 降级`,
        badgeVariant: "warning",
        dotCssVar: "var(--ol-warning)",
      };
    case "offline":
    default:
      return {
        status: "offline",
        label: `${endpointLabel} 离线`,
        badgeVariant: "danger",
        dotCssVar: "var(--ol-danger)",
      };
  }
}

function buildSnapshot(input: AgentBarInputState): AgentBarSnapshot {
  const gatewayStatus: GatewayHealthStatus = input.gatewayStatus ?? "offline";
  const gatewayBaseUrl =
    typeof input.gatewayBaseUrl === "string" && input.gatewayBaseUrl.trim()
      ? input.gatewayBaseUrl.trim()
      : null;
  const gatewayMeta = getGatewayStatusMeta(gatewayStatus, gatewayBaseUrl);
  const contextTokens =
    typeof input.contextWindowTokens === "number" &&
    Number.isFinite(input.contextWindowTokens) &&
    input.contextWindowTokens >= 1024
      ? Math.round(input.contextWindowTokens)
      : DEFAULT_AGENT_BAR_CONTEXT_TOKENS;
  const activeToolsCount = Math.max(0, Math.round(Number(input.activeToolsCount) || 0));
  const pendingGatesCount = Math.max(0, Math.round(Number(input.pendingGatesCount) || 0));

  return {
    activeModelName: (input.activeModelName || "未选择模型").trim() || "未选择模型",
    contextWindowTokens: contextTokens,
    contextWindowLabel: formatContextWindowLabel(contextTokens),
    gatewayStatus,
    gatewayBaseUrl,
    gatewayLabel: gatewayMeta.label,
    activeToolsCount,
    pendingGatesCount,
    badgeCount: activeToolsCount + pendingGatesCount,
    workspaceMode: input.workspaceMode || "ide",
  };
}

export interface AgentBarActionHandlers {
  readonly onOpenModels?: () => void;
  readonly onToggleWorkspaceMode?: (nextMode: AgentWorkspaceMode) => void;
  readonly onOpenActivity?: () => void;
}

export class AgentBarModel implements Disposable {
  private readonly disposables = new DisposableStore();
  private readonly listeners = new Set<() => void>();
  private snapshot: AgentBarSnapshot;
  private handlers: AgentBarActionHandlers;
  private disposed = false;

  constructor(initial: AgentBarInputState = {}, handlers: AgentBarActionHandlers = {}) {
    this.snapshot = buildSnapshot(initial);
    this.handlers = handlers;
  }

  readonly subscribe = (listener: () => void): (() => void) => {
    if (this.disposed) return () => {};
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  };

  readonly getSnapshot = (): AgentBarSnapshot => this.snapshot;

  update(patch: AgentBarInputState): void {
    if (this.disposed) return;
    this.snapshot = buildSnapshot({
      activeModelName:
        patch.activeModelName !== undefined ? patch.activeModelName : this.snapshot.activeModelName,
      contextWindowTokens:
        patch.contextWindowTokens !== undefined
          ? patch.contextWindowTokens
          : this.snapshot.contextWindowTokens,
      gatewayStatus:
        patch.gatewayStatus !== undefined ? patch.gatewayStatus : this.snapshot.gatewayStatus,
      gatewayBaseUrl:
        patch.gatewayBaseUrl !== undefined ? patch.gatewayBaseUrl : this.snapshot.gatewayBaseUrl,
      activeToolsCount:
        patch.activeToolsCount !== undefined
          ? patch.activeToolsCount
          : this.snapshot.activeToolsCount,
      pendingGatesCount:
        patch.pendingGatesCount !== undefined
          ? patch.pendingGatesCount
          : this.snapshot.pendingGatesCount,
      workspaceMode:
        patch.workspaceMode !== undefined ? patch.workspaceMode : this.snapshot.workspaceMode,
    });
    for (const listener of Array.from(this.listeners)) {
      listener();
    }
  }

  setHandlers(handlers: AgentBarActionHandlers): void {
    this.handlers = handlers;
  }

  openModelDialog(): void {
    this.handlers.onOpenModels?.();
  }

  cycleWorkspaceMode(): AgentWorkspaceMode {
    const order: readonly AgentWorkspaceMode[] = ["ide", "desktop"];
    const currentIndex = order.indexOf(this.snapshot.workspaceMode);
    const nextMode = order[(currentIndex + 1) % order.length] ?? "ide";
    this.update({ workspaceMode: nextMode });
    this.handlers.onToggleWorkspaceMode?.(nextMode);
    return nextMode;
  }

  openActivity(): void {
    this.handlers.onOpenActivity?.();
  }

  dispose(): void {
    if (this.disposed) return;
    this.disposed = true;
    this.listeners.clear();
    this.disposables.dispose();
  }
}

export function createAgentBarModel(
  initial: AgentBarInputState = {},
  handlers: AgentBarActionHandlers = {},
): AgentBarModel {
  return new AgentBarModel(initial, handlers);
}

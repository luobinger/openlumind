/**
 * 把真实宿主快照装配成「智能体」设置页端口。
 * features/settings 不直接依赖 McpStore / GitStore / ChatOrchestrator，本文件负责适配。
 */

import type { PendingStreamDraft } from "../features/chat/engine";
import type { GitStoreState } from "../features/git/gitStore";
import type { McpStoreState } from "../features/mcp/mcpStore";
import type { SessionsStoreState } from "../features/sessions/types";
import type { AgentBackgroundScheduleView, AgentSettingsPort } from "../features/settings";
import type { McpServerPolicy } from "../features/settings/settingsPrefs";

export interface AgentSettingsPortDeps {
  readonly isDesktop: boolean;
  readonly mcp: McpStoreState;
  readonly git: GitStoreState;
  readonly sessions: SessionsStoreState;
  readonly pendingDrafts: readonly PendingStreamDraft[];
  readonly mcpPolicies: Readonly<Record<string, McpServerPolicy>>;
  readonly backgroundSchedule: AgentBackgroundScheduleView | null | undefined;
  readonly worktreesStatus: "idle" | "loading" | "ready" | "no-repo" | "error";
  readonly worktreesError: string | null;
  readonly worktreeBusy: string | null;
  readonly refreshWorktrees: () => void;
  readonly openMcpTab: () => void;
  readonly updateMcpPolicies: (next: Readonly<Record<string, McpServerPolicy>>) => void;
  readonly removeWorktree: (path: string) => Promise<void>;
  readonly resumePendingDraft: (sessionId: string) => Promise<void>;
}

export function createAgentSettingsPort(deps: AgentSettingsPortDeps): AgentSettingsPort {
  return {
    mcpServers: deps.mcp.servers.map((entry) => {
      const readOnlyCount = entry.tools.filter((tool) => {
        const annotations = tool.annotations;
        return Boolean(
          annotations &&
          typeof annotations === "object" &&
          !Array.isArray(annotations) &&
          (annotations as Record<string, unknown>).readOnlyHint === true,
        );
      }).length;
      return {
        name: entry.config.name,
        enabled: entry.enabled,
        connected: entry.state === "connected",
        toolCount: entry.tools.length,
        readOnlyCount,
        policy: deps.mcpPolicies[entry.config.name] ?? "ask",
      };
    }),
    onSetMcpPolicy: (server, policy) => {
      deps.updateMcpPolicies({ ...deps.mcpPolicies, [server]: policy });
    },
    onOpenMcpTab: deps.openMcpTab,
    worktrees: deps.git.keptWorktrees.map((worktree) => ({
      path: worktree.path,
      name: worktree.name,
      branch: worktree.branch,
      kind: worktree.kind,
      locked: worktree.locked,
      uncommitted: worktree.uncommitted,
      ahead: worktree.ahead,
      bytes: worktree.bytes,
    })),
    worktreesStatus: deps.worktreesStatus,
    worktreesError: deps.worktreesError,
    worktreeBusy: deps.worktreeBusy,
    onRefreshWorktrees: deps.refreshWorktrees,
    onRemoveWorktree: (worktree) => deps.removeWorktree(worktree.path),
    pendingDrafts: deps.isDesktop
      ? deps.pendingDrafts.map((draft) => ({
          sessionId: draft.sessionId,
          sessionTitle: deps.sessions.sessions.find((item) => item.id === draft.sessionId)?.title,
          preview: (draft.text || draft.reasoning || "").replace(/\s+/g, " ").trim().slice(0, 80),
        }))
      : undefined,
    onResumePendingDraft: deps.resumePendingDraft,
    backgroundSchedule: deps.backgroundSchedule,
  };
}

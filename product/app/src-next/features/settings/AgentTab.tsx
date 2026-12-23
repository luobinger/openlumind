/**
 * 智能体设置页签：分组与行顺序对齐旧版「说话时 / 干活时 / 它能用的连接 / 工作流 /
 * 留下来的工作树 / 替你盯着的」。
 * 每一项都写入真实偏好并在运行链路中读取：审批与风险预审进 ChatOrchestrator，
 * Git 策略与提交署名进工具分发，连接权限进动态 MCP 门禁，工作树来自真实 Git IPC。
 */

import { useEffect, useRef, useState, useSyncExternalStore } from "react";
import { Switch } from "../../shared/ui";
import {
  SettingsGroupedPage,
  SettingsInlineNotice,
  SettingsReadOnlyValue,
  SettingsRow,
  SettingsSelect,
} from "./SettingsSections";
import {
  normalizeGitApprovalLevel,
  normalizeNewTaskPolicy,
  normalizeProactivity,
  normalizeVoiceStyle,
  normalizeWorkflowScale,
  readGeneralSettings,
  readSecuritySettings,
  subscribeSecuritySettings,
  writeGeneralSettings,
  writeSecuritySettings,
  type GeneralSettingsState,
  type GitApprovalLevel,
  type McpServerPolicy,
  type NewTaskPolicy,
  type Proactivity,
  type SecuritySettingsState,
  type WorkflowScale,
} from "./settingsPrefs";
import type { AgentWorktreeView } from "./types";
import { useI18n } from "../../shared/i18n";
import type { SettingsTabComponentProps } from "./types";

const noSubscription = () => () => {};

/** 旧 OL 的「新任务」策略依赖意图分类器；Next 尚无可靠分类器，先隐藏保留偏好字段。 */
const SHOW_UNWIRED_NEW_TASK_POLICY = false;

const WORKTREE_KIND_KEYS: Readonly<Record<string, string>> = {
  session: "agent.worktrees.kind.session",
  isolated: "agent.worktrees.kind.isolated",
  candidate: "agent.worktrees.kind.candidate",
  other: "agent.worktrees.kind.other",
};

export function AgentTab({ storage, generalPort, securityPort, agentPort }: SettingsTabComponentProps) {
  const { locale, t } = useI18n();
  const [localGeneral, setLocalGeneral] = useState<GeneralSettingsState>(() =>
    readGeneralSettings(storage),
  );
  const [security, setSecurity] = useState<SecuritySettingsState>(() =>
    readSecuritySettings(storage),
  );
  const prefs = generalPort?.preferences;
  const generalState = useSyncExternalStore(
    prefs?.subscribe ?? noSubscription,
    prefs?.getSnapshot ?? (() => localGeneral),
    prefs?.getSnapshot ?? (() => localGeneral),
  );
  const [confirmingPath, setConfirmingPath] = useState<string | null>(null);
  const [worktreeBusy, setWorktreeBusy] = useState<string | null>(null);
  const [worktreeNotice, setWorktreeNotice] = useState<string | null>(null);
  const [connectionNotice, setConnectionNotice] = useState<string | null>(null);

  const refreshWorktreesRef = useRef(agentPort?.onRefreshWorktrees);
  refreshWorktreesRef.current = agentPort?.onRefreshWorktrees;
  useEffect(() => {
    void refreshWorktreesRef.current?.();
  }, []);

  const updateGeneral = (patch: Partial<GeneralSettingsState>) => {
    if (prefs) {
      prefs.update(patch);
      return;
    }
    const saved = writeGeneralSettings({ ...generalState, ...patch }, storage);
    setLocalGeneral(saved);
    generalPort?.onChange?.(saved);
  };

  useEffect(() => {
    setSecurity(readSecuritySettings(storage));
    return subscribeSecuritySettings((next) => setSecurity(next), { storage });
  }, [storage]);

  const updateSecurity = (patch: Partial<SecuritySettingsState>) => {
    const next = writeSecuritySettings({ ...security, ...patch }, storage);
    setSecurity(next);
    securityPort?.onChange?.(next);
  };

  const updateMcpPolicy = (server: string, policy: McpServerPolicy) => {
    updateGeneral({ mcpPolicies: { ...generalState.mcpPolicies, [server]: policy } });
    agentPort?.onSetMcpPolicy?.(server, policy);
    setConnectionNotice(t("agent.connections.saved", { name: server }));
  };

  const removeWorktree = async (worktree: AgentWorktreeView) => {
    if (!agentPort?.onRemoveWorktree) return;
    setWorktreeBusy(worktree.path);
    setWorktreeNotice(null);
    try {
      await agentPort.onRemoveWorktree(worktree);
      setWorktreeNotice(t("agent.worktrees.removed", { n: 1 }));
      setConfirmingPath(null);
    } catch (error) {
      setWorktreeNotice(
        t("agent.worktrees.failed", {
          why: error instanceof Error ? error.message : String(error),
        }),
      );
    } finally {
      setWorktreeBusy(null);
    }
  };

  const worktrees = agentPort?.worktrees ?? [];
  const worktreesStatus = agentPort?.worktreesStatus ?? "idle";
  const servers = agentPort?.mcpServers ?? [];
  const pendingDrafts = agentPort?.pendingDrafts;
  const backgroundSchedule = agentPort?.backgroundSchedule;
  const scheduleLabel = (schedule: NonNullable<typeof backgroundSchedule>): string => {
    if (!schedule.enabled || schedule.state === "paused") {
      return t("agent.schedules.paused");
    }
    if (schedule.state === "running" || schedule.state === "claimed") {
      return t("agent.schedules.running");
    }
    if (typeof schedule.wakeAt === "number" && schedule.wakeAt > 0) {
      const when = new Intl.DateTimeFormat(locale, {
        dateStyle: "short",
        timeStyle: "short",
      }).format(new Date(schedule.wakeAt * 1000));
      return t("agent.schedules.next", { time: when });
    }
    return schedule.state || t("agent.schedules.unknown");
  };
  const voiceStyle =
    generalState.voiceStyle === "professional" ? "default" : generalState.voiceStyle;

  const worktreeStatus = (worktree: AgentWorktreeView): string => {
    if (worktree.locked) return t("agent.worktrees.locked");
    const parts: string[] = [];
    if (worktree.uncommitted > 0) {
      parts.push(t("agent.worktrees.dirty", { n: worktree.uncommitted }));
    }
    if (worktree.ahead > 0) {
      parts.push(t("agent.worktrees.ahead", { n: worktree.ahead }));
    }
    if (parts.length === 0) parts.push(t("agent.worktrees.clean"));
    return parts.join(" · ");
  };

  return (
    <SettingsGroupedPage
      pageId="agent"
      title={t("settings.tab.agent.title")}
      description={t("agent.description")}
      storage={storage}
      sections={[
        {
          title: t("agent.section.speaking"),
          count: 1,
          children: (
            <SettingsRow
              label={t("agent.speakingStyle.label")}
              hint={t("agent.speakingStyle.hint")}
            >
              <SettingsSelect
                ariaLabel={t("agent.speakingStyle.label")}
                value={voiceStyle}
                options={[
                  { value: "default", label: t("agent.style.default") },
                  { value: "natural", label: t("agent.style.natural") },
                  { value: "playful", label: t("agent.style.playful") },
                ]}
                onChange={(value) =>
                  updateGeneral({ voiceStyle: normalizeVoiceStyle(value) })
                }
                data-testid="agent-speaking-style"
              />
            </SettingsRow>
          ),
        },
        {
          title: t("agent.section.working"),
          count: SHOW_UNWIRED_NEW_TASK_POLICY ? 7 : 6,
          children: (
            <>
              <SettingsRow
                label={t("agent.approval.label")}
                hint={t("agent.approval.hint")}
                detail={t("agent.approval.detail")}
              >
                <Switch
                  aria-label={t("agent.approval.label")}
                  checked={security.defaultApprovalMode !== "auto"}
                  onCheckedChange={(checked) =>
                    updateSecurity({
                      defaultApprovalMode: checked
                        ? security.defaultApprovalMode === "strict"
                          ? "strict"
                          : "ask"
                        : "auto",
                    })
                  }
                />
              </SettingsRow>
              <SettingsRow
                label={t("agent.riskCheck.label")}
                hint={t("agent.riskCheck.hint")}
              >
                <Switch
                  aria-label={t("agent.riskCheck.label")}
                  checked={generalState.riskReview}
                  onCheckedChange={(riskReview) => updateGeneral({ riskReview })}
                />
              </SettingsRow>
              <SettingsRow
                label={t("agent.follow.label")}
                hint={t("agent.follow.hint")}
              >
                <Switch
                  aria-label={t("agent.follow.label")}
                  checked={generalState.liveFollow}
                  onCheckedChange={(liveFollow) => updateGeneral({ liveFollow })}
                />
              </SettingsRow>
              {SHOW_UNWIRED_NEW_TASK_POLICY ? (
                <SettingsRow
                  label={t("agent.newTask.label")}
                  hint={t("agent.newTask.hint")}
                >
                  <SettingsSelect
                    ariaLabel={t("agent.newTask.label")}
                    value={generalState.newTaskPolicy}
                    options={[
                      { value: "ask", label: t("agent.newTask.ask") },
                      { value: "here", label: t("agent.newTask.here") },
                      { value: "new-session", label: t("agent.newTask.newSession") },
                    ]}
                    onChange={(value) =>
                      updateGeneral({ newTaskPolicy: normalizeNewTaskPolicy(value) as NewTaskPolicy })
                    }
                    data-testid="agent-new-task-select"
                  />
                </SettingsRow>
              ) : null}
              <SettingsRow
                label={t("agent.initiative.label")}
                hint={t("agent.initiative.hint")}
              >
                <SettingsSelect
                  ariaLabel={t("agent.initiative.label")}
                  value={generalState.proactivity}
                  options={[
                    { value: "default", label: t("agent.initiative.default") },
                    { value: "high", label: t("agent.initiative.proactive") },
                  ]}
                  onChange={(value) =>
                    updateGeneral({ proactivity: normalizeProactivity(value) as Proactivity })
                  }
                  data-testid="agent-initiative-select"
                />
              </SettingsRow>
              <SettingsRow
                label={t("agent.git.label")}
                hint={t("agent.git.hint")}
              >
                <SettingsSelect
                  ariaLabel={t("agent.git.label")}
                  value={generalState.gitApproval}
                  options={[
                    { value: "every-step", label: t("agent.git.everyStep") },
                    { value: "before-push", label: t("agent.git.beforePush") },
                    { value: "never", label: t("agent.git.never") },
                  ]}
                  onChange={(value) =>
                    updateGeneral({
                      gitApproval: normalizeGitApprovalLevel(value) as GitApprovalLevel,
                    })
                  }
                  data-testid="agent-git-approval-select"
                />
              </SettingsRow>
              <SettingsRow
                label={t("agent.coauthor.label")}
                hint={t("agent.coauthor.hint")}
              >
                <Switch
                  aria-label={t("agent.coauthor.label")}
                  checked={generalState.commitAttribution}
                  onCheckedChange={(commitAttribution) =>
                    updateGeneral({ commitAttribution })
                  }
                />
              </SettingsRow>
            </>
          ),
        },
        {
          title: t("agent.section.connections"),
          count: Math.max(1, servers.length),
          children: (
            <>
              {connectionNotice ? (
                <p className="px-1 text-xs text-[var(--ol-muted)]" role="status">
                  {connectionNotice}
                </p>
              ) : null}
              {servers.length === 0 ? (
                <SettingsRow
                  label={t("agent.connections.label")}
                  hint={t("agent.connections.hint")}
                >
                  <div className="flex flex-wrap items-center justify-end gap-2">
                    <SettingsReadOnlyValue>
                      {t("agent.connections.none")}
                    </SettingsReadOnlyValue>
                    {agentPort?.onOpenMcpTab ? (
                      <button type="button" className="ol-btn" onClick={agentPort.onOpenMcpTab}>
                        MCP
                      </button>
                    ) : null}
                  </div>
                </SettingsRow>
              ) : (
                servers.map((server) => (
                  <SettingsRow
                    key={server.name}
                    label={server.name}
                    hint={t("agent.connections.tools", {
                      n: server.toolCount,
                      r: server.readOnlyCount,
                    })}
                  >
                    {server.enabled && server.connected ? (
                      <SettingsSelect
                        ariaLabel={`${server.name} ${t("agent.connections.label")}`}
                        value={generalState.mcpPolicies[server.name] ?? "ask"}
                        options={[
                          { value: "read", label: t("agent.connections.scope.read") },
                          { value: "ask", label: t("agent.connections.scope.ask") },
                          { value: "act", label: t("agent.connections.scope.act") },
                        ]}
                        onChange={(value) =>
                          updateMcpPolicy(server.name, value as McpServerPolicy)
                        }
                      />
                    ) : (
                      <SettingsReadOnlyValue>
                        {t("agent.connections.disabled")}
                      </SettingsReadOnlyValue>
                    )}
                  </SettingsRow>
                ))
              )}
            </>
          ),
        },
        {
          title: t("agent.section.workflow"),
          count: 3,
          defaultCollapsed: true,
          children: (
            <>
              <SettingsRow
                label={t("agent.dynamicWorkflow.label")}
                hint={t("agent.dynamicWorkflow.brief")}
                detail={t("agent.dynamicWorkflow.hint")}
              >
                <Switch
                  aria-label={t("agent.dynamicWorkflow.label")}
                  checked={generalState.dynamicWorkflows}
                  onCheckedChange={(dynamicWorkflows) => updateGeneral({ dynamicWorkflows })}
                />
              </SettingsRow>
              <SettingsRow
                label={t("agent.ultracode.label")}
                hint={t("agent.ultracode.hint")}
              >
                <Switch
                  aria-label={t("agent.ultracode.label")}
                  checked={generalState.dynamicWorkflows && generalState.ultracodeKeyword}
                  disabled={!generalState.dynamicWorkflows}
                  onCheckedChange={(ultracodeKeyword) =>
                    updateGeneral({ ultracodeKeyword })
                  }
                />
              </SettingsRow>
              <SettingsRow
                label={t("agent.workflowScale.label")}
                hint={t("agent.workflowScale.brief")}
                detail={t("agent.workflowScale.hint")}
              >
                <SettingsSelect
                  ariaLabel={t("agent.workflowScale.label")}
                  value={generalState.workflowScale}
                  options={[
                    { value: "unrestricted", label: t("agent.workflowScale.unrestricted") },
                    { value: "small", label: t("agent.workflowScale.small") },
                    { value: "medium", label: t("agent.workflowScale.medium") },
                    { value: "large", label: t("agent.workflowScale.large") },
                  ]}
                  onChange={(value) =>
                    updateGeneral({ workflowScale: normalizeWorkflowScale(value) as WorkflowScale })
                  }
                  data-testid="agent-workflow-scale-select"
                />
              </SettingsRow>
            </>
          ),
        },
        {
          title: t("agent.section.worktrees"),
          count: Math.max(1, worktrees.length),
          defaultCollapsed: true,
          children: (
            <>
              <SettingsInlineNotice title={t("agent.worktrees.label")} icon="folder">
                {t("agent.worktrees.hint")}
              </SettingsInlineNotice>
              {worktreeNotice ? (
                <p className="px-1 text-xs text-[var(--ol-muted)]" role="status">
                  {worktreeNotice}
                </p>
              ) : null}
              {worktreesStatus === "loading" ? (
                <SettingsRow label={t("agent.worktrees.loading")}>
                  <SettingsReadOnlyValue>…</SettingsReadOnlyValue>
                </SettingsRow>
              ) : worktreesStatus === "no-repo" ? (
                <SettingsRow label={t("agent.worktrees.label")}>
                  <SettingsReadOnlyValue>{t("agent.worktrees.noRepo")}</SettingsReadOnlyValue>
                </SettingsRow>
              ) : worktreesStatus === "error" ? (
                <SettingsRow label={t("agent.worktrees.label")}>
                  <SettingsReadOnlyValue tone="warning">
                    {agentPort?.worktreesError ?? t("agent.worktrees.failed", { why: "—" })}
                  </SettingsReadOnlyValue>
                </SettingsRow>
              ) : worktrees.length === 0 ? (
                <SettingsRow label={t("agent.worktrees.label")}>
                  <SettingsReadOnlyValue>{t("agent.worktrees.empty")}</SettingsReadOnlyValue>
                </SettingsRow>
              ) : (
                worktrees.map((worktree) => {
                  const kindKey = WORKTREE_KIND_KEYS[worktree.kind];
                  const kindLabel = kindKey ? t(kindKey) : worktree.kind;
                  const busy = worktreeBusy === worktree.path;
                  const confirming = confirmingPath === worktree.path;
                  return (
                    <SettingsRow
                      key={worktree.path}
                      label={`${worktree.name} · ${kindLabel}`}
                      hint={`${worktree.branch} · ${worktreeStatus(worktree)}`}
                    >
                      {confirming ? (
                        <div className="flex flex-wrap items-center justify-end gap-2">
                          <span className="text-xs text-[var(--ol-muted)]">
                            {t("agent.worktrees.confirmBody", { dirty: worktree.uncommitted })}
                          </span>
                          <button
                            type="button"
                            className="ol-btn"
                            onClick={() => setConfirmingPath(null)}
                            disabled={busy}
                          >
                            {t("agent.worktrees.cancel")}
                          </button>
                          <button
                            type="button"
                            className="ol-btn"
                            data-variant="danger"
                            onClick={() => void removeWorktree(worktree)}
                            disabled={busy || !agentPort?.onRemoveWorktree}
                          >
                            {t("agent.worktrees.confirm")}
                          </button>
                        </div>
                      ) : (
                        <button
                          type="button"
                          className="ol-btn"
                          onClick={() => setConfirmingPath(worktree.path)}
                          disabled={worktree.locked || !agentPort?.onRemoveWorktree}
                        >
                          {t("agent.worktrees.delete")}
                        </button>
                      )}
                    </SettingsRow>
                  );
                })
              )}
            </>
          ),
        },
        {
          title: t("agent.section.watching"),
          count: 3,
          children: (
            <>
              <SettingsRow
                label={t("agent.dailyReminder.label")}
                hint={t("agent.dailyReminder.hint")}
                detail={t("agent.dailyReminder.detail")}
              >
                <Switch
                  aria-label={t("agent.dailyReminder.label")}
                  checked={generalState.dailyBrief}
                  onCheckedChange={(dailyBrief) => updateGeneral({ dailyBrief })}
                />
              </SettingsRow>
              <SettingsRow
                label={t("agent.pendingDrafts.label")}
                hint={t("agent.pendingDrafts.hint")}
              >
                {pendingDrafts === undefined ? (
                  <SettingsReadOnlyValue>
                    {t("agent.pendingDrafts.unavailable")}
                  </SettingsReadOnlyValue>
                ) : pendingDrafts.length === 0 ? (
                  <SettingsReadOnlyValue>
                    {t("agent.pendingDrafts.none")}
                  </SettingsReadOnlyValue>
                ) : (
                  <div className="flex min-w-0 flex-col items-end gap-1">
                    {pendingDrafts.map((draft) => (
                      <div
                        key={draft.sessionId}
                        className="flex min-w-0 max-w-full items-center justify-end gap-2"
                      >
                        <span
                          className="min-w-0 truncate text-[12px] text-[var(--ol-muted)]"
                          title={draft.preview || draft.sessionId}
                        >
                          {draft.sessionTitle || draft.preview || draft.sessionId}
                        </span>
                        {agentPort?.onResumePendingDraft ? (
                          <button
                            type="button"
                            className="ol-btn"
                            onClick={() => agentPort.onResumePendingDraft?.(draft.sessionId)}
                          >
                            {t("agent.pendingDrafts.resume")}
                          </button>
                        ) : null}
                      </div>
                    ))}
                  </div>
                )}
              </SettingsRow>
              <SettingsRow
                label={t("agent.schedules.label")}
                hint={t("agent.schedules.hint")}
              >
                <SettingsReadOnlyValue
                  tone={backgroundSchedule?.enabled ? "success" : "default"}
                >
                  {backgroundSchedule === undefined
                    ? t("agent.schedules.unavailable")
                    : backgroundSchedule === null
                      ? t("agent.schedules.error")
                      : scheduleLabel(backgroundSchedule)}
                </SettingsReadOnlyValue>
              </SettingsRow>
            </>
          ),
        },
      ]}
    />
  );
}

/**
 * 智能体设置页签：
 * - 分组与行顺序对齐原版「说话时 / 干活时 / 工作流 / 留下来的工作树」+ 提醒与连接；
 * - 核心审批与安全门禁真实运行，默认审批模式与高危命令拦截在「隐私与安全」页签持久化；
 * - 未接入项统一用只读徽标说明，不放置无效开关。
 */

import {
  SettingsGroupedPage,
  SettingsInlineNotice,
  SettingsReadOnlyValue,
  SettingsRow,
} from "./SettingsSections";
import { useI18n } from "../../shared/i18n";
import type { SettingsTabComponentProps } from "./types";

export function AgentTab({ storage }: SettingsTabComponentProps) {
  const { t } = useI18n();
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
              <SettingsReadOnlyValue>{t("sections.notConnected")}</SettingsReadOnlyValue>
            </SettingsRow>
          ),
        },
        {
          title: t("agent.section.working"),
          count: 7,
          children: (
            <>
              <SettingsInlineNotice
                title={t("agent.approvalNotice.title")}
                icon="shield"
                tone="warning"
              >
                {t("agent.approvalNotice.body")}
              </SettingsInlineNotice>
              <SettingsRow
                label={t("agent.approval.label")}
                hint={t("agent.approval.hint")}
              >
                <SettingsReadOnlyValue tone="success">
                  {t("agent.approval.value")}
                </SettingsReadOnlyValue>
              </SettingsRow>
              <SettingsRow
                label={t("agent.riskCheck.label")}
                hint={t("agent.riskCheck.hint")}
              >
                <SettingsReadOnlyValue>{t("sections.notConnected")}</SettingsReadOnlyValue>
              </SettingsRow>
              <SettingsRow
                label={t("agent.follow.label")}
                hint={t("agent.follow.hint")}
              >
                <SettingsReadOnlyValue>{t("sections.notConnected")}</SettingsReadOnlyValue>
              </SettingsRow>
              <SettingsRow
                label={t("agent.newTask.label")}
                hint={t("agent.newTask.hint")}
              >
                <SettingsReadOnlyValue>{t("sections.notConnected")}</SettingsReadOnlyValue>
              </SettingsRow>
              <SettingsRow
                label={t("agent.initiative.label")}
                hint={t("agent.initiative.hint")}
              >
                <SettingsReadOnlyValue>{t("sections.notConnected")}</SettingsReadOnlyValue>
              </SettingsRow>
              <SettingsRow
                label={t("agent.git.label")}
                hint={t("agent.git.hint")}
              >
                <SettingsReadOnlyValue>{t("sections.notConnected")}</SettingsReadOnlyValue>
              </SettingsRow>
              <SettingsRow
                label={t("agent.coauthor.label")}
                hint={t("agent.coauthor.hint")}
              >
                <SettingsReadOnlyValue>{t("sections.notConnected")}</SettingsReadOnlyValue>
              </SettingsRow>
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
                hint={t("agent.dynamicWorkflow.hint")}
              >
                <SettingsReadOnlyValue>{t("sections.notConnected")}</SettingsReadOnlyValue>
              </SettingsRow>
              <SettingsRow
                label={t("agent.ultracode.label")}
                hint={t("agent.ultracode.hint")}
              >
                <SettingsReadOnlyValue>{t("sections.notConnected")}</SettingsReadOnlyValue>
              </SettingsRow>
              <SettingsRow
                label={t("agent.workflowScale.label")}
                hint={t("agent.workflowScale.hint")}
              >
                <SettingsReadOnlyValue>{t("sections.notConnected")}</SettingsReadOnlyValue>
              </SettingsRow>
            </>
          ),
        },
        {
          title: t("agent.section.worktrees"),
          count: 1,
          defaultCollapsed: true,
          children: (
            <SettingsRow
              label={t("agent.worktrees.label")}
              hint={t("agent.worktrees.hint")}
            >
              <SettingsReadOnlyValue>{t("sections.notConnected")}</SettingsReadOnlyValue>
            </SettingsRow>
          ),
        },
        {
          title: "",
          collapsible: false,
          children: (
            <>
              <SettingsRow
                label={t("agent.dailyReminder.label")}
                hint={t("agent.dailyReminder.hint")}
              >
                <SettingsReadOnlyValue>{t("sections.notConnected")}</SettingsReadOnlyValue>
              </SettingsRow>
              <SettingsRow
                label={t("agent.connections.label")}
                hint={t("agent.connections.hint")}
              >
                <SettingsReadOnlyValue>{t("sections.notConnected")}</SettingsReadOnlyValue>
              </SettingsRow>
            </>
          ),
        },
      ]}
    />
  );
}

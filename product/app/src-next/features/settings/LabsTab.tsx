/** 六项实验只有说明，不从固定运行态推导用户可修改的偏好。 */
import { useI18n } from "../../shared/i18n";
import { Badge } from "../../shared/ui";
import { SettingsGapList, SettingsGroupedPage, SettingsRow } from "./SettingsSections";
import type { SettingsTabComponentProps } from "./types";

export function LabsTab({ storage }: SettingsTabComponentProps) {
  const { t } = useI18n();
  return (
    <SettingsGroupedPage
      pageId="labs"
      title={t("settings.tab.labs.title")}
      description={t("settings.tab.labs.description")}
      storage={storage}
      sections={[
        {
          title: "",
          collapsible: false,
          children: (
            <SettingsGapList
              items={[
                { title: t("labs.restore.label"), detail: t("labs.restore.hint") },
                { title: t("labs.errors.label"), detail: t("labs.errors.hint") },
                { title: t("labs.dependencies.label"), detail: t("labs.dependencies.hint") },
              ]}
            />
          ),
        },
        {
          title: t("labs.section.performance"),
          count: 3,
          defaultCollapsed: true,
          children: (
            <SettingsGapList
              items={[
                { title: t("labs.cpu.label"), detail: t("labs.cpu.hint") },
                { title: t("labs.memory.label"), detail: t("labs.memory.hint") },
                { title: t("labs.sessions.label"), detail: t("labs.sessions.hint") },
              ]}
            />
          ),
        },
        {
          title: t("labs.section.runtime"),
          count: 3,
          collapsible: false,
          children: (
            <>
              <SettingsRow label={t("labs.compression.label")} hint={t("labs.compression.hint")}>
                <Badge variant="success">{t("sections.connected")}</Badge>
              </SettingsRow>
              <SettingsRow label={t("security.gates.label")} hint={t("labs.gates.hint")}>
                <Badge variant="success">{t("labs.alwaysOn")}</Badge>
              </SettingsRow>
              <SettingsRow label={t("labs.workflow.label")} hint={t("labs.workflow.hint")}>
                <Badge variant="success">{t("sections.connected")}</Badge>
              </SettingsRow>
            </>
          ),
        },
      ]}
    />
  );
}

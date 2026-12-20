import { useEffect, useState } from "react";
import { ipc, isTauriRuntime } from "../../core/ipc";
import { useI18n } from "../../shared/i18n";
import { Badge, Button } from "../../shared/ui";
import {
  SettingsGapList,
  SettingsGroupedPage,
  SettingsInlineNotice,
  SettingsReadOnlyValue,
  SettingsRow,
} from "./SettingsSections";
import type { SettingsTabComponentProps } from "./types";

interface OfficeAddinAppStatus {
  readonly app: string;
  readonly name: string;
  readonly found: boolean;
  readonly installed: boolean;
  readonly current: boolean;
}

interface OfficeAddinStatus {
  readonly supported: boolean;
  readonly platform: string;
  readonly apps: readonly OfficeAddinAppStatus[];
}

export function OfficeTab({ storage }: SettingsTabComponentProps) {
  const { t } = useI18n();
  const [status, setStatus] = useState<OfficeAddinStatus | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const canRead = isTauriRuntime();

  const refresh = async () => {
    if (!canRead) {
      setStatus(null);
      setError(null);
      return;
    }
    setLoading(true);
    setError(null);
    try {
      setStatus(
        (await ipc.platformB1.officeAddinStatus()) as unknown as OfficeAddinStatus,
      );
    } catch (reason) {
      setStatus(null);
      setError(reason instanceof Error ? reason.message : String(reason));
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    void refresh();
    // 仅挂载时读取一次真实宿主状态。
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // 无报告时只保留可检索的产品名；不能用 false 代替未读取的安装状态。
  const apps = status?.apps ?? ["word", "excel", "powerpoint"].map(app => ({
    app, name: t(`office.${app}.label`),
  }));
  const refreshLabel = t(loading ? "office.loading" : canRead ? "office.refresh" : "office.desktopOnly");
  return (
    <SettingsGroupedPage
      pageId="office"
      title={t("settings.tab.office.title")}
      description={t("settings.tab.office.description")}
      storage={storage}
      status={
        <Button
          variant="secondary"
          size="sm"
          className="@max-sm/ol-settings:w-[100cqw]"
          disabled={!canRead || loading}
          aria-busy={loading}
          title={canRead ? t("office.refresh") : t("office.web.title")}
          onClick={() => void refresh()}
        >
          {refreshLabel}
        </Button>
      }
      sections={[
        {
          title: t("office.section.documents"),
          count: 2,
          collapsible: false,
          children: (
            <>
              <SettingsRow label={t("office.preview.label")} hint={t("office.preview.hint")}>
                <Badge variant="success">{t("sections.connected")}</Badge>
              </SettingsRow>
              <SettingsRow label={t("office.spreadsheet.label")} hint={t("office.spreadsheet.hint")}>
                <Badge variant="success">{t("sections.connected")}</Badge>
              </SettingsRow>
            </>
          ),
        },
        {
          title: t("office.section.addins"),
          count: apps.length,
          collapsible: false,
          children: (
            <>
              {!canRead ? (
                <SettingsInlineNotice title={t("office.web.title")} icon="files">
                  {t("office.web.detail")}
                </SettingsInlineNotice>
              ) : null}
              {error !== null ? (
                <div role="alert" className="[overflow-wrap:anywhere]">
                  <SettingsInlineNotice title={t("office.error.title")} tone="warning" icon="files">
                    {error}
                  </SettingsInlineNotice>
                </div>
              ) : null}
              {status && !status.supported ? (
                <SettingsInlineNotice title={t("office.unsupported.title")} icon="files">
                  {t("office.unsupported.detail", { platform: status.platform })}
                </SettingsInlineNotice>
              ) : null}
              {apps.map(item => {
                const installed = "installed" in item
                  ? t(item.installed ? "office.app.installed" : "office.app.notInstalled")
                  : t("office.app.unknown");
                const hint = "found" in item
                  ? t("office.app.report", {
                      found: t(item.found ? "office.app.found" : "office.app.notFound"),
                      installed,
                    })
                  : t(loading ? "office.loading" : "office.app.noReport");
                return (
                  <SettingsRow key={item.app} label={item.name} hint={hint}>
                    <SettingsReadOnlyValue>{installed}</SettingsReadOnlyValue>
                  </SettingsRow>
                );
              })}
            </>
          ),
        },
        {
          title: t("office.section.gaps"),
          count: 3,
          collapsible: false,
          children: (
            <SettingsGapList
              items={[
                { title: t("office.install.label"), detail: t("office.install.hint") },
                { title: t("office.connection.label"), detail: t("office.connection.hint") },
                { title: t("office.store.label"), detail: t("office.store.hint") },
              ]}
            />
          ),
        },
      ]}
    />
  );
}

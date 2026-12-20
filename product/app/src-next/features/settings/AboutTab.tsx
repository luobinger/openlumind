/**
 * 关于 OpenLumind 页签：
 * - 品牌名固定为 OpenLumind，版本号只从 appMetadata.version 动态读取；
 * - 更新检查保持真实 updaterPort 状态机；
 * - 不把不可用的文档/清理按钮画成可点击控件。
 */

import { Badge, Button } from "../../shared/ui";
import { useI18n, type MessageKey } from "../../shared/i18n";
import {
  SettingsGapList,
  SettingsGroupedPage,
  SettingsReadOnlyValue,
  SettingsRow,
} from "./SettingsSections";
import type { SettingsTabComponentProps, UpdaterSettingsViewState } from "./types";

function resolveUpdaterBadge(status: UpdaterSettingsViewState["status"]): {
  readonly key: MessageKey;
  readonly variant: "default" | "accent" | "success" | "warning" | "danger";
} {
  switch (status) {
    case "checking":
      return { key: "about.updates.badge.checking", variant: "default" };
    case "available":
      return { key: "about.updates.badge.available", variant: "accent" };
    case "up-to-date":
      return { key: "about.updates.badge.upToDate", variant: "success" };
    case "downloading":
      return { key: "about.updates.badge.downloading", variant: "accent" };
    case "ready":
      return { key: "about.updates.badge.ready", variant: "success" };
    case "error":
      return { key: "about.updates.badge.error", variant: "danger" };
    case "disabled":
      return { key: "about.updates.badge.disabled", variant: "warning" };
    case "idle":
    default:
      return { key: "about.updates.badge.idle", variant: "default" };
  }
}

export function AboutTab({
  appMetadata,
  updaterPort,
  storage,
}: SettingsTabComponentProps) {
  const { t } = useI18n();
  const brandName = appMetadata?.brandName || "OpenLumind";
  const version = appMetadata?.version || "—";
  const track = appMetadata?.track || "next";
  const developer = appMetadata?.developer || "luobinger";
  const platform = appMetadata?.platform || "macOS · Tauri + React 19";
  const updaterState = updaterPort?.state;
  const updaterBadge = updaterState ? resolveUpdaterBadge(updaterState.status) : null;

  return (
    <SettingsGroupedPage
      pageId="about"
      title={t("about.title")}
      description={t("about.description")}
      storage={storage}
      beforeSections={
        <section
          className="about-hero"
          aria-label={t("about.heroAria", { brand: brandName })}
        >
          <div className="about-hero__mark" aria-hidden="true" />
          <div className="min-w-0">
            <div className="about-hero__name">
              <span>{brandName}</span>
            </div>
            <p>{t("about.heroTitle", { version, track })}</p>
          </div>
        </section>
      }
      sections={[
        {
          title: t("about.section.version"),
          count: 3,
          collapsible: false,
          children: (
            <>
              <SettingsRow label={t("about.version.label")} hint={t("about.version.hint")}>
                <SettingsReadOnlyValue>{version}</SettingsReadOnlyValue>
              </SettingsRow>
              <SettingsRow
                label={t("about.updates.label")}
                hint={
                  updaterState
                    ? updaterState.error ??
                      updaterState.message ??
                      t("about.updates.defaultHint")
                    : t("about.updates.noPortHint")
                }
              >
                {updaterPort && updaterState && updaterBadge ? (
                  <div className="flex items-center gap-2">
                    <Badge variant={updaterBadge.variant}>{t(updaterBadge.key)}</Badge>
                    {updaterState.status === "available" &&
                    updaterPort.onDownloadAndInstall ? (
                      <Button
                        variant="primary"
                        size="sm"
                        onClick={() => void updaterPort.onDownloadAndInstall?.()}
                      >
                        {t("about.updates.button.downloadAndInstall")}
                      </Button>
                    ) : updaterState.status === "ready" && updaterPort.onRelaunch ? (
                      <Button
                        variant="primary"
                        size="sm"
                        onClick={() => void updaterPort.onRelaunch?.()}
                      >
                        {t("about.updates.button.relaunch")}
                      </Button>
                    ) : (
                      <Button
                        variant="secondary"
                        size="sm"
                        disabled={
                          updaterState.status === "checking" ||
                          updaterState.status === "downloading"
                        }
                        onClick={() => void updaterPort.onCheckUpdates()}
                      >
                        {updaterState.status === "checking"
                          ? t("about.updates.button.checking")
                          : t("about.updates.button.check")}
                      </Button>
                    )}
                  </div>
                ) : (
                  <SettingsReadOnlyValue>{t("sections.notConnected")}</SettingsReadOnlyValue>
                )}
              </SettingsRow>
              <SettingsRow label={t("about.docs.label")} hint={t("about.docs.hint")}>
                <SettingsReadOnlyValue>{t("about.docs.value")}</SettingsReadOnlyValue>
              </SettingsRow>
            </>
          ),
        },
        {
          title: t("about.section.architecture"),
          count: 3,
          collapsible: false,
          children: (
            <>
              <SettingsRow label={t("about.track.label")} hint={t("about.track.hint")}>
                <SettingsReadOnlyValue>
                  {t("about.track.value", { track })}
                </SettingsReadOnlyValue>
              </SettingsRow>
              <SettingsRow label={t("about.developer.label")} hint={t("about.developer.hint")}>
                <SettingsReadOnlyValue>{developer}</SettingsReadOnlyValue>
              </SettingsRow>
              <SettingsRow label={t("about.platform.label")} hint={t("about.platform.hint")}>
                <SettingsReadOnlyValue>{platform}</SettingsReadOnlyValue>
              </SettingsRow>
            </>
          ),
        },
        {
          title: t("about.section.gaps"),
          count: 2,
          collapsible: false,
          children: (
            <SettingsGapList
              items={[
                {
                  title: t("about.gaps.onlineDocs.title"),
                  detail: t("about.gaps.onlineDocs.detail"),
                },
                {
                  title: t("about.gaps.legacyCleanup.title"),
                  detail: t("about.gaps.legacyCleanup.detail"),
                },
              ]}
            />
          ),
        },
      ]}
    />
  );
}

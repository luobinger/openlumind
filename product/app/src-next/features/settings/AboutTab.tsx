/**
 * 关于 OpenLumind 页签：
 * - 品牌名固定为 OpenLumind，版本号只从 appMetadata.version 动态读取；
 * - 更新检查保持真实 updaterPort 状态机；
 * - 不把不可用的文档/清理按钮画成可点击控件。
 */

import { Badge, Button } from "../../shared/ui";
import {
  SettingsGapList,
  SettingsGroupedPage,
  SettingsReadOnlyValue,
  SettingsRow,
} from "./SettingsSections";
import type { SettingsTabComponentProps, UpdaterSettingsViewState } from "./types";

function resolveUpdaterBadge(status: UpdaterSettingsViewState["status"]): {
  readonly label: string;
  readonly variant: "default" | "accent" | "success" | "warning" | "danger";
} {
  switch (status) {
    case "checking":
      return { label: "检查中…", variant: "default" };
    case "available":
      return { label: "发现新版本", variant: "accent" };
    case "up-to-date":
      return { label: "已是最新版本", variant: "success" };
    case "downloading":
      return { label: "正在下载", variant: "accent" };
    case "ready":
      return { label: "重启后生效", variant: "success" };
    case "error":
      return { label: "检查失败", variant: "danger" };
    case "disabled":
      return { label: "已禁用", variant: "warning" };
    case "idle":
    default:
      return { label: "尚未检查", variant: "default" };
  }
}

export function AboutTab({
  appMetadata,
  updaterPort,
  storage,
}: SettingsTabComponentProps) {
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
      title="关于"
      description="版本、检查更新、文档与运行架构。"
      storage={storage}
      beforeSections={
        <section className="about-hero" aria-label={`${brandName} 版本`}>
          <div className="about-hero__mark" aria-hidden="true" />
          <div className="min-w-0">
            <div className="about-hero__name">
              <span>{brandName}</span>
            </div>
            <p>版本 v{version} · {track} · AI 原生代码编辑器与本地开发工作台</p>
          </div>
        </section>
      }
      sections={[
        {
          title: "版本与更新",
          count: 3,
          collapsible: false,
          children: (
            <>
              <SettingsRow label="应用版本" hint="从构建元数据动态读取，禁止在设置页硬编码版本号。">
                <SettingsReadOnlyValue>{version}</SettingsReadOnlyValue>
              </SettingsRow>
              <SettingsRow
                label="检查更新"
                hint={
                  updaterState
                    ? updaterState.error ??
                      updaterState.message ??
                      "点击检查更新查看真实更新服务状态。"
                    : "当前未注入 updaterPort，不能伪造检查结果。"
                }
              >
                {updaterPort && updaterState && updaterBadge ? (
                  <div className="flex items-center gap-2">
                    <Badge variant={updaterBadge.variant}>{updaterBadge.label}</Badge>
                    {updaterState.status === "available" &&
                    updaterPort.onDownloadAndInstall ? (
                      <Button
                        variant="primary"
                        size="sm"
                        onClick={() => void updaterPort.onDownloadAndInstall?.()}
                      >
                        下载并安装
                      </Button>
                    ) : updaterState.status === "ready" && updaterPort.onRelaunch ? (
                      <Button
                        variant="primary"
                        size="sm"
                        onClick={() => void updaterPort.onRelaunch?.()}
                      >
                        立即重启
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
                        {updaterState.status === "checking" ? "检查中…" : "检查"}
                      </Button>
                    )}
                  </div>
                ) : (
                  <SettingsReadOnlyValue>未接入</SettingsReadOnlyValue>
                )}
              </SettingsRow>
              <SettingsRow
                label="文档"
                hint="原版在线文档入口需引入外链打开端口；当前只展示缺口，不放置不可用的“打开”按钮。"
              >
                <SettingsReadOnlyValue>待接入</SettingsReadOnlyValue>
              </SettingsRow>
            </>
          ),
        },
        {
          title: "运行架构",
          count: 3,
          collapsible: false,
          children: (
            <>
              <SettingsRow label="前端运行轨道" hint="源码构建与架构边界门禁。">
                <SettingsReadOnlyValue>{track}（纯源码构建）</SettingsReadOnlyValue>
              </SettingsRow>
              <SettingsRow label="开发与维护" hint="当前构建元数据。">
                <SettingsReadOnlyValue>{developer}</SettingsReadOnlyValue>
              </SettingsRow>
              <SettingsRow label="运行宿主" hint="宿主平台与 UI 技术栈。">
                <SettingsReadOnlyValue>{platform}</SettingsReadOnlyValue>
              </SettingsRow>
            </>
          ),
        },
        {
          title: "尚未接入",
          count: 2,
          collapsible: false,
          children: (
            <SettingsGapList
              items={[
                {
                  title: "在线文档入口",
                  detail: "缺少经安全校验的本地文档/网站打开端口。",
                },
                {
                  title: "清理旧版残留",
                  detail: "清理操作涉及删除用户本机文件，须由独立维护流程与明确授权处理。",
                },
              ]}
            />
          ),
        },
      ]}
    />
  );
}

/**
 * 关于 OpenLumind 页签：
 * 品牌名固定为 OpenLumind，版本号严格从 props.appMetadata.version 动态读取（禁止硬编码版本号）。
 */

import { Badge, Button } from "../../shared/ui";
import { SolarIcon } from "../../shared/icons";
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

export function AboutTab({ appMetadata, updaterPort }: SettingsTabComponentProps) {
  const brandName = appMetadata?.brandName || "OpenLumind";
  const version = appMetadata?.version || "—";
  const track = appMetadata?.track || "next";
  const developer = appMetadata?.developer || "luobinger";
  const platform = appMetadata?.platform || "macOS · Tauri + React 19";
  const updaterState = updaterPort?.state;
  const updaterBadge = updaterState ? resolveUpdaterBadge(updaterState.status) : null;

  return (
    <div className="mx-auto flex w-full max-w-[880px] flex-col gap-5">
      <header className="tool-head border-b border-[var(--border-subtle)] pb-3.5">
        <h2 className="text-[22px] font-semibold leading-tight tracking-[-0.015em] text-[var(--ol-ink)]">
          关于 {brandName}
        </h2>
        <p className="mt-1 text-[13px] text-[var(--text-muted)]">
          本地优先的工业级 AI 工作台与双模式研发环境。
        </p>
      </header>

      <section className="rounded-[14px] border border-[var(--border-subtle)] bg-[var(--surface-card)] p-6">
        <div className="flex flex-wrap items-center justify-between gap-4">
          <div className="flex items-center gap-3.5">
            <div className="flex h-12 w-12 items-center justify-center rounded-[12px] border border-[var(--border-subtle)] bg-[var(--surface-paper)] text-[var(--accent-solid)]">
              <SolarIcon name="info" size={24} />
            </div>
            <div>
              <div className="flex items-center gap-2">
                <span className="text-lg font-semibold text-[var(--ol-ink)]">
                  {brandName}
                </span>
                <Badge variant="accent">v{version}</Badge>
                <Badge variant="default">轨道: {track}</Badge>
              </div>
              <p className="mt-1 text-xs text-[var(--text-muted)]">
                纯源码微内核架构 · 零补丁注入 · 四层文档与架构边界受自动化门禁守护
              </p>
            </div>
          </div>
        </div>

        <dl className="mt-6 grid grid-cols-1 gap-3 border-t border-[var(--border-subtle)] pt-5 sm:grid-cols-2">
          <div className="rounded-[10px] border border-[var(--border-subtle)] bg-[var(--surface-paper)] px-4 py-3">
            <dt className="text-xs text-[var(--text-muted)]">应用版本</dt>
            <dd className="mt-1 text-sm font-semibold tabular-nums text-[var(--ol-ink)]">
              {version}
            </dd>
          </div>
          <div className="rounded-[10px] border border-[var(--border-subtle)] bg-[var(--surface-paper)] px-4 py-3">
            <dt className="text-xs text-[var(--text-muted)]">前端运行轨道</dt>
            <dd className="mt-1 text-sm font-semibold text-[var(--ol-ink)]">
              {track}（纯源码构建）
            </dd>
          </div>
          <div className="rounded-[10px] border border-[var(--border-subtle)] bg-[var(--surface-paper)] px-4 py-3">
            <dt className="text-xs text-[var(--text-muted)]">开发与维护</dt>
            <dd className="mt-1 text-sm font-medium text-[var(--ol-ink)]">
              {developer}
            </dd>
          </div>
          <div className="rounded-[10px] border border-[var(--border-subtle)] bg-[var(--surface-paper)] px-4 py-3">
            <dt className="text-xs text-[var(--text-muted)]">运行宿主</dt>
            <dd className="mt-1 text-sm font-medium text-[var(--ol-ink)]">
              {platform}
            </dd>
          </div>
        </dl>
      </section>

      {updaterPort && updaterState && updaterBadge ? (
        <section
          aria-label="软件更新"
          className="rounded-[14px] border border-[var(--border-subtle)] bg-[var(--surface-card)] p-5"
        >
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="flex flex-col gap-1">
              <div className="flex flex-wrap items-center gap-2">
                <h3 className="text-[14px] font-semibold text-[var(--ol-ink)]">
                  软件更新
                </h3>
                <Badge variant={updaterBadge.variant}>{updaterBadge.label}</Badge>
                {updaterState.availableVersion ? (
                  <Badge variant="accent">新版本 {updaterState.availableVersion}</Badge>
                ) : null}
              </div>
              <p role="status" className="text-xs text-[var(--text-muted)]">
                {updaterState.error
                  ? updaterState.error
                  : updaterState.message ??
                    "点击“检查更新”查看更新服务状态。"}
              </p>
              {updaterState.status === "downloading" &&
              typeof updaterState.progressPercent === "number" ? (
                <p className="text-[11.5px] tabular-nums text-[var(--text-muted)]">
                  下载进度：{updaterState.progressPercent}%
                </p>
              ) : null}
            </div>

            <div className="flex shrink-0 items-center gap-2">
              {updaterState.status === "available" && updaterPort.onDownloadAndInstall ? (
                <Button
                  variant="primary"
                  size="sm"
                  onClick={() => void updaterPort.onDownloadAndInstall?.()}
                >
                  下载并安装
                </Button>
              ) : null}
              {updaterState.status === "ready" && updaterPort.onRelaunch ? (
                <Button
                  variant="primary"
                  size="sm"
                  onClick={() => void updaterPort.onRelaunch?.()}
                >
                  立即重启
                </Button>
              ) : null}
              <Button
                variant="secondary"
                size="sm"
                disabled={
                  updaterState.status === "checking" || updaterState.status === "downloading"
                }
                onClick={() => void updaterPort.onCheckUpdates()}
              >
                {updaterState.status === "checking" ? "检查中…" : "检查更新"}
              </Button>
            </div>
          </div>
        </section>
      ) : null}
    </div>
  );
}

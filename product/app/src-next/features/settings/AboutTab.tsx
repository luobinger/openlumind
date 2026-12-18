/**
 * 关于 OpenLumind 页签：
 * 品牌名固定为 OpenLumind，版本号严格从 props.appMetadata.version 动态读取（禁止硬编码版本号）。
 */

import { Badge } from "../../shared/ui";
import { SolarIcon } from "../../shared/icons";
import type { SettingsTabComponentProps } from "./types";

export function AboutTab({ appMetadata }: SettingsTabComponentProps) {
  const brandName = appMetadata?.brandName || "OpenLumind";
  const version = appMetadata?.version || "—";
  const track = appMetadata?.track || "next";
  const developer = appMetadata?.developer || "luobinger";
  const platform = appMetadata?.platform || "macOS · Tauri + React 19";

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
    </div>
  );
}

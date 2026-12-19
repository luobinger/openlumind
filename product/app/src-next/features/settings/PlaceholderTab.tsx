/**
 * 历史占位面板：默认页签早已统一路由到真实 Tab 或 InjectedSettingsTab，此文件不再被
 * settings 桶导出或任何页面引用；保留文件仅为兼容历史审查记录，禁止重新导出冒充真实页面。
 */

import { Badge } from "../../shared/ui";
import type { SettingsTabComponentProps } from "./types";

interface PlaceholderCardItem {
  readonly title: string;
  readonly detail: string;
  readonly badge: string;
  readonly badgeVariant?: "default" | "accent" | "success" | "warning";
}

const PLACEHOLDER_ITEMS_BY_TAB: Readonly<Record<string, readonly PlaceholderCardItem[]>> = {
  general: [
    {
      title: "界面语言",
      detail: "当前默认采用简体中文，与系统设置、Agent 对话排版及快捷菜单保持一致。",
      badge: "简体中文",
      badgeVariant: "accent",
    },
    {
      title: "界面整体缩放",
      detail: "沿用 michael-ide.ui-zoom（0.5 ~ 2.0）持久化键，首帧同步生效避免闪烁。",
      badge: "首帧同步",
      badgeVariant: "default",
    },
    {
      title: "窗口关闭与驻留",
      detail: "macOS 下关闭主窗口保留托盘与后台网关连接，快捷键 Cmd+Q 完全退出。",
      badge: "macOS 原生",
      badgeVariant: "default",
    },
  ],
  models: [
    {
      title: "本地大脑网关",
      detail: "统一承接模型路由、SSE 流式续传与上下文预算四层闭环（实际端口以运行时地址为准）。",
      badge: "动态回环端口",
      badgeVariant: "accent",
    },
    {
      title: "0600 凭据库",
      detail: "API Key 与 Provider 密钥仅存放在用户目录 0600 权限凭据库，绝不写入前端存储。",
      badge: "0600 隔离",
      badgeVariant: "success",
    },
  ],
  security: [
    {
      title: "五项前端安全门禁",
      detail: "统一由 core/security 与 verify-arch-boundaries 守护：禁止跨 feature 导入、禁止直连 Tauri、禁止未校验外链与 SSRF。",
      badge: "已启用",
      badgeVariant: "success",
    },
    {
      title: "SSRF 与外链守卫",
      detail: "工作区网页浏览与外部工具调用均经由网关与 IPC 白名单校验，阻断内网探测。",
      badge: "SSRF 守卫",
      badgeVariant: "accent",
    },
  ],
  extensions: [
    {
      title: "MCP 工具连接器",
      detail: "支持本地与远程 MCP Server 注册、工具发现与会话级权限审批（Phase 3 接入面板）。",
      badge: "微内核扩展点",
      badgeVariant: "accent",
    },
    {
      title: "REA 与工作流插件",
      detail: "基于 ContributionRegistry 的热插拔架构，支持按需加载与 Disposable 热卸载。",
      badge: "可拔插",
      badgeVariant: "default",
    },
  ],
};

function PlaceholderTab({ tab }: SettingsTabComponentProps) {
  const items = PLACEHOLDER_ITEMS_BY_TAB[tab.id] ?? [
    {
      title: tab.title,
      detail: "该设置模块已通过微内核 ContributionRegistry 注册，后续阶段将接入完整交互。",
      badge: "已就绪",
      badgeVariant: "default" as const,
    },
  ];

  return (
    <div className="mx-auto flex w-full max-w-[880px] flex-col gap-5">
      <header className="tool-head border-b border-[var(--border-subtle)] pb-3.5">
        <h2 className="text-[22px] font-semibold leading-tight tracking-[-0.015em] text-[var(--ol-ink)]">
          {tab.title}
        </h2>
        <p className="mt-1 text-[13px] text-[var(--text-muted)]">
          分组：{tab.group} · 由微内核设置注册表动态装配。
        </p>
      </header>

      <div className="flex flex-col gap-3">
        {items.map((item) => (
          <section
            key={item.title}
            className="flex flex-wrap items-start justify-between gap-3 rounded-[14px] border border-[var(--border-subtle)] bg-[var(--surface-card)] px-5 py-4"
          >
            <div className="min-w-0 flex-1">
              <h3 className="text-sm font-semibold text-[var(--ol-ink)]">{item.title}</h3>
              <p className="mt-1 text-[13px] leading-relaxed text-[var(--text-muted)]">
                {item.detail}
              </p>
            </div>
            <Badge variant={item.badgeVariant ?? "default"}>{item.badge}</Badge>
          </section>
        ))}
      </div>
    </div>
  );
}

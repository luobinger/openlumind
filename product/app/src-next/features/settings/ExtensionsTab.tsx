/**
 * 扩展（MCP、Skills 与扩展插件市场）页签容器：
 * - 通过可选 `mcpSlot` / `skillsSlot` / `extensionsSlot` props 接收外部装配的真实视图，
 *   彻底避免 `features/settings` 跨 feature 导入其他 `features/*`。
 * - 未注入槽位时仅显示诚实空态说明，绝不展示假列表。
 */

import type { ReactNode } from "react";
import type { SettingsTabComponentProps } from "./types";

export interface ExtensionsTabProps extends SettingsTabComponentProps {
  readonly mcpSlot?: ReactNode;
  readonly skillsSlot?: ReactNode;
  readonly extensionsSlot?: ReactNode;
  readonly defaultSection?: "mcp" | "skills" | "extensions";
}

export function ExtensionsTab({
  tab,
  mcpSlot,
  skillsSlot,
  extensionsSlot,
  defaultSection,
}: ExtensionsTabProps) {
  // 原版把插件、MCP、技能拆成三个独立页；旧 `extensions` ID 现在对应「插件」页。
  const section: "mcp" | "skills" | "extensions" =
    defaultSection ??
    (tab.id === "skills"
      ? "skills"
      : tab.id === "extensions" || tab.id === "plugins"
        ? "extensions"
        : "mcp");

  const renderMissingSlot = (label: string) => (
    <section className="mx-auto max-w-[880px] rounded-[12px] border border-dashed border-[var(--ol-line)] bg-[var(--ol-card)] px-6 py-12 text-center">
      <h3 className="text-[14px] font-semibold text-[var(--ol-ink)]">
        {label} 尚未挂载
      </h3>
      <p className="mt-1.5 text-[12.5px] text-[var(--ol-muted)]">
        当前设置页尚未注入 {label} 视图槽位。请通过宿主装配层传入真实 store 与视图组件。
      </p>
    </section>
  );

  return (
    <>
      {section === "mcp"
        ? (mcpSlot ?? renderMissingSlot("MCP 服务管理"))
        : section === "skills"
          ? (skillsSlot ?? renderMissingSlot("Skills 技能中心"))
          : (extensionsSlot ?? renderMissingSlot("扩展插件市场"))}
    </>
  );
}

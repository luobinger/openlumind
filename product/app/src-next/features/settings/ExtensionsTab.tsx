/**
 * 扩展（MCP、Skills 与扩展插件市场）页签容器：
 * - 通过可选 `mcpSlot` / `skillsSlot` / `extensionsSlot` props 接收外部装配的真实视图，
 *   彻底避免 `features/settings` 跨 feature 导入其他 `features/*`。
 * - 未注入槽位时仅显示诚实空态说明，绝不展示假列表。
 */

import { useState, type ReactNode } from "react";
import { cn } from "../../shared/ui";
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
  const initialSection: "mcp" | "skills" | "extensions" =
    defaultSection ?? (tab.id === "skills" ? "skills" : "mcp");
  const [section, setSection] = useState<"mcp" | "skills" | "extensions">(initialSection);

  const showSwitcher = tab.id === "extensions";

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
    <div className="mx-auto flex w-full max-w-[880px] flex-col gap-4 pb-8">
      {showSwitcher ? (
        <div
          role="tablist"
          aria-label="扩展子模块切换"
          className="inline-flex w-fit items-center gap-1 rounded-[10px] border border-[var(--ol-line)] bg-[var(--ol-paper)] p-1"
        >
          {(
            [
              { id: "mcp", label: "MCP 服务" },
              { id: "skills", label: "Skills 技能" },
              { id: "extensions", label: "扩展插件" },
            ] as const
          ).map((item) => {
            const active = section === item.id;
            return (
              <button
                key={item.id}
                type="button"
                role="tab"
                aria-selected={active}
                onClick={() => setSection(item.id)}
                className={cn(
                  "cursor-pointer rounded-[7px] px-3.5 py-1.5 text-[13px] font-medium transition-colors",
                  active
                    ? "bg-[var(--ol-selected)] text-[var(--ol-ink)]"
                    : "text-[var(--ol-muted)] hover:text-[var(--ol-ink)]",
                )}
              >
                {item.label}
              </button>
            );
          })}
        </div>
      ) : null}

      {section === "mcp"
        ? (mcpSlot ?? renderMissingSlot("MCP 服务管理"))
        : section === "skills"
          ? (skillsSlot ?? renderMissingSlot("Skills 技能中心"))
          : (extensionsSlot ?? renderMissingSlot("扩展插件市场"))}
    </div>
  );
}

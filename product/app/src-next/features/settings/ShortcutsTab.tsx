/**
 * 快捷键速查页签：
 * - 完整列出文件、对话、搜索、视图与系统级快捷键；
 * - 全 --ol-* 语义变量，零硬编码十六进制色值。
 */

import type { SettingsTabComponentProps } from "./types";

interface ShortcutItem {
  readonly keys: string;
  readonly label: string;
  readonly description: string;
}

interface ShortcutGroup {
  readonly title: string;
  readonly items: readonly ShortcutItem[];
}

const SHORTCUT_GROUPS: readonly ShortcutGroup[] = Object.freeze([
  {
    title: "文件与对话",
    items: [
      { keys: "⌘O", label: "打开文件夹", description: "选择并登记新的工作区根目录" },
      { keys: "⌘N", label: "新建对话", description: "创建新的 Agent 会话" },
      { keys: "⌘S", label: "保存当前文件", description: "触发编辑器 CAS 安全写盘" },
      { keys: "⌘W", label: "关闭当前标签", description: "关闭当前聚焦的编辑器或视图标签" },
    ],
  },
  {
    title: "搜索与导航",
    items: [
      { keys: "⇧⌘P", label: "命令面板", description: "检索并执行工作区命令" },
      { keys: "⌘P", label: "文件快搜", description: "在当前工作区内模糊跳转文件" },
      { keys: "⌘⇧F", label: "全局搜索", description: "在工作区全部文本中检索关键字" },
    ],
  },
  {
    title: "面板与视图",
    items: [
      { keys: "⌘L", label: "切换 AI 助手", description: "IDE 下显示或隐藏助手，智能模式下切换会话侧栏" },
      { keys: "⌃⇧G", label: "打开 Git", description: "查看当前工作区版本控制" },
      { keys: "⌘B", label: "切换侧栏", description: "展开或收起左侧导航栏" },
      { keys: "⌘J", label: "切换终端", description: "展开或收起底部集成终端" },
    ],
  },
  {
    title: "系统与通用",
    items: [
      { keys: "⌘,", label: "打开设置", description: "打开全窗口设置页" },
      { keys: "Esc", label: "关闭浮层 / 返回", description: "关闭菜单、弹窗或退出全窗口设置页" },
    ],
  },
]);

export function ShortcutsTab(_props: SettingsTabComponentProps) {
  return (
    <div className="mx-auto flex w-full max-w-[880px] flex-col gap-5 pb-8">
      <header className="border-b border-[var(--ol-line)] pb-3.5">
        <h2 className="text-[22px] font-semibold leading-tight tracking-[-0.015em] text-[var(--ol-ink)]">
          快捷键
        </h2>
        <p className="mt-1 text-[13px] text-[var(--ol-muted)]">
          macOS 下使用 ⌘ 键，Windows / Linux 下对应 Ctrl 键；输入框内自动屏蔽普通单键快捷。
        </p>
      </header>

      <div className="flex flex-col gap-4">
        {SHORTCUT_GROUPS.map((group) => (
          <section
            key={group.title}
            className="rounded-[12px] border border-[var(--ol-line)] bg-[var(--ol-card)] p-5"
          >
            <h3 className="mb-3 text-[14px] font-semibold text-[var(--ol-ink)]">
              {group.title}
            </h3>
            <ul className="flex flex-col divide-y divide-[var(--ol-line)]">
              {group.items.map((item) => (
                <li
                  key={item.keys}
                  className="flex flex-wrap items-center justify-between gap-3 py-2.5 first:pt-0 last:pb-0"
                >
                  <div className="min-w-0">
                    <div className="text-[13.5px] font-medium text-[var(--ol-ink)]">
                      {item.label}
                    </div>
                    <div className="text-xs text-[var(--ol-muted)]">{item.description}</div>
                  </div>
                  <kbd className="inline-flex min-w-[48px] items-center justify-center rounded-[7px] border border-[var(--ol-line)] bg-[var(--ol-paper)] px-2.5 py-1 font-mono text-[12px] font-medium text-[var(--ol-ink)]">
                    {item.keys}
                  </kbd>
                </li>
              ))}
            </ul>
          </section>
        ))}
      </div>
    </div>
  );
}

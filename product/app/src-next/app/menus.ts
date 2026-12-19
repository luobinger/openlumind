/**
 * 顶栏下拉菜单契约（纯 TS，脱离 React）。
 * 依赖边界：零外部依赖，可直接被 `WindowFrame.tsx`、`shortcuts.ts` 与 Node 单测共享。
 */

export type MenuId = "file" | "edit" | "view" | "tools" | "help";

export type MenuActionId =
  | "edit.undo" | "edit.redo" | "edit.selectAll"
  | "view.commands" | "view.assistant" | "view.focusChat" | "view.editor"
  | "file.openFolder"
  | "file.newChat"
  | "file.save"
  | "file.closeTab"
  | "file.settings"
  | "view.toggleMode"
  | "view.toggleSidebar"
  | "view.toggleRightPanel"
  | "view.toggleTerminal"
  | "view.quickOpen"
  | "view.globalSearch"
  | "view.toggleTheme"
  | "tools.refreshModels"
  | "tools.openGit"
  | "tools.openWorkflow"
  | "tools.openExtensions"
  | "tools.openRea"
  | "tools.openDatabase"
  | "tools.openSsh"
  | "tools.openProxy"
  | "help.shortcuts"
  | "help.about"
  | "help.checkUpdates";

export interface WorkspaceMenuItem {
  readonly id: MenuActionId;
  readonly label: string;
  readonly shortcut?: string;
  readonly dividerBefore?: boolean;
  readonly hint?: string;
}

export interface WorkspaceMenuDefinition {
  readonly id: MenuId;
  readonly label: string;
  readonly items: readonly WorkspaceMenuItem[];
}

export const WORKSPACE_MENUS: readonly WorkspaceMenuDefinition[] = Object.freeze([
  {
    id: "file",
    label: "文件",
    items: [
      { id: "file.openFolder", label: "打开文件夹...", shortcut: "⌘O" },
      { id: "file.newChat", label: "新建对话", shortcut: "⌘N" },
      { id: "file.save", label: "保存", shortcut: "⌘S", dividerBefore: true },
      { id: "file.closeTab", label: "关闭标签", shortcut: "⌘W" },
      { id: "file.settings", label: "设置...", shortcut: "⌘,", dividerBefore: true },
    ],
  },
  {
    id: "edit",
    label: "编辑",
    items: [
      { id: "edit.undo", label: "撤销", shortcut: "⌘Z" },
      { id: "edit.redo", label: "重做", shortcut: "⇧⌘Z" },
      { id: "edit.selectAll", label: "全选", shortcut: "⌘A", dividerBefore: true },
    ],
  },
  {
    id: "view",
    label: "视图",
    items: [
      { id: "view.commands", label: "命令面板…", shortcut: "⇧⌘P" },
      { id: "view.assistant", label: "切换 AI 助手", shortcut: "⌘L" },
      { id: "view.focusChat", label: "询问助手" },
      { id: "view.editor", label: "返回编辑器" },
      { id: "view.toggleMode", label: "界面模式设置…" },
      { id: "view.toggleSidebar", label: "切换侧栏", shortcut: "⌘B", dividerBefore: true },
      { id: "view.toggleRightPanel", label: "切换浏览器预览" },
      { id: "view.toggleTerminal", label: "切换终端", shortcut: "⌘J" },
      { id: "view.quickOpen", label: "文件快搜", shortcut: "⌘P", dividerBefore: true },
      { id: "view.globalSearch", label: "全局搜索", shortcut: "⌘⇧F" },
      { id: "view.toggleTheme", label: "切换深浅主题", dividerBefore: true },
    ],
  },
  {
    id: "tools",
    label: "工具",
    items: [
      { id: "tools.refreshModels", label: "刷新模型列表" },
      { id: "tools.openGit", label: "打开 Git", dividerBefore: true },
      { id: "tools.openWorkflow", label: "打开 Workflow" },
      { id: "tools.openExtensions", label: "MCP 与技能" },
      { id: "tools.openRea", label: "打开 REA" },
      { id: "tools.openDatabase", label: "打开数据库工具", dividerBefore: true },
      { id: "tools.openSsh", label: "SSH 远程" },
      { id: "tools.openProxy", label: "代理抓包" },
    ],
  },
  {
    id: "help",
    label: "帮助",
    items: [
      { id: "help.shortcuts", label: "快捷键速查" },
      { id: "help.about", label: "关于 OpenLumind", dividerBefore: true },
      {
        id: "help.checkUpdates",
        label: "检查更新",
        hint: "桌面端发布通道接入后启用自动更新",
      },
    ],
  },
]);

export function getAllMenuItems(): WorkspaceMenuItem[] {
  return WORKSPACE_MENUS.flatMap((menu) => menu.items);
}

export function findMenuItem(actionId: MenuActionId): WorkspaceMenuItem | undefined {
  for (const menu of WORKSPACE_MENUS) {
    const found = menu.items.find((item) => item.id === actionId);
    if (found) {
      return found;
    }
  }
  return undefined;
}

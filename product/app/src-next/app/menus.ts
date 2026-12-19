/**
 * 顶栏下拉菜单契约（纯 TS，脱离 React）。
 * 依赖边界：仅依赖 shared/i18n 词条翻译，可直接被 `WindowFrame.tsx`、`shortcuts.ts` 与 Node 单测共享。
 */
import { translateFor, type UiLocale } from "../shared/i18n";

export type MenuId = "file" | "edit" | "view" | "tools" | "help";
export type MenuMode = "desktop" | "ide";
export type ThemeMode = "system" | "light" | "dark";

export type MenuIconName =
  | "folder"
  | "folder-open"
  | "new-file"
  | "history"
  | "remote"
  | "chat-add"
  | "chat"
  | "files"
  | "check-circle"
  | "refresh"
  | "search"
  | "sidebar-left"
  | "sidebar-right"
  | "sidebar-right-on"
  | "monitor"
  | "terminal"
  | "command"
  | "code"
  | "appearance"
  | "play"
  | "lu-database"
  | "gear"
  | "plugin"
  | "git"
  | "route"
  | "bug"
  | "beaker"
  | "info"
  | "bookmark"
  | "rename";

export type MenuActionId =
  | "edit.undo"
  | "edit.redo"
  | "edit.selectAll"
  | "edit.find"
  | "edit.replace"
  | "view.files"
  | "view.commands"
  | "view.assistant"
  | "view.focusChat"
  | "view.editor"
  | "file.openFolder"
  | "file.newFile"
  | "file.recent"
  | "file.connectRemote"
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
  | "tools.runActiveFile"
  | "tools.refreshModels"
  | "tools.openGit"
  | "tools.openWorkflow"
  | "tools.openExtensions"
  | "tools.openRea"
  | "tools.openDatabase"
  | "tools.openSsh"
  | "tools.openProxy"
  | "help.shortcuts"
  | "help.diagnostics"
  | "help.about"
  | "help.checkUpdates";

export interface WorkspaceMenuItem {
  readonly id: MenuActionId;
  readonly label: string;
  readonly shortcut?: string;
  readonly dividerBefore?: boolean;
  readonly hint?: string;
  readonly icon?: MenuIconName;
  readonly modes?: readonly MenuMode[];
  readonly submenu?: "recent";
}

export interface ResolvedWorkspaceMenuItem extends WorkspaceMenuItem {
  readonly disabled?: boolean;
}

export interface WorkspaceMenuDefinition {
  readonly id: MenuId;
  readonly label: string;
  readonly items: readonly WorkspaceMenuItem[];
}

export interface WorkspaceMenuState {
  readonly mode: MenuMode;
  readonly sidebarOpen: boolean;
  readonly assistantOpen: boolean;
  readonly rightPanelOpen: boolean;
  readonly terminalOpen: boolean;
  readonly themeMode: ThemeMode;
  readonly hasDocument: boolean;
  readonly hasWorkspace: boolean;
  readonly canRunActiveFile: boolean;
  readonly hasRecentWorkspaces: boolean;
}

export const WORKSPACE_MENUS: readonly WorkspaceMenuDefinition[] = Object.freeze([
  {
    id: "file",
    label: "文件",
    items: [
      { id: "file.newFile", label: "新建文件…", icon: "new-file", modes: ["ide"] },
      { id: "file.openFolder", label: "打开文件夹…", shortcut: "⌘O", icon: "folder" },
      { id: "file.recent", label: "最近打开", icon: "history", submenu: "recent" },
      {
        id: "file.connectRemote",
        label: "连接远程机器…",
        icon: "remote",
        modes: ["desktop"],
      },
      { id: "file.newChat", label: "新建会话", shortcut: "⌘N", icon: "chat-add" },
      {
        id: "file.save",
        label: "保存",
        shortcut: "⌘S",
        icon: "check-circle",
        dividerBefore: true,
        modes: ["ide"],
      },
      { id: "file.closeTab", label: "关闭标签", shortcut: "⌘W", icon: "files", modes: ["ide"] },
    ],
  },
  {
    id: "edit",
    label: "编辑",
    items: [
      { id: "edit.undo", label: "撤销", shortcut: "⌘Z", icon: "history", modes: ["ide"] },
      { id: "edit.redo", label: "重做", shortcut: "⇧⌘Z", icon: "refresh", modes: ["ide"] },
      {
        id: "edit.find",
        label: "查找…",
        shortcut: "⌘F",
        icon: "search",
        dividerBefore: true,
        modes: ["ide"],
      },
      { id: "edit.replace", label: "替换…", shortcut: "⌥⌘F", icon: "rename", modes: ["ide"] },
      {
        id: "edit.selectAll",
        label: "全选",
        shortcut: "⌘A",
        icon: "files",
        dividerBefore: true,
        modes: ["ide"],
      },
    ],
  },
  {
    id: "view",
    label: "视图",
    items: [
      { id: "view.files", label: "文件管理器", icon: "files", modes: ["ide"] },
      { id: "view.globalSearch", label: "搜索", shortcut: "⇧⌘F", icon: "search", modes: ["ide"] },
      { id: "tools.openGit", label: "源代码管理", shortcut: "⌃⇧G", icon: "git", modes: ["ide"] },
      { id: "view.toggleRightPanel", label: "实时预览", icon: "monitor", modes: ["ide"] },
      { id: "view.toggleSidebar", label: "切换侧栏", icon: "sidebar-left" },
      { id: "view.assistant", label: "切换 AI 助手", shortcut: "⌘L", icon: "sidebar-right", modes: ["ide"] },
      { id: "view.toggleTerminal", label: "打开终端", shortcut: "⌃`", icon: "terminal" },
      {
        id: "view.commands",
        label: "命令面板…",
        shortcut: "⇧⌘P",
        icon: "command",
        dividerBefore: true,
      },
      { id: "view.quickOpen", label: "文件快搜", shortcut: "⌘P", icon: "search", modes: ["ide"] },
      { id: "view.focusChat", label: "询问助手", icon: "chat", modes: ["ide"] },
      { id: "view.editor", label: "返回编辑器", icon: "code", modes: ["ide"] },
      { id: "view.toggleMode", label: "界面模式设置…", icon: "monitor", dividerBefore: true },
      { id: "view.toggleTheme", label: "切换深浅主题", icon: "appearance" },
    ],
  },
  {
    id: "tools",
    label: "工具",
    items: [
      {
        id: "tools.runActiveFile",
        label: "运行当前文件",
        shortcut: "⌘R",
        icon: "play",
        modes: ["ide"],
      },
      { id: "tools.openDatabase", label: "数据库工具", icon: "lu-database" },
      { id: "tools.openSsh", label: "SSH 连接", icon: "remote" },
      { id: "file.settings", label: "设置", shortcut: "⌘,", icon: "gear", dividerBefore: true },
      {
        id: "tools.openExtensions",
        label: "插件",
        icon: "plugin",
        hint: "MCP、技能与扩展市场",
      },
      { id: "tools.openWorkflow", label: "打开 Workflow", icon: "route" },
      { id: "tools.openRea", label: "打开 REA", icon: "beaker" },
      { id: "tools.openProxy", label: "代理抓包", icon: "route" },
      { id: "tools.refreshModels", label: "刷新模型列表", icon: "refresh", dividerBefore: true },
    ],
  },
  {
    id: "help",
    label: "帮助",
    items: [
      { id: "help.shortcuts", label: "快捷键速查", icon: "command" },
      { id: "help.about", label: "关于", icon: "info" },
      { id: "help.diagnostics", label: "系统诊断", icon: "bug" },
      {
        id: "help.checkUpdates",
        label: "检查更新",
        icon: "refresh",
        dividerBefore: true,
      },
    ],
  },
]);

const MENU_GROUP_KEYS: Readonly<Record<MenuId, string>> = Object.freeze({
  file: "menu.group.file",
  edit: "menu.group.edit",
  view: "menu.group.view",
  tools: "menu.group.tools",
  help: "menu.group.help",
});

const MENU_ITEM_KEYS: Readonly<Record<string, string>> = Object.freeze({
  "file.newFile": "menu.item.file.newFile",
  "file.openFolder": "menu.item.file.openFolder",
  "file.recent": "menu.item.file.recent",
  "file.connectRemote": "menu.item.file.connectRemote",
  "file.newChat": "menu.item.file.newChat",
  "file.save": "menu.item.file.save",
  "file.closeTab": "menu.item.file.closeTab",
  "edit.undo": "menu.item.edit.undo",
  "edit.redo": "menu.item.edit.redo",
  "edit.find": "menu.item.edit.find",
  "edit.replace": "menu.item.edit.replace",
  "edit.selectAll": "menu.item.edit.selectAll",
  "view.files": "menu.item.view.files",
  "view.globalSearch": "menu.item.view.globalSearch",
  "tools.openGit": "menu.item.tools.openGit",
  "view.toggleRightPanel": "menu.item.view.toggleRightPanel",
  "view.toggleSidebar": "menu.item.view.toggleSidebar",
  "view.assistant": "menu.item.view.assistant",
  "view.toggleTerminal": "menu.item.view.toggleTerminal",
  "view.commands": "menu.item.view.commands",
  "view.quickOpen": "menu.item.view.quickOpen",
  "view.focusChat": "menu.item.view.focusChat",
  "view.editor": "menu.item.view.editor",
  "view.toggleMode": "menu.item.view.toggleMode",
  "view.toggleTheme": "menu.item.view.toggleTheme",
  "tools.runActiveFile": "menu.item.tools.runActiveFile",
  "tools.openDatabase": "menu.item.tools.openDatabase",
  "tools.openSsh": "menu.item.tools.openSsh",
  "file.settings": "menu.item.file.settings",
  "tools.openExtensions": "menu.item.tools.openExtensions",
  "tools.openWorkflow": "menu.item.tools.openWorkflow",
  "tools.openRea": "menu.item.tools.openRea",
  "tools.openProxy": "menu.item.tools.openProxy",
  "tools.refreshModels": "menu.item.tools.refreshModels",
  "help.shortcuts": "menu.item.help.shortcuts",
  "help.about": "menu.item.help.about",
  "help.diagnostics": "menu.item.help.diagnostics",
  "help.checkUpdates": "menu.item.help.checkUpdates",
});

export function localizeMenuGroupLabel(
  menu: Pick<WorkspaceMenuDefinition, "id" | "label">,
  locale: UiLocale = "zh-CN",
): string {
  const key = MENU_GROUP_KEYS[menu.id];
  if (!key) return menu.label;
  const translated = translateFor(locale, key);
  return translated === key ? menu.label : translated;
}

export function localizeMenuItemLabel(
  item: Pick<WorkspaceMenuItem, "id" | "label">,
  locale: UiLocale = "zh-CN",
): string {
  const key = MENU_ITEM_KEYS[item.id];
  if (!key) return item.label;
  const translated = translateFor(locale, key);
  return translated === key ? item.label : translated;
}

export function resolveWorkspaceMenuItems(
  menu: WorkspaceMenuDefinition,
  state: WorkspaceMenuState,
  locale: UiLocale = "zh-CN",
): ResolvedWorkspaceMenuItem[] {
  const items = menu.items.filter((item) => !item.modes || item.modes.includes(state.mode));
  if (menu.id === "tools" && state.mode === "desktop") {
    items.push({
      id: "tools.openGit",
      label: translateFor(locale, "menu.item.tools.openGitDesktop"),
      icon: "git",
      shortcut: "⌃⇧G",
    });
  }
  return items.map((rawItem) => {
    const item: ResolvedWorkspaceMenuItem = {
      ...rawItem,
      label: localizeMenuItemLabel(rawItem, locale),
      ...(rawItem.id === "tools.openExtensions"
        ? { hint: translateFor(locale, "menu.hint.openExtensions") }
        : {}),
    };
    switch (item.id) {
      case "file.newFile":
        return {
          ...item,
          disabled: !state.hasWorkspace,
          hint: state.hasWorkspace
            ? item.hint
            : translateFor(locale, "menu.hint.openFolderFirst"),
        };
      case "file.recent":
        return {
          ...item,
          hint: state.hasRecentWorkspaces
            ? item.hint
            : translateFor(locale, "menu.hint.noRecentFolders"),
        };
      case "edit.find":
      case "edit.replace":
      case "file.save":
      case "file.closeTab":
        return { ...item, disabled: !state.hasDocument };
      case "view.toggleSidebar":
        return {
          ...item,
          label:
            state.mode === "ide"
              ? translateFor(
                  locale,
                  state.sidebarOpen
                    ? "menu.item.view.toggleSidebar.ide.close"
                    : "menu.item.view.toggleSidebar.ide.open",
                )
              : translateFor(
                  locale,
                  state.sidebarOpen
                    ? "menu.item.view.toggleSidebar.desktop.hide"
                    : "menu.item.view.toggleSidebar.desktop.show",
                ),
          dividerBefore: state.mode === "ide",
          shortcut: "⌘B",
        };
      case "view.assistant":
        return {
          ...item,
          label: translateFor(
            locale,
            state.assistantOpen
              ? "menu.item.view.assistant.close"
              : "menu.item.view.assistant.open",
          ),
          icon: state.assistantOpen ? "sidebar-right-on" : "sidebar-right",
        };
      case "view.toggleRightPanel":
        return {
          ...item,
          label: translateFor(
            locale,
            state.rightPanelOpen
              ? "menu.item.view.toggleRightPanel.hide"
              : "menu.item.view.toggleRightPanel.show",
          ),
        };
      case "view.toggleTerminal":
        return {
          ...item,
          label: translateFor(
            locale,
            state.terminalOpen
              ? "menu.item.view.toggleTerminal.hide"
              : "menu.item.view.toggleTerminal.open",
          ),
        };
      case "view.toggleTheme":
        return {
          ...item,
          label: translateFor(
            locale,
            state.themeMode === "dark"
              ? "menu.item.view.toggleTheme.toLight"
              : state.themeMode === "light"
                ? "menu.item.view.toggleTheme.toDark"
                : "menu.item.view.toggleTheme.toggle",
          ),
        };
      case "tools.runActiveFile":
        return {
          ...item,
          disabled: !state.canRunActiveFile,
          hint: state.canRunActiveFile
            ? item.hint
            : translateFor(locale, "menu.hint.openFileToRun"),
        };
      default:
        return item;
    }
  });
}

export function getVisibleWorkspaceMenus(
  state: WorkspaceMenuState,
  locale: UiLocale = "zh-CN",
): Array<{ menu: WorkspaceMenuDefinition; items: ResolvedWorkspaceMenuItem[] }> {
  return WORKSPACE_MENUS.map((menu) => ({
    menu,
    items: resolveWorkspaceMenuItems(menu, state, locale),
  })).filter((entry) => entry.items.length > 0);
}

export function getAllMenuItems(): WorkspaceMenuItem[] {
  // 命令面板只能派发动作，不能渲染二级菜单。
  return WORKSPACE_MENUS.flatMap((menu) => menu.items.filter((item) => !item.submenu));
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

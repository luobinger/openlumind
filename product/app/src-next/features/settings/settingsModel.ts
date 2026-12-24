/**
 * 全窗口设置页纯逻辑模型：导航分组、搜索过滤、自动展开与折叠状态读写。
 * 依赖边界：纯 TS，不依赖 React / DOM / JSX / 其他 features/*，可直接在 Node 单元测试中运行。
 */

import {
  SETTINGS_GROUPS_KEY,
  SETTINGS_NAV_COLLAPSED_KEY,
  readJson,
  resolveBrowserStorage,
  writeJson,
  type StorageLike,
  type StorageWriteResult,
} from "../../core/storage";
import { translateFor, type MessageKey, type UiLocale } from "../../shared/i18n";
import {
  localizeSettingsSearchEntry,
  localizeSettingsTabTitle,
} from "./settingsLocale";
import { SETTINGS_ITEM_INDEX } from "./settingsItemIndex";

export const SETTINGS_RAIL_COLLAPSED_KEY = "__rail__" as const;

/**
 * 旧深链接 / 原版页名到当前规范页签 ID 的兼容映射。
 * 规范 ID 优先沿用桌面装配层已有的 customTabRenderers / slot 键，避免为了改名再动 app/。
 */
export const SETTINGS_TAB_ALIASES: Readonly<Record<string, string>> = Object.freeze({
  settings: "general",
  layout: "appearance",
  reading: "appearance",
  privacy: "security",
  personalization: "memory",
  plugins: "extensions",
  experiments: "labs",
  experimental: "labs",
  "computer-use": "computer",
  "model-management": "models",
  "smart-routing": "routing",
  rea: "rea-module",
});

export function resolveSettingsTabId(rawId: string | null | undefined): string {
  const normalized = typeof rawId === "string" ? rawId.trim() : "";
  if (!normalized) {
    return "general";
  }
  return SETTINGS_TAB_ALIASES[normalized] ?? normalized;
}

// 保留导出供持久化兼容测试引用；运行时默认不自动折叠（由 settingsModel 统一判定）。
export const DEFAULT_COLLAPSED_GROUP_TITLES = new Set<string>(["性能", "Performance", "密钥库", "Key Vault"]);

export interface SettingsTabDescriptor {
  readonly id: string;
  readonly group: string;
  readonly title: string;
  readonly description?: string;
  readonly keywords: readonly string[];
  readonly order?: number;
}

export interface SettingsNavGroup<T extends SettingsTabDescriptor = SettingsTabDescriptor> {
  readonly group: string;
  readonly tabs: readonly T[];
}

export interface SettingsFilterResult<T extends SettingsTabDescriptor = SettingsTabDescriptor> {
  readonly query: string;
  readonly isSearching: boolean;
  readonly matchedTabs: readonly T[];
  readonly groups: readonly SettingsNavGroup<T>[];
  readonly autoExpandedGroups: readonly string[];
}

function normalizeBooleanMap(raw: unknown): Record<string, boolean> {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) {
    return {};
  }
  const result: Record<string, boolean> = {};
  for (const [key, val] of Object.entries(raw as Record<string, unknown>)) {
    if (typeof val === "boolean") {
      result[key] = val;
    }
  }
  return result;
}

function groupTabsByGroup<T extends SettingsTabDescriptor>(
  tabs: readonly T[],
): readonly SettingsNavGroup<T>[] {
  const groupOrder = new Map<string, number>([
    ["设置", 0],
    ["AI", 1],
    ["扩展", 2],
    ["高级", 3],
  ]);
  const buckets = new Map<string, T[]>();
  for (const tab of tabs) {
    // 复刻 main 左侧四分组。遗留未归入四组的扩展项统一收进「高级」，避免出现「其他」。
    const rawGroup = tab.group || "高级";
    const groupName = groupOrder.has(rawGroup) ? rawGroup : "高级";
    let list = buckets.get(groupName);
    if (!list) {
      list = [];
      buckets.set(groupName, list);
    }
    list.push(tab);
  }
  const result: SettingsNavGroup<T>[] = [];
  for (const [group, items] of buckets.entries()) {
    result.push({ group, tabs: items });
  }
  result.sort((a, b) => (groupOrder.get(a.group) ?? 3) - (groupOrder.get(b.group) ?? 3));
  return result;
}

function buildSearchCorpus(tab: SettingsTabDescriptor): readonly string[] {
  const parts: string[] = [tab.title, tab.group, tab.id];
  if (tab.description) {
    parts.push(tab.description);
  }
  for (const kw of tab.keywords) {
    if (kw) {
      parts.push(kw);
    }
  }
  return parts.map((item) => item.toLowerCase());
}

/**
 * 过滤设置页签并按分组聚合：
 * - 支持中/英文标题、分组、描述、关键词不区分大小写匹配；
 * - query 非空时自动标记所有包含命中项的分组为 autoExpandedGroups（不修改持久化状态）。
 */
export function filterSettingsTabs<T extends SettingsTabDescriptor>(
  tabs: readonly T[],
  rawQuery: string,
): SettingsFilterResult<T> {
  const query = typeof rawQuery === "string" ? rawQuery.trim() : "";
  if (!query) {
    return {
      query: "",
      isSearching: false,
      matchedTabs: tabs,
      groups: groupTabsByGroup(tabs),
      autoExpandedGroups: [],
    };
  }

  const tokens = query
    .toLowerCase()
    .split(/\s+/)
    .filter((token) => token.length > 0);

  const matchedTabs = tabs.filter((tab) => {
    const corpus = buildSearchCorpus(tab);
    return tokens.every((token) => corpus.some((field) => field.includes(token)));
  });

  const groups = groupTabsByGroup(matchedTabs);
  const autoExpandedGroups = groups.map((entry) => entry.group);

  return {
    query,
    isSearching: true,
    matchedTabs,
    groups,
    autoExpandedGroups,
  };
}

/**
 * 计算左栏导航分组是否处于折叠态：
 * - 搜索命中时强制展开（不写回存储），清空搜索后自然恢复用户保存的折叠态；
 * - 当前激活页签所在分组强制展开，防止误藏当前页签。
 */
export function resolveNavGroupCollapsed(options: {
  group: string;
  savedNavState: Readonly<Record<string, boolean>>;
  isSearching: boolean;
  autoExpandedGroups: readonly string[];
  activeTabGroup?: string;
}): boolean {
  const { group, savedNavState, isSearching, autoExpandedGroups, activeTabGroup } = options;
  if (isSearching && autoExpandedGroups.includes(group)) {
    return false;
  }
  if (activeTabGroup && activeTabGroup === group) {
    return false;
  }
  return savedNavState[group] === true;
}

export function makeSettingsGroupKey(pageId: string, groupTitle: string): string {
  return `${pageId || "general"}::${groupTitle}`;
}

export function shouldDefaultCollapseSettingsGroup(
  titleText: string,
  _indexOnPage: number,
): boolean {
  // main 1:1 复刻：常规/团队等分组默认平铺展开；实验页底部的「性能」保持折叠，
  // 保留设置搜索自动展开折叠组的完整路径。
  return DEFAULT_COLLAPSED_GROUP_TITLES.has(titleText);
}

export function readSettingsGroupsState(
  storage?: StorageLike | null,
): Record<string, boolean> {
  const store = resolveBrowserStorage(storage);
  const parsed = readJson<unknown>(store, SETTINGS_GROUPS_KEY, {});
  return normalizeBooleanMap(parsed);
}

export function writeSettingsGroupsState(
  state: Record<string, boolean>,
  storage?: StorageLike | null,
): StorageWriteResult {
  const store = resolveBrowserStorage(storage);
  return writeJson(
    store,
    SETTINGS_GROUPS_KEY,
    normalizeBooleanMap(state),
  );
}

export function setSettingsGroupCollapsedState(
  groupKey: string,
  collapsed: boolean,
  storage?: StorageLike | null,
): Record<string, boolean> {
  const current = readSettingsGroupsState(storage);
  const next = { ...current, [groupKey]: Boolean(collapsed) };
  writeSettingsGroupsState(next, storage);
  return next;
}

export function readSettingsNavCollapsedState(
  storage?: StorageLike | null,
): Record<string, boolean> {
  const store = resolveBrowserStorage(storage);
  const parsed = readJson<unknown>(store, SETTINGS_NAV_COLLAPSED_KEY, {});
  return normalizeBooleanMap(parsed);
}

export function writeSettingsNavCollapsedState(
  state: Record<string, boolean>,
  storage?: StorageLike | null,
): StorageWriteResult {
  const store = resolveBrowserStorage(storage);
  return writeJson(
    store,
    SETTINGS_NAV_COLLAPSED_KEY,
    normalizeBooleanMap(state),
  );
}

export function setSettingsNavGroupCollapsedState(
  groupKey: string,
  collapsed: boolean,
  storage?: StorageLike | null,
): Record<string, boolean> {
  const current = readSettingsNavCollapsedState(storage);
  const next = { ...current, [groupKey]: Boolean(collapsed) };
  writeSettingsNavCollapsedState(next, storage);
  return next;
}

export function readSettingsRailCollapsed(storage?: StorageLike | null): boolean {
  const state = readSettingsNavCollapsedState(storage);
  return state[SETTINGS_RAIL_COLLAPSED_KEY] === true;
}

export function setSettingsRailCollapsed(
  collapsed: boolean,
  storage?: StorageLike | null,
): StorageWriteResult {
  const current = readSettingsNavCollapsedState(storage);
  const next = { ...current, [SETTINGS_RAIL_COLLAPSED_KEY]: Boolean(collapsed) };
  return writeSettingsNavCollapsedState(next, storage);
}

/**
 * 设置搜索静态索引。
 *
 * 搜索不能挂载隐藏页来取文案：挂载会触发磁盘、权限与服务查询（例如记忆页/模型页会打 IPC）。
 * 因此这里为每个设置页维护与真实渲染一一对应的标签 + 说明词表；命中结果回到 SettingsPage 后
 * 通过 SettingsSearchTarget 让对应分组展开并滚动到对应行（与原版「标签/说明/分组」检索一致）。
 */
export interface SettingsSearchEntry {
  readonly label: string;
  readonly section?: string;
  readonly hint: string;
  /** 底层偏好仍保留但不渲染的 Next 额外项，不参与可见搜索。 */
  readonly hidden?: boolean;
  /** 英文显示词条（仅已翻译的设置页有；只提供英文页正文的诚实映射）。 */
  readonly labelKey?: MessageKey;
  readonly hintKey?: MessageKey;
  readonly sectionKey?: MessageKey;
  readonly hintParams?: Readonly<Record<string, string | number>>;
}

export const SETTINGS_SEARCH_INDEX: Readonly<
  Record<string, readonly SettingsSearchEntry[]>
> = Object.freeze({
  general: [
    { label: "软件语言", section: "语言", labelKey: "general.language.label", sectionKey: "general.section.language", hintKey: "search.general.language.hint", hint: "默认简体中文；选择后会作为界面、AI 回复和数据工具的全局语言偏好。简体中文 English 语言 language locale" },
    { label: "国家/地区", section: "语言", labelKey: "general.country.label", sectionKey: "general.section.language", hintKey: "search.general.country.hint", hint: "供 AI 与数据工具使用的区域偏好。国家 地区 区域 country region geo" },
    { label: "后台系统通知", section: "窗口", hidden: true, labelKey: "general.notifications.label", sectionKey: "general.section.window", hintKey: "search.general.notifications.hint", hint: "桌面窗口失焦时，回复耗时超过 10 秒或出现待审批操作会发送真实系统通知。通知 notification" },
    { label: "关闭窗口时隐藏到后台", section: "窗口", hidden: true, labelKey: "general.closeToBackground.label", sectionKey: "general.section.window", hintKey: "search.general.closeToBackground.hint", hint: "桌面生命周期固定保留后台会话，再由宿主隐藏主窗口；关闭窗口 隐藏到后台 后台驻留 窗口关闭" },
    { label: "时间线", section: "对话", labelKey: "general.main.timelineLabel", sectionKey: "general.section.conversation", hintKey: "search.general.timeline.hint", hint: "在智能体模式的对话右侧显示时间线。悬停预览消息，点击跳转。时间线 timeline" },
    { label: "显示发送时间", section: "对话", labelKey: "general.sendTime.label", sectionKey: "general.section.conversation", hintKey: "search.general.sendTime.hint", hint: "在你发送的每条消息下方显示发送时间；早期消息未记录时间，不显示。发送时间" },
    { label: "意外退出后自动接着跑", section: "对话", labelKey: "general.main.autoRecoverLabel", sectionKey: "general.section.conversation", hintKey: "search.general.autoRecover.hint", hint: "退出或更新后重新打开，检查并恢复中断的回复草稿，只恢复文本、不自动重新执行工具或命令。连续两次恢复中断后暂停，等你发送消息再继续。自动恢复 恢复草稿 恢复任务" },
    { label: "智能体团队", section: "团队", labelKey: "general.team.label", sectionKey: "general.section.team", hintKey: "search.general.team.hint", hint: "开启后，OpenLumind 可将任务拆分为多个子智能体并行处理，多模型并行。团队 多智能体 子智能体 team" },
    { label: "导入本机偏好", hidden: true, labelKey: "general.import.label", hintKey: "general.import.hint", hint: "选择本地存储或快捷键的 JSON 副本（最多 512 KiB）。仅补充语言、外观、布局、分组、排序和快捷键，不改已有值或对话。" },
    { label: "恢复默认", labelKey: "general.reset.label", hintKey: "search.general.reset.hint", hint: "外观和编辑器的选项回到初始值，AI 模型相关的开关不受影响。恢复默认设置 恢复默认 重置 语言 缩放 通知 主题 阅读 编辑器 外观" },
  ],
  appearance: [
    { label: "浅色", labelKey: "appearance.theme.light", hintKey: "search.appearance.light.hint", hint: "浅色 主题 外观 theme light" },
    { label: "深色", labelKey: "appearance.theme.dark", hintKey: "search.appearance.dark.hint", hint: "深色 主题 外观 theme dark" },
    { label: "布局", section: "界面模式", labelKey: "appearance.layout.label", sectionKey: "appearance.section.layout", hintKey: "search.appearance.layout.hint", hint: "编辑器为三栏并排；智能体以对话为中心，文件与终端按需打开。界面模式 布局 IDE Agent 编辑器 智能体" },
    { label: "界面缩放", section: "界面模式", labelKey: "appearance.uiZoom.label", sectionKey: "appearance.section.layout", hintKey: "search.appearance.uiZoom.hint", hint: "整体放大或缩小所有界面内容，随选择立即生效。缩放 zoom 界面缩放 放大 缩小 界面" },
    { label: "跟随系统", section: "界面模式", labelKey: "appearance.followSystem.label", sectionKey: "appearance.section.layout", hintKey: "search.appearance.followSystem.hint", hint: "当前使用手动选择的外观。跟随系统 系统浅色 深色 外观" },
    { label: "开场动画", section: "界面模式", labelKey: "appearance.openingAnimation.label", sectionKey: "appearance.section.layout", hintKey: "search.appearance.openingAnimation.hint", hint: "暂不支持首次启动时播放动画。开场动画 开场 首次启动 动画" },
    { label: "重看开场", section: "界面模式", labelKey: "appearance.replayIntro.label", sectionKey: "appearance.section.layout", hintKey: "search.appearance.replayIntro.hint", hint: "暂不支持重播布局引导和开场动画。重看开场 重播 布局引导 播放 开场" },
    { label: "新外观", section: "界面模式", labelKey: "appearance.newLook.label", sectionKey: "appearance.section.layout", hintKey: "search.appearance.newLook.hint", hint: "当前版本使用新版工作台，暂不支持切换旧版。新外观 旧版 外观 界面模式" },
    { label: "正文字号", section: "正文阅读", labelKey: "appearance.bodyFontSize.label", sectionKey: "appearance.section.reading", hintKey: "search.appearance.bodyFontSize.hint", hint: "聊天正文和 AI 回复的字号（14–20 px）。对话字号 聊天字号 正文字体大小 正文大小 阅读 字号" },
    { label: "阅读设置", section: "正文阅读", labelKey: "appearance.readingSettings.label", sectionKey: "appearance.section.reading", hintKey: "search.appearance.readingSettings.hint", hint: "正文字体、阅读密度、宽度、行距、段间距、配色和代码主题。正文阅读 正文字体 阅读密度 阅读宽度 行距 段间距 正文配色 代码主题 字体 配色 阅读" },
    { label: "窗口材质", section: "正文阅读", labelKey: "appearance.windowMaterial.label", sectionKey: "appearance.section.reading", hintKey: "search.appearance.windowMaterial.hint", hint: "由当前平台和透明度设置决定。实底模式 原生透明材质 材质 窗口" },
    { label: "显示桌面伙伴", section: "桌面伙伴", labelKey: "appearance.companion.show.label", sectionKey: "appearance.section.companion", hintKey: "search.appearance.showCompanion.hint", hint: "当前版本没有桌面宠物。桌面伙伴 吉祥物 桌面宠物 显示桌面伙伴" },
    { label: "桌面伙伴工坊", section: "桌面伙伴", labelKey: "appearance.companion.workshop.label", sectionKey: "appearance.section.companion", hintKey: "search.appearance.companionWorkshop.hint", hint: "暂不支持切换角色和独立桌面显示。桌面伙伴工坊 桌面伙伴 像素 工坊 角色" },
    { label: "天气", section: "桌面伙伴", labelKey: "appearance.companion.weather.label", sectionKey: "appearance.section.companion", hintKey: "search.appearance.weather.hint", hint: "暂不支持天气联动。天气 桌面伙伴 换装 温度 提醒" },
    { label: "提醒", section: "桌面伙伴", labelKey: "appearance.companion.reminders.label", sectionKey: "appearance.section.companion", hintKey: "search.appearance.reminders.hint", hint: "暂不支持自定义提醒动作。提醒 桌面伙伴 带伞 保暖 熬夜" },
    { label: "软件图标", section: "应用图标", labelKey: "appearance.appIcon.label", sectionKey: "appearance.section.appIcon", hintKey: "search.appearance.appIcon.hint", hint: "当前使用 OpenLumind 图标，暂不支持自定义。软件图标 应用图标 上传图标 logo 浏览器标签图标 图标" },
    { label: "自定义软件皮肤", section: "软件皮肤", labelKey: "appearance.skin.label", sectionKey: "appearance.section.skin", hintKey: "search.appearance.skin.hint", hint: "暂不支持自定义背景图和透明度。软件皮肤 皮肤 背景图 透明度 自定义软件皮肤" },
  ],
  editor: [
    { label: "字体", section: "字体", labelKey: "editor.font.label", sectionKey: "editor.section.font", hintKey: "search.editor.font.hint", hint: "选择代码编辑器使用的等宽字体。默认 SF Mono 字体" },
    { label: "编辑器字号", section: "字体", labelKey: "editor.fontSize.label", sectionKey: "editor.section.font", hintKey: "search.editor.fontSize.hint", hint: "控制代码编辑器的字号。px 编辑器字号 字体大小" },
    { label: "行高", section: "字体", labelKey: "editor.lineHeight.label", sectionKey: "editor.section.font", hintKey: "search.editor.lineHeight.hint", hint: "控制代码编辑器的行高。0 = 自动 行高" },
    { label: "自动换行", section: "显示", labelKey: "editor.wordWrap.label", sectionKey: "editor.section.display", hintKey: "search.editor.wordWrap.hint", hint: "控制长行是否以及如何换行。关闭 开启 按列 有界 自动换行 wrap" },
    { label: "Tab 宽度", section: "显示", labelKey: "editor.tabSize.label", sectionKey: "editor.section.display", hintKey: "search.editor.tabSize.hint", hint: "控制一个缩进档位显示的列数。Tab 宽度 缩进" },
    { label: "显示空白字符", section: "显示", labelKey: "editor.renderWhitespace.label", sectionKey: "editor.section.display", hintKey: "search.editor.renderWhitespace.hint", hint: "控制空格和制表符的显示范围。不显示 仅边界 仅选区 仅行尾 全部 空白字符" },
    { label: "光标动画", section: "显示", labelKey: "editor.cursorBlinking.label", sectionKey: "editor.section.display", hintKey: "search.editor.cursorBlinking.hint", hint: "控制编辑光标闪烁时的动画。闪烁 平滑 渐隐 展开 常亮 光标" },
    { label: "代码缩略图", section: "显示", labelKey: "editor.minimap.label", sectionKey: "editor.section.display", hintKey: "search.editor.minimap.hint", hint: "显示或隐藏代码缩略图。代码缩略图 minimap 缩略图" },
    { label: "粘性滚动", section: "显示", labelKey: "editor.stickyScroll.label", sectionKey: "editor.section.display", hintKey: "search.editor.stickyScroll.hint", hint: "滚动时固定显示当前作用域标题。粘性滚动 sticky" },
    { label: "括号配对着色", section: "显示", labelKey: "editor.bracketPairColorization.label", sectionKey: "editor.section.display", hintKey: "search.editor.bracketPairColorization.hint", hint: "用不同颜色区分成对括号。括号配对着色 括号配对 着色" },
    { label: "自动保存", section: "自动处理", labelKey: "editor.autosave.label", sectionKey: "editor.section.automation", hintKey: "search.editor.autosave.hint", hint: "停止输入后自动保存；外部修改冲突仍会阻止覆盖。自动保存 手动保存 保存" },
    { label: "自动改写标识符拼写", section: "自动处理", labelKey: "editor.rewriteIdentifiers.label", sectionKey: "editor.section.automation", hintKey: "search.editor.rewriteIdentifiers.hint", hint: "打字停顿后，把和关键字只差一个字母的词改掉。默认关闭，分不出拼错的关键字和有意的短变量名。自动改写 标识符 拼写 关键字" },
    { label: "AI 自动翻译中文标识符", section: "自动处理", labelKey: "editor.translateIdentifiers.label", sectionKey: "editor.section.automation", hintKey: "search.editor.translateIdentifiers.hint", hint: "打字停顿后，让模型把代码里的中文标识符翻成英文名并改写，每次都会调用模型并计费。自动保存 翻译 中文标识符 AI 模型" },
    { label: "编辑器灰字补全", section: "自动处理", labelKey: "editor.inlineCompletion.label", sectionKey: "editor.section.automation", hintKey: "search.editor.inlineCompletion.hint", hint: "停止打字后，把光标附近的代码发给模型，补出灰色的建议，按 Tab 接受。灰字补全 补全 建议 模型" },
    { label: "终端字号", section: "终端", hidden: true, labelKey: "editor.terminalFontSize.label", sectionKey: "editor.section.terminal", hintKey: "search.editor.terminalFontSize.hint", hint: "控制集成终端的字号。px 终端字号 字号" },
    { label: "终端行高", section: "终端", hidden: true, labelKey: "editor.terminalLineHeight.label", sectionKey: "editor.section.terminal", hintKey: "search.editor.terminalLineHeight.hint", hint: "控制集成终端的行间距。终端行高 行高" },
    { label: "回滚行数", section: "终端", labelKey: "editor.scrollback.label", sectionKey: "editor.section.terminal", hintKey: "search.editor.scrollback.hint", hint: "控制终端最多保留的历史行数。终端往上翻最多能看到多少行。回滚行数 回滚 行数 scrollback 终端" },
  ],
  agent: [
    { label: "说话风格", section: "说话时", labelKey: "agent.speakingStyle.label", sectionKey: "agent.section.speaking", hintKey: "search.agent.speakingStyle.hint", hint: "AI 跟你说话的方式：照现在这样、专业直白、更像真人，或者再带上梗和玩笑。标准 专业 自然 活泼 说话风格 语气 风格 professional" },
    { label: "改动前审批", section: "干活时", labelKey: "agent.approval.label", sectionKey: "agent.section.working", hintKey: "search.agent.approval.hint", hint: "开启后写文件、删除、运行命令前先问；关闭后进入自动模式，高危命令拦截仍生效。自动 / 询问 / 严格三档可在隐私与安全页签保存。审批 改动前审批 门禁 审批队列 自动 询问 严格 approval command dangerous" },
    { label: "直接改时先判风险", section: "干活时", labelKey: "agent.riskCheck.label", sectionKey: "agent.section.working", hintKey: "search.agent.riskCheck.hint", hint: "不需要审批时，跑命令、删除、推送、碰项目外面这类步骤，先让当前模型看一眼：有风险的拦下、把原因告诉智能体；连着拦了几次后照常执行。风险 拦截 模型 预审" },
    { label: "实时跟随", section: "干活时", labelKey: "agent.follow.label", sectionKey: "agent.section.working", hintKey: "search.agent.follow.hint", hint: "开启后，智能体修改文件时自动在编辑器和文件树中定位，启动可见终端任务时自动展开终端。跟随 自动跟随 live follow" },
    { label: "新任务", section: "干活时", hidden: true, labelKey: "agent.newTask.label", sectionKey: "agent.section.working", hintKey: "search.agent.newTask.hint", hint: "你让 AI 做一件和这段对话无关的新活时怎么办。每次问我 总在当前会话做 总开新会话 新任务 新会话" },
    { label: "主动性", section: "干活时", labelKey: "agent.initiative.label", sectionKey: "agent.section.working", hintKey: "search.agent.initiative.hint", hint: "AI 在你说的之外多做多少。中（默认） 高 主动性" },
    { label: "Git", section: "干活时", labelKey: "agent.git.label", sectionKey: "agent.section.working", hintKey: "search.agent.git.hint", hint: "智能体提交、推送、开 PR 之前问不问你。每一步都问 推送前问 不问 Git 提交 推送 PR 审批" },
    { label: "提交署名", section: "干活时", labelKey: "agent.coauthor.label", sectionKey: "agent.section.working", hintKey: "search.agent.coauthor.hint", hint: "AI 建的提交和 PR 里署上 OpenLumind。提交署名 Co-authored-by 署名 提交" },
    { label: "它能用的连接", section: "它能用的连接", labelKey: "agent.connections.label", sectionKey: "agent.section.connections", hintKey: "search.agent.connections.hint", hint: "接上的每个服务（邮箱、日历……）：服务声明只读的工具一直能用；会发送或修改东西的，由你定它能做到哪一步。连接 服务权限 邮箱 日历 MCP" },
    { label: "动态工作流", section: "工作流", labelKey: "agent.dynamicWorkflow.label", sectionKey: "agent.section.workflow", hintKey: "search.agent.dynamicWorkflow.hint", hint: "让 AI 一次编排一批智能体去做。动态工作流 编排 智能体 工作流" },
    { label: "ultracode 关键词", section: "工作流", labelKey: "agent.ultracode.label", sectionKey: "agent.section.workflow", hintKey: "search.agent.ultracode.hint", hint: "消息里写 ultracode，这一轮就编排一批智能体去做。ultracode 关键词 工作流" },
    { label: "工作流规模", section: "工作流", labelKey: "agent.workflowScale.label", sectionKey: "agent.section.workflow", hintKey: "search.agent.workflowScale.hint", hint: "AI 写工作流时一次大约派几个智能体。中（10 个以内） 工作流规模 规模 子智能体" },
    { label: "留下来的工作树", section: "留下来的工作树", labelKey: "agent.worktrees.label", sectionKey: "agent.section.worktrees", hintKey: "search.agent.worktrees.hint", hint: "会话、子智能体在这个文件夹里开的工作树，还在磁盘上的都在这里。可以删除并清理。工作树 worktree 清理 删除" },
    { label: "每天一张提醒卡", section: "替你盯着的", labelKey: "agent.dailyReminder.label", sectionKey: "agent.section.watching", hintKey: "search.agent.dailyReminder.hint", hint: "开着时，对话区那句「接下来做什么？」下面列出最近停在半路的活、昨天以来跑过的定时任务。不推通知。提醒卡 提醒 定时任务 停在半路" },
    { label: "停在半路的活", section: "替你盯着的", labelKey: "agent.pendingDrafts.label", sectionKey: "agent.section.watching", hintKey: "agent.pendingDrafts.hint", hint: "最近断开、还没写完的回复草稿。恢复只还原文本，不自动执行工具。" },
    { label: "定时任务", section: "替你盯着的", labelKey: "agent.schedules.label", sectionKey: "agent.section.watching", hintKey: "agent.schedules.hint", hint: "后台定时槽的真实运行状态。" },
  ],
  security: [
    { label: "保护公司资料", section: "公司资料保护", labelKey: "security.companyData.label", sectionKey: "security.section.companyData", hintKey: "search.security.companyData.hint", hint: "开启后打码更严，你列出的文件也不会发给云端模型。关着时照常打码密钥、口令和敏感词。公司资料保护 打码 密钥 敏感词 云端模型" },
    { label: "工作区可写根目录", section: "工作与数据", labelKey: "security.workspaceRoots.label", sectionKey: "security.section.workData", hintKey: "search.security.workspaceRoots.hint", hint: "当前尚未打开工作区；没有登记根目录时，写入类路径门禁会 fail-closed。工作区 根目录 可写 边界 0 个" },
    { label: "五项安全门禁", section: "工作与数据", labelKey: "security.gates.label", sectionKey: "security.section.workData", hintKey: "search.security.gates.hint", hint: "core/security/gates.ts 已被 ChatOrchestrator 与子智能体运行时直接调用。五项安全门禁 作用域 凭据 路径 命令 出网 真实生效" },
    { label: "改动前审批", section: "工作与数据", labelKey: "security.approval.label", sectionKey: "security.section.workData", hintKey: "search.security.approval.hint", hint: "写入文件、运行命令前先询问。自动 / 询问 / 严格三档默认审批模式保存在本机安全设置。审批 改动前审批 自动模式 自动 询问 严格 approval mode auto ask strict" },
    { label: "高危命令拦截", section: "工作与数据", labelKey: "security.dangerous.label", sectionKey: "security.section.workData", hintKey: "search.security.dangerous.hint", hint: "直接阻断递归强删、提权、磁盘擦除及覆盖远端历史等危险指令；关闭后危险指令仍需人工审批。高危命令 拦截 危险指令 递归强删 提权 磁盘擦除 dangerous command block" },
    { label: "本地沙箱", section: "工作与数据", labelKey: "security.sandbox.label", sectionKey: "security.section.workData", hintKey: "search.security.sandbox.hint", hint: "sandbox_available 返回当前宿主是否具备隔离执行能力。本地沙箱 沙箱 sandbox" },
    { label: "发出前替换的敏感词", section: "发给模型之前", labelKey: "security.sensitiveTerms.label", sectionKey: "security.section.beforeModel", hintKey: "search.security.sensitiveTerms.hint", hint: "公司名、客户名这类词先换成代号再发给模型。发出前替换的敏感词 敏感词 打码 占位符 云端模型" },
    { label: "把这台电脑的状况告诉 AI", section: "发给模型之前", labelKey: "security.machineProfile.label", sectionKey: "security.section.beforeModel", hintKey: "search.security.machineProfile.hint", hint: "机型、内存、电量、装了哪些浏览器和软件、连着的设备；说到桌面和下载时带上文件名。电脑状况 设备信息 系统信息 模型" },
    { label: "向 AI 说明第三方服务授权情况", section: "发给模型之前", labelKey: "security.serviceAccess.label", sectionKey: "security.section.beforeModel", hintKey: "search.security.serviceAccess.hint", hint: "gh、git、云和部署命令行、shell 里的密钥变量名、存过的 SSH 服务器和数据库。第三方服务授权 密钥 令牌 SSH 模型" },
    { label: "对话里的内容不打码", section: "发给模型之前", labelKey: "security.rawConversation.label", sectionKey: "security.section.beforeModel", hintKey: "search.security.rawConversation.hint", hint: "打开后你在对话里贴的密钥原样交给模型。对话 内容 打码 密钥 模型" },
    { label: "存着的密钥", section: "密钥库", labelKey: "security.vaultStored.label", sectionKey: "security.section.vault", hintKey: "search.security.vaultStored.hint", hint: "存在系统钥匙串里，每个对话都能用；AI 只知道名字。值不进模型、不进对话记录。密钥 密钥库 钥匙串 凭据 凭据库 secret vault" },
    { label: "允许 AI 发送到的地址", section: "AI 的网络", labelKey: "security.allowlist.label", sectionKey: "security.section.network", hintKey: "search.security.allowlist.hint", hint: "往这些地址发项目文件和密钥不拦。允许 发送 地址 出网 密钥 SSRF" },
    { label: "AI 不许打开的网站", section: "AI 的网络", labelKey: "security.blocklist.label", sectionKey: "security.section.network", hintKey: "search.security.blocklist.hint", hint: "名单上的网站，AI 在内置浏览器和你的 Chrome 里都不打开、不读。禁止 网站 名单 浏览器 网址" },
    { label: "锁定模式：AI 的命令不许联网", section: "AI 的网络", labelKey: "security.lockdown.label", sectionKey: "security.section.network", hintKey: "search.security.lockdown.hint", hint: "AI 跑的命令连不出外网，npm install 这类也会断。锁定模式 联网 网络 命令" },
    { label: "这台电脑叫什么", section: "我的设备", labelKey: "security.deviceName.label", sectionKey: "security.section.devices", hintKey: "search.security.deviceName.hint", hint: "你的其他设备和 AI 用这个名字叫它。设备 电脑名 本机名称 我的设备" },
    { label: "允许我的其他设备操作这台电脑", section: "我的设备", labelKey: "security.remoteDevice.label", sectionKey: "security.section.devices", hintKey: "search.security.remoteDevice.hint", hint: "默认不允许，只有坐在这台电脑前的人能打开。远程 设备 操作 不允许（默认） 密钥 账号 凭据" },
    { label: "帮别人", section: "我的设备", labelKey: "security.helpOthers.label", sectionKey: "security.section.devices", hintKey: "search.security.helpOthers.hint", hint: "输入对方念给你的码。他的电脑会出现在上面的列表里，一个钟头后自己消失。配对码 设备 连上" },
    { label: "发送运行日志", section: "运行日志", labelKey: "security.runtimeLogs.label", sectionKey: "security.section.logs", hintKey: "search.security.runtimeLogs.hint", hint: "你说哪里出了问题时，我们能直接看到当时发生了什么。密钥、密码和敏感词先换成代号。运行日志 日志 遥测 诊断 密钥 敏感词" },
    { label: "辅助功能", section: "桌面权限与沙箱", labelKey: "security.accessibility.label", sectionKey: "security.section.desktop", hintKey: "search.security.accessibility.hint", hint: "控制鼠标键盘与可访问性树所需权限。辅助功能 可访问性 TCC 权限" },
    { label: "屏幕录制", section: "桌面权限与沙箱", labelKey: "security.screenRecording.label", sectionKey: "security.section.desktop", hintKey: "search.security.screenRecording.hint", hint: "截屏与 OCR 所需的系统权限。屏幕录制 截屏 TCC 权限" },
    { label: "自动化（Apple Events）", section: "桌面权限与沙箱", labelKey: "security.automation.label", sectionKey: "security.section.desktop", hintKey: "search.security.automation.hint", hint: "驱动 System Events 与系统菜单所需权限。自动化 Apple Events TCC 权限" },
  ],
  computer: [
    { label: "辅助功能", section: "系统权限", hint: "合成鼠标键盘、读取窗口可访问性树所需权限。辅助功能 可访问性 TCC 权限" },
    { label: "屏幕录制", section: "系统权限", hint: "截图与 OCR 所需权限。屏幕录制 截屏 TCC 权限" },
    { label: "自动化（Apple Events）", section: "系统权限", hint: "驱动 System Events 与系统菜单所需权限。自动化 Apple Events TCC 权限" },
    { label: "本机自动化服务", section: "系统权限", hint: "真实 automation_call 后端已接入；输入、快捷键与截图隐私策略尚未接入设置端口。自动化 调用层 已接入" },
    { label: "允许在终端和 IDE 里打字", section: "能做什么", hint: "默认 AI 在终端和 IDE 里只能点击和滚动。未接入 终端 打字 输入" },
    { label: "允许按系统快捷键", section: "能做什么", hint: "切换应用、锁屏这类作用在系统上的键，默认不按。未接入 系统快捷键 锁屏 切换应用" },
    { label: "浏览器与电脑自动化", section: "能做什么", hint: "自动化用哪个浏览器、加载哪些扩展、每步动作后截不截图。未接入 浏览器 自动化 扩展 截图" },
    { label: "密码管理器", section: "截图", hint: "1Password Bitwarden 钥匙串访问 密码 Dashlane LastPass KeePassXC KeePass Enpass Proton Pass KeeWeb Strongbox 截图 遮住 隐私" },
    { label: "聊天", section: "截图", hint: "微信 QQ 企业微信 钉钉 飞书 Lark Telegram 信息 WhatsApp Signal Slack Discord Microsoft Teams LINE Skype Viber Messenger 聊天 截图 隐私" },
    { label: "邮件", section: "截图", hint: "邮件 Outlook Spark Airmail Thunderbird Foxmail 网易邮箱大师 Mimestream Superhuman 截图 隐私" },
    { label: "系统通知横幅", section: "截图", hint: "通知中心 系统通知 横幅 截图 隐私" },
    { label: "支付和银行（只管手机）", section: "截图", hint: "支付宝 云闪付 京东金融 翼支付 蚂蚁财富 微众银行 工商银行 建设银行 农业银行 中国银行 交通银行 邮储银行 招商银行 浦发银行 中信银行 民生银行 光大银行 兴业银行 平安口袋银行 广发银行 同花顺 东方财富 PayPal Google Wallet Venmo Revolut Chase Bank of America Wells Fargo Citi 支付 银行 手机 截图 隐私" },
    { label: "另外遮住的应用", section: "截图", hint: "上面没列到的应用：从这台电脑装了的应用里挑，或按名字 / bundle id 加进来。添加应用 自定义 应用 截图 隐私" },
    { label: "一直允许的应用和手机设备", section: "一直允许的", hint: "选过「一直允许」的应用和设备，撤销后会重新问你。一直允许 应用 设备 撤销" },
  ],
  routing: [
    { label: "规则式模型切换", section: "尚未接入的策略能力", hint: "缺少主模型、复杂任务、简单问题、Plan / Agent / Ask、长上下文等条件规则与执行器。按难度分流 主模型 复杂任务 简单问题 长上下文 规则 路由" },
    { label: "故障切换链", section: "尚未接入的策略能力", hint: "聊天主链已有真实重试与网关回退，但尚无可配置的多模型故障切换策略。故障切换 备用模型 出错换 限流 路由" },
    { label: "子智能体模型指定", section: "尚未接入的策略能力", hint: "缺少路由策略与子智能体模型覆盖之间的持久化契约。子智能体 模型 分工 路由" },
    { label: "策略模板与我的策略", section: "尚未接入的策略能力", hint: "缺少策略库、排序、复制、删除与离线模板存储。我的策略 新建策略 模板 常用 质量 稳定 专项 路由" },
    { label: "模型菜单入口", section: "尚未接入的策略能力", hint: "模型选择器尚未接入“智能路由”分组与运行中规则提示。模型菜单 模型选择器 路由" },
  ],
  office: [
    { label: "文档读取与预览", section: "文档能力", labelKey: "office.preview.label", sectionKey: "office.section.documents", hintKey: "office.preview.hint", hint: "docx / xlsx / pptx / pdf / 文本解析与 office_preview IPC 已接入。文档 读取 预览 Word Excel PowerPoint PDF office" },
    { label: "表格文件生成", section: "文档能力", labelKey: "office.spreadsheet.label", sectionKey: "office.section.documents", hintKey: "office.spreadsheet.hint", hint: "office_xlsx_write 与文档工具链已存在，可用于生成真实 Office 文件。表格 Excel xlsx 生成 文档 office" },
    { label: "Word", section: "Office 加载项", labelKey: "office.word.label", sectionKey: "office.section.addins", hintKey: "search.office.app.hint", hint: "等待桌面宿主返回真实状态。Word 加载项 安装 office" },
    { label: "Excel", section: "Office 加载项", labelKey: "office.excel.label", sectionKey: "office.section.addins", hintKey: "search.office.app.hint", hint: "等待桌面宿主返回真实状态。Excel 加载项 安装 office" },
    { label: "PowerPoint", section: "Office 加载项", labelKey: "office.powerpoint.label", sectionKey: "office.section.addins", hintKey: "search.office.app.hint", hint: "等待桌面宿主返回真实状态。PowerPoint 加载项 安装 office" },
    { label: "安装到 Word / Excel / PowerPoint", section: "尚未接入的安装能力", labelKey: "office.install.label", sectionKey: "office.section.gaps", hintKey: "office.install.hint", hint: "缺少真实加载项包与安装 IPC。安装 加载项 Word Excel PowerPoint Office" },
    { label: "加载项连接状态与更新", section: "尚未接入的安装能力", labelKey: "office.connection.label", sectionKey: "office.section.gaps", hintKey: "office.connection.hint", hint: "缺少任务窗格会话状态读取与升级接口。加载项 连接状态 更新 Office" },
    { label: "Office 商店与诊断", section: "尚未接入的安装能力", labelKey: "office.store.label", sectionKey: "office.section.gaps", hintKey: "office.store.hint", hint: "原版的分发、签名和故障诊断入口尚未接入。Office 商店 诊断 签名 分发" },
  ],
  labs: [
    { label: "压缩后把最近的文件读回来", labelKey: "labs.restore.label", hintKey: "labs.restore.hint", hint: "尚未接入长对话压缩后重读最近读过、改过的文件。长对话 压缩 文件 记忆 恢复 实验" },
    { label: "改完马上报出新冒出来的错误", labelKey: "labs.errors.label", hintKey: "labs.errors.hint", hint: "尚未接入 AI 改完 JS / TS 文件后的即时类型错误反馈。类型错误 诊断 改完 报错 实验" },
    { label: "给内置文档技能装好要用的东西", labelKey: "labs.dependencies.label", hintKey: "labs.dependencies.hint", hint: "尚未接入第一次用 docx / pptx / xlsx / pdf 技能时自动安装依赖。文档技能 安装 技能 实验" },
    { label: "省 CPU", section: "性能", labelKey: "labs.cpu.label", sectionKey: "labs.section.performance", hintKey: "labs.cpu.hint", hint: "尚未接入跑任务时合并模型和命令的输出以减少 CPU 占用。省 CPU 性能 功耗 内存" },
    { label: "离开时释放界面内存", section: "性能", labelKey: "labs.memory.label", sectionKey: "labs.section.performance", hintKey: "labs.memory.hint", hint: "尚未接入界面内存超预算时更换界面进程。释放内存 界面内存 性能" },
    { label: "收起没在看的会话", section: "性能", labelKey: "labs.sessions.label", sectionKey: "labs.section.performance", hintKey: "labs.sessions.hint", hint: "尚未接入十分钟没看的会话先收起页面、切回来再画出来的策略。收起会话 会话 内存 性能" },
    { label: "上下文压缩", section: "当前运行态", labelKey: "labs.compression.label", sectionKey: "labs.section.runtime", hintKey: "labs.compression.hint", hint: "chat/engine 的真实压缩与恢复预算已接入；没有实验开关。上下文压缩 压缩 运行态" },
    { label: "五项安全门禁", section: "当前运行态", labelKey: "security.gates.label", sectionKey: "labs.section.runtime", hintKey: "labs.gates.hint", hint: "命令、路径、出网、凭据与作用域门禁始终生效。五项安全门禁 安全 门禁 固定开启" },
    { label: "Workflow / test_flow", section: "当前运行态", labelKey: "labs.workflow.label", sectionKey: "labs.section.runtime", hintKey: "labs.workflow.hint", hint: "声明式工作流面板与测试流程运行器已装配。Workflow test_flow 工作流 运行态" },
  ],
  about: [
    { label: "应用版本", section: "版本与更新", labelKey: "about.version.label", sectionKey: "about.section.version", hintKey: "search.about.version.hint", hint: "从构建元数据动态读取，禁止在设置页硬编码版本号。版本 应用版本" },
    { label: "检查更新", section: "版本与更新", labelKey: "about.updates.label", sectionKey: "about.section.version", hintKey: "search.about.updates.hint", hint: "点击检查更新查看真实更新服务状态。有新版本时提示你安装。检查更新 更新 升级 版本" },
    { label: "文档", section: "版本与更新", labelKey: "about.docs.label", sectionKey: "about.section.version", hintKey: "search.about.docs.hint", hint: "使用说明和常见问题。原版在线文档入口需引入外链打开端口。文档 帮助 使用说明" },
    { label: "前端运行轨道", section: "运行架构", labelKey: "about.track.label", sectionKey: "about.section.architecture", hintKey: "search.about.track.hint", hint: "源码构建与架构边界门禁。前端运行轨道 轨道 track next" },
    { label: "开发与维护", section: "运行架构", labelKey: "about.developer.label", sectionKey: "about.section.architecture", hintKey: "search.about.developer.hint", hint: "当前构建元数据。开发与维护 developer luobinger" },
    { label: "运行宿主", section: "运行架构", labelKey: "about.platform.label", sectionKey: "about.section.architecture", hintKey: "search.about.platform.hint", hint: "宿主平台与 UI 技术栈。运行宿主 平台 platform" },
    { label: "在线文档入口", section: "尚未接入", labelKey: "about.gaps.onlineDocs.title", sectionKey: "about.section.gaps", hintKey: "search.about.onlineDocs.hint", hint: "缺少经安全校验的本地文档/网站打开端口。在线文档 文档入口" },
    { label: "清理旧版残留", section: "尚未接入", labelKey: "about.gaps.legacyCleanup.title", sectionKey: "about.section.gaps", hintKey: "search.about.legacyCleanup.hint", hint: "清理操作涉及删除用户本机文件，须由独立维护流程与明确授权处理。清理 旧版 残留" },
  ],
});

/** 由宿主装配外部视图的页签：除 settingsItemIndex 的按项索引外，整页命中仍检索标题、描述与关键词。 */
const WHOLE_PAGE_KEYWORD_TABS = new Set<string>([
  "memory",
  "models",
  "extensions",
  "mcp",
  "skills",
  "shortcuts",
  "ssh",
  "proxy",
  "diagnostics",
  "rea-module",
]);

export interface SettingsHit {
  readonly id: string;
  readonly label: string;
  readonly where: string;
  readonly section?: string;
  /** 宿主装配页里真实控件的稳定锚点（data-ol-settings-anchor），静态页整页/行命中无此字段。 */
  readonly anchor?: string;
  /** 命中后组件需要先切换的子页签/展开的面板标识。 */
  readonly tab?: string;
}

/**
 * 在已注册的页签中确定实际激活项：
 * - 精确命中 activeTabId 优先；
 * - 旧深链接 / 未注册 tab id 不保留幽灵页，退回搜索命中首项、general，再退回首个已注册页。
 */
export function resolveActiveSettingsTab<T extends SettingsTabDescriptor>(
  tabs: readonly T[],
  activeTabId: string,
  matchedTabs: readonly T[],
): T | undefined {
  const exact = tabs.find((item) => item.id === activeTabId);
  if (exact) {
    return exact;
  }
  return (
    matchedTabs[0] ??
    tabs.find((item) => item.id === "general") ??
    tabs[0]
  );
}

export interface SettingsSectionTitleLike {
  readonly title: string;
  readonly collapsible?: boolean;
}

export interface SettingsSearchRevealPlan {
  /** 命中所属分组在 sections 中的下标；整页无分组命中时为 -1。 */
  readonly sectionIndex: number;
  readonly sectionTitle: string | null;
  readonly rowLabel: string;
}

/**
 * 把搜索命中映射为“要展开/滚动到哪一节哪一行”。找不到声明分组时返回 null，
 * 调用方据此不做无条件滚动（避免命中漂移时把页面滚到无关位置）。
 */
export function planSettingsSearchReveal(
  sections: readonly SettingsSectionTitleLike[],
  hit: Pick<SettingsHit, "label" | "section">,
): SettingsSearchRevealPlan | null {
  if (hit.section) {
    const sectionIndex = sections.findIndex((section) => section.title === hit.section);
    if (sectionIndex < 0) {
      return null;
    }
    return { sectionIndex, sectionTitle: hit.section, rowLabel: hit.label };
  }
  return { sectionIndex: -1, sectionTitle: null, rowLabel: hit.label };
}

export function searchSettings(
  tabs: readonly SettingsTabDescriptor[],
  query: string,
  locale: UiLocale = "zh-CN",
): SettingsHit[] {
  const filtered = filterSettingsTabs(tabs, query);
  if (!filtered.isSearching) return [];
  const tokens = filtered.query.toLowerCase().split(/\s+/).filter(Boolean);
  if (tokens.length === 0) return [];
  // 纯 ASCII 查询额外检索英文关键词（theme / language / gateway 等），中文查询保持标签与说明语义。
  const latinQuery = tokens.every((token) => /^[a-z0-9._-]+$/.test(token));
  const wholePageLabel = translateFor(locale, "settings.wholePage");
  const results: SettingsHit[] = [];
  const pageHitIds = new Set<string>();

  for (const tab of tabs) {
    const displayTitle = localizeSettingsTabTitle(tab, locale);
    // 有静态行表的页只按页名给整页入口（避免描述里的通用词把整页入口刷屏，对齐原版）；
    // 宿主装配的自定义页没有行表，改为标题 + 描述 + 关键词整体检索；英文查询额外检索关键词。
    const visibleEntries = (SETTINGS_SEARCH_INDEX[tab.id] ?? []).filter((entry) => !entry.hidden);
    const hasItemIndex = visibleEntries.length > 0;
    const usePageMeta = !hasItemIndex || WHOLE_PAGE_KEYWORD_TABS.has(tab.id) || latinQuery;
    const pageText = [
      tab.title,
      displayTitle,
      ...(usePageMeta ? [tab.description ?? "", ...tab.keywords] : []),
    ]
      .join(" ")
      .toLowerCase();
    if (tokens.every((token) => pageText.includes(token))) {
      results.push({ id: tab.id, label: displayTitle, where: wholePageLabel });
      pageHitIds.add(tab.id);
    }
  }

  for (const tab of tabs) {
    const start = results.length;
    const displayTitle = localizeSettingsTabTitle(tab, locale);
    const visibleEntries = (SETTINGS_SEARCH_INDEX[tab.id] ?? []).filter((entry) => !entry.hidden);
    for (const entry of visibleEntries) {
      const localized = localizeSettingsSearchEntry(tab.id, displayTitle, entry, locale);
      if (!tokens.every((token) => localized.searchText.includes(token))) continue;
      const section = localized.section;
      results.push({
        id: tab.id,
        label: localized.label,
        where: section ? `${displayTitle} · ${section}` : displayTitle,
        ...(section ? { section } : {}),
      });
    }
    // 宿主装配页（shortcuts / memory / models / extensions / mcp / skills / ssh / proxy /
    // diagnostics / rea-module）按真实可见控件建索引；命中携带稳定 anchor（与中英文文案解耦）。
    for (const entry of SETTINGS_ITEM_INDEX[tab.id] ?? []) {
      const localized = localizeSettingsSearchEntry(tab.id, displayTitle, entry, locale);
      if (!tokens.every((token) => localized.searchText.includes(token))) continue;
      const section = localized.section;
      results.push({
        id: tab.id,
        label: localized.label,
        where: section ? `${displayTitle} · ${section}` : displayTitle,
        ...(section ? { section } : {}),
        anchor: entry.anchor,
        ...(entry.tab ? { tab: entry.tab } : {}),
      });
    }
    // 关键词命中但既无整页也无条目命中时，仍给出整页入口，避免搜索界面空白。
    if (
      results.length === start &&
      !pageHitIds.has(tab.id) &&
      filtered.matchedTabs.includes(tab)
    ) {
      results.push({ id: tab.id, label: displayTitle, where: wholePageLabel });
    }
  }
  return results;
}

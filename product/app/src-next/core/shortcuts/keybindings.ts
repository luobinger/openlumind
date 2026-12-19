/**
 * 快捷键纯模型：默认键位、跨平台显示、事件归一化与冲突抢占。
 * 依赖边界：纯 TS，不依赖 React、DOM 或 app/features，供全局分发器与设置页共用。
 */

export const DISABLED_BINDING = "__none__" as const;
export const KEYBINDINGS_STORE_KEY = "keybindings" as const;
export const KEYBINDINGS_BROWSER_STORAGE_KEY =
  "michael-ide.browser-store.settings.keybindings" as const;

export type ShortcutPlatform = "mac" | "other";

export type ShortcutActionId =
  | "file.openFolder"
  | "file.newFile"
  | "file.connectRemote"
  | "file.newChat"
  | "file.save"
  | "file.closeTab"
  | "file.settings"
  | "view.files"
  | "view.commands"
  | "view.assistant"
  | "view.focusChat"
  | "view.editor"
  | "view.toggleMode"
  | "view.toggleSidebar"
  | "view.toggleRightPanel"
  | "view.toggleTerminal"
  | "view.quickOpen"
  | "view.explorer"
  | "view.globalSearch"
  | "view.toggleTheme"
  | "tools.refreshModels"
  | "tools.openGit"
  | "tools.runActiveFile"
  | "tools.openWorkflow"
  | "tools.openExtensions"
  | "tools.openRea"
  | "tools.openDatabase"
  | "tools.openSsh"
  | "tools.openProxy"
  | "help.shortcuts"
  | "help.about"
  | "help.diagnostics"
  | "help.checkUpdates"
  | "ui.escape";

export interface ShortcutDefinition {
  readonly actionId: ShortcutActionId;
  readonly label: string;
  /**
   * 第一项是设置页显示的主键位，其余是继续生效的兼容别名。
   * 用户改键时会把该动作当前生效的全部组合一起解除，避免旧键偷偷继续触发。
   */
  readonly defaultCombos: readonly string[];
  readonly allowInInput?: boolean;
}

export interface ShortcutActionView {
  readonly actionId: ShortcutActionId;
  readonly label: string;
  readonly combo: string | null;
  readonly keycaps: readonly string[];
  readonly custom: boolean;
  readonly unbound: boolean;
}

export interface ShortcutEventLike {
  readonly key?: string;
  readonly keyCode?: number;
  readonly metaKey?: boolean;
  readonly ctrlKey?: boolean;
  readonly shiftKey?: boolean;
  readonly altKey?: boolean;
  readonly isComposing?: boolean;
  readonly defaultPrevented?: boolean;
}

export interface ParsedShortcutCombo {
  readonly mod: boolean;
  readonly ctrl: boolean;
  readonly meta: boolean;
  readonly shift: boolean;
  readonly alt: boolean;
  readonly key: string;
}

/**
 * 设置页只暴露应用级命令，不接管 WebView / Monaco 自带的 undo、redo、selectAll。
 * 把这些编辑键写进全局表会抢走编辑器与输入框的文本操作，属于真实退化。
 */
export const SHORTCUT_DEFINITIONS: readonly ShortcutDefinition[] = Object.freeze([
  { actionId: "file.openFolder", label: "打开文件夹", defaultCombos: ["mod+o"] },
  { actionId: "file.newFile", label: "新建文件", defaultCombos: [] },
  { actionId: "file.connectRemote", label: "连接远程机器", defaultCombos: [] },
  { actionId: "file.newChat", label: "新建对话", defaultCombos: ["mod+n"] },
  { actionId: "file.settings", label: "打开设置", defaultCombos: ["mod+,"] },
  { actionId: "view.toggleTerminal", label: "切换终端", defaultCombos: ["ctrl+`", "mod+j"] },
  { actionId: "view.quickOpen", label: "快速打开", defaultCombos: ["mod+p"] },
  { actionId: "file.save", label: "保存文件", defaultCombos: ["mod+s"] },
  { actionId: "file.closeTab", label: "关闭文件", defaultCombos: ["mod+w"] },
  { actionId: "view.files", label: "文件管理器", defaultCombos: [] },
  { actionId: "view.toggleSidebar", label: "切换侧栏", defaultCombos: ["mod+b"] },
  { actionId: "view.explorer", label: "显示资源管理器", defaultCombos: ["mod+shift+e"] },
  { actionId: "view.globalSearch", label: "显示搜索", defaultCombos: ["mod+shift+f"] },
  { actionId: "tools.openGit", label: "显示源代码管理", defaultCombos: ["ctrl+shift+g"] },
  { actionId: "view.assistant", label: "切换 AI 助手", defaultCombos: ["mod+l"] },
  { actionId: "view.commands", label: "命令面板", defaultCombos: ["mod+shift+p"] },
  { actionId: "view.toggleTheme", label: "切换深浅主题", defaultCombos: [] },
  { actionId: "view.toggleMode", label: "界面模式设置", defaultCombos: [] },
  { actionId: "view.editor", label: "返回编辑器", defaultCombos: [] },
  { actionId: "view.focusChat", label: "询问助手", defaultCombos: [] },
  { actionId: "view.toggleRightPanel", label: "切换浏览器预览", defaultCombos: [] },
  { actionId: "tools.runActiveFile", label: "运行当前文件", defaultCombos: ["mod+r"] },
  { actionId: "tools.openWorkflow", label: "打开 Workflow", defaultCombos: [] },
  { actionId: "tools.openDatabase", label: "打开数据库工具", defaultCombos: [] },
  { actionId: "tools.openRea", label: "打开 REA", defaultCombos: [] },
  { actionId: "tools.openSsh", label: "SSH 远程", defaultCombos: [] },
  { actionId: "tools.openProxy", label: "代理抓包", defaultCombos: [] },
  { actionId: "tools.refreshModels", label: "刷新模型列表", defaultCombos: [] },
  { actionId: "help.shortcuts", label: "快捷键页面", defaultCombos: [] },
  { actionId: "help.about", label: "关于 OpenLumind", defaultCombos: [] },
  { actionId: "help.diagnostics", label: "系统诊断", defaultCombos: [] },
  { actionId: "help.checkUpdates", label: "检查更新", defaultCombos: [] },
  { actionId: "tools.openExtensions", label: "打开插件", defaultCombos: ["mod+shift+x"] },
  {
    actionId: "ui.escape",
    label: "关闭浮层 / 返回",
    defaultCombos: ["escape"],
    allowInInput: true,
  },
]);

// settings.json 与原版网页都用左侧名称。保留当前菜单 ID 作为运行时契约，
// 写回时反向映射，未接入的历史动作也要留下，避免一次无关改键破坏旧配置。
const storedActions = new Map<string, ShortcutActionId>([
  ["terminal.toggle", "view.toggleTerminal"],
  ["app.settings", "file.settings"],
  ["file.quickOpen", "view.quickOpen"],
  ["file.close", "file.closeTab"],
  ["view.search", "view.globalSearch"],
  ["view.git", "tools.openGit"],
  ["commandPalette", "view.commands"],
  ["view.extensions", "tools.openExtensions"],
]);
const storedNames = new Map<string, string>(Array.from(storedActions, ([name, id]) => [id, name]));

export function serializeShortcutOverrides(overrides: Readonly<Record<string, string>>) {
  return Object.fromEntries(Object.entries(overrides).map(([combo, id]) =>
    [combo, storedNames.get(id) ?? id],
  ));
}

const MODIFIER_ORDER = ["mod", "ctrl", "meta", "shift", "alt"] as const;
const MODIFIER_ALIASES: Readonly<Record<string, string>> = Object.freeze({
  mod: "mod",
  cmd: "mod",
  command: "mod",
  ctrl: "ctrl",
  control: "ctrl",
  meta: "meta",
  win: "meta",
  shift: "shift",
  alt: "alt",
  option: "alt",
});
const MODIFIER_KEYS = new Set(["control", "shift", "alt", "meta", "os", "altgraph"]);

function splitCombo(raw: string): string[] {
  // 原版 keyCombo 直接保存 event.key，空格会写成 "mod+ "。
  if (raw === " " || raw.endsWith("+ ")) return [...raw.slice(0, -1).split("+"), "space"];
  if (raw === "+") return ["+"];
  const value = raw.trim();
  if (!value) {
    return [];
  }
  if (value.endsWith("++")) {
    return [...value.slice(0, -2).split("+").filter(Boolean), "+"];
  }
  return value.split("+");
}

function normalizeKeyName(raw: string): string {
  const lower = String(raw ?? "").trim().toLowerCase();
  if (lower === " " || lower === "space" || lower === "spacebar") {
    return "space";
  }
  if (["up", "down", "left", "right"].includes(lower)) return "arrow" + lower;
  if (lower === "esc") {
    return "escape";
  }
  if (lower === "+" || lower === "plus") {
    return "plus";
  }
  return lower;
}

export function normalizeShortcutCombo(raw: string): string {
  const modifiers = new Set<string>();
  let key = "";
  for (const token of splitCombo(raw)) {
    const trimmed = token.trim();
    if (!trimmed) {
      continue;
    }
    const lower = trimmed.toLowerCase();
    const modifier = Object.hasOwn(MODIFIER_ALIASES, lower) && MODIFIER_ALIASES[lower];
    if (modifier) {
      modifiers.add(modifier);
      continue;
    }
    if (key) return "";
    key = normalizeKeyName(trimmed);
  }
  if (!key || Object.hasOwn(Object.prototype, key) || key === "prototype") return "";
  return [...MODIFIER_ORDER.filter((name) => modifiers.has(name)), key].join("+");
}

export function parseShortcutCombo(combo: string): ParsedShortcutCombo {
  const normalized = normalizeShortcutCombo(combo);
  const tokens = normalized ? normalized.split("+") : [];
  const modifiers = new Set(tokens.filter((token) => MODIFIER_ORDER.includes(token as never)));
  const key = tokens.find((token) => !MODIFIER_ORDER.includes(token as never)) ?? "";
  return {
    mod: modifiers.has("mod"),
    ctrl: modifiers.has("ctrl"),
    meta: modifiers.has("meta"),
    shift: modifiers.has("shift"),
    alt: modifiers.has("alt"),
    key,
  };
}

export function detectShortcutPlatform(
  source: string | { readonly platform?: string } | undefined =
    typeof navigator !== "undefined" ? navigator : undefined,
): ShortcutPlatform {
  const platform =
    typeof source === "string"
      ? source
      : source?.platform ??
        (typeof navigator !== "undefined" ? navigator.platform : "");
  return /Mac|iPhone|iPad|iPod|Darwin/i.test(String(platform || "")) ? "mac" : "other";
}

function displayKeyName(key: string, platform: ShortcutPlatform): string {
  const mac = platform === "mac";
  const table: Readonly<Record<string, string>> = {
    enter: mac ? "↩" : "Enter",
    escape: "Esc",
    backspace: mac ? "⌫" : "Backspace",
    delete: mac ? "⌦" : "Delete",
    tab: mac ? "⇥" : "Tab",
    space: "Space",
    plus: "+",
    arrowup: mac ? "↑" : "Up",
    arrowdown: mac ? "↓" : "Down",
    arrowleft: mac ? "←" : "Left",
    arrowright: mac ? "→" : "Right",
    up: mac ? "↑" : "Up",
    down: mac ? "↓" : "Down",
    left: mac ? "←" : "Left",
    right: mac ? "→" : "Right",
  };
  if (table[key]) {
    return table[key]!;
  }
  return key.length === 1 ? key.toUpperCase() : key.charAt(0).toUpperCase() + key.slice(1);
}

export function formatShortcutCombo(
  combo: string,
  platform: ShortcutPlatform = detectShortcutPlatform(),
): readonly string[] {
  const parsed = parseShortcutCombo(combo);
  if (!parsed.key) {
    return [];
  }
  const mac = platform === "mac";
  const modifiers: string[] = [];
  if (parsed.mod) modifiers.push(mac ? "⌘" : "Ctrl");
  if (parsed.ctrl) modifiers.push(mac ? "⌃" : "Ctrl");
  if (parsed.meta) modifiers.push(mac ? "⌘" : "Win");
  if (parsed.shift) modifiers.push(mac ? "⇧" : "Shift");
  if (parsed.alt) modifiers.push(mac ? "⌥" : "Alt");

  if (!mac) {
    const order = ["Ctrl", "Win", "Alt", "Shift"];
    modifiers.sort((left, right) => order.indexOf(left) - order.indexOf(right));
  }
  const deduped = modifiers.filter((item, index) => modifiers.indexOf(item) === index);
  return [...deduped, displayKeyName(parsed.key, platform)];
}

export function formatShortcutLabel(
  combo: string,
  platform: ShortcutPlatform = detectShortcutPlatform(),
): string {
  return formatShortcutCombo(combo, platform).join(platform === "mac" ? "" : "+");
}

export function keyboardEventToShortcutCombo(
  event: ShortcutEventLike,
  platform?: ShortcutPlatform,
): string | null {
  if (!event || event.isComposing || event.keyCode === 229) {
    return null;
  }
  const rawKey = String(event.key ?? "");
  if (!rawKey) {
    return null;
  }
  const lowerKey = rawKey.toLowerCase();
  if (MODIFIER_KEYS.has(lowerKey) || lowerKey === "dead" || lowerKey === "unidentified") {
    return null;
  }

  const parts: string[] = [];
  if (platform === "mac") {
    if (event.metaKey) parts.push("mod");
    if (event.ctrlKey) parts.push("ctrl");
  } else if (platform === "other") {
    if (event.ctrlKey) parts.push("mod");
    if (event.metaKey) parts.push("meta");
  } else {
    if (event.metaKey || event.ctrlKey) parts.push("mod");
    if (event.metaKey && event.ctrlKey) parts.push("ctrl");
  }
  if (event.shiftKey) parts.push("shift");
  if (event.altKey) parts.push("alt");

  const key =
    lowerKey === " " || lowerKey === "spacebar"
      ? "space"
      : lowerKey === "+"
        ? "plus"
        : lowerKey === "esc"
          ? "escape"
          : lowerKey;
  return normalizeShortcutCombo([...parts, key].join("+"));
}

export function keyboardEventComboCandidates(
  event: ShortcutEventLike,
  platform?: ShortcutPlatform,
): readonly string[] {
  const primary = keyboardEventToShortcutCombo(event, platform);
  if (!primary) {
    return [];
  }
  const candidates = [primary];
  if (platform !== "mac" && event.ctrlKey && !event.metaKey && primary.startsWith("mod+")) {
    candidates.push(`ctrl+${primary.slice(4)}`);
  }
  if (platform === undefined && event.metaKey && !event.ctrlKey) {
    candidates.push(`meta+${primary.startsWith("mod+") ? primary.slice(4) : primary}`);
  }
  return [...new Set(candidates)];
}

export function defaultBindingMap(): Record<string, string> {
  const bindings: Record<string, string> = {};
  for (const definition of SHORTCUT_DEFINITIONS) {
    for (const combo of definition.defaultCombos) {
      const normalized = normalizeShortcutCombo(combo);
      if (normalized) {
        bindings[normalized] = definition.actionId;
      }
    }
  }
  return bindings;
}

export function sanitizeShortcutOverrides(raw: unknown): Record<string, string> {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) {
    return {};
  }
  const result: Record<string, string> = {};
  for (const [rawCombo, rawAction] of Object.entries(raw as Record<string, unknown>)) {
    if (rawCombo === "__proto__" || rawCombo === "constructor" || rawCombo === "prototype") {
      continue;
    }
    const combo = normalizeShortcutCombo(rawCombo);
    const action = typeof rawAction === "string" ? rawAction.trim() : "";
    if (!combo || !action) {
      continue;
    }
    result[combo] = storedActions.get(action) ?? action;
  }
  return result;
}

// 配置中的 ctrl+ 在 Mac 上独立于 mod+，在 Windows/Linux 上与之共用一个物理键。
// 显示、冲突判断和分发必须比较同一组合。存储仍保留原平台的默认键拼写。
function physicalCombo(combo: string, platform?: ShortcutPlatform): string {
  if (platform === "other") {
    return combo.replace(/^(?:mod\+)?ctrl\+/, "mod+");
  }
  if (platform === "mac" && combo.includes("meta+")) {
    return normalizeShortcutCombo(combo.replace("meta+", "mod+"));
  }
  return combo;
}

export function effectiveBindingMap(
  overrides: Readonly<Record<string, string>>,
  platform?: ShortcutPlatform,
): Record<string, string> {
  const mapped: Record<string, string> = {};
  const normalized = sanitizeShortcutOverrides(overrides);
  const custom = new Set(Object.values(normalized));
  // 旧版本没有 ⌘J 等兼容别名。旧改键已存在时，不能把新增默认键重新激活。
  for (const [combo, action] of Object.entries(defaultBindingMap())) {
    if (!custom.has(action)) mapped[physicalCombo(combo, platform)] = action;
  }
  // Windows 旧档会同时存在已禁用的 mod+ 和新录入的 ctrl+，明确绑定优先。
  for (const [combo, action] of Object.entries(normalized)) {
    if (action === DISABLED_BINDING) delete mapped[physicalCombo(combo, platform)];
  }
  for (const [combo, action] of Object.entries(normalized)) {
    if (action !== DISABLED_BINDING) mapped[physicalCombo(combo, platform)] = action;
  }
  return mapped;
}

export function buildShortcutActionViews(
  overrides: Readonly<Record<string, string>>,
  platform: ShortcutPlatform = detectShortcutPlatform(),
  explorerEnabled = false,
): readonly ShortcutActionView[] {
  const normalized = sanitizeShortcutOverrides(overrides);
  const merged = effectiveBindingMap(normalized, platform);
  const custom = new Set(Object.values(normalized));
  return SHORTCUT_DEFINITIONS.filter(definition =>
    explorerEnabled || definition.actionId !== "view.explorer",
  ).map(({ actionId, label }) => {
    const combo = Object.keys(merged).find(key => merged[key] === actionId) ?? null;
    return {
      actionId,
      label,
      combo,
      keycaps: combo ? formatShortcutCombo(combo, platform) : [],
      custom: !!combo && custom.has(actionId),
      unbound: !combo,
    };
  });
}

/**
 * 抢占别人的默认键时只覆盖该键，移走后自然回退。自己的所有旧键（包括
 * 兼容别名）都要解除。即使默认键正被别人占用，仍以主动改键为准。
 */
export function applyShortcutRebind(
  overrides: Readonly<Record<string, string>>,
  actionId: string,
  newCombo: string,
  platform: ShortcutPlatform = detectShortcutPlatform(),
): Record<string, string> {
  const next = sanitizeShortcutOverrides(overrides);
  const combo = physicalCombo(normalizeShortcutCombo(newCombo), platform);
  if (!combo) return next;
  for (const [key, action] of Object.entries(next)) {
    if (action === actionId || physicalCombo(key, platform) === combo) delete next[key];
  }
  for (const key of getShortcutDefinition(actionId)?.defaultCombos ?? []) {
    if (physicalCombo(key, platform) !== combo && !Object.hasOwn(next, key)) {
      next[key] = DISABLED_BINDING;
    }
  }
  next[combo] = actionId;
  return next;
}

export function resolveShortcutActionId(
  event: ShortcutEventLike,
  bindings: Readonly<Record<string, string>>,
  platform?: ShortcutPlatform,
): string | null {
  if (!event || event.defaultPrevented || event.isComposing || event.keyCode === 229) {
    return null;
  }
  for (const combo of keyboardEventComboCandidates(event, platform)) {
    const action = bindings[combo];
    if (action && action !== DISABLED_BINDING) {
      return action;
    }
  }
  return null;
}

export function getShortcutDefinition(actionId: string): ShortcutDefinition | undefined {
  return SHORTCUT_DEFINITIONS.find((definition) => definition.actionId === actionId);
}

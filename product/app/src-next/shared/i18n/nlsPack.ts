/**
 * Monaco 自带界面文案（右键菜单、查找框、悬浮提示、命令面板）的语言包加载。
 *
 * 为什么必须赶在 `import("monaco-editor")` 之前完成：
 * monaco 的 ESM 包在**模块求值**时调用 `localize2(索引, "英文兜底")` 注册动作与菜单标题，
 * 查的是 `globalThis._VSCODE_NLS_MESSAGES`。模块求值后再设全局已经晚了，菜单标题不会更新。
 * 因此所有加载 Monaco 的入口（workers/monacoWorkers.ts 与 EditorPanel 默认加载器）都必须
 * 先 `await ensureMonacoNlsLoaded()`，再由它 `import("monaco-editor")`。
 *
 * 为什么不能只靠语言包模块的副作用：
 * ESM 模块只求值一次。同一页面里 zh-CN → en-US → zh-CN 来回切时，第二次 import zh-cn
 * 命中模块缓存，不会再给全局赋值；若只依赖副作用，切回中文后 Monaco 菜单会静默退回英文。
 * 这里把首次读到的消息表缓存下来，后续切换直接重新灌入。
 *
 * 缺资源回退：
 * 语言包动态 import 失败（构建缺 chunk、资源 404）时吞掉错误并清空全局，让 Monaco 使用
 * 内置英文兜底；应用照常启动，绝不因为编辑器菜单翻译失败而白屏。
 */
import {
  normalizeLocale,
  resolveInitialLocale,
  type LocaleStorageLike,
  type UiLocale,
} from "./locales";
import { getLocale } from "./store";

export const MONACO_NLS_LANGUAGE: Readonly<Record<UiLocale, string>> = Object.freeze({
  "zh-CN": "zh-cn",
  "en-US": "",
});

type MonacoNlsLoader = () => Promise<unknown>;

const MONACO_NLS_LOADERS: Partial<Record<UiLocale, MonacoNlsLoader>> = {
  "zh-CN": () => import("monaco-editor/esm/nls.messages.zh-cn.js"),
};

type NlsGlobal = typeof globalThis & {
  _VSCODE_NLS_MESSAGES?: unknown;
  _VSCODE_NLS_LANGUAGE?: string;
};

const packCache = new Map<UiLocale, unknown>();
const inFlight = new Map<UiLocale, Promise<boolean>>();

export interface LoadMonacoNlsOptions {
  /** 测试注入：替换语言包加载器以验证缺资源回退。 */
  readonly load?: MonacoNlsLoader;
  /** 未显式给 locale 时用来独立解析落盘语言（不依赖 initLocale 已跑过）。 */
  readonly storage?: LocaleStorageLike | null;
}

function clearNlsGlobals(): void {
  const target = globalThis as NlsGlobal;
  delete target._VSCODE_NLS_MESSAGES;
  delete target._VSCODE_NLS_LANGUAGE;
}

function applyNlsGlobals(locale: UiLocale, messages: unknown): void {
  const target = globalThis as NlsGlobal;
  if (locale === "en-US") {
    // Monaco 的兜底就是英文；清空全局避免残留上一次的中文包。
    clearNlsGlobals();
    return;
  }
  target._VSCODE_NLS_MESSAGES = messages;
  target._VSCODE_NLS_LANGUAGE = MONACO_NLS_LANGUAGE[locale] ?? "";
}

/** 与首帧 initLocale 同一判据，但不依赖它已经执行。 */
export function monacoNlsLocale(storage?: LocaleStorageLike | null): UiLocale {
  return resolveInitialLocale(storage).locale;
}

/**
 * 把目标语言的语言包灌进全局。返回实际生效的语言标签；资源缺失时返回 `""` 并清空全局
 * （Monaco 留在英文兜底）。
 */
export async function loadMonacoNls(
  locale?: UiLocale | string,
  options: LoadMonacoNlsOptions = {},
): Promise<string> {
  const target = normalizeLocale(
    locale ?? monacoNlsLocale(options.storage),
    "zh-CN",
  );
  if (target === "en-US") {
    applyNlsGlobals(target, undefined);
    return target;
  }
  if (!options.load && packCache.has(target)) {
    applyNlsGlobals(target, packCache.get(target));
    return target;
  }
  const loader = options.load ?? MONACO_NLS_LOADERS[target];
  if (!loader) {
    clearNlsGlobals();
    return "";
  }
  // 先清空，确保 loader 失败时不会把上一种语言的表误当成本次结果，也保证缺资源明确回退英文。
  clearNlsGlobals();
  try {
    await loader();
    const targetGlobal = globalThis as NlsGlobal;
    const messages = targetGlobal._VSCODE_NLS_MESSAGES;
    if (!Array.isArray(messages)) {
      clearNlsGlobals();
      return "";
    }
    const snapshot = messages.slice();
    if (!options.load) {
      packCache.set(target, snapshot);
    }
    applyNlsGlobals(target, snapshot);
    return target;
  } catch {
    clearNlsGlobals();
    return "";
  }
}

/**
 * 幂等确保当前（或指定）语言的 Monaco 语言包已灌入；并发调用共享同一发请求。
 */
export async function ensureMonacoNlsLoaded(locale?: UiLocale): Promise<boolean> {
  const target = locale ?? getLocale();
  if (target === "en-US") {
    await loadMonacoNls(target);
    return true;
  }
  if (packCache.has(target)) {
    applyNlsGlobals(target, packCache.get(target));
    return true;
  }
  const existing = inFlight.get(target);
  if (existing) {
    return existing;
  }
  const job = loadMonacoNls(target).then((applied) => applied === target);
  inFlight.set(target, job);
  try {
    return await job;
  } finally {
    inFlight.delete(target);
  }
}

export interface GuardedMonacoLoadOptions {
  readonly locale?: UiLocale;
  readonly loadNls?: MonacoNlsLoader;
}

/**
 * 真实加载顺序守卫：先等 NLS 语言包，再调用 Monaco 主模块 import。
 * 即使语言包缺失也继续加载 Monaco（英文兜底），不阻塞编辑器。
 */
export async function loadMonacoRuntimeGuarded<T>(
  importMonaco: () => Promise<T>,
  options: GuardedMonacoLoadOptions = {},
): Promise<T> {
  const target = options.locale ?? getLocale();
  await loadMonacoNls(
    target,
    options.loadNls ? { load: options.loadNls } : {},
  );
  return importMonaco();
}

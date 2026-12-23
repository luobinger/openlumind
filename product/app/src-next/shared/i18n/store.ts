/**
 * 轻量同步语言状态与持久化。
 *
 * 设计取舍：
 * - 不扫描 DOM 做文本替换（老前端的 MutationObserver 方案在流式输出时会反复遍历整棵树），
 *   改由 React 组件订阅 `useLocale()` 重渲染；数据模块（菜单解析等）显式接收 locale。
 * - `initLocale()` 必须在首帧 React 提交前同步执行：它同时决定 `<html lang>` 与首屏词条，
 *   晚一步就会先闪一帧默认语言。
 * - `setLocale()` 立即落盘到 `openlumind.locale`，并把规范化后的值写回
 *   `openlumind.general.v1` 由设置页自己的偏好链路负责，store 不越权改写别的偏好文件。
 */
import {
  LOCALE_STORAGE_KEY,
  normalizeLocale,
  resolveInitialLocale,
  resolveStorage,
  type LocaleStorageLike,
  type UiLocale,
} from "./locales";
import { enUS } from "./messages.en-US";
import { zhCN, type MessageKey } from "./messages.zh-CN";

export type TranslateParams = Record<string, string | number | boolean | null | undefined>;

const CATALOGS: Readonly<Record<UiLocale, Readonly<Record<string, string>>>> = {
  "zh-CN": zhCN,
  "en-US": enUS,
};

let currentLocale: UiLocale = "zh-CN";
const listeners = new Set<() => void>();

export function getLocale(): UiLocale {
  return currentLocale;
}

export function subscribeLocale(listener: () => void): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

function notifyLocaleChanged(): void {
  for (const listener of Array.from(listeners)) {
    try {
      listener();
    } catch {
      // 单个订阅者失败不能阻断其它组件刷新语言。
    }
  }
}

export function translateFor(
  locale: UiLocale,
  key: MessageKey | string,
  params?: TranslateParams,
): string {
  const catalog = CATALOGS[locale] ?? CATALOGS["zh-CN"];
  let text = catalog[key] ?? CATALOGS["zh-CN"][key] ?? key;
  if (params) {
    for (const [name, value] of Object.entries(params)) {
      // 函数替换：值里带 `$` 时不会被当成正则替换占位符。
      text = text.replaceAll(`{${name}}`, () => String(value ?? ""));
    }
  }
  return text;
}

export function t(
  key: MessageKey | string,
  params?: TranslateParams,
  locale: UiLocale = currentLocale,
): string {
  return translateFor(locale, key, params);
}

export interface LocaleDocumentRoot {
  lang?: string;
  setAttribute?(name: string, value: string): void;
  dataset?: Record<string, string | undefined>;
}

function defaultDocumentRoot(): LocaleDocumentRoot | null {
  try {
    const doc = (globalThis as { document?: { documentElement?: LocaleDocumentRoot } }).document;
    return doc?.documentElement ?? null;
  } catch {
    return null;
  }
}

export function applyLocaleToDocument(
  locale: UiLocale,
  root?: LocaleDocumentRoot | null,
): void {
  const target = root !== undefined ? root : defaultDocumentRoot();
  if (!target) {
    return;
  }
  if (typeof target.setAttribute === "function") {
    target.setAttribute("lang", locale);
  } else {
    target.lang = locale;
  }
  if (target.dataset) {
    target.dataset.olLocale = locale;
  }
}

export function persistLocale(
  locale: UiLocale,
  storage?: LocaleStorageLike | null,
): boolean {
  const target = resolveStorage(storage);
  if (!target || typeof target.setItem !== "function") {
    return false;
  }
  try {
    target.setItem(LOCALE_STORAGE_KEY, locale);
    return true;
  } catch {
    return false;
  }
}

export interface InitLocaleOptions {
  readonly storage?: LocaleStorageLike | null;
  readonly root?: LocaleDocumentRoot | null;
}

/**
 * 首帧同步初始化：恢复落盘偏好 → 设置 `<html lang>` → 通知订阅者。
 * 返回值是规范化后的实际语言，便于启动层/测试核对。
 */
export function initLocale(options: InitLocaleOptions = {}): UiLocale {
  const storage = resolveStorage(options.storage);
  const resolved = resolveInitialLocale(storage);
  const changed = resolved.locale !== currentLocale;
  currentLocale = resolved.locale;
  // 首次启动没有明确选择，不落盘默认值，以免抢占之后的离线导入。
  if (resolved.source === "general-settings" || (resolved.source === "locale-key" && resolved.raw !== resolved.locale)) {
    persistLocale(resolved.locale, storage);
  }
  applyLocaleToDocument(currentLocale, options.root);
  if (changed) {
    notifyLocaleChanged();
  }
  return currentLocale;
}

export interface SetLocaleOptions {
  readonly storage?: LocaleStorageLike | null;
  readonly root?: LocaleDocumentRoot | null;
  readonly persist?: boolean;
}

/**
 * 切换语言：同步更新内存状态、`<html lang>` 与 localStorage，并通知 React 订阅者重渲染。
 * 传入非法值会收敛到 zh-CN，绝不把未翻译语言写进界面。
 */
export function setLocale(locale: unknown, options: SetLocaleOptions = {}): UiLocale {
  const next = normalizeLocale(locale, "zh-CN");
  const changed = next !== currentLocale;
  currentLocale = next;
  if (options.persist !== false) {
    persistLocale(next, resolveStorage(options.storage));
  }
  applyLocaleToDocument(next, options.root);
  if (changed) {
    notifyLocaleChanged();
  }
  return next;
}

export interface LocaleStorageEventLike {
  readonly key: string | null;
  readonly newValue?: string | null;
}

export interface LocaleStorageWindowLike {
  addEventListener(type: "storage", listener: (event: LocaleStorageEventLike) => void): void;
  removeEventListener(type: "storage", listener: (event: LocaleStorageEventLike) => void): void;
}

export interface SubscribeLocaleStorageOptions {
  readonly storage?: LocaleStorageLike | null;
  readonly root?: LocaleDocumentRoot | null;
  readonly windowTarget?: LocaleStorageWindowLike | null;
}

function resolveDefaultLocaleWindowTarget(): LocaleStorageWindowLike | null {
  const win = (globalThis as { window?: LocaleStorageWindowLike }).window;
  if (
    win &&
    typeof win.addEventListener === "function" &&
    typeof win.removeEventListener === "function"
  ) {
    return win;
  }
  return null;
}

/**
 * 监听跨窗口 `openlumind.locale` 变更并同步刷新当前窗口语言。
 * 收到 storage 事件后绝不回写 storage，避免多窗口写风暴。
 */
export function subscribeLocaleStorage(
  options: SubscribeLocaleStorageOptions = {},
): () => void {
  const windowTarget =
    options.windowTarget !== undefined
      ? options.windowTarget
      : options.storage === undefined
        ? resolveDefaultLocaleWindowTarget()
        : null;
  if (!windowTarget) {
    return () => {};
  }
  const onStorageEvent = (event: LocaleStorageEventLike): void => {
    if (event.key !== null && event.key !== LOCALE_STORAGE_KEY) {
      return;
    }
    const resolved = resolveInitialLocale(resolveStorage(options.storage));
    setLocale(resolved.locale, { persist: false, root: options.root });
  };
  windowTarget.addEventListener("storage", onStorageEvent);
  return () => {
    windowTarget.removeEventListener("storage", onStorageEvent);
  };
}

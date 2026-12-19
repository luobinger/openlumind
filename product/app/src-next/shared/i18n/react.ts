import { useCallback, useMemo, useSyncExternalStore } from "react";
import type { UiLocale } from "./locales";
import { getLocale, subscribeLocale, translateFor, type TranslateParams } from "./store";
import type { MessageKey } from "./messages.zh-CN";

export interface UseI18nResult {
  readonly locale: UiLocale;
  readonly t: (key: MessageKey | string, params?: TranslateParams) => string;
}

export function useLocale(): UiLocale {
  return useSyncExternalStore(subscribeLocale, getLocale, getLocale);
}

/**
 * 组件内订阅当前语言：`setLocale()` 后自动重渲染，`t` 跟随当前 locale。
 */
export function useI18n(): UseI18nResult {
  const locale = useLocale();
  const translate = useCallback(
    (key: MessageKey | string, params?: TranslateParams) =>
      translateFor(locale, key, params),
    [locale],
  );
  return useMemo(() => ({ locale, t: translate }), [locale, translate]);
}

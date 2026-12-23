export {
  GENERAL_SETTINGS_STORAGE_KEY,
  LOCALE_STORAGE_KEY,
  SUPPORTED_LOCALES,
  isSupportedLocale,
  normalizeLocale,
  resolveInitialLocale,
  resolveStorage,
  type LocaleStorageLike,
  type ResolvedInitialLocale,
  type UiLocale,
} from "./locales";

export {
  applyLocaleToDocument,
  getLocale,
  initLocale,
  persistLocale,
  setLocale,
  subscribeLocale,
  subscribeLocaleStorage,
  t,
  translateFor,
  type InitLocaleOptions,
  type LocaleDocumentRoot,
  type LocaleStorageEventLike,
  type LocaleStorageWindowLike,
  type SetLocaleOptions,
  type SubscribeLocaleStorageOptions,
  type TranslateParams,
} from "./store";

export {
  ensureMonacoNlsLoaded,
  loadMonacoNls,
  loadMonacoRuntimeGuarded,
  monacoNlsLocale,
  MONACO_NLS_LANGUAGE,
  type GuardedMonacoLoadOptions,
  type LoadMonacoNlsOptions,
} from "./nlsPack";

export { useI18n, useLocale, type UseI18nResult } from "./react";
export type { MessageKey } from "./messages.zh-CN";

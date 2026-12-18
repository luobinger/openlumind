/**
 * 极薄 React 19 hook：通过 useSyncExternalStore 订阅脱离 React 的 preferencesStore。
 */

import { useSyncExternalStore } from "react";
import { preferencesStore, type PreferencesStore } from "./preferencesStore";
import type { PreferencesSnapshot } from "./types";

export function usePreferences(
  store: PreferencesStore = preferencesStore,
): PreferencesSnapshot {
  return useSyncExternalStore(
    (onStoreChange) => {
      const sub = store.subscribe(onStoreChange);
      return () => sub.dispose();
    },
    () => store.getSnapshot(),
    () => store.getSnapshot(),
  );
}

import { useCallback, useEffect, useRef, useSyncExternalStore } from "react";
import type { ChatStore, ChatStoreState } from "../engine";

/**
 * 极薄 React 19 外部状态订阅 Hook。
 * 在浏览器环境通过 `requestAnimationFrame` 合帧刷新，保证高频 SSE 吐字不卡顿整页。
 */
export function useChatStore(store: ChatStore): ChatStoreState {
  const rafIdRef = useRef<number | null>(null);

  useEffect(() => {
    return () => {
      if (rafIdRef.current !== null && typeof globalThis.cancelAnimationFrame === "function") {
        globalThis.cancelAnimationFrame(rafIdRef.current);
        rafIdRef.current = null;
      }
    };
  }, []);

  const subscribe = useCallback(
    (onStoreChange: () => void) => {
      const unsubscribe = store.subscribe(() => {
        if (typeof globalThis.requestAnimationFrame !== "function") {
          onStoreChange();
          return;
        }
        if (rafIdRef.current !== null) {
          return;
        }
        rafIdRef.current = globalThis.requestAnimationFrame(() => {
          rafIdRef.current = null;
          onStoreChange();
        });
      });
      return () => {
        if (rafIdRef.current !== null && typeof globalThis.cancelAnimationFrame === "function") {
          globalThis.cancelAnimationFrame(rafIdRef.current);
          rafIdRef.current = null;
        }
        unsubscribe();
      };
    },
    [store],
  );

  return useSyncExternalStore(subscribe, store.getSnapshot, store.getSnapshot);
}

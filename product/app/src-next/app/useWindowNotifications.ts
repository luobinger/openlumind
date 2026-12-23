/**
 * 窗口通知栏的派生状态与清空动作（会话错误、拖放错误、更新器消息）。
 * 从 App.tsx 抽出的纯视图逻辑。
 */

import { useCallback, useEffect, useMemo, useState, type Dispatch, type SetStateAction } from "react";
import type { WindowNotification } from "@/app/WindowFrame";
import type { UpdaterState } from "@/core/desktop/updater";

export interface WindowNotificationsOptions {
  readonly updaterState: UpdaterState;
  readonly sessionError: string | null;
  readonly dropError: string | null;
  readonly notificationError: string | null;
  readonly setSessionError: Dispatch<SetStateAction<string | null>>;
  readonly setDropError: Dispatch<SetStateAction<string | null>>;
  readonly setNotificationError: Dispatch<SetStateAction<string | null>>;
}

export function useWindowNotifications(options: WindowNotificationsOptions): {
  readonly notifications: readonly WindowNotification[];
  readonly clear: () => void;
} {
  const {
    updaterState,
    sessionError,
    dropError,
    notificationError,
    setSessionError,
    setDropError,
    setNotificationError,
  } = options;
  const updaterMessage = updaterState.error || updaterState.message;
  const [clearedUpdate, setClearedUpdate] = useState<string | null>(null);
  useEffect(() => setClearedUpdate(null), [updaterMessage, updaterState.status]);
  const notifications = useMemo<WindowNotification[]>(() => {
    const items: WindowNotification[] = [];
    if (sessionError) items.push({ id: "session-error", message: sessionError, tone: "error" });
    if (dropError) items.push({ id: "drop-error", message: dropError, tone: "error" });
    if (notificationError) {
      items.push({ id: "notification-error", message: notificationError, tone: "error" });
    }
    if (updaterMessage && updaterMessage !== clearedUpdate) {
      items.push({
        id: `updater:${updaterState.status}:${updaterMessage}`,
        message: updaterMessage,
        tone: updaterState.error ? "error" : "info",
      });
    }
    return items;
  }, [
    clearedUpdate,
    dropError,
    notificationError,
    sessionError,
    updaterState.error,
    updaterMessage,
    updaterState.status,
  ]);
  const clear = useCallback(() => {
    setSessionError(null);
    setDropError(null);
    setNotificationError(null);
    setClearedUpdate(updaterMessage || null);
  }, [setDropError, setNotificationError, setSessionError, updaterMessage]);
  return { notifications, clear };
}

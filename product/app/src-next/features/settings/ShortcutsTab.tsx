/**
 * 快捷键设置页签：
 * - 与原版一致的单列键位表、逐项「修改」与「全部恢复默认」；
 * - 录入阶段用 capture 监听吞掉按键，Esc 只取消录入，不关闭设置页；
 * - 改键与重置写入 core/shortcuts 的持久化 store，全局分发器立即生效并跨重启保留。
 */

import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
} from "react";
import {
  buildShortcutActionViews,
  detectShortcutPlatform,
  getDefaultShortcutBindingStore,
  keyboardEventToShortcutCombo,
  SHORTCUT_STORE_LOAD_ERROR,
} from "../../core/shortcuts";
import { useI18n, type MessageKey, type TranslateParams } from "../../shared/i18n";
import { isImeComposing } from "../../shared/keyboard";
import { localizeShortcutActionLabel } from "./settingsLocale";
import type { SettingsTabComponentProps } from "./types";
import { useSettingsAnchorReveal } from "../../shared/settingsSearch";
import "./ShortcutsTab.css";

const shortcutStore = getDefaultShortcutBindingStore();

interface ToastState {
  readonly id: number;
  readonly key: MessageKey;
  readonly params?: TranslateParams;
}

export function ShortcutsTab(_props: SettingsTabComponentProps) {
  const { locale, t } = useI18n();
  const snapshot = useSyncExternalStore(
    shortcutStore.subscribe,
    shortcutStore.getSnapshot,
    shortcutStore.getSnapshot,
  );
  const platform = useMemo(() => detectShortcutPlatform(), []);
  const rows = useMemo(
    () => buildShortcutActionViews(snapshot.overrides, platform, snapshot.explorerEnabled),
    [snapshot.overrides, platform, snapshot.explorerEnabled],
  );
  const [recordingActionId, setRecordingActionId] = useState<string | null>(null);
  const [busyActionId, setBusyActionId] = useState<string | null>(null);
  const [resetting, setResetting] = useState(false);
  const [toast, setToast] = useState<ToastState | null>(null);
  const toastTimerRef = useRef<number | null>(null);

  useSettingsAnchorReveal({ pageId: "shortcuts" });

  useEffect(() => {
    void shortcutStore.ensureHydrated();
  }, []);

  useEffect(
    () => () => {
      if (toastTimerRef.current !== null) {
        window.clearTimeout(toastTimerRef.current);
      }
    },
    [],
  );

  const showToast = useCallback((key: MessageKey, params?: TranslateParams) => {
    setToast({ id: Date.now(), key, params });
    if (toastTimerRef.current !== null) {
      window.clearTimeout(toastTimerRef.current);
    }
    toastTimerRef.current = window.setTimeout(() => {
      setToast(null);
      toastTimerRef.current = null;
    }, 1900);
  }, []);

  const commitRebind = useCallback(
    async (actionId: string, combo: string) => {
      setBusyActionId(actionId);
      const result = await shortcutStore.rebindAction(actionId, combo);
      setBusyActionId(null);
      if (!result.ok) {
        showToast("shortcuts.toast.saveFailed", {
          message: result.error ?? t("shortcuts.unknownError"),
        });
      }
    },
    [showToast, t],
  );

  useEffect(() => {
    if (!recordingActionId) {
      return;
    }
    const handleKeyDown = (event: KeyboardEvent) => {
      event.preventDefault();
      event.stopPropagation();
      event.stopImmediatePropagation?.();
      if (isImeComposing(event)) {
        return;
      }
      if (event.key === "Escape") {
        setRecordingActionId(null);
        return;
      }
      const combo = keyboardEventToShortcutCombo(event, platform);
      if (!combo) {
        return;
      }
      const actionId = recordingActionId;
      setRecordingActionId(null);
      void commitRebind(actionId, combo);
    };
    window.addEventListener("keydown", handleKeyDown, true);
    return () => window.removeEventListener("keydown", handleKeyDown, true);
  }, [commitRebind, platform, recordingActionId]);

  const handleReset = async () => {
    if (resetting || busyActionId) {
      return;
    }
    setRecordingActionId(null);
    setResetting(true);
    const result = await shortcutStore.resetAll();
    setResetting(false);
    if (result.ok) {
      showToast("shortcuts.toast.reset");
    } else {
      showToast("shortcuts.toast.resetFailed");
    }
  };

  const interactionBusy = busyActionId !== null || resetting;
  const canEdit = snapshot.hydrated || snapshot.error !== null;

  return (
    <div className="ol-shortcuts-page">
      <header className="tool-head">
        <h2>{t("shortcuts.title")}</h2>
        <p>{t("shortcuts.description")}</p>
      </header>

      {snapshot.error ? (
        <div role="alert" className="ol-shortcuts-error">
          {snapshot.error === SHORTCUT_STORE_LOAD_ERROR
            ? t("shortcuts.loadError")
            : snapshot.error}
        </div>
      ) : null}

      <div className="shortcuts-list">
        {rows.map((row) => {
          const isRecording = recordingActionId === row.actionId;
          const label = localizeShortcutActionLabel(row.actionId, row.label, locale);
          return (
            <div
              className="shortcut-row"
              key={row.actionId}
              data-ol-settings-anchor={`shortcuts:action:${row.actionId}`}
            >
              <div className="shortcut-row__label">
                {label}
                {row.custom ? (
                  <span className="shortcut-row__badge">{t("shortcuts.custom")}</span>
                ) : null}
              </div>
              <div className="shortcut-row__keys">
                {row.unbound ? (
                  <span className="shortcut-row__unbound">{t("shortcuts.unbound")}</span>
                ) : (
                  row.keycaps.map((key, index) => (
                    <kbd key={`${row.actionId}-${index}-${key}`}>{key}</kbd>
                  ))
                )}
              </div>
              <button
                className={`btn btn--sm shortcut-row__change${isRecording ? " is-recording" : ""}`}
                data-shortcut-recording={isRecording ? "true" : undefined}
                type="button"
                disabled={!canEdit || (interactionBusy && !isRecording)}
                aria-label={
                  isRecording
                    ? t("shortcuts.recordingAria", { label })
                    : t("shortcuts.changeAria", { label })
                }
                onClick={() => {
                  if (isRecording) {
                    return;
                  }
                  setRecordingActionId(row.actionId);
                }}
              >
                {isRecording ? t("shortcuts.recording") : t("shortcuts.change")}
              </button>
            </div>
          );
        })}
      </div>

      <div className="tool-actions settings-actions">
        <button
          className="btn"
          type="button"
          data-ol-settings-anchor="shortcuts:reset"
          disabled={!canEdit || interactionBusy}
          onClick={() => void handleReset()}
        >
          {t("shortcuts.resetAll")}
        </button>
      </div>

      {toast ? (
        <div className="toast is-visible" role="status" aria-live="polite">
          {t(toast.key, toast.params)}
        </div>
      ) : null}
    </div>
  );
}

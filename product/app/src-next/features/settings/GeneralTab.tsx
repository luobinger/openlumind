/**
 * 通用设置页签：
 * - 界面语言（持久化 + `ui_language_read` / `ui_language_save`）；
 * - 界面整体缩放（滑块/档位同步 `--ui-zoom` 与 `michael-ide.ui-zoom`）；
 * - 关闭窗口行为（隐藏到后台）、意外退出自动恢复开关、对话时间线开关；
 * - 代理配置（本地持久化 + `proxy_status` / `proxy_set_system_proxy`）。
 */

import { useEffect, useRef, useState, useSyncExternalStore } from "react";
import { ipc, type ProxyStatus } from "../../core/ipc";
import { Badge, Button, Separator, Slider, Switch, cn } from "../../shared/ui";
import {
  UI_ZOOM_MAX,
  UI_ZOOM_MIN,
  UI_ZOOM_PRESETS,
  applyUiZoomToDocument,
  normalizeUiLanguage,
  readGeneralSettings,
  writeGeneralSettings,
  type GeneralSettingsState,
  type UiLanguage,
} from "./settingsPrefs";
import type { SettingsTabComponentProps } from "./types";

function hasTauriRuntime(): boolean {
  if (typeof globalThis === "undefined") {
    return false;
  }
  const scope = globalThis as { __TAURI_INTERNALS__?: unknown; __TAURI__?: unknown };
  return Boolean(scope.__TAURI_INTERNALS__ || scope.__TAURI__);
}

const noSubscription = () => () => {};

export function GeneralTab({ generalPort, storage }: SettingsTabComponentProps) {
  const [localState, setState] = useState<GeneralSettingsState>(() =>
    readGeneralSettings(storage),
  );
  const prefs = generalPort?.preferences;
  const state = useSyncExternalStore(
    prefs?.subscribe ?? noSubscription,
    prefs?.getSnapshot ?? (() => localState),
    prefs?.getSnapshot ?? (() => localState),
  );
  const languageRevision = useRef(0);
  const [proxyStatus, setProxyStatus] = useState<ProxyStatus | null>(null);
  const [statusMessage, setStatusMessage] = useState<string | null>(null);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);

  const readLanguage = generalPort?.readUiLanguage ?? (hasTauriRuntime() ? () => ipc.platformB1.uiLanguageRead() : undefined);
  const saveLanguage =
    generalPort?.saveUiLanguage ??
    (hasTauriRuntime()
      ? (language: UiLanguage) => ipc.platformB1.uiLanguageSave({ language, source: "user" })
      : undefined);
  const readProxyStatus =
    generalPort?.getProxyStatus ?? (hasTauriRuntime() ? () => ipc.proxy.status() : undefined);
  const setSystemProxy =
    generalPort?.setSystemProxy ??
    (hasTauriRuntime()
      ? (args: { enable: boolean; port: number }) => ipc.proxy.setSystemProxy(args)
      : undefined);

  useEffect(() => {
    let cancelled = false;
    const revision = languageRevision.current;
    if (readLanguage) {
      readLanguage()
        .then((res) => {
          if (cancelled || !res || typeof res !== "object") {
            return;
          }
          const rawLang = (res as { language?: unknown }).language;
          if (!rawLang) {
            return;
          }
          const lang = normalizeUiLanguage(rawLang);
          if (languageRevision.current === revision && lang !== state.language) {
            updateState({ language: lang });
          }
        })
        .catch(() => {
          // 忽略非桌面环境或未初始化文件
        });
    }
    if (readProxyStatus) {
      readProxyStatus()
        .then((status) => {
          if (!cancelled) {
            setProxyStatus(status);
          }
        })
        .catch(() => {
          if (!cancelled) {
            setProxyStatus(null);
          }
        });
    }
    return () => {
      cancelled = true;
    };
    // 仅在挂载或端口变化时读取一次宿主状态
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [generalPort, storage]);

  const updateState = (patch: Partial<GeneralSettingsState>, notice?: string) => {
    setErrorMessage(null);
    if (prefs) {
      prefs.update(patch);
    } else {
      const next = writeGeneralSettings({ ...state, ...patch }, storage);
      setState(next);
      generalPort?.onChange?.(next);
    }
    if (notice) {
      setStatusMessage(notice);
    }
  };

  const handleLanguageChange = async (language: UiLanguage) => {
    languageRevision.current++;
    updateState({ language }, "界面语言偏好已保存。");
    if (saveLanguage) {
      try {
        await saveLanguage(language);
      } catch (error) {
        setErrorMessage(
          `同步语言设置到宿主失败：${error instanceof Error ? error.message : String(error)}`,
        );
      }
    }
  };

  const handleZoomChange = (nextZoom: number) => {
    const applied = applyUiZoomToDocument(nextZoom, storage);
    updateState({ uiZoom: applied }, `已应用界面缩放 ${Math.round(applied * 100)}%。`);
  };

  const handleToggleSystemProxy = async (enable: boolean) => {
    updateState({ proxyEnabled: enable });
    if (setSystemProxy) {
      try {
        await setSystemProxy({ enable, port: state.proxyPort });
        setStatusMessage(enable ? "已请求启用系统代理。" : "已请求关闭系统代理。");
      } catch (error) {
        setErrorMessage(
          `切换系统代理失败：${error instanceof Error ? error.message : String(error)}`,
        );
      }
    } else {
      setStatusMessage("已保存代理配置偏好（桌面端启动后可联动系统代理）。");
    }
  };

  return (
    <div className="mx-auto flex w-full max-w-[880px] flex-col gap-5 pb-8">
      <header className="flex flex-wrap items-end justify-between gap-3 border-b border-[var(--ol-line)] pb-3.5">
        <div>
          <h2 className="text-[22px] font-semibold leading-tight tracking-[-0.015em] text-[var(--ol-ink)]">
            通用
          </h2>
          <p className="mt-1 text-[13px] text-[var(--ol-muted)]">
            管理界面语言、整体缩放、窗口驻留、崩溃自动恢复与网络代理设置。
          </p>
        </div>
        {statusMessage ? (
          <span role="status" className="text-xs text-[var(--ol-muted)]">
            {statusMessage}
          </span>
        ) : null}
      </header>

      {errorMessage ? (
        <div
          role="alert"
          className="rounded-[12px] border border-[var(--ol-danger-border)] bg-[var(--ol-danger-bg)] px-4 py-2.5 text-[12.5px] text-[var(--ol-danger)]"
        >
          {errorMessage}
        </div>
      ) : null}

      <section className="flex flex-col gap-4 rounded-[12px] border border-[var(--ol-line)] bg-[var(--ol-card)] p-5">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h3 className="text-[14px] font-semibold text-[var(--ol-ink)]">界面语言</h3>
            <p className="mt-0.5 text-xs text-[var(--ol-muted)]">
              偏好持久化至 ~/.openlumind/ui-language.json，并与界面菜单同步。
            </p>
          </div>
          <div
            role="group"
            aria-label="界面语言"
            className="inline-flex rounded-[9px] border border-[var(--ol-line)] bg-[var(--ol-paper)] p-0.5"
          >
            {(
              [
                { id: "zh-CN", label: "简体中文" },
                { id: "en-US", label: "English" },
              ] as const
            ).map((opt) => {
              const active = state.language === opt.id;
              return (
                <button
                  key={opt.id}
                  type="button"
                  aria-pressed={active}
                  onClick={() => void handleLanguageChange(opt.id)}
                  className={cn(
                    "cursor-pointer rounded-[7px] px-3 py-1 text-xs font-medium transition-colors",
                    active
                      ? "bg-[var(--ol-selected)] text-[var(--ol-ink)]"
                      : "text-[var(--ol-muted)] hover:text-[var(--ol-ink)]",
                  )}
                >
                  {opt.label}
                </button>
              );
            })}
          </div>
        </div>

        <Separator />

        <div className="flex flex-col gap-3">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div>
              <h3 className="text-[14px] font-semibold text-[var(--ol-ink)]">
                界面整体缩放
              </h3>
              <p className="mt-0.5 text-xs text-[var(--ol-muted)]">
                同步更新 --ui-zoom 与持久化键 michael-ide.ui-zoom，首帧即生效。
              </p>
            </div>
            <Slider
              aria-label="界面整体缩放"
              min={UI_ZOOM_MIN}
              max={UI_ZOOM_MAX}
              step={0.05}
              value={state.uiZoom}
              valueText={`${Math.round(state.uiZoom * 100)}%`}
              onChange={(e) => handleZoomChange(Number(e.currentTarget.value))}
            />
          </div>

          <div className="flex flex-wrap items-center gap-1.5">
            {UI_ZOOM_PRESETS.map((preset) => {
              const active = Math.abs(state.uiZoom - preset) < 0.01;
              return (
                <button
                  key={preset}
                  type="button"
                  aria-pressed={active}
                  onClick={() => handleZoomChange(preset)}
                  className={cn(
                    "cursor-pointer rounded-full border px-2.5 py-0.5 text-[11.5px] font-medium tabular-nums transition-colors",
                    active
                      ? "border-[var(--accent-solid)] bg-[var(--ol-selected)] text-[var(--ol-ink)]"
                      : "border-[var(--ol-line)] bg-[var(--ol-paper)] text-[var(--ol-muted)] hover:text-[var(--ol-ink)]",
                  )}
                >
                  {Math.round(preset * 100)}%
                </button>
              );
            })}
          </div>
        </div>
      </section>

      <section className="flex flex-col gap-4 rounded-[12px] border border-[var(--ol-line)] bg-[var(--ol-card)] p-5">
        <div className="flex items-center justify-between gap-4">
          <div>
            <h3 className="text-[14px] font-semibold text-[var(--ol-ink)]">
              关闭窗口时隐藏到后台
            </h3>
            <p className="mt-0.5 text-xs text-[var(--ol-muted)]">
              macOS 下点击关闭按钮保留后台会话与网关连接，按 ⌘Q 完全退出。
            </p>
          </div>
          <Switch
            aria-label="关闭窗口时隐藏到后台"
            checked={state.closeToBackground}
            onCheckedChange={(checked) =>
              updateState({ closeToBackground: checked }, "窗口关闭行为已更新。")
            }
          />
        </div>

        <Separator />

        <div className="flex items-center justify-between gap-4">
          <div>
            <h3 className="text-[14px] font-semibold text-[var(--ol-ink)]">
              意外退出自动恢复
            </h3>
            <p className="mt-0.5 text-xs text-[var(--ol-muted)]">
              重启后自动恢复上次未完成的会话标签与工作区上下文。
            </p>
          </div>
          <Switch
            aria-label="意外退出自动恢复"
            checked={state.autoRecoverOnCrash}
            onCheckedChange={(checked) =>
              updateState({ autoRecoverOnCrash: checked }, "自动恢复偏好已更新。")
            }
          />
        </div>

        <Separator />

        <div className="flex items-center justify-between gap-4">
          <div>
            <h3 className="text-[14px] font-semibold text-[var(--ol-ink)]">
              显示对话时间线
            </h3>
            <p className="mt-0.5 text-xs text-[var(--ol-muted)]">
              在长对话右侧展示快速跳转时间线索引节点。
            </p>
          </div>
          <Switch
            aria-label="显示对话时间线"
            checked={state.showTimeline}
            onCheckedChange={(checked) =>
              updateState({ showTimeline: checked }, "对话时间线开关已更新。")
            }
          />
        </div>

        <Separator />

        <div className="flex items-center justify-between gap-4">
          <div>
            <h3 className="text-[14px] font-semibold text-[var(--ol-ink)]">
              后台系统通知
            </h3>
            <p className="mt-0.5 text-xs text-[var(--ol-muted)]">
              桌面窗口失焦时，回复用时达到 10 秒或有待审批操作时发送系统通知。
            </p>
          </div>
          <Switch
            aria-label="后台系统通知"
            checked={state.notificationsEnabled}
            onCheckedChange={(checked) =>
              updateState(
                { notificationsEnabled: checked },
                checked ? "已启用后台系统通知。" : "已关闭后台系统通知。",
              )
            }
          />
        </div>
      </section>

      <section className="flex flex-col gap-4 rounded-[12px] border border-[var(--ol-line)] bg-[var(--ol-card)] p-5">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <div className="flex items-center gap-2">
              <h3 className="text-[14px] font-semibold text-[var(--ol-ink)]">
                网络与系统代理
              </h3>
              <Badge variant={proxyStatus?.running ? "success" : "default"}>
                {proxyStatus ? (proxyStatus.running ? "代理运行中" : "未启动") : "本地偏好"}
              </Badge>
            </div>
            <p className="mt-0.5 text-xs text-[var(--ol-muted)]">
              配置 HTTP/HTTPS 代理地址与本机代理端口，可通过桌面宿主联动系统代理。
            </p>
          </div>
          <Switch
            aria-label="启用系统代理"
            checked={state.proxyEnabled}
            onCheckedChange={(checked) => void handleToggleSystemProxy(checked)}
          />
        </div>

        <div className="grid grid-cols-1 gap-3 sm:grid-cols-[minmax(0,1fr)_140px]">
          <label className="flex flex-col gap-1 text-xs text-[var(--ol-muted)]">
            <span>自定义代理地址（可选）</span>
            <input
              type="url"
              value={state.proxyUrl}
              placeholder="http://127.0.0.1:7890"
              onChange={(e) => updateState({ proxyUrl: e.currentTarget.value })}
              className="h-8 rounded-[8px] border border-[var(--ol-line)] bg-[var(--ol-paper)] px-2.5 text-[13px] text-[var(--ol-ink)] focus:outline-none"
            />
          </label>
          <label className="flex flex-col gap-1 text-xs text-[var(--ol-muted)]">
            <span>代理端口</span>
            <input
              type="number"
              min={1}
              max={65535}
              value={state.proxyPort}
              onChange={(e) =>
                updateState({ proxyPort: Number(e.currentTarget.value) || 8899 })
              }
              className="h-8 rounded-[8px] border border-[var(--ol-line)] bg-[var(--ol-paper)] px-2.5 text-[13px] tabular-nums text-[var(--ol-ink)] focus:outline-none"
            />
          </label>
        </div>

        {readProxyStatus ? (
          <div className="flex justify-end">
            <Button
              variant="secondary"
              size="sm"
              onClick={() => {
                void readProxyStatus()
                  .then((status) => {
                    setProxyStatus(status);
                    setStatusMessage("已刷新代理运行状态。");
                  })
                  .catch((error) => {
                    setErrorMessage(
                      `读取代理状态失败：${error instanceof Error ? error.message : String(error)}`,
                    );
                  });
              }}
            >
              检测代理状态
            </Button>
          </div>
        ) : null}
      </section>
    </div>
  );
}

/**
 * 常规设置页签：
 * - 分组与行顺序对齐原版「语言 / 对话 / 团队 / 离线导入与恢复默认」；
 * - 软件语言是真实接入的偏好：切换即同步应用 `<html lang>`、内存 store、localStorage 与宿主
 *   `ui_language_save`，重载后由 firstFrame.initLocale 恢复；Monaco 自带菜单需下次重载生效；
 * - 其余尚未接入的开关用只读缺口徽标说明，不写无效偏好冒充可用。
 */

import { useEffect, useRef, useState, useSyncExternalStore } from "react";
import { getDefaultShortcutBindingStore } from "../../core/shortcuts";
import { importPreferenceCopy, MAX_PREFERENCE_BYTES } from "./preferenceImport";
import { ipc, isTauriRuntime } from "../../core/ipc";
import { getLocale, setLocale, translateFor, useI18n } from "../../shared/i18n";
import { Button, Switch } from "../../shared/ui";
import {
  SettingsGroupedPage,
  SettingsReadOnlyValue,
  SettingsRow,
  SettingsSelect,
} from "./SettingsSections";
import {
  commitUiLanguagePreference,
  readHostUiLanguage,
} from "./languagePreference";
import {
  applyUiZoomToDocument,
  COUNTRY_CHOICES,
  DEFAULT_GENERAL_SETTINGS,
  normalizeCountryPreference,
  readGeneralSettings,
  writeGeneralSettings,
  type CountryPreference,
  type GeneralSettingsState,
  type UiLanguage,
} from "./settingsPrefs";
import type { SettingsTabComponentProps } from "./types";

const noSubscription = () => () => {};

/**
 * Next 额外提供、旧版常规页没有的入口。保留实现，不删除；
 * 第一阶段按旧版界面复刻时默认隐藏，满足“已写内容先屏蔽”的约束。
 */
const SHOW_NEXT_ONLY_GENERAL_SECTIONS = false;

const LANGUAGE_OPTIONS = [
  { value: "zh-CN", label: "简体中文 (zh-CN)" },
  { value: "en-US", label: "English (en-US)" },
] as const;

function countryFlag(code: string): string {
  return code.replace(/[A-Z]/g, (letter) =>
    String.fromCodePoint(0x1f1e6 + letter.charCodeAt(0) - 65));
}

function countryName(code: string, locale: string): string {
  try {
    return new Intl.DisplayNames([locale], { type: "region" }).of(code) || code;
  } catch {
    return code;
  }
}

export function GeneralTab({
  generalPort,
  appearancePort,
  storage,
}: SettingsTabComponentProps) {
  const { locale, t } = useI18n();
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
  const fileInput = useRef<HTMLInputElement>(null);
  const [importing, setImporting] = useState(false);
  const [importResult, setImportResult] = useState<{ written: number; conflicts: number } | "error" | null>(null);
  const [statusMessage, setStatusMessage] = useState<string | null>(null);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [detectedCountry, setDetectedCountry] = useState<Exclude<CountryPreference, "auto">>("CN");

  const readLanguage =
    generalPort?.readUiLanguage ??
    (isTauriRuntime() ? () => ipc.platformB1.uiLanguageRead() : undefined);
  const saveLanguage =
    generalPort?.saveUiLanguage ??
    (isTauriRuntime()
      ? (language: UiLanguage) =>
          ipc.platformB1.uiLanguageSave({ language, source: "user" })
      : undefined);
  const readCountry =
    generalPort?.readCountry ??
    (isTauriRuntime() ? () => ipc.platformB1.uiGeoCountry() : undefined);

  const updateState = (patch: Partial<GeneralSettingsState>, notice?: string) => {
    setErrorMessage(null);
    if (patch.uiZoom !== undefined) {
      applyUiZoomToDocument(patch.uiZoom, storage);
    }
    // 语言以 store 当前值为准，避免通知/缩放等其它设置写回旧的 general.v1.language。
    const effectivePatch: Partial<GeneralSettingsState> =
      patch.language === undefined ? { ...patch, language: getLocale() } : patch;
    if (prefs) {
      prefs.update(effectivePatch);
    } else {
      const next = writeGeneralSettings({ ...state, ...effectivePatch }, storage);
      setState(next);
      generalPort?.onChange?.(next);
    }
    if (notice) {
      setStatusMessage(notice);
    }
  };

  useEffect(() => {
    let cancelled = false;
    const revision = languageRevision.current;
    if (!readLanguage) {
      return;
    }
    readLanguage()
      .then((res) => {
        if (cancelled || !res || typeof res !== "object") {
          return;
        }
        const nextLanguage = readHostUiLanguage(res);
        if (!nextLanguage) {
          return;
        }
        if (languageRevision.current === revision && nextLanguage !== getLocale()) {
          setLocale(nextLanguage, { storage });
          updateState({ language: nextLanguage });
          setStatusMessage(translateFor(nextLanguage, "general.language.restored"));
        }
      })
      .catch(() => {
        // 非桌面环境或尚未初始化用户语言文件时保持当前本地偏好。
      });
    return () => {
      cancelled = true;
    };
    // 只在端口或存储变化时读取宿主状态。
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [generalPort, storage]);

  useEffect(() => {
    let cancelled = false;
    if (!readCountry) {
      return;
    }
    readCountry()
      .then((result) => {
        if (cancelled || result === null || result === undefined) {
          return;
        }
        const record = typeof result === "object"
          ? result as Record<string, unknown>
          : null;
        const raw = typeof result === "string"
          ? result
          : record?.country ?? record?.countryCode ?? record?.country_code;
        const resolved = normalizeCountryPreference(raw);
        if (resolved !== "auto") {
          setDetectedCountry(resolved);
        }
      })
      .catch(() => {
        // 无系统区域接口时保留 CN 作为展示回退，不写回用户偏好。
      });
    return () => {
      cancelled = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [generalPort, storage]);

  const handleLanguageChange = async (language: UiLanguage, noticeKey?: string) => {
    languageRevision.current += 1;
    setErrorMessage(null);
    const result = await commitUiLanguagePreference(language, {
      applyLocale: (next) => {
        // 同步生效并落盘 openlumind.locale，随后更新 <html lang> 与所有订阅组件。
        setLocale(next, { storage });
      },
      persistGeneral: (patch) => {
        updateState(patch);
      },
      ...(saveLanguage
        ? { saveHost: (next: UiLanguage) => Promise.resolve(saveLanguage(next)) }
        : {}),
    });
    if (result.hostError) {
      setErrorMessage(
        translateFor(
          result.language,
          "general.language.hostSyncFailed",
          { message: result.hostError },
        ),
      );
      return;
    }
    setStatusMessage(translateFor(result.language, noticeKey ?? "general.language.saved"));
  };

  const importCopy = async (file: File) => {
    setImporting(true);
    setImportResult(null);
    setStatusMessage(null);
    setErrorMessage(null);
    try {
      if (file.size > MAX_PREFERENCE_BYTES) throw new Error("Copy too large");
      // Wait for mirror reads, so a late response cannot replace an imported value.
      await prefs?.flush?.();
      const hostLanguage = readLanguage ? readHostUiLanguage(await readLanguage()) : null;
      const result = await importPreferenceCopy(await file.text(), storage, {
        hostLanguage, shortcuts: getDefaultShortcutBindingStore(),
      });
      setImportResult(result);
    } catch {
      // JSON errors may include a fragment of the selected file. Never echo it.
      setImportResult("error");
    } finally {
      setImporting(false);
    }
  };

  const handleResetImplementedDefaults = async () => {
    await handleLanguageChange("zh-CN", "general.reset.status");
    updateState({
      country: "auto",
      uiZoom: 1,
      autoRecoverOnCrash: true,
      showTimeline: false,
      showSendTime: false,
      editor: DEFAULT_GENERAL_SETTINGS.editor,
    });
    appearancePort?.onSetThemeMode("light");
    appearancePort?.onLayout?.("ide");
    appearancePort?.onReset();
    setStatusMessage(translateFor(getLocale(), "general.reset.status"));
  };

  const resolvedCountry = state.country === "auto" ? detectedCountry : state.country;
  const countryOptions = COUNTRY_CHOICES.map((code) => {
    if (code === "auto") {
      return {
        value: code,
        label: t("general.country.option.auto", {
          country: `${countryFlag(resolvedCountry)} ${countryName(resolvedCountry, locale)}`,
        }),
      };
    }
    return {
      value: code,
      label: `${countryFlag(code)} ${countryName(code, locale)}`,
    };
  });

  return (
    <SettingsGroupedPage
      pageId="general"
      title={t("general.title")}
      description={t("general.description")}
      storage={storage}
      status={
        statusMessage || errorMessage ? (
          <span role={errorMessage ? "alert" : "status"} className="text-xs text-[var(--ol-muted)]">
            {errorMessage ?? statusMessage}
          </span>
        ) : null
      }
      sections={[
        {
          title: t("general.section.language"),
          count: 2,
          children: (
            <>
              <SettingsRow
                label={t("general.language.label")}
                hint={t("general.main.languageHint")}
              >
                <SettingsSelect
                  ariaLabel={t("general.language.label")}
                  value={locale}
                  options={LANGUAGE_OPTIONS}
                  onChange={(value) =>
                    void handleLanguageChange(value === "en-US" ? "en-US" : "zh-CN")
                  }
                  data-testid="general-language-select"
                />
              </SettingsRow>
              <SettingsRow
                label={t("general.country.label")}
                hint={t("general.main.countryHint")}
              >
                <SettingsSelect
                  ariaLabel={t("general.country.label")}
                  value={state.country}
                  options={countryOptions}
                  onChange={(value) =>
                    updateState(
                      { country: normalizeCountryPreference(value) },
                      t("general.country.saved"),
                    )
                  }
                  data-testid="general-country-select"
                />
              </SettingsRow>
            </>
          ),
        },
        {
          title: t("general.section.conversation"),
          count: 3,
          children: (
            <>
              <SettingsRow label={t("general.main.timelineLabel")} hint={t("general.main.timelineHint")}>
                <Switch aria-label={t("general.timeline.label")} checked={state.showTimeline}
                  onCheckedChange={showTimeline => updateState({ showTimeline })} />
              </SettingsRow>
              <SettingsRow label={t("general.sendTime.label")} hint={t("general.main.sendTimeHint")}>
                <Switch aria-label={t("general.sendTime.label")} checked={state.showSendTime}
                  onCheckedChange={showSendTime => updateState({ showSendTime })} />
              </SettingsRow>
              <SettingsRow
                label={t("general.main.autoRecoverLabel")}
                hint={t("general.main.autoRecoverHint")}
                detail={t("general.autoRecover.detail")}
              >
                <Switch
                  aria-label={t("general.autoRecover.label")}
                  checked={state.autoRecoverOnCrash}
                  onCheckedChange={(autoRecoverOnCrash) =>
                    updateState({ autoRecoverOnCrash })
                  }
                />
              </SettingsRow>
            </>
          ),
        },
        ...(SHOW_NEXT_ONLY_GENERAL_SECTIONS
          ? [{
              title: t("general.section.window"),
              count: 2,
              children: (
                <>
                  <SettingsRow
                    label={t("general.notifications.label")}
                    hint={t("general.notifications.hint")}
                  >
                    <Switch
                      aria-label={t("general.notifications.label")}
                      checked={state.notificationsEnabled}
                      onCheckedChange={(checked) =>
                        updateState(
                          { notificationsEnabled: checked },
                          t(
                            checked
                              ? "general.notifications.enabled"
                              : "general.notifications.disabled",
                          ),
                        )
                      }
                    />
                  </SettingsRow>
                  <SettingsRow
                    label={t("general.closeToBackground.label")}
                    hint={t("general.closeToBackground.hint")}
                  >
                    <SettingsReadOnlyValue tone="success">
                      {t("general.closeToBackground.value")}
                    </SettingsReadOnlyValue>
                  </SettingsRow>
                </>
              ),
            }]
          : []),
        {
          title: t("general.section.team"),
          count: 1,
          children: (
            <SettingsRow
              label={t("general.team.label")}
              hint={t("general.team.hint")}
              detail={t("general.team.detail")}
            >
              <Switch
                aria-label={t("general.team.label")}
                checked={state.agentTeam}
                onCheckedChange={(agentTeam) => updateState({ agentTeam })}
              />
            </SettingsRow>
          ),
        },
        {
          title: "",
          collapsible: false,
          children: (
            <>
              {SHOW_NEXT_ONLY_GENERAL_SECTIONS ? (
                <>
                  <SettingsRow label={t("general.import.label")} hint={t("general.import.hint")}>
                    <input
                      hidden type="file" accept="application/json,.json" ref={fileInput}
                      onChange={event => {
                        const file = event.currentTarget.files?.[0];
                        event.currentTarget.value = "";
                        if (file) void importCopy(file);
                      }}
                    />
                    <Button variant="secondary" size="sm" disabled={importing} onClick={() => fileInput.current?.click()}>
                      {t("general.import.button")}
                    </Button>
                  </SettingsRow>
                  {importResult && (
                    <p role={importResult === "error" ? "alert" : "status"}
                      className="px-2 py-1 text-xs text-[var(--ol-muted)]">
                      {importResult === "error" ? t("general.import.error") : t("general.import.result", importResult)}
                    </p>
                  )}
                </>
              ) : null}
              <SettingsRow
                label={t("general.reset.label")}
                hint={t("general.reset.hint")}
                detail={t("general.reset.detail")}
              >
                <Button
                  variant="secondary"
                  size="sm"
                  onClick={() => void handleResetImplementedDefaults()}
                >
                  {t("general.reset.button")}
                </Button>
              </SettingsRow>
            </>
          ),
        },
      ]}
    />
  );
}

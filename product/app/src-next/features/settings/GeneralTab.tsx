/**
 * 常规设置页签：
 * - 分组与行顺序对齐原版「语言 / 对话 / 团队 / 恢复默认」；
 * - 只呈现真实接入的软件语言、后台通知与恢复默认能力；
 * - 原版中尚无持久化/消费链路的开关用只读缺口徽标说明，不写无效偏好冒充可用。
 */

import { useEffect, useRef, useState, useSyncExternalStore } from "react";
import { ipc, isTauriRuntime } from "../../core/ipc";
import { Button, Switch } from "../../shared/ui";
import {
  SettingsGroupedPage,
  SettingsReadOnlyValue,
  SettingsRow,
  SettingsSelect,
} from "./SettingsSections";
import {
  applyUiZoomToDocument,
  readGeneralSettings,
  writeGeneralSettings,
  type GeneralSettingsState,
  type UiLanguage,
} from "./settingsPrefs";
import type { SettingsTabComponentProps } from "./types";

const noSubscription = () => () => {};

const LANGUAGE_OPTIONS = [
  { value: "zh-CN", label: "简体中文 (zh-CN)" },
  { value: "en-US", label: "English (en-US)" },
] as const;

export function GeneralTab({
  generalPort,
  appearancePort,
  storage,
}: SettingsTabComponentProps) {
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
  const [statusMessage, setStatusMessage] = useState<string | null>(null);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);

  const readLanguage =
    generalPort?.readUiLanguage ??
    (isTauriRuntime() ? () => ipc.platformB1.uiLanguageRead() : undefined);
  const saveLanguage =
    generalPort?.saveUiLanguage ??
    (isTauriRuntime()
      ? (language: UiLanguage) =>
          ipc.platformB1.uiLanguageSave({ language, source: "user" })
      : undefined);

  const updateState = (patch: Partial<GeneralSettingsState>, notice?: string) => {
    setErrorMessage(null);
    if (patch.uiZoom !== undefined) {
      applyUiZoomToDocument(patch.uiZoom, storage);
    }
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
        const rawLang = (res as { language?: unknown }).language;
        if (typeof rawLang !== "string" || !rawLang.trim()) {
          return;
        }
        const nextLanguage: UiLanguage = rawLang.toLowerCase().startsWith("en")
          ? "en-US"
          : "zh-CN";
        if (languageRevision.current === revision && nextLanguage !== state.language) {
          updateState({ language: nextLanguage });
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

  const handleLanguageChange = async (language: UiLanguage) => {
    languageRevision.current += 1;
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

  const handleResetImplementedDefaults = async () => {
    handleLanguageChange("zh-CN");
    updateState({ uiZoom: 1, notificationsEnabled: true });
    appearancePort?.onSetThemeMode("light");
    appearancePort?.onLayout?.("ide");
    appearancePort?.onReset();
    setStatusMessage("已恢复当前已接入选项的默认值。");
  };

  return (
    <SettingsGroupedPage
      pageId="general"
      title="常规"
      description="语言、地区、对话时间线、智能体团队，以及恢复默认设置。"
      storage={storage}
      status={
        statusMessage ? (
          <span role="status" className="text-xs text-[var(--ol-muted)]">
            {statusMessage}
          </span>
        ) : null
      }
      sections={[
        {
          title: "语言",
          count: 2,
          children: (
            <>
              <SettingsRow
                label="软件语言"
                hint="默认简体中文；选择后会作为界面、AI 回复和数据工具的全局语言偏好。当前已接入简体中文与 English。"
              >
                <SettingsSelect
                  ariaLabel="软件语言"
                  value={state.language}
                  options={LANGUAGE_OPTIONS}
                  onChange={(value) =>
                    void handleLanguageChange(value === "en-US" ? "en-US" : "zh-CN")
                  }
                  data-testid="general-language-select"
                />
              </SettingsRow>
              <SettingsRow
                label="国家/地区"
                hint="会在个人资料里显示国旗，并作为 AI 与数据工具的区域偏好。ui_geo_country 可读取真实地区，但当前没有可保存的地区偏好与个人资料展示链路。"
              >
                <SettingsReadOnlyValue>未接入</SettingsReadOnlyValue>
              </SettingsRow>
            </>
          ),
        },
        {
          title: "对话",
          count: 5,
          children: (
            <>
              {errorMessage ? (
                <div
                  role="alert"
                  className="mx-0 my-2 rounded-[9px] border border-[var(--ol-danger-border)] bg-[var(--ol-danger-bg)] px-3.5 py-2 text-[12px] text-[var(--ol-danger)]"
                >
                  {errorMessage}
                </div>
              ) : null}
              <SettingsRow
                label="后台系统通知"
                hint="桌面窗口失焦时，回复耗时超过 10 秒或出现待审批操作会发送真实系统通知。"
              >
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
              </SettingsRow>
              <SettingsRow
                label="关闭窗口时隐藏到后台"
                hint="next 的桌面生命周期固定保留后台会话，再由宿主隐藏主窗口；当前没有可关闭的偏好端口。"
              >
                <SettingsReadOnlyValue tone="success">运行时固定开启</SettingsReadOnlyValue>
              </SettingsRow>
              <SettingsRow
                label="显示对话时间线"
                hint="在智能体模式的对话右侧显示时间线，悬停预览消息、点击跳转。ChatStreamView 尚未消费时间线偏好，也没有右侧时间线视图。"
              >
                <SettingsReadOnlyValue>未接入</SettingsReadOnlyValue>
              </SettingsRow>
              <SettingsRow
                label="显示发送时间"
                hint="在你发送的每条消息下方显示发送时间；早期消息未记录时间，不显示。消息数据未持久化逐条发送时间，不能提供真实开关。"
              >
                <SettingsReadOnlyValue>未接入</SettingsReadOnlyValue>
              </SettingsRow>
              <SettingsRow
                label="自动恢复未完成任务"
                hint="退出或更新后重新打开，自动继续过去 24 小时内中断的那轮任务。存在流式断流草稿恢复，但缺少 24 小时恢复队列及连续两次暂停状态机。"
              >
                <SettingsReadOnlyValue>部分能力</SettingsReadOnlyValue>
              </SettingsRow>
            </>
          ),
        },
        {
          title: "团队",
          count: 1,
          defaultCollapsed: true,
          children: (
            <SettingsRow
              label="智能体团队"
              hint="开启后，OpenLumind 可将任务拆分给多个子智能体并行处理。next 有子智能体运行时，但尚无原版团队编排、成员角色表与团队视图联动设置。"
            >
              <SettingsReadOnlyValue>未接入</SettingsReadOnlyValue>
            </SettingsRow>
          ),
        },
        {
          title: "",
          collapsible: false,
          children: (
            <SettingsRow
              label="恢复默认"
              hint="外观和编辑器的选项回到初始值，AI 相关的开关不受影响。当前恢复已接入的语言、缩放、通知、主题与阅读默认值；快捷键与未接入项不受影响。"
            >
              <Button
                variant="secondary"
                size="sm"
                onClick={() => void handleResetImplementedDefaults()}
              >
                恢复默认设置
              </Button>
            </SettingsRow>
          ),
        },
      ]}
    />
  );
}

import { useState, useSyncExternalStore } from "react";
import {
  editorChoices,
  type EditorPreferences,
} from "../../core/storage/editorPreferences";
import { Switch } from "../../shared/ui";
import { useI18n } from "../../shared/i18n";
import {
  SettingsGroupedPage,
  SettingsRow,
  SettingsSelect,
  StepControl,
} from "./SettingsSections";
import {
  readGeneralSettings,
  writeGeneralSettings,
  type GeneralSettingsState,
} from "./settingsPrefs";
import type { SettingsTabComponentProps } from "./types";

const noSubscription = () => () => {};

/**
 * Next 额外提供的终端字号/行高。偏好字段和终端渲染消费者保留，
 * 第一阶段按旧版界面复刻时从设置页隐藏，不物理删除。
 */
const SHOW_NEXT_ONLY_TERMINAL_ROWS = false;

export function EditorTab({
  storage,
  generalPort,
}: SettingsTabComponentProps) {
  const { locale, t } = useI18n();
  const [localState, setLocalState] = useState<GeneralSettingsState>(() =>
    readGeneralSettings(storage),
  );
  const prefs = generalPort?.preferences;
  const state = useSyncExternalStore(
    prefs?.subscribe ?? noSubscription,
    prefs?.getSnapshot ?? (() => localState),
    prefs?.getSnapshot ?? (() => localState),
  );
  const editor = state.editor;

  const updateEditor = (patch: Partial<EditorPreferences>) => {
    const next = { ...editor, ...patch };
    if (prefs) {
      prefs.update({ editor: next });
      return;
    }
    const saved = writeGeneralSettings({ ...state, editor: next }, storage);
    setLocalState(saved);
    generalPort?.onChange?.(saved);
  };

  const fontOptions = editorChoices.font.map((value) => ({
    value,
    label:
      value === "default"
        ? t("editor.font.option.default")
        : value,
  }));

  return (
    <SettingsGroupedPage
      pageId="editor"
      title={t("settings.tab.editor.title")}
      description={t("editor.description")}
      storage={storage}
      sections={[
        {
          title: t("editor.section.font"),
          count: 3,
          children: (
            <>
              <SettingsRow label={t("editor.font.label")}>
                <SettingsSelect
                  ariaLabel={t("editor.font.label")}
                  value={editor.font}
                  options={fontOptions}
                  onChange={(value) =>
                    updateEditor({ font: value as EditorPreferences["font"] })
                  }
                  data-testid="editor-font-select"
                />
              </SettingsRow>
              <SettingsRow
                label={t("editor.fontSize.label")}
                hint={t("editor.unit.px")}
              >
                <StepControl
                  label={t("editor.fontSize.label")}
                  value={editor.fontSize}
                  choices={editorChoices.fontSize}
                  unit={t("editor.unit.px")}
                  onChange={(fontSize) => updateEditor({ fontSize })}
                />
              </SettingsRow>
              <SettingsRow
                label={t("editor.lineHeight.label")}
                hint={t("editor.lineHeight.hint")}
              >
                <StepControl
                  label={t("editor.lineHeight.label")}
                  value={editor.lineHeight}
                  choices={editorChoices.lineHeight}
                  unit={t("editor.unit.px")}
                  onChange={(lineHeight) => updateEditor({ lineHeight })}
                />
              </SettingsRow>
            </>
          ),
        },
        {
          title: t("editor.section.display"),
          count: 7,
          children: (
            <>
              <SettingsRow label={t("editor.wordWrap.label")}>
                <SettingsSelect
                  ariaLabel={t("editor.wordWrap.label")}
                  value={editor.wordWrap}
                  options={[
                    { value: "off", label: t("editor.wordWrap.off") },
                    { value: "on", label: t("editor.wordWrap.on") },
                    {
                      value: "wordWrapColumn",
                      label: t("editor.wordWrap.column"),
                    },
                    { value: "bounded", label: t("editor.wordWrap.bounded") },
                  ]}
                  onChange={(wordWrap) =>
                    updateEditor({ wordWrap: wordWrap as EditorPreferences["wordWrap"] })
                  }
                  data-testid="editor-word-wrap-select"
                />
              </SettingsRow>
              <SettingsRow label={t("editor.tabSize.label")}>
                <StepControl
                  label={t("editor.tabSize.label")}
                  value={editor.tabSize}
                  choices={editorChoices.tabSize}
                  onChange={(tabSize) => updateEditor({ tabSize })}
                />
              </SettingsRow>
              <SettingsRow label={t("editor.renderWhitespace.label")}>
                <SettingsSelect
                  ariaLabel={t("editor.renderWhitespace.label")}
                  value={editor.renderWhitespace}
                  options={[
                    { value: "none", label: t("editor.whitespace.none") },
                    { value: "boundary", label: t("editor.whitespace.boundary") },
                    { value: "selection", label: t("editor.whitespace.selection") },
                    { value: "trailing", label: t("editor.whitespace.trailing") },
                    { value: "all", label: t("editor.whitespace.all") },
                  ]}
                  onChange={(renderWhitespace) =>
                    updateEditor({
                      renderWhitespace:
                        renderWhitespace as EditorPreferences["renderWhitespace"],
                    })
                  }
                  data-testid="editor-whitespace-select"
                />
              </SettingsRow>
              <SettingsRow label={t("editor.cursorBlinking.label")}>
                <SettingsSelect
                  ariaLabel={t("editor.cursorBlinking.label")}
                  value={editor.cursorBlinking}
                  options={[
                    { value: "blink", label: t("editor.cursor.blink") },
                    { value: "smooth", label: t("editor.cursor.smooth") },
                    { value: "phase", label: t("editor.cursor.phase") },
                    { value: "expand", label: t("editor.cursor.expand") },
                    { value: "solid", label: t("editor.cursor.solid") },
                  ]}
                  onChange={(cursorBlinking) =>
                    updateEditor({
                      cursorBlinking:
                        cursorBlinking as EditorPreferences["cursorBlinking"],
                    })
                  }
                  data-testid="editor-cursor-select"
                />
              </SettingsRow>
              <SettingsRow label={t("editor.minimap.label")}>
                <Switch
                  aria-label={t("editor.minimap.label")}
                  checked={editor.minimap}
                  onCheckedChange={(minimap) => updateEditor({ minimap })}
                />
              </SettingsRow>
              <SettingsRow label={t("editor.stickyScroll.label")}>
                <Switch
                  aria-label={t("editor.stickyScroll.label")}
                  checked={editor.stickyScroll}
                  onCheckedChange={(stickyScroll) => updateEditor({ stickyScroll })}
                />
              </SettingsRow>
              <SettingsRow label={t("editor.bracketPairColorization.label")}>
                <Switch
                  aria-label={t("editor.bracketPairColorization.label")}
                  checked={editor.bracketPairColorization}
                  onCheckedChange={(bracketPairColorization) =>
                    updateEditor({ bracketPairColorization })
                  }
                />
              </SettingsRow>
            </>
          ),
        },
        {
          title: t("editor.section.automation"),
          count: 4,
          children: (
            <>
              <SettingsRow label={t("editor.autosave.label")}>
                <Switch
                  aria-label={t("editor.autosave.label")}
                  checked={editor.autoSave}
                  onCheckedChange={(autoSave) => updateEditor({ autoSave })}
                />
              </SettingsRow>
              <SettingsRow
                label={t("editor.rewriteIdentifiers.label")}
                hint={t("editor.rewriteIdentifiers.brief")}
                detail={t("editor.rewriteIdentifiers.hint")}
              >
                <Switch
                  aria-label={t("editor.rewriteIdentifiers.label")}
                  checked={editor.autoFixTypos}
                  onCheckedChange={(autoFixTypos) => updateEditor({ autoFixTypos })}
                />
              </SettingsRow>
              <SettingsRow
                label={t("editor.translateIdentifiers.label")}
                hint={t("editor.translateIdentifiers.brief")}
                detail={t("editor.translateIdentifiers.hint")}
              >
                <Switch
                  aria-label={t("editor.translateIdentifiers.label")}
                  checked={editor.autoRenameChinese}
                  onCheckedChange={(autoRenameChinese) =>
                    updateEditor({ autoRenameChinese })
                  }
                />
              </SettingsRow>
              <SettingsRow
                label={t("editor.inlineCompletion.label")}
                hint={t("editor.inlineCompletion.hint")}
              >
                <Switch
                  aria-label={t("editor.inlineCompletion.label")}
                  checked={editor.inlineCompletion}
                  onCheckedChange={(inlineCompletion) =>
                    updateEditor({ inlineCompletion })
                  }
                />
              </SettingsRow>
            </>
          ),
        },
        {
          title: t("editor.section.terminal"),
          count: SHOW_NEXT_ONLY_TERMINAL_ROWS ? 3 : 1,
          defaultCollapsed: true,
          children: (
            <>
              {SHOW_NEXT_ONLY_TERMINAL_ROWS ? (
                <>
                  <SettingsRow
                    label={t("editor.terminalFontSize.label")}
                    hint={t("editor.unit.px")}
                  >
                    <StepControl
                      label={t("editor.terminalFontSize.label")}
                      value={editor.terminalFontSize}
                      choices={editorChoices.terminalFontSize}
                      unit={t("editor.unit.px")}
                      onChange={(terminalFontSize) =>
                        updateEditor({ terminalFontSize })
                      }
                    />
                  </SettingsRow>
                  <SettingsRow label={t("editor.terminalLineHeight.label")}>
                    <StepControl
                      label={t("editor.terminalLineHeight.label")}
                      value={editor.terminalLineHeight}
                      choices={editorChoices.terminalLineHeight}
                      onChange={(terminalLineHeight) =>
                        updateEditor({
                          terminalLineHeight:
                            terminalLineHeight as EditorPreferences["terminalLineHeight"],
                        })
                      }
                    />
                  </SettingsRow>
                </>
              ) : null}
              <SettingsRow label={t("editor.scrollback.label")}>
                <SettingsSelect
                  ariaLabel={t("editor.scrollback.label")}
                  value={String(editor.scrollback)}
                  options={editorChoices.scrollback.map((value) => ({
                    value: String(value),
                    label: t("editor.lines", {
                      count: value.toLocaleString(locale),
                    }),
                  }))}
                  onChange={(value) =>
                    updateEditor({
                      scrollback: Number(value) as EditorPreferences["scrollback"],
                    })
                  }
                  data-testid="editor-scrollback-select"
                />
              </SettingsRow>
            </>
          ),
        },
      ]}
    />
  );
}

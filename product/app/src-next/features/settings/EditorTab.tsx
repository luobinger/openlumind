import { useI18n } from "../../shared/i18n";
import {
  SettingsGapList,
  SettingsGroupedPage,
  SettingsReadOnlyValue,
  SettingsRow,
} from "./SettingsSections";
import type { SettingsTabComponentProps } from "./types";

export function EditorTab({ storage }: SettingsTabComponentProps) {
  const { t } = useI18n();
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
              <SettingsRow label={t("editor.font.label")} hint={t("editor.font.hint")}>
                <SettingsReadOnlyValue>{t("editor.font.value")}</SettingsReadOnlyValue>
              </SettingsRow>
              <SettingsRow label={t("editor.fontSize.label")} hint={t("editor.fontSize.hint")}>
                <SettingsReadOnlyValue>13 px</SettingsReadOnlyValue>
              </SettingsRow>
              <SettingsRow label={t("editor.lineHeight.label")} hint={t("editor.lineHeight.hint")}>
                <SettingsReadOnlyValue tone="accent">{t("editor.lineHeight.value")}</SettingsReadOnlyValue>
              </SettingsRow>
            </>
          ),
        },
        {
          title: t("editor.section.display"),
          count: 7,
          children: (
            <>
              <SettingsRow label={t("editor.wordWrap.label")} hint={t("editor.wordWrap.hint")}>
                <SettingsReadOnlyValue>{t("editor.wordWrap.value")}</SettingsReadOnlyValue>
              </SettingsRow>
              <SettingsRow label={t("editor.tabSize.label")} hint={t("editor.tabSize.hint")}>
                <SettingsReadOnlyValue>2</SettingsReadOnlyValue>
              </SettingsRow>
              <SettingsRow label={t("editor.renderWhitespace.label")} hint={t("editor.renderWhitespace.hint")}>
                <SettingsReadOnlyValue>{t("editor.renderWhitespace.value")}</SettingsReadOnlyValue>
              </SettingsRow>
              <SettingsRow label={t("editor.cursorBlinking.label")} hint={t("editor.cursorBlinking.hint")}>
                <SettingsReadOnlyValue>{t("editor.cursorBlinking.value")}</SettingsReadOnlyValue>
              </SettingsRow>
              <SettingsRow label={t("editor.minimap.label")} hint={t("editor.minimap.hint")}>
                <SettingsReadOnlyValue>{t("editor.minimap.value")}</SettingsReadOnlyValue>
              </SettingsRow>
              <SettingsRow label={t("editor.stickyScroll.label")} hint={t("editor.stickyScroll.hint")}>
                <SettingsReadOnlyValue>{t("editor.stickyScroll.value")}</SettingsReadOnlyValue>
              </SettingsRow>
              <SettingsRow label={t("editor.bracketPairColorization.label")} hint={t("editor.bracketPairColorization.hint")}>
                <SettingsReadOnlyValue>{t("editor.bracketPairColorization.value")}</SettingsReadOnlyValue>
              </SettingsRow>
            </>
          ),
        },
        {
          title: t("editor.section.automation"),
          count: 4,
          defaultCollapsed: true,
          children: (
            <SettingsGapList
              items={[
                {
                  title: t("editor.autosave.label"),
                  detail: t("editor.autosave.detail"),
                  badge: t("editor.autosave.badge"),
                },
                {
                  title: t("editor.rewriteIdentifiers.label"),
                  detail: t("editor.rewriteIdentifiers.detail"),
                },
                {
                  title: t("editor.translateIdentifiers.label"),
                  detail: t("editor.translateIdentifiers.detail"),
                },
                {
                  title: t("editor.inlineCompletion.label"),
                  detail: t("editor.inlineCompletion.detail"),
                },
              ]}
            />
          ),
        },
        {
          title: t("editor.section.terminal"),
          count: 3,
          defaultCollapsed: true,
          children: (
            <>
              <SettingsRow label={t("editor.terminalFontSize.label")} hint={t("editor.terminalFontSize.hint")}>
                <SettingsReadOnlyValue>13 px</SettingsReadOnlyValue>
              </SettingsRow>
              <SettingsRow label={t("editor.terminalLineHeight.label")} hint={t("editor.terminalLineHeight.hint")}>
                <SettingsReadOnlyValue>1.4</SettingsReadOnlyValue>
              </SettingsRow>
              <SettingsRow label={t("editor.scrollback.label")} hint={t("editor.scrollback.hint")}>
                <SettingsReadOnlyValue>{t("editor.scrollback.value")}</SettingsReadOnlyValue>
              </SettingsRow>
            </>
          ),
        },
      ]}
    />
  );
}

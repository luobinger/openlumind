import { useState } from "react";
import { SolarIcon } from "@/shared/icons";
import { useI18n } from "@/shared/i18n";
import {
  AssistantHeader as ChatAssistantHeader,
  type AssistantHeaderProps,
} from "@/features/chat";
import { getAllMenuItems, localizeMenuItemLabel, type MenuActionId } from "./menus";
import { localizeAppearanceOption } from "@/features/settings/settingsLocale";
import type { AppearanceSettingsPort } from "@/features/settings/types";

export function QuickSettings({ port, open }: {
  port: AppearanceSettingsPort; open: (id: string) => void;
}) {
  const { locale, t } = useI18n();
  const { themeMode, reading } = port.snapshot;
  return <>
    <div className="wb-controls">
      <div role="group" aria-label={t("quick.themeGroupAria")}>{t("quick.appearance")}
        <div>{(["system", "light", "dark"] as const).map((value) =>
          <button key={value} aria-pressed={themeMode === value} onClick={() => port.onSetThemeMode(value)}>
            {t(value === "system" ? "quick.theme.system" : value === "light" ? "quick.theme.light" : "quick.theme.dark")}
          </button>)}</div>
      </div>
      <div role="group" aria-label={t("quick.fontSizeGroupAria")}>{t("quick.fontSize")}
        <div>
          <button aria-label={t("quick.decreaseFontSize")} disabled={reading.size <= 14} onClick={() => port.onUpdate({ size: (reading.size - 1) as typeof reading.size })}>−</button>
          <output>{reading.size} px</output>
          <button aria-label={t("quick.increaseFontSize")} disabled={reading.size >= 20} onClick={() => port.onUpdate({ size: (reading.size + 1) as typeof reading.size })}>+</button>
        </div>
      </div>
      <button data-dismiss onClick={() => open("reading")}>{t("quick.readingSettings")}<span>{localizeAppearanceOption(reading.font, locale)}</span></button>
    </div>
    <button data-dismiss onClick={() => open("memory")}><SolarIcon name="bookmark" />{t("quick.memoryRules")}</button>
    <button data-dismiss onClick={() => open("models")}><SolarIcon name="cpu" />{t("quick.models")}</button>
    <button data-dismiss onClick={() => open("appearance")}><SolarIcon name="gear" />{t("quick.settings")}</button>
    <button data-dismiss onClick={() => open("layout")}><SolarIcon name="monitor" />{t("quick.layout")}</button>
  </>;
}

export function AssistantHeader(props: AssistantHeaderProps) {
  return <ChatAssistantHeader {...props} />;
}

export function Commands({ run, close }: { run: (action: MenuActionId) => void; close: () => void }) {
  const { locale, t } = useI18n();
  const [query, setQuery] = useState("");
  const needle = query.trim().toLowerCase();
  const items = getAllMenuItems()
    .filter((item) => item.id !== "view.commands")
    .map((item) => ({ item, label: localizeMenuItemLabel(item, locale) }))
    .filter(({ item, label }) =>
      !needle ||
      label.toLowerCase().includes(needle) ||
      item.label.toLowerCase().includes(needle));
  return <div className="wb-shade" onMouseDown={e => { if (e.target === e.currentTarget) close(); }}>
    <div role="dialog" aria-label={t("commands.aria")} className="wb-popup wb-commands">
      <input autoFocus placeholder={t("commands.placeholder")} value={query} onChange={e => setQuery(e.target.value)}
        onKeyDown={e => { if (!e.nativeEvent.isComposing && e.key === "Enter" && items[0]) run(items[0].item.id); }} />
      {items.map(({ item, label }) => <button key={item.id} onClick={() => run(item.id)}>{label}<span>{item.shortcut}</span></button>)}
      {!items.length && <p>{t("commands.noResults")}</p>}
    </div>
  </div>;
}

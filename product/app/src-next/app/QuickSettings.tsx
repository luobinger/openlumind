/**
 * 快捷设置弹层：主题、对话字号与常用设置入口。
 * 与完整设置共用同一 AppearanceSettingsPort 和同一份字号允许值列表。
 */

import { SolarIcon } from "../shared/icons";
import { useI18n } from "../shared/i18n";
import { localizeAppearanceOption } from "../features/settings/settingsLocale";
import {
  SETTINGS_READING_SIZES,
  type AppearanceSettingsPort,
} from "../features/settings/types";

export function QuickSettings({
  port,
  open,
}: {
  port: AppearanceSettingsPort;
  open: (id: string) => void;
}) {
  const { locale, t } = useI18n();
  const { themeMode, reading } = port.snapshot;
  // 与完整设置共用同一份允许值列表，避免快捷步进落在设置页不接受的取值上。
  const sizeIndex = SETTINGS_READING_SIZES.indexOf(reading.size);
  const previousSize =
    sizeIndex > 0 ? SETTINGS_READING_SIZES[sizeIndex - 1] : undefined;
  const nextSize =
    sizeIndex >= 0 && sizeIndex < SETTINGS_READING_SIZES.length - 1
      ? SETTINGS_READING_SIZES[sizeIndex + 1]
      : undefined;
  return (
    <>
      <div className="wb-controls">
        <div role="group" aria-label={t("quick.themeGroupAria")}>
          {t("quick.appearance")}
          <div>
            {(["system", "light", "dark"] as const).map((value) => (
              <button
                key={value}
                aria-pressed={themeMode === value}
                onClick={() => port.onSetThemeMode(value)}
              >
                {t(
                  value === "system"
                    ? "quick.theme.system"
                    : value === "light"
                      ? "quick.theme.light"
                      : "quick.theme.dark",
                )}
              </button>
            ))}
          </div>
        </div>
        <div role="group" aria-label={t("quick.fontSizeGroupAria")}>
          {t("quick.fontSize")}
          <div>
            <button
              aria-label={t("quick.decreaseFontSize")}
              disabled={!previousSize}
              onClick={() => previousSize && port.onUpdate({ size: previousSize })}
            >
              −
            </button>
            <output>{reading.size} px</output>
            <button
              aria-label={t("quick.increaseFontSize")}
              disabled={!nextSize}
              onClick={() => nextSize && port.onUpdate({ size: nextSize })}
            >
              +
            </button>
          </div>
        </div>
        <button data-dismiss onClick={() => open("reading")}>
          {t("quick.readingSettings")}
          <span>{localizeAppearanceOption(reading.font, locale)}</span>
        </button>
      </div>
      <button data-dismiss onClick={() => open("memory")}>
        <SolarIcon name="bookmark" />
        {t("quick.memoryRules")}
      </button>
      <button data-dismiss onClick={() => open("models")}>
        <SolarIcon name="cpu" />
        {t("quick.models")}
      </button>
      <button data-dismiss onClick={() => open("appearance")}>
        <SolarIcon name="gear" />
        {t("quick.settings")}
      </button>
      <button data-dismiss onClick={() => open("layout")}>
        <SolarIcon name="monitor" />
        {t("quick.layout")}
      </button>
    </>
  );
}

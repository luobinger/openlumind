/**
 * 顶栏齿轮下拉：按原版非商业菜单收敛为外观切换、字号与设置入口。
 * 账号、我的、账单、订阅等商业入口一律不出现。
 */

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
  const sizeIndex = SETTINGS_READING_SIZES.indexOf(reading.size);
  const previousSize = sizeIndex > 0 ? SETTINGS_READING_SIZES[sizeIndex - 1] : undefined;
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
            {(["light", "dark"] as const).map((value) => (
              <button
                key={value}
                type="button"
                aria-pressed={themeMode === value}
                onClick={() => port.onSetThemeMode(value)}
              >
                {t(value === "light" ? "quick.theme.light" : "quick.theme.dark")}
              </button>
            ))}
          </div>
        </div>
        <div role="group" aria-label={t("quick.fontSizeGroupAria")}>
          {t("quick.fontSize")}
          <div>
            <button
              type="button"
              aria-label={t("quick.decreaseFontSize")}
              disabled={!previousSize}
              onClick={() => previousSize && port.onUpdate({ size: previousSize })}
            >
              −
            </button>
            <output>{reading.size} px</output>
            <button
              type="button"
              aria-label={t("quick.increaseFontSize")}
              disabled={!nextSize}
              onClick={() => nextSize && port.onUpdate({ size: nextSize })}
            >
              +
            </button>
          </div>
        </div>
      </div>
      <button data-dismiss type="button" onClick={() => open("reading")}>
        <span>{t("quick.readingSettings")}</span>
        <span>{localizeAppearanceOption(reading.font, locale)}</span>
      </button>
    </>
  );
}

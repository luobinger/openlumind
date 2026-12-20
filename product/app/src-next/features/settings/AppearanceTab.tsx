/**
 * 外观与阅读排版页签：
 * - 原版同构的浅色 / 深色缩略图卡；
 * - 真实的布局、跟随系统、界面缩放与阅读参数；
 * - 桌面伙伴 / 应用图标 / 软件皮肤只列缺口，不放置无效开关。
 */

import { useEffect, useRef, useState, useSyncExternalStore, type CSSProperties } from "react";
import { useI18n } from "../../shared/i18n";
import { Badge, Button, Switch, cn } from "../../shared/ui";
import {
  SettingsGapList,
  SettingsGroupedPage,
  SettingsRow,
  SettingsSelect,
} from "./SettingsSections";
import { localizeAppearanceOption } from "./settingsLocale";
import {
  applyUiZoomToDocument,
  readGeneralSettings,
  writeGeneralSettings,
  type GeneralSettingsState,
} from "./settingsPrefs";
import {
  DEFAULT_APPEARANCE_SNAPSHOT,
  SETTINGS_READING_CODE_THEMES,
  SETTINGS_READING_DENSITIES,
  SETTINGS_READING_FONTS,
  SETTINGS_READING_GAPS,
  SETTINGS_READING_LEADINGS,
  SETTINGS_READING_PALETTES,
  SETTINGS_READING_SIZES,
  SETTINGS_READING_WIDTHS,
  type ReadingDensityPreset,
  type ReadingDensityValue,
  type ReadingPalette,
  type ReadingSize,
  type SettingsTabComponentProps,
} from "./types";

const ZOOM_OPTIONS = [
  ["0.5", "50%"],
  ["0.6", "60%"],
  ["0.7", "70%"],
  ["0.75", "75%"],
  ["0.8", "80%"],
  ["0.9", "90%"],
  ["1", "100%"],
  ["1.1", "110%"],
  ["1.2", "120%"],
  ["1.25", "125%"],
  ["1.3", "130%"],
  ["1.5", "150%"],
  ["1.75", "175%"],
  ["2", "200%"],
] as const;

const LAYOUT_OPTIONS = [
  {
    value: "ide",
    labelKey: "appearance.layout.option.ide.label",
    descriptionKey: "appearance.layout.option.ide.description",
  },
  {
    value: "desktop",
    labelKey: "appearance.layout.option.desktop.label",
    descriptionKey: "appearance.layout.option.desktop.description",
  },
] as const;

const CUSTOM_DENSITY = "自定义" as const;

const DENSITY_OPTIONS: readonly ReadingDensityValue[] = [
  ...(Object.keys(SETTINGS_READING_DENSITIES) as ReadingDensityPreset[]),
  CUSTOM_DENSITY,
];

const noSubscription = () => () => {};

function snapToAllowed<T extends number>(value: number, allowed: readonly T[]): T {
  let best = allowed[0]!;
  let bestDist = Math.abs(value - best);
  for (let i = 1; i < allowed.length; i += 1) {
    const candidate = allowed[i]!;
    const dist = Math.abs(value - candidate);
    if (dist < bestDist) {
      best = candidate;
      bestDist = dist;
    }
  }
  return best;
}

function resolvePreviewFontFamily(font: string): string {
  if (font === SETTINGS_READING_FONTS[1]) {
    return "'Songti SC', 'STSong', 'SimSun', 'Noto Serif SC', 'Noto Serif CJK SC', serif";
  }
  if (font === SETTINGS_READING_FONTS[2]) {
    return "'Kaiti SC', 'STKaiti', 'KaiTi', 'Noto Serif CJK SC', serif";
  }
  return "var(--ol-ui)";
}

function resolvePreviewPaletteVars(
  palette: ReadingPalette,
  resolvedTheme: "light" | "dark",
): CSSProperties {
  if (palette === SETTINGS_READING_PALETTES[3]) {
    return {
      "--ol-title": "var(--ol-ink)",
      "--ol-section": "var(--ol-ink)",
      "--ol-emphasis": "var(--ol-ink)",
      "--ol-quote-bg": "var(--ol-soft)",
      "--ol-quote-border": "var(--ol-line)",
      "--ol-snippet-bg": "var(--ol-soft)",
    } as CSSProperties;
  }

  const dark = resolvedTheme === "dark";
  if (palette === SETTINGS_READING_PALETTES[1]) {
    return {
      "--ol-title": dark ? "rgb(167, 200, 206)" : "rgb(34, 64, 90)",
      "--ol-section": dark ? "rgb(131, 179, 161)" : "rgb(56, 105, 88)",
      "--ol-emphasis": dark ? "rgb(220, 160, 146)" : "rgb(155, 61, 50)",
      "--ol-quote-bg": dark ? "rgb(23, 32, 30)" : "rgb(242, 246, 245)",
      "--ol-quote-border": dark ? "rgba(131, 179, 161, 0.45)" : "rgb(110, 154, 138)",
      "--ol-snippet-bg": dark ? "rgb(30, 33, 36)" : "rgb(240, 242, 243)",
    } as CSSProperties;
  }
  if (palette === SETTINGS_READING_PALETTES[2]) {
    return {
      "--ol-title": dark ? "rgb(229, 210, 170)" : "rgb(74, 50, 37)",
      "--ol-section": dark ? "rgb(196, 168, 139)" : "rgb(123, 91, 70)",
      "--ol-emphasis": dark ? "rgb(223, 156, 168)" : "rgb(135, 54, 71)",
      "--ol-quote-bg": dark ? "rgb(32, 29, 25)" : "rgb(245, 241, 235)",
      "--ol-quote-border": dark ? "rgba(196, 168, 139, 0.44)" : "rgb(168, 141, 121)",
      "--ol-snippet-bg": dark ? "rgb(34, 32, 29)" : "rgb(243, 239, 233)",
    } as CSSProperties;
  }

  return {
    "--ol-title": dark ? "rgb(175, 194, 218)" : "rgb(43, 59, 84)",
    "--ol-section": dark ? "rgb(143, 167, 196)" : "rgb(74, 96, 125)",
    "--ol-emphasis": dark ? "rgb(232, 185, 178)" : "rgb(158, 75, 87)",
    "--ol-quote-bg": dark ? "rgb(25, 29, 36)" : "rgb(242, 244, 248)",
    "--ol-quote-border": dark ? "rgba(143, 167, 196, 0.45)" : "rgb(123, 143, 168)",
    "--ol-snippet-bg": dark ? "rgb(31, 33, 38)" : "rgb(241, 242, 245)",
  } as CSSProperties;
}

function resolveCodePreviewColors(
  codeTheme: string,
  resolvedTheme: "light" | "dark",
): { bg: string; fg: string } {
  if (codeTheme === SETTINGS_READING_CODE_THEMES[1]) {
    return { bg: "rgb(246, 248, 250)", fg: "rgb(32, 35, 38)" };
  }
  if (codeTheme === SETTINGS_READING_CODE_THEMES[2]) {
    return { bg: "rgb(27, 30, 34)", fg: "rgb(237, 241, 243)" };
  }
  return resolvedTheme === "dark"
    ? { bg: "rgb(27, 30, 34)", fg: "rgb(237, 241, 243)" }
    : { bg: "rgb(246, 248, 250)", fg: "rgb(32, 35, 38)" };
}

function ThemeThumbnailCard({
  variant,
  label,
  active,
  onSelect,
}: {
  readonly variant: "light" | "dark";
  readonly label: string;
  readonly active: boolean;
  readonly onSelect: () => void;
}) {
  return (
    <button
      type="button"
      className={cn(
        "appearance-theme-card",
        `appearance-theme-card--${variant}`,
        active && "is-active",
      )}
      data-testid={`theme-card-${variant}`}
      data-settings-row-label={label}
      aria-pressed={active}
      onClick={onSelect}
    >
      <div className="appearance-theme-card__preview" aria-hidden="true">
        <div className="thp">
          <div className="thp__rail">
            <i />
            <i />
            <i className="is-on" />
            <i />
            <i />
          </div>
          <div className="thp__main">
            <b className="thp__h" />
            <span className="thp__sub" />
            <div className="thp__card">
              <p>
                <em />
                <s />
              </p>
              <p>
                <em />
                <s />
              </p>
              <p>
                <em />
                <s className="is-accent" />
              </p>
            </div>
          </div>
        </div>
      </div>
      <div className="appearance-theme-card__meta">
        <b>{label}</b>
      </div>
    </button>
  );
}

function StepControl({
  label,
  value,
  min,
  max,
  onChange,
}: {
  readonly label: string;
  readonly value: number;
  readonly min: number;
  readonly max: number;
  readonly onChange: (next: number) => void;
}) {
  const { t } = useI18n();
  return (
    <div className="wb-step">
      <button
        type="button"
        aria-label={t("appearance.step.decrease", { label })}
        disabled={value <= min}
        onClick={() => onChange(Math.max(min, value - 1))}
      >
        −
      </button>
      <output aria-label={t("appearance.step.valueAria", { label })}>{value}</output>
      <button
        type="button"
        aria-label={t("appearance.step.increase", { label })}
        disabled={value >= max}
        onClick={() => onChange(Math.min(max, value + 1))}
      >
        +
      </button>
    </div>
  );
}

function ReadingField<T extends string | number>({ label, value, options, suffix = "", optionLabel, onChange }: {
  label: string;
  value: T;
  options: readonly T[];
  suffix?: string;
  optionLabel?: (value: T) => string;
  onChange: (value: T) => void;
}) {
  return (
    <label>
      {label}
      <select value={value} aria-label={label} onChange={event => {
        const next = options.find(item => String(item) === event.currentTarget.value);
        if (next !== undefined) onChange(next);
      }}>
        {options.map(item => (
          <option key={item} value={item} disabled={String(item) === CUSTOM_DENSITY}>
            {optionLabel ? optionLabel(item) : String(item)}{suffix}
          </option>
        ))}
      </select>
    </label>
  );
}

export function AppearanceTab({
  appearancePort,
  generalPort,
  storage,
}: SettingsTabComponentProps) {
  const { locale, t } = useI18n();
  const snapshot = appearancePort?.snapshot ?? DEFAULT_APPEARANCE_SNAPSHOT;
  const { reading, density, themeMode, resolvedTheme } = snapshot;
  const materialActive = appearancePort?.materialActive ?? false;

  const [localGeneral, setLocalGeneral] = useState<GeneralSettingsState>(() =>
    readGeneralSettings(storage),
  );
  const generalPrefs = generalPort?.preferences;
  const generalState = useSyncExternalStore(
    generalPrefs?.subscribe ?? noSubscription,
    generalPrefs?.getSnapshot ?? (() => localGeneral),
    generalPrefs?.getSnapshot ?? (() => localGeneral),
  );

  const dialogRef = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    if (appearancePort?.entry === "reading") dialogRef.current?.showModal();
  }, [appearancePort?.entry, appearancePort?.request]);

  const updateReading = (patch: Parameters<NonNullable<typeof appearancePort>["onUpdate"]>[0]) => {
    appearancePort?.onUpdate(patch);
  };

  const applyDensity = (preset: ReadingDensityPreset) => {
    if (appearancePort?.onApplyDensity) {
      appearancePort.onApplyDensity(preset);
      return;
    }
    const [leading, gap] = SETTINGS_READING_DENSITIES[preset];
    updateReading({ leading, gap });
  };

  const updateZoom = (value: string) => {
    const nextZoom = Number(value);
    const patch = { uiZoom: nextZoom };
    if (generalPrefs) {
      generalPrefs.update(patch);
    } else {
      const next = writeGeneralSettings({ ...localGeneral, ...patch }, storage);
      setLocalGeneral(next);
      applyUiZoomToDocument(next.uiZoom, storage);
      generalPort?.onChange?.(next);
    }
  };

  const previewPaletteVars = resolvePreviewPaletteVars(reading.palette, resolvedTheme);
  const codeColors = resolveCodePreviewColors(reading.code, resolvedTheme);
  const previewStyle: CSSProperties = {
    ...previewPaletteVars,
    fontFamily: resolvePreviewFontFamily(reading.font),
    fontSize: `${reading.size}px`,
    lineHeight: String(reading.leading),
    maxWidth: `min(100%, ${reading.width}em)`,
    display: "flex",
    flexDirection: "column",
    gap: `${reading.gap}px`,
  };

  const localizeOption = (value: string | number) =>
    localizeAppearanceOption(String(value), locale);
  const layoutOptions = LAYOUT_OPTIONS.map((option) => ({
    value: option.value,
    label: t(option.labelKey),
    description: t(option.descriptionKey),
  }));

  const isSystemMode = themeMode === "system";
  const effectiveCard = themeMode === "system" ? resolvedTheme : themeMode;
  return (
    <>
    <SettingsGroupedPage
      pageId="appearance"
      title={t("settings.tab.appearance.title")}
      description={t("appearance.description")}
      storage={storage}
      revealTitle={appearancePort?.entry === "layout" ? t("appearance.section.layout") : null}
      revealRequest={appearancePort?.request}
      status={
        appearancePort?.storageStatus ? (
          <span role="status" className="text-xs text-[var(--ol-muted)]">
            {appearancePort.storageStatus}
          </span>
        ) : null
      }
      beforeSections={
        <div className="appearance-theme-grid" id="appearance-theme">
          <ThemeThumbnailCard
            variant="light"
            label={t("appearance.theme.light")}
            active={effectiveCard === "light"}
            onSelect={() => appearancePort?.onSetThemeMode("light")}
          />
          <ThemeThumbnailCard
            variant="dark"
            label={t("appearance.theme.dark")}
            active={effectiveCard === "dark"}
            onSelect={() => appearancePort?.onSetThemeMode("dark")}
          />
        </div>
      }
      sections={[
        {
          id: "appearance-summary",
          title: t("appearance.section.reading"),
          count: 2,
          children: (
            <>
              <SettingsRow
                label={t("appearance.bodyFontSize.label")}
                hint={t("appearance.bodyFontSize.hint")}
              >
                <StepControl
                  label={t("appearance.bodyFontSize.label")}
                  value={reading.size}
                  min={SETTINGS_READING_SIZES[0]}
                  max={Math.max(...SETTINGS_READING_SIZES)}
                  onChange={(next) =>
                    updateReading({
                      size: snapToAllowed(next, SETTINGS_READING_SIZES) as ReadingSize,
                    })
                  }
                />
              </SettingsRow>
              <SettingsRow
                label={t("appearance.readingSettings.label")}
                hint={t("appearance.readingSettings.hint")}
              >
                <button
                  type="button"
                  className="ol-settings-link"
                  onClick={() => dialogRef.current?.showModal()}
                >
                  {t("appearance.readingSettings.button", {
                    font: localizeAppearanceOption(reading.font, locale),
                    size: reading.size,
                  })}
                </button>
              </SettingsRow>
            </>
          ),
        },
        {
          id: "appearance-layout",
          title: t("appearance.section.layout"),
          count: 5,
          children: (
            <>
              <SettingsRow
                label={t("appearance.layout.label")}
                hint={t("appearance.layout.hint")}
              >
                <SettingsSelect
                  ariaLabel={t("appearance.layout.label")}
                  value={appearancePort?.layout ?? "ide"}
                  options={layoutOptions}
                  onChange={(value) =>
                    appearancePort?.onLayout?.(value === "desktop" ? "desktop" : "ide")
                  }
                />
              </SettingsRow>
              <SettingsRow label={t("appearance.newLook.label")} hint={t("appearance.newLook.hint")}>
                <Badge variant="muted">{t("appearance.newLook.badge")}</Badge>
              </SettingsRow>
              <SettingsRow
                label={t("appearance.uiZoom.label")}
                hint={t("appearance.uiZoom.hint")}
              >
                <SettingsSelect
                  ariaLabel={t("appearance.uiZoom.label")}
                  value={String(generalState.uiZoom)}
                  options={ZOOM_OPTIONS.map(([value, label]) => ({ value, label }))}
                  onChange={updateZoom}
                />
              </SettingsRow>
              <SettingsGapList items={[
                { title: t("appearance.openingAnimation.label"), detail: t("appearance.openingAnimation.hint") },
                { title: t("appearance.replayIntro.label"), detail: t("appearance.replayIntro.hint") },
              ]} />
            </>
          ),
        },
        {
          title: t("appearance.section.companion"),
          count: 4,
          defaultCollapsed: true,
          children: (
            <SettingsGapList items={[
              { title: t("appearance.companion.show.label"), detail: t("appearance.companion.show.hint") },
              { title: t("appearance.companion.workshop.label"), detail: t("appearance.companion.workshop.hint") },
              { title: t("appearance.companion.weather.label"), detail: t("appearance.companion.weather.hint") },
              { title: t("appearance.companion.reminders.label"), detail: t("appearance.companion.reminders.hint") },
            ]} />
          ),
        },
        {
          title: t("appearance.section.appIcon"),
          count: 1,
          children: (
            <SettingsRow label={t("appearance.appIcon.label")} hint={t("appearance.appIcon.hint")}>
              <span role="img" className="ol-settings-logo" aria-label="OpenLumind" />
            </SettingsRow>
          ),
        },
        {
          title: t("appearance.section.skin"),
          count: 1,
          children: <SettingsGapList items={[{ title: t("appearance.skin.label"), detail: t("appearance.skin.hint") }]} />,
        },
        {
          title: "",
          collapsible: false,
          children: (
            <>
              <SettingsRow
                label={t("appearance.followSystem.label")}
                hint={isSystemMode ? t("appearance.followSystem.hintSystem") : t("appearance.followSystem.hintManual")}
              >
                <Switch aria-label={t("appearance.followSystem.label")} checked={isSystemMode}
                  onCheckedChange={checked => appearancePort?.onSetThemeMode(checked ? "system" : resolvedTheme)} />
              </SettingsRow>
              <SettingsRow label={t("appearance.windowMaterial.label")} hint={t("appearance.windowMaterial.hint")}>
                <Badge variant={materialActive ? "accent" : "default"}>{materialActive ? t("appearance.windowMaterial.native") : t("appearance.windowMaterial.solid")}</Badge>
              </SettingsRow>
            </>
          ),
        },
      ]}
    />
    <dialog className="ol-reading-dialog" aria-label={t("appearance.readingDialog.title")} ref={dialogRef}
      onKeyDown={event => { if (event.key === "Escape") event.stopPropagation(); }}>
      <header><h2>{t("appearance.readingDialog.title")}</h2>{t("appearance.readingDialog.subtitle")}</header>
      <div className="ol-reading-layout">
        <div className="ol-reading-fields">
          <ReadingField label={t("appearance.field.font")} value={reading.font} options={SETTINGS_READING_FONTS}
            optionLabel={localizeOption}
            onChange={font => updateReading({ font })} />
          <ReadingField label={t("appearance.field.size")} value={reading.size} options={SETTINGS_READING_SIZES} suffix={t("appearance.suffix.px")}
            onChange={size => updateReading({ size })} />
          <ReadingField label={t("appearance.field.density")} value={density} options={DENSITY_OPTIONS}
            optionLabel={localizeOption}
            onChange={preset => { if (preset !== CUSTOM_DENSITY) applyDensity(preset); }} />
          <ReadingField label={t("appearance.field.width")} value={reading.width} options={SETTINGS_READING_WIDTHS} suffix={t("appearance.suffix.width")}
            onChange={width => updateReading({ width })} />
          <ReadingField label={t("appearance.field.leading")} value={reading.leading} options={SETTINGS_READING_LEADINGS} suffix={t("appearance.suffix.leading")}
            onChange={leading => updateReading({ leading })} />
          <ReadingField label={t("appearance.field.gap")} value={reading.gap} options={SETTINGS_READING_GAPS} suffix={t("appearance.suffix.px")}
            onChange={gap => updateReading({ gap })} />
          <ReadingField label={t("appearance.field.palette")} value={reading.palette} options={SETTINGS_READING_PALETTES}
            optionLabel={localizeOption}
            onChange={palette => updateReading({ palette })} />
          <ReadingField label={t("appearance.field.codeTheme")} value={reading.code} options={SETTINGS_READING_CODE_THEMES}
            optionLabel={localizeOption}
            onChange={code => updateReading({ code })} />
        </div>
        <section className="ol-reading-preview" aria-label={t("appearance.preview.aria")}>
          <small>{t("appearance.preview.label")}</small>
          <article style={previewStyle}>
            <h1>{t("appearance.preview.title")}</h1>
            <p>{t("appearance.preview.p1a")}<strong>6.7%</strong>{t("appearance.preview.p1b")}</p>
            <h2>{t("appearance.preview.h2")}</h2>
            <h3>{t("appearance.preview.h3")}</h3>
            <p>{t("appearance.preview.p2a")}<mark>{t("appearance.preview.p2mark")}</mark>{t("appearance.preview.p2b")}<em>{t("appearance.preview.p2em")}</em>{t("appearance.preview.p2c")}</p>
            <ul><li>{t("appearance.preview.li1")}</li><li>{t("appearance.preview.li2")}</li></ul>
            <blockquote>{t("appearance.preview.quote")}</blockquote>
            <table>
              <thead><tr><th>{t("appearance.preview.th.condition")}</th><th>{t("appearance.preview.th.temperature")}</th><th>{t("appearance.preview.th.flow")}</th></tr></thead>
              <tbody>
                <tr><td>{t("appearance.preview.td.initial")}</td><td>32 °C</td><td>60 L/min</td></tr>
                <tr><td>{t("appearance.preview.td.retest")}</td><td>40 °C</td><td>56 L/min</td></tr>
              </tbody>
            </table>
            <p>{t("appearance.preview.p3a")}<code>ΔQ = Q₂ − Q₁</code>{t("appearance.preview.p3b")}</p>
            <pre style={{ backgroundColor: codeColors.bg, color: codeColors.fg }}>ΔQ = Q₂ − Q₁</pre>
          </article>
        </section>
      </div>
      <footer>
        <Button variant="secondary" onClick={() => appearancePort?.onReset()} data-testid="appearance-reset-btn">{t("appearance.readingDialog.reset")}</Button>
        <span role="status">{appearancePort?.storageStatus}</span>
        <Button onClick={() => dialogRef.current?.close()}>{t("appearance.readingDialog.done")}</Button>
      </footer>
    </dialog>
    </>
  );
}

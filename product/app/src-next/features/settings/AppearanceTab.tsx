/**
 * 外观与阅读排版页签：
 * - 原版同构的浅色 / 深色缩略图卡；
 * - 真实的布局、跟随系统、界面缩放与阅读参数；
 * - 小戴 / 应用图标 / 软件皮肤只列缺口，不放置无效开关。
 */

import { useEffect, useRef, useState, useSyncExternalStore, type CSSProperties } from "react";
import { Badge, Button, Switch, cn } from "../../shared/ui";
import {
  SettingsGapList,
  SettingsGroupedPage,
  SettingsRow,
  SettingsSelect,
} from "./SettingsSections";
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
    label: "编辑器",
    description: "文件、编辑器和助手三栏并排",
  },
  {
    value: "desktop",
    label: "智能体",
    description: "以对话为中心，文件与终端按需打开",
  },
] as const;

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
  if (font === "宋体") {
    return "'Songti SC', 'STSong', 'SimSun', 'Noto Serif SC', 'Noto Serif CJK SC', serif";
  }
  if (font === "楷体") {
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
  if (codeTheme === "瓷白") {
    return { bg: "rgb(246, 248, 250)", fg: "rgb(32, 35, 38)" };
  }
  if (codeTheme === "石墨") {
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
  return (
    <div className="wb-step">
      <button
        type="button"
        aria-label={`减小${label}`}
        disabled={value <= min}
        onClick={() => onChange(Math.max(min, value - 1))}
      >
        −
      </button>
      <output aria-label={`${label}（px）`}>{value}</output>
      <button
        type="button"
        aria-label={`增大${label}`}
        disabled={value >= max}
        onClick={() => onChange(Math.min(max, value + 1))}
      >
        +
      </button>
    </div>
  );
}

function ReadingField<T extends string | number>({ label, value, options, suffix = "", onChange }: {
  label: string;
  value: T;
  options: readonly T[];
  suffix?: string;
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
          <option key={item} value={item} disabled={item === "自定义"}>{item}{suffix}</option>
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

  const isSystemMode = themeMode === "system";
  const effectiveCard = themeMode === "system" ? resolvedTheme : themeMode;
  return (
    <>
    <SettingsGroupedPage
      pageId="appearance"
      title="外观"
      description="用缩略图选择软件的浅色或深色外观，点击后会立即应用到整个 IDE。"
      storage={storage}
      revealTitle={appearancePort?.entry === "layout" ? "界面模式" : null}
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
            label="浅色"
            active={effectiveCard === "light"}
            onSelect={() => appearancePort?.onSetThemeMode("light")}
          />
          <ThemeThumbnailCard
            variant="dark"
            label="深色"
            active={effectiveCard === "dark"}
            onSelect={() => appearancePort?.onSetThemeMode("dark")}
          />
        </div>
      }
      sections={[
        {
          id: "appearance-summary",
          title: "正文阅读",
          count: 2,
          children: (
            <>
              <SettingsRow
                label="正文字号"
                hint="聊天正文和 AI 回复的字号（14–20 px）。"
              >
                <StepControl
                  label="正文字号"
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
                label="阅读设置"
                hint="正文字体、阅读密度、宽度、行距、段间距、配色和代码主题。"
              >
                <button
                  type="button"
                  className="ol-settings-link"
                  onClick={() => dialogRef.current?.showModal()}
                >
                  阅读设置 · {reading.font} · {reading.size} px
                </button>
              </SettingsRow>
            </>
          ),
        },
        {
          id: "appearance-layout",
          title: "界面模式",
          count: 5,
          children: (
            <>
              <SettingsRow
                label="布局"
                hint="编辑器为三栏并排；智能体以对话为中心，文件与终端按需打开。"
              >
                <SettingsSelect
                  ariaLabel="界面模式"
                  value={appearancePort?.layout ?? "ide"}
                  options={LAYOUT_OPTIONS}
                  onChange={(value) =>
                    appearancePort?.onLayout?.(value === "desktop" ? "desktop" : "ide")
                  }
                />
              </SettingsRow>
              <SettingsRow label="新外观" hint="当前版本使用新版工作台，暂不支持切换旧版。">
                <Badge variant="muted">固定开启</Badge>
              </SettingsRow>
              <SettingsRow
                label="界面缩放"
                hint="整体放大或缩小所有界面内容，随选择立即生效。"
              >
                <SettingsSelect
                  ariaLabel="界面缩放"
                  value={String(generalState.uiZoom)}
                  options={ZOOM_OPTIONS.map(([value, label]) => ({ value, label }))}
                  onChange={updateZoom}
                />
              </SettingsRow>
              <SettingsGapList items={[
                { title: "开场动画", detail: "暂不支持首次启动时播放动画。" },
                { title: "重看开场", detail: "暂不支持重播布局引导和开场动画。" },
              ]} />
            </>
          ),
        },
        {
          title: "小戴",
          count: 4,
          defaultCollapsed: true,
          children: (
            <SettingsGapList items={[
              { title: "显示小戴", detail: "当前版本没有桌面宠物。" },
              { title: "小戴工坊", detail: "暂不支持切换角色和独立桌面显示。" },
              { title: "天气", detail: "暂不支持天气联动。" },
              { title: "提醒", detail: "暂不支持自定义提醒动作。" },
            ]} />
          ),
        },
        {
          title: "应用图标",
          count: 1,
          children: (
            <SettingsRow label="软件图标" hint="当前使用 OpenLumind 图标，暂不支持自定义。">
              <span role="img" className="ol-settings-logo" aria-label="OpenLumind" />
            </SettingsRow>
          ),
        },
        {
          title: "软件皮肤",
          count: 1,
          children: <SettingsGapList items={[{ title: "自定义软件皮肤", detail: "暂不支持自定义背景图和透明度。" }]} />,
        },
        {
          title: "",
          collapsible: false,
          children: (
            <>
              <SettingsRow label="跟随系统" hint={isSystemMode ? "当前外观随系统切换。" : "当前使用手动选择的外观。"}>
                <Switch aria-label="跟随系统" checked={isSystemMode}
                  onCheckedChange={checked => appearancePort?.onSetThemeMode(checked ? "system" : resolvedTheme)} />
              </SettingsRow>
              <SettingsRow label="窗口材质" hint="由当前平台和透明度设置决定。">
                <Badge variant={materialActive ? "accent" : "default"}>{materialActive ? "原生透明材质" : "实底模式"}</Badge>
              </SettingsRow>
            </>
          ),
        },
      ]}
    />
    <dialog className="ol-reading-dialog" aria-label="阅读设置" ref={dialogRef}
      onKeyDown={event => { if (event.key === "Escape") event.stopPropagation(); }}>
      <header><h2>阅读设置</h2>IDE 和 Agent 共用</header>
      <div className="ol-reading-layout">
        <div className="ol-reading-fields">
          <ReadingField label="正文字体" value={reading.font} options={SETTINGS_READING_FONTS}
            onChange={font => updateReading({ font })} />
          <ReadingField label="字号" value={reading.size} options={SETTINGS_READING_SIZES} suffix=" px"
            onChange={size => updateReading({ size })} />
          <ReadingField label="阅读密度" value={density} options={["紧凑", "标准", "舒适", "自定义"] as const}
            onChange={preset => { if (preset !== "自定义") applyDensity(preset); }} />
          <ReadingField label="阅读宽度" value={reading.width} options={SETTINGS_READING_WIDTHS} suffix=" 字"
            onChange={width => updateReading({ width })} />
          <ReadingField label="行距" value={reading.leading} options={SETTINGS_READING_LEADINGS} suffix=" 倍"
            onChange={leading => updateReading({ leading })} />
          <ReadingField label="段间距" value={reading.gap} options={SETTINGS_READING_GAPS} suffix=" px"
            onChange={gap => updateReading({ gap })} />
          <ReadingField label="正文配色" value={reading.palette} options={SETTINGS_READING_PALETTES}
            onChange={palette => updateReading({ palette })} />
          <ReadingField label="代码主题" value={reading.code} options={SETTINGS_READING_CODE_THEMES}
            onChange={code => updateReading({ code })} />
        </div>
        <section className="ol-reading-preview" aria-label="排版示例">
          <small>实时预览 · 示例</small>
          <article style={previewStyle}>
            <h1>泵站流量复测</h1>
            <p>复测结果：出口压力相同时，第二次流量降低了 <strong>6.7%</strong>，两次油温相差 8 °C。</p>
            <h2>如何排除温度影响</h2>
            <h3>复测顺序</h3>
            <p>先统一测试条件，再比较不同油温下的流量。<mark>关键结论</mark>需结合测试记录判断，<em>温升影响</em>不可忽略。</p>
            <ul><li>转速校验（精度 ±0.2%）后，保持两次转速一致。</li><li>油温稳定后记录流量。</li></ul>
            <blockquote>仅凭两次流量差，不能判定泵已磨损。</blockquote>
            <table>
              <thead><tr><th>工况</th><th>温度</th><th>流量</th></tr></thead>
              <tbody>
                <tr><td>初测</td><td>32 °C</td><td>60 L/min</td></tr>
                <tr><td>复测</td><td>40 °C</td><td>56 L/min</td></tr>
              </tbody>
            </table>
            <p>可用 <code>ΔQ = Q₂ − Q₁</code> 复算差值。</p>
            <pre style={{ backgroundColor: codeColors.bg, color: codeColors.fg }}>ΔQ = Q₂ − Q₁</pre>
          </article>
        </section>
      </div>
      <footer>
        <Button variant="secondary" onClick={() => appearancePort?.onReset()} data-testid="appearance-reset-btn">恢复默认</Button>
        <span role="status">{appearancePort?.storageStatus}</span>
        <Button onClick={() => dialogRef.current?.close()}>完成</Button>
      </footer>
    </dialog>
    </>
  );
}

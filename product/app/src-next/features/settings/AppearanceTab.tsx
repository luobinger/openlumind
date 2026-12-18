/**
 * 外观与阅读排版页签：
 * 1:1 承接旧版 ui/preferences.js + patch_reading_settings_row.py 的全部能力，
 * 通过 AppearanceSettingsPort 与 preferences 解耦，支持即时中文阅读预览。
 */

import type { CSSProperties } from "react";
import { Badge, Button, Separator, Slider, cn } from "../../shared/ui";
import { SolarIcon } from "../../shared/icons";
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
  type ReadingGap,
  type ReadingLeading,
  type ReadingPalette,
  type ReadingSize,
  type ReadingWidth,
  type SettingsTabComponentProps,
  type ThemeMode,
} from "./types";

interface PaletteSwatchMeta {
  readonly palette: ReadingPalette;
  readonly tagline: string;
  readonly dots: readonly [string, string, string];
  readonly cardBg: string;
}

const PALETTE_SWATCHES: readonly PaletteSwatchMeta[] = Object.freeze([
  {
    palette: "松烟玫瑰",
    tagline: "默认 · 温润烟灰配玫瑰点缀",
    dots: ["#2B3B54", "#4A607D", "#9E4B57"],
    cardBg: "#F2F4F8",
  },
  {
    palette: "千里青绿",
    tagline: "青黛山水 · 清朗理性",
    dots: ["#22405A", "#386958", "#9B3D32"],
    cardBg: "#F2F6F5",
  },
  {
    palette: "羊绒焦糖",
    tagline: "暖褐织物 · 柔和护眼",
    dots: ["#4A3225", "#7B5B46", "#873647"],
    cardBg: "#F5F1EB",
  },
  {
    palette: "单色",
    tagline: "极简素墨 · 零额外染色",
    dots: ["var(--ol-ink)", "var(--ol-muted)", "var(--ol-ink)"],
    cardBg: "var(--surface-soft)",
  },
]);

const THEME_MODE_LABELS: ReadonlyArray<{ mode: ThemeMode; label: string }> = [
  { mode: "system", label: "跟随系统" },
  { mode: "light", label: "浅色" },
  { mode: "dark", label: "深色" },
];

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
  if (palette === "单色") {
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
  if (palette === "千里青绿") {
    return {
      "--ol-title": dark ? "#A7C8CE" : "#22405A",
      "--ol-section": dark ? "#83B3A1" : "#386958",
      "--ol-emphasis": dark ? "#DCA092" : "#9B3D32",
      "--ol-quote-bg": dark ? "#17201E" : "#F2F6F5",
      "--ol-quote-border": dark ? "rgba(131, 179, 161, 0.45)" : "#6E9A8A",
      "--ol-snippet-bg": dark ? "#1E2124" : "#F0F2F3",
    } as CSSProperties;
  }
  if (palette === "羊绒焦糖") {
    return {
      "--ol-title": dark ? "#E5D2AA" : "#4A3225",
      "--ol-section": dark ? "#C4A88B" : "#7B5B46",
      "--ol-emphasis": dark ? "#DF9CA8" : "#873647",
      "--ol-quote-bg": dark ? "#201D19" : "#F5F1EB",
      "--ol-quote-border": dark ? "rgba(196, 168, 139, 0.44)" : "#A88D79",
      "--ol-snippet-bg": dark ? "#22201D" : "#F3EFE9",
    } as CSSProperties;
  }

  // 默认：松烟玫瑰
  return {
    "--ol-title": dark ? "#AFC2DA" : "#2B3B54",
    "--ol-section": dark ? "#8FA7C4" : "#4A607D",
    "--ol-emphasis": dark ? "#E8B9B2" : "#9E4B57",
    "--ol-quote-bg": dark ? "#191D24" : "#F2F4F8",
    "--ol-quote-border": dark ? "rgba(143, 167, 196, 0.45)" : "#7B8FA8",
    "--ol-snippet-bg": dark ? "#1F2126" : "#F1F2F5",
  } as CSSProperties;
}

function resolveCodePreviewColors(
  codeTheme: string,
  resolvedTheme: "light" | "dark",
): { bg: string; fg: string } {
  if (codeTheme === "瓷白") {
    return { bg: "#f6f8fa", fg: "#202326" };
  }
  if (codeTheme === "石墨") {
    return { bg: "#1b1e22", fg: "#edf1f3" };
  }
  return resolvedTheme === "dark"
    ? { bg: "#1b1e22", fg: "#edf1f3" }
    : { bg: "#f6f8fa", fg: "#202326" };
}

export function AppearanceTab({ appearancePort }: SettingsTabComponentProps) {
  const snapshot = appearancePort?.snapshot ?? DEFAULT_APPEARANCE_SNAPSHOT;
  const { reading, density, themeMode, resolvedTheme } = snapshot;
  const materialActive = appearancePort?.materialActive ?? false;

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

  return (
    <div className="mx-auto flex w-full max-w-[880px] flex-col gap-5">
      <header className="tool-head flex flex-wrap items-end justify-between gap-3 border-b border-[var(--border-subtle)] pb-3.5">
        <div>
          <h2 className="text-[22px] font-semibold leading-tight tracking-[-0.015em] text-[var(--ol-ink)]">
            外观与阅读
          </h2>
          <p className="mt-1 text-[13px] text-[var(--text-muted)]">
            IDE 与 Agent 对话区共用同一套 V3 静奢阅读排版与主题引擎。
          </p>
        </div>
        <div className="flex items-center gap-2">
          {appearancePort?.storageStatus ? (
            <span role="status" className="text-xs text-[var(--text-muted)]">
              {appearancePort.storageStatus}
            </span>
          ) : null}
          <Button
            variant="secondary"
            size="sm"
            onClick={() => appearancePort?.onReset()}
            data-testid="appearance-reset-btn"
          >
            <SolarIcon name="refresh" size={14} />
            恢复默认
          </Button>
        </div>
      </header>

      {/* 1. 界面外观与 macOS 原生材质 */}
      <section className="rounded-[14px] border border-[var(--border-subtle)] bg-[var(--surface-card)] px-5 py-4">
        <div className="flex flex-wrap items-center justify-between gap-3 pb-3">
          <div>
            <h3 className="text-sm font-semibold text-[var(--ol-ink)]">界面外观</h3>
            <p className="text-xs text-[var(--text-muted)]">
              支持跟随 macOS 系统明暗切换；桌面端自动联动窗口材质。
            </p>
          </div>
          <Badge variant={materialActive ? "accent" : "default"}>
            {materialActive ? "透明材质已激活" : "实底模式"}
          </Badge>
        </div>
        <div
          role="group"
          aria-label="界面外观模式"
          className="inline-flex rounded-[10px] border border-[var(--border-subtle)] bg-[var(--surface-paper)] p-1"
        >
          {THEME_MODE_LABELS.map(({ mode, label }) => {
            const active = themeMode === mode;
            return (
              <button
                key={mode}
                type="button"
                aria-pressed={active}
                onClick={() => appearancePort?.onSetThemeMode(mode)}
                className={cn(
                  "cursor-pointer rounded-[7px] px-3.5 py-1.5 text-[13px] font-medium transition-colors",
                  active
                    ? "bg-[var(--ol-selected)] text-[var(--ol-ink)] shadow-[inset_0_0_0_1px_var(--border-subtle)]"
                    : "text-[var(--text-muted)] hover:text-[var(--ol-ink)]",
                )}
              >
                {label}
              </button>
            );
          })}
        </div>
      </section>

      {/* 2. V3 四套静奢阅读配色 */}
      <section className="rounded-[14px] border border-[var(--border-subtle)] bg-[var(--surface-card)] px-5 py-4">
        <div className="pb-3">
          <h3 className="text-sm font-semibold text-[var(--ol-ink)]">V3 静奢阅读配色</h3>
          <p className="text-xs text-[var(--text-muted)]">
            标题、小节、导视与强调四层语义解耦，切换配色不损失小号正文对比度。
          </p>
        </div>
        <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2 lg:grid-cols-4">
          {PALETTE_SWATCHES.map((item) => {
            const active = reading.palette === item.palette;
            return (
              <button
                key={item.palette}
                type="button"
                aria-pressed={active}
                onClick={() => updateReading({ palette: item.palette })}
                className={cn(
                  "flex cursor-pointer flex-col items-start gap-2 rounded-[11px] border p-3 text-left transition-all",
                  active
                    ? "border-[var(--accent-solid)] bg-[var(--ol-selected)] shadow-[0_0_0_1px_var(--accent-solid)]"
                    : "border-[var(--border-subtle)] bg-[var(--surface-paper)] hover:border-[color-mix(in_srgb,var(--ol-ink)_25%,transparent)]",
                )}
              >
                <div className="flex w-full items-center justify-between gap-2">
                  <span className="text-[13px] font-semibold text-[var(--ol-ink)]">
                    {item.palette}
                  </span>
                  <span
                    className="inline-flex items-center gap-1 rounded-full border border-[var(--border-subtle)] px-1.5 py-0.5"
                    style={{ background: item.cardBg }}
                    aria-hidden="true"
                  >
                    {item.dots.map((dot, idx) => (
                      <span
                        key={idx}
                        className="h-2.5 w-2.5 rounded-full"
                        style={{ backgroundColor: dot }}
                      />
                    ))}
                  </span>
                </div>
                <span className="text-[11.5px] leading-snug text-[var(--text-muted)]">
                  {item.tagline}
                </span>
              </button>
            );
          })}
        </div>
      </section>

      {/* 3. 正文字体、密度预设、精细排版滑块与代码块主题 */}
      <section className="rounded-[14px] border border-[var(--border-subtle)] bg-[var(--surface-card)] px-5 py-4">
        <div className="flex flex-col gap-4">
          {/* 正文字体 */}
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div>
              <div className="text-[13.5px] font-medium text-[var(--ol-ink)]">正文字体</div>
              <div className="text-xs text-[var(--text-muted)]">
                支持系统黑体与衬线宋体/楷体长文阅读切换。
              </div>
            </div>
            <div
              role="group"
              aria-label="正文字体"
              className="inline-flex rounded-[9px] border border-[var(--border-subtle)] bg-[var(--surface-paper)] p-0.5"
            >
              {SETTINGS_READING_FONTS.map((font) => {
                const active = reading.font === font;
                return (
                  <button
                    key={font}
                    type="button"
                    aria-pressed={active}
                    onClick={() => updateReading({ font })}
                    className={cn(
                      "cursor-pointer rounded-[7px] px-3 py-1 text-xs font-medium transition-colors",
                      active
                        ? "bg-[var(--ol-selected)] text-[var(--ol-ink)]"
                        : "text-[var(--text-muted)] hover:text-[var(--ol-ink)]",
                    )}
                  >
                    {font}
                  </button>
                );
              })}
            </div>
          </div>

          <Separator />

          {/* 阅读密度预设 */}
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div>
              <div className="text-[13.5px] font-medium text-[var(--ol-ink)]">阅读密度</div>
              <div className="text-xs text-[var(--text-muted)]">
                一键联动行距与段距；手动调节滑块后自动切换为「自定义」。
              </div>
            </div>
            <div className="flex items-center gap-2">
              {(Object.keys(SETTINGS_READING_DENSITIES) as ReadingDensityPreset[]).map(
                (preset) => {
                  const active = density === preset;
                  return (
                    <button
                      key={preset}
                      type="button"
                      aria-pressed={active}
                      onClick={() => applyDensity(preset)}
                      className={cn(
                        "cursor-pointer rounded-[7px] border px-2.5 py-1 text-xs font-medium transition-colors",
                        active
                          ? "border-[var(--accent-solid)] bg-[var(--ol-selected)] text-[var(--ol-ink)]"
                          : "border-[var(--border-subtle)] bg-[var(--surface-paper)] text-[var(--text-muted)] hover:text-[var(--ol-ink)]",
                      )}
                    >
                      {preset}
                    </button>
                  );
                },
              )}
              {density === "自定义" ? <Badge variant="warm">自定义</Badge> : null}
            </div>
          </div>

          <Separator />

          {/* 四项精细排版滑块 */}
          <div className="grid grid-cols-1 gap-3.5 md:grid-cols-2">
            <label className="flex items-center justify-between gap-3 rounded-[10px] border border-[var(--border-subtle)] bg-[var(--surface-paper)] px-3.5 py-2.5">
              <span className="text-[13px] font-medium text-[var(--ol-ink)]">正文字号</span>
              <Slider
                aria-label="正文字号"
                min={SETTINGS_READING_SIZES[0]}
                max={SETTINGS_READING_SIZES[SETTINGS_READING_SIZES.length - 1]}
                step={1}
                value={reading.size}
                valueText={`${reading.size} px`}
                onChange={(e) => {
                  const next = snapToAllowed(
                    Number(e.currentTarget.value),
                    SETTINGS_READING_SIZES,
                  ) as ReadingSize;
                  updateReading({ size: next });
                }}
              />
            </label>

            <label className="flex items-center justify-between gap-3 rounded-[10px] border border-[var(--border-subtle)] bg-[var(--surface-paper)] px-3.5 py-2.5">
              <span className="text-[13px] font-medium text-[var(--ol-ink)]">版面宽度</span>
              <Slider
                aria-label="版面宽度"
                min={SETTINGS_READING_WIDTHS[0]}
                max={SETTINGS_READING_WIDTHS[SETTINGS_READING_WIDTHS.length - 1]}
                step={1}
                value={reading.width}
                valueText={`${reading.width} em`}
                onChange={(e) => {
                  const next = snapToAllowed(
                    Number(e.currentTarget.value),
                    SETTINGS_READING_WIDTHS,
                  ) as ReadingWidth;
                  updateReading({ width: next });
                }}
              />
            </label>

            <label className="flex items-center justify-between gap-3 rounded-[10px] border border-[var(--border-subtle)] bg-[var(--surface-paper)] px-3.5 py-2.5">
              <span className="text-[13px] font-medium text-[var(--ol-ink)]">行距</span>
              <Slider
                aria-label="行距"
                min={SETTINGS_READING_LEADINGS[0]}
                max={SETTINGS_READING_LEADINGS[SETTINGS_READING_LEADINGS.length - 1]}
                step={0.1}
                value={reading.leading}
                valueText={`${reading.leading.toFixed(1)} 倍`}
                onChange={(e) => {
                  const next = snapToAllowed(
                    Number(e.currentTarget.value),
                    SETTINGS_READING_LEADINGS,
                  ) as ReadingLeading;
                  updateReading({ leading: next });
                }}
              />
            </label>

            <label className="flex items-center justify-between gap-3 rounded-[10px] border border-[var(--border-subtle)] bg-[var(--surface-paper)] px-3.5 py-2.5">
              <span className="text-[13px] font-medium text-[var(--ol-ink)]">段距</span>
              <Slider
                aria-label="段距"
                min={SETTINGS_READING_GAPS[0]}
                max={SETTINGS_READING_GAPS[SETTINGS_READING_GAPS.length - 1]}
                step={2}
                value={reading.gap}
                valueText={`${reading.gap} px`}
                onChange={(e) => {
                  const next = snapToAllowed(
                    Number(e.currentTarget.value),
                    SETTINGS_READING_GAPS,
                  ) as ReadingGap;
                  updateReading({ gap: next });
                }}
              />
            </label>
          </div>

          <Separator />

          {/* 代码块主题 */}
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div>
              <div className="text-[13.5px] font-medium text-[var(--ol-ink)]">代码块主题</div>
              <div className="text-xs text-[var(--text-muted)]">
                控制对话与文档中代码块卡片的底色与前景色。
              </div>
            </div>
            <div
              role="group"
              aria-label="代码块主题"
              className="inline-flex rounded-[9px] border border-[var(--border-subtle)] bg-[var(--surface-paper)] p-0.5"
            >
              {SETTINGS_READING_CODE_THEMES.map((codeTheme) => {
                const active = reading.code === codeTheme;
                return (
                  <button
                    key={codeTheme}
                    type="button"
                    aria-pressed={active}
                    onClick={() => updateReading({ code: codeTheme })}
                    className={cn(
                      "cursor-pointer rounded-[7px] px-3 py-1 text-xs font-medium transition-colors",
                      active
                        ? "bg-[var(--ol-selected)] text-[var(--ol-ink)]"
                        : "text-[var(--text-muted)] hover:text-[var(--ol-ink)]",
                    )}
                  >
                    {codeTheme}
                  </button>
                );
              })}
            </div>
          </div>
        </div>
      </section>

      {/* 4. 实时中文阅读预览框 */}
      <section
        aria-label="实时阅读排版预览"
        className="rounded-[14px] border border-[var(--border-subtle)] bg-[var(--surface-paper)] p-5"
      >
        <div className="mb-3 flex items-center justify-between gap-2 text-xs text-[var(--text-muted)]">
          <span>实时预览 · {reading.palette} · {reading.font} · {reading.size}px</span>
          <span>行宽 {reading.width}em · 行距 {reading.leading} · 段距 {reading.gap}px</span>
        </div>
        <div
          className="ol-reading-preview mx-auto rounded-[10px] border border-[var(--border-subtle)] bg-[var(--surface-card)] p-5 text-[var(--ol-text)]"
          style={previewStyle}
          data-ol-font={reading.font}
          data-ol-palette={reading.palette}
          data-ol-code={reading.code}
        >
          <h4
            className="m-0 font-semibold tracking-[-0.01em]"
            style={{ color: "var(--ol-title)", fontSize: "1.2em" }}
          >
            泵站流量复测与温升修正
          </h4>
          <p className="m-0">
            复测结果：出口压力相同时，第二次流量降低了{" "}
            <strong style={{ color: "var(--ol-emphasis)" }}>6.7%</strong>，两次油温相差 8 °C。
            可用{" "}
            <code
              className="rounded px-1.5 py-0.5 font-mono text-[0.88em]"
              style={{ backgroundColor: "var(--ol-snippet-bg)" }}
            >
              ΔQ = Q₂ − Q₁
            </code>{" "}
            复算差值。
          </p>
          <blockquote
            className="m-0 rounded-r-[8px] border-l-[3px] px-3.5 py-2"
            style={{
              backgroundColor: "var(--ol-quote-bg)",
              borderColor: "var(--ol-quote-border)",
              color: "var(--ol-section)",
            }}
          >
            仅凭两次流量差，不能判定泵已磨损；需先统一介质温度与转速边界条件。
          </blockquote>
          <pre
            className="m-0 overflow-x-auto rounded-[8px] px-3.5 py-2.5 font-mono text-[0.86em]"
            style={{ backgroundColor: codeColors.bg, color: codeColors.fg }}
          >
            <code>{`const deltaQ = q2 - q1;\nconsole.log("流量偏差:", deltaQ.toFixed(2), "L/min");`}</code>
          </pre>
        </div>
      </section>
    </div>
  );
}

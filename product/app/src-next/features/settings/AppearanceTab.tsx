/**
 * 外观与阅读排版页签：
 * - 顶部标题 + 锚点胶囊快捷跳转栏；
 * - 浅色 / 深色双缩略图预览卡（纯 CSS/HTML 迷你 IDE 线框 + 青绿选中描边环）+ 跟随系统切换与材质徽章；
 * - 可折叠分组卡片（V3 静奢阅读配色 / 正文阅读 / 实时阅读排版预览），折叠态持久化至 ol_settings_groups_v1。
 */

import { useState, type CSSProperties, type ReactNode } from "react";
import { Badge, Button, Separator, Slider, cn } from "../../shared/ui";
import { SolarIcon } from "../../shared/icons";
import {
  makeSettingsGroupKey,
  readSettingsGroupsState,
  setSettingsGroupCollapsedState,
} from "./settingsModel";
import {
  DEFAULT_APPEARANCE_SNAPSHOT,
  SETTINGS_READING_CODE_THEMES,
  SETTINGS_READING_DENSITIES,
  SETTINGS_READING_FONTS,
  SETTINGS_READING_GAPS,
  SETTINGS_READING_LEADINGS,
  SETTINGS_READING_SIZES,
  SETTINGS_READING_WIDTHS,
  type ReadingDensityPreset,
  type ReadingGap,
  type ReadingLeading,
  type ReadingPalette,
  type ReadingSize,
  type ReadingWidth,
  type SettingsTabComponentProps,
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
    dots: ["rgb(43, 59, 84)", "rgb(74, 96, 125)", "rgb(158, 75, 87)"],
    cardBg: "rgb(242, 244, 248)",
  },
  {
    palette: "千里青绿",
    tagline: "青黛山水 · 清朗理性",
    dots: ["rgb(34, 64, 90)", "rgb(56, 105, 88)", "rgb(155, 61, 50)"],
    cardBg: "rgb(242, 246, 245)",
  },
  {
    palette: "羊绒焦糖",
    tagline: "暖褐织物 · 柔和护眼",
    dots: ["rgb(74, 50, 37)", "rgb(123, 91, 70)", "rgb(135, 54, 71)"],
    cardBg: "rgb(245, 241, 235)",
  },
  {
    palette: "单色",
    tagline: "极简素墨 · 零额外染色",
    dots: ["var(--ol-ink)", "var(--ol-muted)", "var(--ol-ink)"],
    cardBg: "var(--surface-soft)",
  },
]);

type AnchorSectionId =
  | "appearance-theme"
  | "appearance-palette"
  | "appearance-reading"
  | "appearance-sliders";

const ANCHOR_PILLS: ReadonlyArray<{ id: AnchorSectionId; label: string }> = [
  { id: "appearance-theme", label: "主题" },
  { id: "appearance-palette", label: "V3 配色" },
  { id: "appearance-reading", label: "正文阅读" },
  { id: "appearance-sliders", label: "排版滑块" },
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
      "--ol-title": dark ? "rgb(167, 200, 206)" : "rgb(34, 64, 90)",
      "--ol-section": dark ? "rgb(131, 179, 161)" : "rgb(56, 105, 88)",
      "--ol-emphasis": dark ? "rgb(220, 160, 146)" : "rgb(155, 61, 50)",
      "--ol-quote-bg": dark ? "rgb(23, 32, 30)" : "rgb(242, 246, 245)",
      "--ol-quote-border": dark ? "rgba(131, 179, 161, 0.45)" : "rgb(110, 154, 138)",
      "--ol-snippet-bg": dark ? "rgb(30, 33, 36)" : "rgb(240, 242, 243)",
    } as CSSProperties;
  }
  if (palette === "羊绒焦糖") {
    return {
      "--ol-title": dark ? "rgb(229, 210, 170)" : "rgb(74, 50, 37)",
      "--ol-section": dark ? "rgb(196, 168, 139)" : "rgb(123, 91, 70)",
      "--ol-emphasis": dark ? "rgb(223, 156, 168)" : "rgb(135, 54, 71)",
      "--ol-quote-bg": dark ? "rgb(32, 29, 25)" : "rgb(245, 241, 235)",
      "--ol-quote-border": dark ? "rgba(196, 168, 139, 0.44)" : "rgb(168, 141, 121)",
      "--ol-snippet-bg": dark ? "rgb(34, 32, 29)" : "rgb(243, 239, 233)",
    } as CSSProperties;
  }

  // 默认：松烟玫瑰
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

interface ThemeThumbnailCardProps {
  readonly variant: "light" | "dark";
  readonly label: string;
  readonly active: boolean;
  readonly onSelect: () => void;
}

function ThemeThumbnailCard({
  variant,
  label,
  active,
  onSelect,
}: ThemeThumbnailCardProps) {
  const isDark = variant === "dark";
  const surfaceBg = isDark ? "rgb(14, 15, 17)" : "rgb(248, 249, 250)";
  const railBg = isDark ? "rgb(22, 23, 26)" : "rgb(235, 237, 240)";
  const dividerColor = isDark
    ? "rgba(255, 255, 255, 0.12)"
    : "rgba(24, 24, 26, 0.10)";
  const barStrong = isDark
    ? "rgba(255, 255, 255, 0.34)"
    : "rgba(24, 24, 26, 0.32)";
  const barMuted = isDark
    ? "rgba(255, 255, 255, 0.14)"
    : "rgba(24, 24, 26, 0.13)";
  const pillSolid = isDark ? "rgb(244, 244, 246)" : "rgb(24, 24, 26)";

  return (
    <button
      type="button"
      aria-pressed={active}
      data-testid={`theme-card-${variant}`}
      onClick={onSelect}
      className="group flex cursor-pointer flex-col items-center gap-2 text-center focus:outline-none"
    >
      <div
        className={cn(
          "relative flex h-[164px] w-full overflow-hidden rounded-[12px] transition-all",
          active
            ? "border-2 border-[var(--accent-solid)] shadow-[0_0_0_2px_color-mix(in_srgb,var(--accent-solid)_22%,transparent),0_6px_18px_color-mix(in_srgb,var(--ol-ink)_8%,transparent)]"
            : "border border-[var(--ol-line)] group-hover:-translate-y-0.5 group-hover:border-[color-mix(in_srgb,var(--ol-ink)_28%,transparent)]",
        )}
        style={{ backgroundColor: surfaceBg }}
        aria-hidden="true"
      >
        {/* 左侧栏线框 */}
        <div
          className="flex h-full w-[26%] shrink-0 flex-col gap-2 px-3 py-4"
          style={{
            backgroundColor: railBg,
            borderRight: `1px solid ${dividerColor}`,
          }}
        >
          <span
            className="h-1.5 w-[72%] rounded-full"
            style={{ backgroundColor: barStrong }}
          />
          <span
            className="h-1.5 w-[56%] rounded-full"
            style={{ backgroundColor: barMuted }}
          />
          <span
            className="h-1.5 w-[66%] rounded-full"
            style={{ backgroundColor: barMuted }}
          />
          <span
            className="h-1.5 w-[48%] rounded-full"
            style={{ backgroundColor: barMuted }}
          />
        </div>

        {/* 中间正文线框 */}
        <div className="flex min-w-0 flex-1 flex-col gap-2.5 px-4 py-4">
          <span
            className="h-2 w-[62%] rounded-full"
            style={{ backgroundColor: barStrong }}
          />
          <span
            className="mt-1 h-1.5 w-[84%] rounded-full"
            style={{ backgroundColor: barMuted }}
          />
          <span
            className="h-1.5 w-[72%] rounded-full"
            style={{ backgroundColor: barMuted }}
          />
          <span
            className="h-1.5 w-[54%] rounded-full"
            style={{ backgroundColor: barMuted }}
          />
        </div>

        {/* 右侧栏线框 */}
        <div
          className="flex h-full w-[24%] shrink-0 flex-col justify-between px-3 py-4"
          style={{ borderLeft: `1px solid ${dividerColor}` }}
        >
          <div className="flex flex-col gap-2">
            <span
              className="h-1.5 w-[70%] rounded-full"
              style={{ backgroundColor: barMuted }}
            />
            <span
              className="h-1.5 w-[52%] rounded-full"
              style={{ backgroundColor: barMuted }}
            />
          </div>
          <span
            className="h-2.5 w-full rounded-full"
            style={{ backgroundColor: pillSolid }}
          />
        </div>
      </div>

      <span
        className={cn(
          "text-[13px] transition-colors",
          active
            ? "font-semibold text-[var(--ol-ink)]"
            : "font-medium text-[var(--text-muted)] group-hover:text-[var(--ol-ink)]",
        )}
      >
        {label}
      </span>
    </button>
  );
}

interface CollapsibleCardProps {
  readonly id?: string;
  readonly title: string;
  readonly countLabel: string;
  readonly collapsed: boolean;
  readonly onToggle: () => void;
  readonly headerAction?: ReactNode;
  readonly children: ReactNode;
}

function CollapsibleCard({
  id,
  title,
  countLabel,
  collapsed,
  onToggle,
  headerAction,
  children,
}: CollapsibleCardProps) {
  return (
    <section
      id={id}
      data-ol-collapsible="1"
      data-ol-collapsed={collapsed ? "1" : "0"}
      className="rounded-[12px] border border-[var(--ol-line)] bg-[var(--ol-card)] px-5 py-1 shadow-[0_1px_2px_rgba(0,0,0,0.03)] transition-colors"
    >
      <div
        className={cn(
          "flex items-center justify-between gap-3 py-3",
          !collapsed && "border-b border-[var(--ol-line)]",
        )}
      >
        <button
          type="button"
          aria-expanded={!collapsed}
          onClick={onToggle}
          className="flex min-w-0 flex-1 cursor-pointer items-center justify-between gap-2 text-left focus:outline-none"
        >
          <span className="text-[14.5px] font-semibold text-[var(--ol-ink)]">
            {title}
          </span>
          <span className="ml-auto inline-flex items-center gap-2">
            <span className="rounded-full bg-[color-mix(in_srgb,var(--ol-ink)_6%,transparent)] px-2 py-0.5 text-[11.5px] font-medium tabular-nums text-[var(--text-muted)]">
              {countLabel}
            </span>
            <SolarIcon
              name="chevron"
              size={14}
              className={cn(
                "shrink-0 text-[var(--text-muted)] transition-transform",
                !collapsed ? "rotate-90" : "rotate-0",
              )}
            />
          </span>
        </button>
        {headerAction}
      </div>

      {!collapsed ? <div className="py-4">{children}</div> : null}
    </section>
  );
}

export function AppearanceTab({ appearancePort }: SettingsTabComponentProps) {
  const snapshot = appearancePort?.snapshot ?? DEFAULT_APPEARANCE_SNAPSHOT;
  const { reading, density, themeMode, resolvedTheme } = snapshot;
  const materialActive = appearancePort?.materialActive ?? false;

  const [activeAnchor, setActiveAnchor] = useState<AnchorSectionId>("appearance-theme");
  const [groupCollapsed, setGroupCollapsed] = useState<Record<string, boolean>>(() =>
    readSettingsGroupsState(),
  );

  const isSectionCollapsed = (title: string) => {
    const key = makeSettingsGroupKey("appearance", title);
    return groupCollapsed[key] === true;
  };

  const toggleSection = (title: string) => {
    const key = makeSettingsGroupKey("appearance", title);
    const next = !(groupCollapsed[key] === true);
    const updated = setSettingsGroupCollapsedState(key, next);
    setGroupCollapsed(updated);
  };

  const scrollToAnchor = (id: AnchorSectionId) => {
    setActiveAnchor(id);
    if (typeof document === "undefined") {
      return;
    }
    const target = document.getElementById(id);
    if (target && typeof target.scrollIntoView === "function") {
      target.scrollIntoView({ behavior: "smooth", block: "start" });
    }
  };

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

  const isSystemMode = themeMode === "system";
  const effectiveCard = themeMode === "system" ? resolvedTheme : themeMode;

  return (
    <div className="mx-auto flex w-full max-w-[880px] flex-col gap-5 pb-8">
      {/* 顶部标题 + 副标题 */}
      <header className="flex flex-wrap items-end justify-between gap-3 border-b border-[var(--ol-line)] pb-3.5">
        <div>
          <h2 className="text-[22px] font-semibold leading-tight tracking-[-0.015em] text-[var(--ol-ink)]">
            外观
          </h2>
          <p className="mt-1 text-[13px] text-[var(--text-muted)]">
            用缩略图选择软件的浅色或深色外观，点击后会立即应用到整个 IDE。
          </p>
        </div>
        {appearancePort?.storageStatus ? (
          <span role="status" className="text-xs text-[var(--text-muted)]">
            {appearancePort.storageStatus}
          </span>
        ) : null}
      </header>

      {/* 锚点胶囊快捷跳转栏 */}
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex flex-wrap items-center gap-1.5" role="navigation" aria-label="外观设置快捷跳转">
          {ANCHOR_PILLS.map((pill) => {
            const active = activeAnchor === pill.id;
            return (
              <button
                key={pill.id}
                type="button"
                onClick={() => scrollToAnchor(pill.id)}
                className={cn(
                  "h-[27px] cursor-pointer rounded-full border px-3 text-[12px] font-medium transition-colors",
                  active
                    ? "border-[color-mix(in_srgb,var(--ol-cool)_42%,var(--ol-line))] bg-[var(--ol-selected)] font-semibold text-[var(--ol-ink)]"
                    : "border-[var(--ol-line)] bg-[color-mix(in_srgb,var(--ol-card)_82%,transparent)] text-[var(--text-muted)] hover:bg-[var(--ol-hover)] hover:text-[var(--ol-ink)]",
                )}
              >
                {pill.label}
              </button>
            );
          })}
        </div>
      </div>

      {/* 1. 浅色 / 深色双缩略图预览卡 + 跟随系统 & 原生材质 */}
      <section id="appearance-theme" className="flex flex-col gap-3">
        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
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

        <div className="flex flex-wrap items-center justify-between gap-2 rounded-[10px] border border-[var(--ol-line)] bg-[var(--ol-card)] px-3.5 py-2">
          <div className="flex items-center gap-2.5">
            <button
              type="button"
              role="switch"
              aria-checked={isSystemMode}
              onClick={() =>
                appearancePort?.onSetThemeMode(isSystemMode ? resolvedTheme : "system")
              }
              className={cn(
                "inline-flex cursor-pointer items-center gap-2 rounded-full border px-2.5 py-1 text-xs font-medium transition-colors",
                isSystemMode
                  ? "border-[var(--accent-solid)] bg-[var(--ol-selected)] text-[var(--ol-ink)]"
                  : "border-[var(--ol-line)] bg-[var(--ol-paper)] text-[var(--text-muted)] hover:text-[var(--ol-ink)]",
              )}
            >
              <span
                className={cn(
                  "h-2 w-2 rounded-full",
                  isSystemMode ? "bg-[var(--accent-solid)]" : "bg-[var(--text-muted)] opacity-50",
                )}
              />
              跟随系统
            </button>
            <span className="text-xs text-[var(--text-muted)]">
              {isSystemMode ? `当前跟随系统（${resolvedTheme === "dark" ? "深色" : "浅色"}）` : "已手动固定外观"}
            </span>
          </div>

          <Badge variant={materialActive ? "accent" : "default"}>
            {materialActive ? "原生透明材质" : "实底模式"}
          </Badge>
        </div>
      </section>

      {/* 卡片 1 · V3 静奢阅读配色 */}
      <CollapsibleCard
        id="appearance-palette"
        title="V3 静奢阅读配色"
        countLabel="4 项"
        collapsed={isSectionCollapsed("V3 静奢阅读配色")}
        onToggle={() => toggleSection("V3 静奢阅读配色")}
        headerAction={
          <Button
            variant="secondary"
            size="sm"
            onClick={() => appearancePort?.onReset()}
            data-testid="appearance-reset-btn"
          >
            <SolarIcon name="refresh" size={13} />
            恢复默认
          </Button>
        }
      >
        <p className="mb-3 text-xs text-[var(--text-muted)]">
          标题、小节、导视与强调四层语义解耦，切换配色不损失小号正文对比度。
        </p>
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
                    : "border-[var(--ol-line)] bg-[var(--ol-paper)] hover:border-[color-mix(in_srgb,var(--ol-ink)_25%,transparent)]",
                )}
              >
                <div className="flex w-full items-center justify-between gap-2">
                  <span className="text-[13px] font-semibold text-[var(--ol-ink)]">
                    {item.palette}
                  </span>
                  <span
                    className="inline-flex items-center gap-1 rounded-full border border-[var(--ol-line)] px-1.5 py-0.5"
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
      </CollapsibleCard>

      {/* 卡片 2 · 正文阅读 */}
      <CollapsibleCard
        id="appearance-reading"
        title="正文阅读"
        countLabel="6 项"
        collapsed={isSectionCollapsed("正文阅读")}
        onToggle={() => toggleSection("正文阅读")}
      >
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
              className="inline-flex rounded-[9px] border border-[var(--ol-line)] bg-[var(--ol-paper)] p-0.5"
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
                          : "border-[var(--ol-line)] bg-[var(--ol-paper)] text-[var(--text-muted)] hover:text-[var(--ol-ink)]",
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
          <div id="appearance-sliders" className="grid grid-cols-1 gap-3.5 md:grid-cols-2">
            <label className="flex items-center justify-between gap-3 rounded-[10px] border border-[var(--ol-line)] bg-[var(--ol-paper)] px-3.5 py-2.5">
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

            <label className="flex items-center justify-between gap-3 rounded-[10px] border border-[var(--ol-line)] bg-[var(--ol-paper)] px-3.5 py-2.5">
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

            <label className="flex items-center justify-between gap-3 rounded-[10px] border border-[var(--ol-line)] bg-[var(--ol-paper)] px-3.5 py-2.5">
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

            <label className="flex items-center justify-between gap-3 rounded-[10px] border border-[var(--ol-line)] bg-[var(--ol-paper)] px-3.5 py-2.5">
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
              className="inline-flex rounded-[9px] border border-[var(--ol-line)] bg-[var(--ol-paper)] p-0.5"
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
      </CollapsibleCard>

      {/* 卡片 3 · 实时阅读排版预览 */}
      <CollapsibleCard
        title="实时阅读排版预览"
        countLabel="1 项"
        collapsed={isSectionCollapsed("实时阅读排版预览")}
        onToggle={() => toggleSection("实时阅读排版预览")}
      >
        <div
          aria-label="实时阅读排版预览"
          className="rounded-[10px] border border-[var(--ol-line)] bg-[var(--ol-paper)] p-4"
        >
          <div className="mb-3 flex flex-wrap items-center justify-between gap-2 text-xs text-[var(--text-muted)]">
            <span>实时预览 · {reading.palette} · {reading.font} · {reading.size}px</span>
            <span>行宽 {reading.width}em · 行距 {reading.leading} · 段距 {reading.gap}px</span>
          </div>
          <div
            className="ol-reading-preview mx-auto rounded-[10px] border border-[var(--ol-line)] bg-[var(--ol-card)] p-5 text-[var(--ol-text)]"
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
        </div>
      </CollapsibleCard>
    </div>
  );
}

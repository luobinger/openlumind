/**
 * Pure TypeScript helpers for UI-4B assistant header tabs, message metadata
 * formatting, and SVG context usage ring calculations.
 *
 * Boundary rules: pure TS only (no React, no `@/shared` JSX barrel, no hex colors).
 */

export interface AssistantHeaderTab {
  readonly id: string;
  readonly title: string;
  readonly project?: string;
  readonly active?: boolean;
  readonly closable?: boolean;
}

export interface AssistantMessageMetaInput {
  readonly elapsedMs?: number | null;
  readonly inputTokens?: number | null;
  readonly outputTokens?: number | null;
  readonly costText?: string | null;
}

export interface AssistantMetaSummary {
  readonly elapsedLabel: string | null;
  readonly tokensLabel: string | null;
  readonly costLabel: string;
}

export type ContextRingTone = "normal" | "warning" | "danger";

export interface ContextRingMetrics {
  readonly usedK: number;
  readonly totalK: number;
  readonly percent: number;
  readonly circumference: number;
  readonly dashOffset: number;
  readonly tone: ContextRingTone;
}

function isFiniteNonNegative(value: unknown): value is number {
  return typeof value === "number" && Number.isFinite(value) && value >= 0;
}

/**
 * Format duration in milliseconds to compact human-readable form:
 * - 0ms -> "0s"
 * - 850ms -> "850ms"
 * - 42000ms -> "42s"
 * - 651000ms -> "10m51s"
 * - 3725000ms -> "1h02m05s"
 */
export function formatElapsedMs(elapsedMs?: number | null): string | null {
  if (!isFiniteNonNegative(elapsedMs)) return null;
  if (elapsedMs === 0) return "0s";
  if (elapsedMs < 1000) {
    return `${Math.round(elapsedMs)}ms`;
  }
  const totalSeconds = Math.floor(elapsedMs / 1000);
  const hours = Math.floor(totalSeconds / 3600);
  const minutes = Math.floor((totalSeconds % 3600) / 60);
  const seconds = totalSeconds % 60;
  if (hours > 0) {
    return `${hours}h${String(minutes).padStart(2, "0")}m${String(seconds).padStart(2, "0")}s`;
  }
  if (minutes > 0) {
    return `${minutes}m${String(seconds).padStart(2, "0")}s`;
  }
  return `${seconds}s`;
}

/**
 * Format token counts using compact k / M units (e.g. 9300000 -> "9.3M", 64900 -> "64.9k").
 */
export function formatTokenCount(tokens?: number | null): string | null {
  if (!isFiniteNonNegative(tokens)) return null;
  if (tokens >= 1_000_000) {
    const val = (tokens / 1_000_000).toFixed(1).replace(/\.0$/, "");
    return `${val}M`;
  }
  if (tokens >= 1_000) {
    const val = (tokens / 1_000).toFixed(1).replace(/\.0$/, "");
    return `${val}k`;
  }
  return `${Math.round(tokens)}`;
}

/**
 * Build assistant message metadata summary strictly from real fields.
 * Returns null when no real metadata is present so the UI never fabricates numbers.
 */
export function buildAssistantMetaSummary(
  meta: AssistantMessageMetaInput,
): AssistantMetaSummary | null {
  const elapsedLabel = formatElapsedMs(meta.elapsedMs);
  const inLabel = formatTokenCount(meta.inputTokens);
  const outLabel = formatTokenCount(meta.outputTokens);
  const tokensLabel =
    inLabel !== null || outLabel !== null
      ? `${inLabel ?? "—"}/${outLabel ?? "—"}`
      : null;
  const trimmedCost =
    typeof meta.costText === "string" && meta.costText.trim().length > 0
      ? meta.costText.trim()
      : null;

  if (!elapsedLabel && !tokensLabel && !trimmedCost) {
    return null;
  }

  return {
    elapsedLabel,
    tokensLabel,
    costLabel: trimmedCost ?? "¥—",
  };
}

/**
 * Compute clamped SVG ring progress metrics (0%..100%) for context window usage.
 */
export function computeContextRingMetrics(
  usedTokens?: number,
  windowTokens?: number,
  radius = 5.5,
): ContextRingMetrics {
  const safeUsed = isFiniteNonNegative(usedTokens) ? usedTokens : 0;
  const safeWindow = isFiniteNonNegative(windowTokens) && windowTokens > 0 ? windowTokens : 0;
  const rawPercent = safeWindow > 0 ? (safeUsed / safeWindow) * 100 : 0;
  const percent = Math.max(0, Math.min(100, Math.round(rawPercent)));
  const circumference = 2 * Math.PI * Math.max(1, radius);
  const dashOffset = circumference * (1 - percent / 100);
  const tone: ContextRingTone =
    percent >= 95 ? "danger" : percent >= 80 ? "warning" : "normal";

  return {
    usedK: Math.round(safeUsed / 1000),
    totalK: Math.round(safeWindow / 1000),
    percent,
    circumference,
    dashOffset,
    tone,
  };
}

/**
 * Normalize assistant header tabs from real session entries.
 * Never fabricates placeholder multi-session tabs: falls back to a single current tab.
 */
export function normalizeAssistantTabs(
  tabs?: readonly AssistantHeaderTab[],
  fallbackTitle = "新会话",
): AssistantHeaderTab[] {
  if (Array.isArray(tabs) && tabs.length > 0) {
    const hasActive = tabs.some((tab) => tab.active);
    return tabs.map((tab, idx) => ({
      id: tab.id,
      title: tab.title?.trim() || "新会话",
      ...(tab.project?.trim() ? { project: tab.project.trim() } : {}),
      active: hasActive ? Boolean(tab.active) : idx === 0,
      closable: tab.closable ?? true,
    }));
  }
  return [
    {
      id: "current",
      title: fallbackTitle.trim() || "新会话",
      active: true,
      closable: true,
    },
  ];
}

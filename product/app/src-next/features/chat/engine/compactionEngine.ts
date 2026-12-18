/**
 * Dynamic context window calculation, post-compact file restore budget,
 * compaction transcript builder, and bounded `x-ide-aux: compact` runner.
 *
 * Aligns with `patch_compact_runtime.py`, `compaction-window.js`, and `test_compact_runtime.py`.
 * Dependency boundary: features/chat/engine -> core/gateway only.
 */

import {
  COMPACT_RETRY_POLICY,
  buildAuxCompactRequest,
  normalizeContextWindow,
  type GatewayHeaderOptions,
} from "../../../core/gateway";

export type BuiltCompactRequest = ReturnType<typeof buildAuxCompactRequest>;

export const AUTO_COMPACT_WINDOW_MIN = 128_000;
export const AUTO_COMPACT_WINDOW_MAX = 320_000;
export const AUTO_COMPACT_RATIO = 0.35;
export const POST_COMPACT_FILE_RATIO = 0.03;
export const POST_COMPACT_FILE_MAX_TOKENS = 5_000;
export const POST_COMPACT_TOTAL_RATIO = 0.15;
export const POST_COMPACT_TOTAL_MAX_TOKENS = 50_000;
export const COMPACT_TRANSCRIPT_PER_MESSAGE_MAX = 4_000;
export const COMPACT_TRANSCRIPT_DEFAULT_BUDGET = 80_000;

export interface CustomModelContextEntry {
  id?: string;
  name?: string;
  upstreamModel?: string;
  context?: number;
  reportedContext?: number;
  contextWindow?: number;
}

export interface CompactWindowConfigLike {
  ideContextWindow?: number;
  context?: number;
  reportedContext?: number;
  contextWindow?: number;
  customModelId?: string;
  openlumindModelId?: string;
  model?: string;
  platformDirectVia?: { model?: string };
  wide?: boolean;
}

export interface CompactWindowSessionLike {
  context?: number;
  reportedContext?: number;
  contextWindow?: number;
  customModelId?: string;
  openlumindModelId?: string;
  model?: string;
}

export interface CompactTranscriptMessage {
  role?: string;
  content?: unknown;
}

export interface CompactionTranscriptResult {
  transcript: string;
  fitCount: number;
}

export interface PostCompactFileBudget {
  window: number;
  maxPerFileTokens: number;
  maxTotalTokens: number;
}

export interface RunCompactionOptions {
  body: Record<string, unknown>;
  config?: CompactWindowConfigLike;
  session?: CompactWindowSessionLike;
  customModels?: CustomModelContextEntry[];
  headers?: GatewayHeaderOptions;
  auxKind?: string;
  transport: (request: BuiltCompactRequest, attempt: number) => Promise<string>;
  sleep?: (ms: number) => Promise<void>;
  signal?: AbortSignal;
}

export interface RunCompactionResult {
  summary: string;
  attempts: number;
  contextWindow: number | undefined;
  request: BuiltCompactRequest;
}

function findCustomModelWindow(
  modelId: string,
  customModels: CustomModelContextEntry[] = [],
): number | undefined {
  const key = modelId.trim();
  if (!key || !Array.isArray(customModels) || customModels.length === 0) {
    return undefined;
  }
  const lower = key.toLowerCase();
  const entry = customModels.find(
    (item) =>
      item &&
      (item.id === key ||
        item.name === key ||
        item.upstreamModel === key ||
        String(item.name || "").toLowerCase() === lower ||
        String(item.upstreamModel || "").toLowerCase() === lower),
  );
  if (!entry) {
    return undefined;
  }
  return (
    normalizeContextWindow(entry.context) ??
    normalizeContextWindow(entry.reportedContext) ??
    normalizeContextWindow(entry.contextWindow)
  );
}

/**
 * Resolves the effective context window from explicit config/session fields
 * or registered custom model metadata (`reportedContext` / `context` / `contextWindow`).
 */
export function resolveEffectiveContextWindow(
  config: CompactWindowConfigLike = {},
  session: CompactWindowSessionLike | null | undefined = null,
  customModels: CustomModelContextEntry[] = [],
): number | undefined {
  const explicit =
    normalizeContextWindow(config.ideContextWindow) ??
    normalizeContextWindow(config.context) ??
    normalizeContextWindow(config.reportedContext) ??
    normalizeContextWindow(config.contextWindow) ??
    normalizeContextWindow(session?.context) ??
    normalizeContextWindow(session?.reportedContext) ??
    normalizeContextWindow(session?.contextWindow);
  if (explicit !== undefined) {
    return explicit;
  }

  const modelId = String(
    config.customModelId ||
      config.openlumindModelId ||
      config.platformDirectVia?.model ||
      config.model ||
      session?.customModelId ||
      session?.openlumindModelId ||
      session?.model ||
      "",
  ).trim();
  if (!modelId) {
    return undefined;
  }
  return findCustomModelWindow(modelId, customModels);
}

/**
 * Computes the auto-compaction trigger window:
 * - Standard mode: 35% of effective window clamped to [128K, 320K].
 * - `wide === true`: allows widening above 320K up to the effective window.
 */
export function computeAutoCompactWindow(
  effectiveWindow: number,
  options: { wide?: boolean } = {},
): number {
  const valid = normalizeContextWindow(effectiveWindow) ?? AUTO_COMPACT_WINDOW_MIN;
  const scaled = Math.round(valid * AUTO_COMPACT_RATIO);
  if (options.wide === true) {
    return Math.max(AUTO_COMPACT_WINDOW_MIN, Math.min(valid, Math.max(AUTO_COMPACT_WINDOW_MAX, scaled)));
  }
  return Math.max(AUTO_COMPACT_WINDOW_MIN, Math.min(AUTO_COMPACT_WINDOW_MAX, scaled));
}

/**
 * Computes post-compaction file restore budgets:
 * - Per-file cap: min(5000, floor(window * 3%))
 * - Total cap: min(50000, floor(window * 15%))
 */
export function computePostCompactFileBudget(effectiveWindow: number): PostCompactFileBudget {
  const window = normalizeContextWindow(effectiveWindow) ?? AUTO_COMPACT_WINDOW_MIN;
  return {
    window,
    maxPerFileTokens: Math.min(POST_COMPACT_FILE_MAX_TOKENS, Math.floor(window * POST_COMPACT_FILE_RATIO)),
    maxTotalTokens: Math.min(POST_COMPACT_TOTAL_MAX_TOKENS, Math.floor(window * POST_COMPACT_TOTAL_RATIO)),
  };
}

/**
 * Builds a bounded compaction transcript from recent messages, ensuring `fitCount > 0`
 * when at least one message exists so compaction always makes progress.
 */
export function buildCompactionTranscript(
  recent: CompactTranscriptMessage[],
  budget = COMPACT_TRANSCRIPT_DEFAULT_BUDGET,
): CompactionTranscriptResult {
  const list = Array.isArray(recent) ? recent : [];
  const parts: string[] = [];
  let used = 0;
  for (let i = 0; i < list.length; i += 1) {
    const msg = list[i];
    const piece = `[#${i}][${msg?.role ?? "unknown"}] ${String(msg?.content ?? "").slice(0, COMPACT_TRANSCRIPT_PER_MESSAGE_MAX)}`;
    if (used + piece.length > budget && parts.length > 0) {
      break;
    }
    parts.push(piece);
    used += piece.length + 2;
  }
  return { transcript: parts.join("\n\n"), fitCount: parts.length };
}

function defaultSleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

/**
 * Executes a lightweight `x-ide-aux: compact` request with bounded retry (`retryLimit: 1`).
 */
export async function runCompaction(options: RunCompactionOptions): Promise<RunCompactionResult> {
  const contextWindow = resolveEffectiveContextWindow(
    options.config,
    options.session,
    options.customModels,
  );
  const built = buildAuxCompactRequest({
    auxKind: options.auxKind ?? "compact",
    body: options.body,
    headers: options.headers,
    contextWindow,
  });

  const sleep = options.sleep ?? defaultSleep;
  const maxAttempts = 1 + built.retryPolicy.retryLimit;
  let lastError: unknown;

  for (let attempt = 0; attempt < maxAttempts; attempt += 1) {
    if (options.signal?.aborted) {
      throw new Error("Compaction aborted");
    }
    try {
      const summary = await options.transport(built, attempt);
      return {
        summary,
        attempts: attempt + 1,
        contextWindow,
        request: built,
      };
    } catch (err) {
      lastError = err;
      if (attempt + 1 >= maxAttempts || options.signal?.aborted) {
        break;
      }
      const delayMs = Math.min(
        COMPACT_RETRY_POLICY.retryMaxMs,
        COMPACT_RETRY_POLICY.retryBaseMs * 2 ** attempt,
      );
      await sleep(delayMs);
    }
  }

  throw lastError instanceof Error ? lastError : new Error(String(lastError));
}

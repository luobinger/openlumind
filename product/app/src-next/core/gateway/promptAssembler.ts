/**
 * Pure prompt assembly and lightweight `x-ide-aux` compaction request builders.
 * Responsible for: enforcing full prompt assembly (no simplified fallback) and stripping tools/reasoning on compact.
 * Not responsible for: HTTP transport or retry loop execution.
 */

import { GATEWAY_HEADER_NAMES, normalizeContextWindow } from "./headers";
import { GATEWAY_ROUTES } from "./routes";
import type {
  CompactRequestOptions,
  CompactRetryPolicy,
  GatewayHeaderOptions,
  IdeAssembleRequest,
} from "./types";

/**
 * Contract marker aligned with `patch_no_simplified_prompt.py`:
 * local models must always assemble full prompts and never downgrade to simplified prompts.
 */
export const NO_SIMPLIFIED_PROMPT = true as const;

/**
 * Reasoning/thinking keys stripped during conversation compaction per `patch_compact_runtime.py`.
 */
export const REASONING_KEYS_TO_STRIP: readonly string[] = [
  "reasoning",
  "reasoning_effort",
  "reasoningEffort",
  "thinking",
  "thinking_config",
  "thinkingConfig",
  "thinking_effort",
  "thinkingEffort",
  "thinking_budget",
  "thinkingBudget",
  "thinking_level",
  "thinkingLevel",
];

/**
 * Bounded retry policy for compact requests per `patch_compact_runtime.py`.
 */
export const COMPACT_RETRY_POLICY: CompactRetryPolicy = {
  retryLimit: 1,
  resumeLimit: 0,
  stallRetryLimit: 0,
  quietRetries: 0,
  retryBaseMs: 3000,
  retryMaxMs: 15000,
  gatewayBusyLimit: 1,
  rateLimitLimit: 1,
};

export interface BuiltAssembleRequest {
  path: typeof GATEWAY_ROUTES.IDE_ASSEMBLE;
  localAssemble: true;
  body: IdeAssembleRequest;
  headers: GatewayHeaderOptions;
}

export function buildAssembleRequest(
  request: IdeAssembleRequest,
  headers: GatewayHeaderOptions = {},
): BuiltAssembleRequest {
  if (!Array.isArray(request?.messages)) {
    throw new TypeError("buildAssembleRequest requires messages to be an array");
  }

  const normalizedMessages = request.messages.map((msg, idx) => ({
    ...msg,
    x_ide_k: msg.x_ide_k ?? idx,
  }));

  const body: IdeAssembleRequest = {
    ...request,
    messages: normalizedMessages,
  };

  return {
    path: GATEWAY_ROUTES.IDE_ASSEMBLE,
    localAssemble: NO_SIMPLIFIED_PROMPT,
    body,
    headers: { ...headers },
  };
}

export interface BuiltCompactRequest {
  body: Record<string, unknown>;
  headers: GatewayHeaderOptions;
  retryPolicy: CompactRetryPolicy;
}

/**
 * Builds a lightweight `x-ide-aux: compact` request:
 * - forces `x-ide-aux` (default `"compact"`)
 * - strips tools, tool_choice, toolRegistry, skillsBlock, mode, and all reasoning/thinking keys
 * - preserves validated `x-ide-context-window`
 * - attaches `COMPACT_RETRY_POLICY` (retryLimit: 1, resumeLimit: 0)
 */
export function buildAuxCompactRequest(options: CompactRequestOptions): BuiltCompactRequest {
  const rawAux = String(options.auxKind ?? "compact").trim().toLowerCase();
  const aux = rawAux === "compact" || /^compact-c\d+$/.test(rawAux) ? rawAux : "compact";

  const body: Record<string, unknown> = { ...(options.body ?? {}) };
  for (const key of REASONING_KEYS_TO_STRIP) {
    delete body[key];
  }
  delete body.tools;
  delete body.tool_choice;
  delete body.toolSchemas;
  delete body.toolRegistry;
  delete body.skillsBlock;
  delete body.mode;
  delete body.ideMode;

  const contextWindow = normalizeContextWindow(
    options.contextWindow ?? options.headers?.contextWindow ?? body.contextWindow,
  );

  const headers: GatewayHeaderOptions = {
    ...(options.headers ?? {}),
    aux,
    contextWindow,
    mode: undefined,
    tools: undefined,
    loadable: undefined,
  };

  if (headers.extra) {
    const cleanExtra = { ...headers.extra };
    delete cleanExtra[GATEWAY_HEADER_NAMES.MODE];
    delete cleanExtra[GATEWAY_HEADER_NAMES.TOOLS];
    delete cleanExtra[GATEWAY_HEADER_NAMES.LOADABLE];
    headers.extra = cleanExtra;
  }

  return {
    body,
    headers,
    retryPolicy: COMPACT_RETRY_POLICY,
  };
}

/**
 * Pure custom header builder and outbound security validator for the 8787 gateway.
 * Responsible for: mapping strongly-typed options to x-ide-* / x-mse-* / auth headers and blocking leaks.
 * Not responsible for: executing HTTP requests or managing runtime token storage.
 */

import { isLocalUrl } from "./routes";
import { GatewaySecurityError } from "./types";
import type { GatewayHeaderOptions } from "./types";

export const GATEWAY_HEADER_NAMES = {
  LOCAL_TOKEN: "x-openlumind-token",
  AUTHORIZATION: "authorization",
  API_KEY: "x-api-key",
  GOOG_API_KEY: "x-goog-api-key",
  MODEL_ID: "x-openlumind-model-id",
  BYO_BASE: "x-ide-byo-base",
  BYO_KEY: "x-ide-byo-key",
  BYO_MODEL: "x-ide-byo-model",
  BYO_PROTO: "x-ide-byo-proto",
  BYO_PROXY: "x-ide-byo-proxy",
  CONTEXT_WINDOW: "x-ide-context-window",
  MODE: "x-ide-mode",
  TOOLS: "x-ide-tools",
  AUX: "x-ide-aux",
  SEMANTIC: "x-ide-semantic",
  SEMANTIC_PROFILE: "x-ide-semantic-profile",
  SUBAGENT_ROLE: "x-ide-subagent-role",
  VOICE: "x-ide-voice",
  PROJECT_ROOT: "x-ide-project-root",
  SESSION_ID: "x-ide-session-id",
  RUN_ID: "x-ide-run-id",
  LOADABLE: "x-ide-loadable",
  CONTEXT_EVENTS: "x-ide-context-events",
  STREAM_OFFSET: "x-ide-stream-offset",
  STREAM_RESUME: "x-ide-stream-resume",
  STREAM_RESUME_COUNT: "x-ide-stream-resume-count",
  MSE: "x-mse",
  MSE_K: "x-mse-k",
  MSE_Q: "x-mse-q",
  MSE_SEQ: "x-mse-seq",
  MSE_SID: "x-mse-sid",
  MSE_STREAM: "x-mse-stream",
} as const;

export const CONTEXT_WINDOW_MIN = 1000;
export const CONTEXT_WINDOW_MAX = 20_000_000;

const HEADER_INJECTION_RE = /[\r\n\0]/;

const LOCAL_ONLY_HEADERS = new Set<string>([
  GATEWAY_HEADER_NAMES.LOCAL_TOKEN,
  GATEWAY_HEADER_NAMES.PROJECT_ROOT,
  GATEWAY_HEADER_NAMES.CONTEXT_EVENTS,
]);

function assertSafeHeaderPair(name: string, value: string): void {
  if (HEADER_INJECTION_RE.test(name) || HEADER_INJECTION_RE.test(value)) {
    throw new GatewaySecurityError(
      `Header "${name}" contains forbidden CR/LF/NUL characters`,
      "header_injection",
    );
  }
}

/**
 * WebKit 的 fetch 只接受 ByteString 头值；模型 ID 含中文时必须在发出前省略该头，
 * 由请求体中的 model 字段交给网关回退解析。与 Rust 客户端的 ASCII 过滤保持一致。
 */
function isGatewayModelIdHeaderSafe(value: string): boolean {
  return value.length > 0 && value.length <= 128 && /^[\x21-\x7E]+$/.test(value);
}

function setHeaderIfPresent(
  target: Record<string, string>,
  name: string,
  value: string | number | boolean | null | undefined,
): void {
  if (value === undefined || value === null) return;
  const str = String(value).trim();
  if (!str) return;
  assertSafeHeaderPair(name, str);
  target[name.toLowerCase()] = str;
}

/**
 * Validates and clamps context window tokens to [1000, 20_000_000].
 */
export function normalizeContextWindow(value: unknown): number | undefined {
  if (value === undefined || value === null || typeof value === "boolean") {
    return undefined;
  }
  const rounded = Math.round(Number(value));
  if (!Number.isFinite(rounded) || rounded < CONTEXT_WINDOW_MIN || rounded > CONTEXT_WINDOW_MAX) {
    return undefined;
  }
  return rounded;
}

export function buildGatewayHeaders(
  options: GatewayHeaderOptions = {},
  targetUrl?: string | URL,
): Record<string, string> {
  const headers: Record<string, string> = {};
  const isLocal = targetUrl === undefined ? true : isLocalUrl(targetUrl);

  if (isLocal && options.localToken) {
    setHeaderIfPresent(headers, GATEWAY_HEADER_NAMES.LOCAL_TOKEN, options.localToken);
    if (options.includeBearerForLocalToken && !options.authorization) {
      setHeaderIfPresent(headers, GATEWAY_HEADER_NAMES.AUTHORIZATION, `Bearer ${options.localToken}`);
    }
  }

  setHeaderIfPresent(headers, GATEWAY_HEADER_NAMES.AUTHORIZATION, options.authorization);
  setHeaderIfPresent(headers, GATEWAY_HEADER_NAMES.API_KEY, options.apiKey);
  setHeaderIfPresent(headers, GATEWAY_HEADER_NAMES.GOOG_API_KEY, options.googApiKey);

  const rawModelId = String(options.modelId ?? "");
  assertSafeHeaderPair(GATEWAY_HEADER_NAMES.MODEL_ID, rawModelId);
  const modelId = rawModelId.trim();
  if (isGatewayModelIdHeaderSafe(modelId)) {
    headers[GATEWAY_HEADER_NAMES.MODEL_ID] = modelId;
  }
  setHeaderIfPresent(headers, GATEWAY_HEADER_NAMES.BYO_BASE, options.byoBase);
  setHeaderIfPresent(headers, GATEWAY_HEADER_NAMES.BYO_KEY, options.byoKey);
  setHeaderIfPresent(headers, GATEWAY_HEADER_NAMES.BYO_MODEL, options.byoModel);
  setHeaderIfPresent(headers, GATEWAY_HEADER_NAMES.BYO_PROTO, options.byoProto);
  setHeaderIfPresent(headers, GATEWAY_HEADER_NAMES.BYO_PROXY, options.byoProxy);

  const normalizedWindow = normalizeContextWindow(options.contextWindow);
  if (normalizedWindow !== undefined) {
    setHeaderIfPresent(headers, GATEWAY_HEADER_NAMES.CONTEXT_WINDOW, normalizedWindow);
  }

  setHeaderIfPresent(headers, GATEWAY_HEADER_NAMES.MODE, options.mode);
  if (options.tools === "") {
    // 显式空 `x-ide-tools` 是协议信号：本轮禁止任何工具（Ask 模式）。缺省（undefined）
    // 才让网关回退到本地目录；空字符串不能被当缺省静默吞掉。
    assertSafeHeaderPair(GATEWAY_HEADER_NAMES.TOOLS, "");
    headers[GATEWAY_HEADER_NAMES.TOOLS] = "";
  } else {
    setHeaderIfPresent(headers, GATEWAY_HEADER_NAMES.TOOLS, options.tools);
  }
  setHeaderIfPresent(headers, GATEWAY_HEADER_NAMES.AUX, options.aux);
  setHeaderIfPresent(headers, GATEWAY_HEADER_NAMES.SEMANTIC, options.semantic);
  setHeaderIfPresent(headers, GATEWAY_HEADER_NAMES.SEMANTIC_PROFILE, options.semanticProfile);
  setHeaderIfPresent(headers, GATEWAY_HEADER_NAMES.SUBAGENT_ROLE, options.subagentRole);
  setHeaderIfPresent(headers, GATEWAY_HEADER_NAMES.VOICE, options.voice);
  setHeaderIfPresent(headers, GATEWAY_HEADER_NAMES.SESSION_ID, options.sessionId);
  setHeaderIfPresent(headers, GATEWAY_HEADER_NAMES.RUN_ID, options.runId);
  setHeaderIfPresent(headers, GATEWAY_HEADER_NAMES.LOADABLE, options.loadable);

  if (isLocal) {
    setHeaderIfPresent(headers, GATEWAY_HEADER_NAMES.PROJECT_ROOT, options.projectRoot);
    setHeaderIfPresent(headers, GATEWAY_HEADER_NAMES.CONTEXT_EVENTS, options.contextEvents);
  }

  if (options.streamOffset !== undefined) {
    const offset = Math.max(0, Math.floor(Number(options.streamOffset)));
    if (Number.isFinite(offset)) {
      setHeaderIfPresent(headers, GATEWAY_HEADER_NAMES.STREAM_OFFSET, offset);
    }
  }
  if (options.streamResume !== undefined) {
    const resumeFlag =
      typeof options.streamResume === "boolean"
        ? options.streamResume
          ? "1"
          : "0"
        : options.streamResume;
    setHeaderIfPresent(headers, GATEWAY_HEADER_NAMES.STREAM_RESUME, resumeFlag);
  }
  if (options.streamResumeCount !== undefined) {
    const count = Math.max(0, Math.floor(Number(options.streamResumeCount)));
    if (Number.isFinite(count)) {
      setHeaderIfPresent(headers, GATEWAY_HEADER_NAMES.STREAM_RESUME_COUNT, count);
    }
  }

  setHeaderIfPresent(headers, GATEWAY_HEADER_NAMES.MSE, options.mse);
  setHeaderIfPresent(headers, GATEWAY_HEADER_NAMES.MSE_K, options.mseKey);
  setHeaderIfPresent(headers, GATEWAY_HEADER_NAMES.MSE_Q, options.mseQuery);
  setHeaderIfPresent(headers, GATEWAY_HEADER_NAMES.MSE_SEQ, options.mseSeq);
  setHeaderIfPresent(headers, GATEWAY_HEADER_NAMES.MSE_SID, options.mseSid);
  if (options.mseStream !== undefined) {
    const streamFlag =
      typeof options.mseStream === "boolean"
        ? options.mseStream
          ? "1"
          : "0"
        : options.mseStream;
    setHeaderIfPresent(headers, GATEWAY_HEADER_NAMES.MSE_STREAM, streamFlag);
  }

  if (options.extra) {
    for (const [key, val] of Object.entries(options.extra)) {
      const lower = key.toLowerCase();
      if (!isLocal && LOCAL_ONLY_HEADERS.has(lower)) continue;
      setHeaderIfPresent(headers, lower, val);
    }
  }

  return headers;
}

/**
 * Prevents `[REDACTED` placeholders or local runtime tokens from leaking to non-local origins.
 */
export function assertNoRedactedLeak(
  targetUrl: string | URL,
  body?: unknown,
  headers?: Record<string, string>,
  localToken?: string | null,
): void {
  if (isLocalUrl(targetUrl)) {
    return;
  }

  if (headers) {
    for (const [key, val] of Object.entries(headers)) {
      if (val.includes("[REDACTED")) {
        throw new GatewaySecurityError(
          `Refusing to send [REDACTED placeholder in header "${key}" to non-local URL`,
          "redacted_outbound_leak",
        );
      }
      if (localToken && val.includes(localToken)) {
        throw new GatewaySecurityError(
          `Refusing to send local runtime token in header "${key}" to non-local URL`,
          "local_token_outbound_leak",
        );
      }
    }
  }

  if (body !== undefined && body !== null) {
    const serialized = typeof body === "string" ? body : JSON.stringify(body);
    if (serialized.includes("[REDACTED")) {
      throw new GatewaySecurityError(
        "Refusing to send [REDACTED placeholder in request body to non-local URL",
        "redacted_outbound_leak",
      );
    }
    if (localToken && serialized.includes(localToken)) {
      throw new GatewaySecurityError(
        "Refusing to send local runtime token in request body to non-local URL",
        "local_token_outbound_leak",
      );
    }
  }
}

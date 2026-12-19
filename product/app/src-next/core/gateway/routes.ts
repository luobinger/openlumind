/**
 * Pure route constants, URL builders, and URL secret-leakage guards for the 8787 gateway.
 * Responsible for: canonical endpoint paths, local-origin detection, and secret-in-URL rejection.
 * Not responsible for: HTTP transport, header construction, or MSE encryption policy.
 */

import { GatewaySecurityError } from "./types";

export const DEFAULT_GATEWAY_BASE_URL = "http://127.0.0.1:8787" as const;

export const GATEWAY_ROUTES = {
  HEALTH: "/health",
  MODELS: "/models",
  V1_MODELS: "/v1/models",
  API_MODELS: "/api/models",
  CRYPTO_PUBKEY: "/api/crypto/pubkey",
  DISCOVER_LOCAL_MODELS: "/api/custom-models/discover-local",
  BYO_RELAY_FETCH: "/api/byo/relay-fetch",
  V1_CHAT_COMPLETIONS: "/v1/chat/completions",
  V1_MESSAGES: "/v1/messages",
  V1_RESPONSES: "/v1/responses",
  V1_STREAM_RESUME: "/v1/stream/resume",
  IDE_ASSEMBLE: "/api/ide/assemble",
  IDE_PROMPTS: "/api/ide-prompts",
  IDE_CONTEXT_EVENT: "/api/ide/context-event",
  IDE_PRODUCT_CONTEXT: "/api/ide/product-context",
  SKILLS_PREFIX: "/api/skills",
  AGENT_ADVISOR: "/api/agent/advisor",
  API_ME: "/api/me",
  API_CUSTOM_MODELS: "/api/custom-models",
  API_CUSTOM_MODELS_ACTIVE: "/api/custom-models/active",
  // 本地宿主知识库搜索（product/local_brain_gateway/local_api.py）；只走宿主配置的本地网关。
  KNOWLEDGE_SEARCH: "/api/knowledge/search",
} as const;

const SECRET_QUERY_PARAM_NAMES = new Set([
  "api_key",
  "apikey",
  "key",
  "token",
  "access_token",
  "auth_token",
  "secret",
  "client_secret",
  "password",
  "x-api-key",
  "x-goog-api-key",
  "x-ide-byo-key",
  "x-openlumind-token",
  "authorization",
]);

const LOCAL_HOSTNAMES = new Set(["127.0.0.1", "localhost", "::1", "[::1]"]);

export function skillPath(name: string): string {
  const trimmed = String(name ?? "").trim();
  if (!trimmed) {
    throw new GatewaySecurityError("Skill name must not be empty", "invalid_skill_name");
  }
  return `${GATEWAY_ROUTES.SKILLS_PREFIX}/${encodeURIComponent(trimmed)}`;
}

export function customModelPath(modelId: string): string {
  const trimmed = String(modelId ?? "").trim();
  if (!trimmed) {
    throw new GatewaySecurityError("Model ID must not be empty", "invalid_model_id");
  }
  return `${GATEWAY_ROUTES.API_CUSTOM_MODELS}/${encodeURIComponent(trimmed)}`;
}

export function localApiPath(subpath: string): string {
  const normalized = String(subpath ?? "").trim().replace(/^\/+/, "");
  if (!normalized) {
    return "/api";
  }
  if (normalized === "api" || normalized.startsWith("api/")) {
    return `/${normalized}`;
  }
  return `/api/${normalized}`;
}

export function isLocalUrl(rawUrl: string | URL): boolean {
  try {
    const parsed = rawUrl instanceof URL ? rawUrl : new URL(rawUrl, DEFAULT_GATEWAY_BASE_URL);
    return (
      (parsed.protocol === "http:" || parsed.protocol === "https:") &&
      LOCAL_HOSTNAMES.has(parsed.hostname.toLowerCase())
    );
  } catch {
    return false;
  }
}

/**
 * Rejects any URL that embeds credentials, secret query parameters, or [REDACTED] placeholders.
 */
export function assertNoSecretInUrl(rawUrl: string | URL): void {
  let parsed: URL;
  try {
    parsed = rawUrl instanceof URL ? rawUrl : new URL(rawUrl, DEFAULT_GATEWAY_BASE_URL);
  } catch {
    throw new GatewaySecurityError(`Invalid gateway URL: ${String(rawUrl)}`, "invalid_url");
  }

  if (parsed.username || parsed.password) {
    throw new GatewaySecurityError(
      "URL must not contain embedded userinfo credentials",
      "secret_in_url_userinfo",
    );
  }

  for (const [paramKey, paramValue] of parsed.searchParams.entries()) {
    const lowerKey = paramKey.toLowerCase();
    if (SECRET_QUERY_PARAM_NAMES.has(lowerKey)) {
      throw new GatewaySecurityError(
        `URL query parameter "${paramKey}" is forbidden: secrets must not be passed in URLs`,
        "secret_in_url_query",
      );
    }
    if (paramValue.includes("[REDACTED")) {
      throw new GatewaySecurityError(
        `URL query parameter "${paramKey}" contains [REDACTED placeholder`,
        "redacted_in_url",
      );
    }
  }

  if (parsed.href.includes("[REDACTED")) {
    throw new GatewaySecurityError("URL must not contain [REDACTED placeholder", "redacted_in_url");
  }
}

export function buildGatewayUrl(
  baseUrl: string,
  path: string,
  query?: Record<string, string | number | boolean | undefined | null>,
): string {
  const base = String(baseUrl || DEFAULT_GATEWAY_BASE_URL).replace(/\/+$/, "");
  const normalizedPath = path.startsWith("/") ? path : `/${path}`;
  const url = new URL(`${base}${normalizedPath}`);

  if (query) {
    for (const [key, value] of Object.entries(query)) {
      if (value === undefined || value === null) continue;
      const str = String(value);
      if (str === "") continue;
      url.searchParams.set(key, str);
    }
  }

  assertNoSecretInUrl(url);
  return url.toString();
}

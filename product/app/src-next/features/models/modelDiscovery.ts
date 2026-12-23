/**
 * 模型发现与远端拉取逻辑（脱离 React）。
 * - 本机模型发现（Ollama / LM Studio 等，经 GatewayClient 或 core/ipc security domain）
 * - 远端 BYO 模型列表拉取（经 GatewayClient.relayFetchModels）
 * - 安全红线：拉取前必调用 assertNoSecretInUrl()，严禁将 API Key 拼入 URL；401/403 原样透传可读中文鉴权错误。
 *
 * 依赖边界：仅依赖 core/* 与 ./types，禁止依赖其他 features/* 或 JSX 桶。
 */

import {
  GatewayHttpError,
  GatewaySecurityError,
  assertNoSecretInUrl,
  type DiscoverLocalModelsResponse,
  type GatewayClient,
  type GatewayHeaderOptions,
  type LocalDiscoveredModel,
  type ModelsListResponse,
  type RelayFetchResponse,
  type RelayFetchSpec,
} from "../../core/gateway";
import type { createSecurityDomain } from "../../core/ipc/domains/security";
import type {
  DiscoveredModelEntry,
  GroupRatioEntry,
  ModelDiscoveryResult,
  ModelProtocol,
  RemoteModelFetchOptions,
} from "./types";

const MIN_CONTEXT_TOKENS = 1_024;
const MAX_CONTEXT_TOKENS = 20_000_000;
/**
 * 网关 `_probe_key()` 认可的密钥回显占位符：网关据此按 upstreamBase 从注册表
 * 解析真实密钥。前端绝不回传明文。
 */
export const STORED_CREDENTIAL_PROBE_KEY = "****" as const;

export interface ModelDiscoveryPort {
  readonly discoverLocalViaGateway?: (signal?: AbortSignal) => Promise<DiscoverLocalModelsResponse>;
  readonly discoverLocalViaIpc?: () => Promise<readonly LocalDiscoveredModel[]>;
  readonly relayFetchModels?: (
    spec: RelayFetchSpec,
    signal?: AbortSignal,
  ) => Promise<RelayFetchResponse>;
  readonly listModelsViaGateway?: (
    headers: GatewayHeaderOptions,
    signal?: AbortSignal,
  ) => Promise<ModelsListResponse>;
}

/**
 * 从 GatewayClient 与可选 SecurityDomain 构建标准发现端口。
 */
export function createModelDiscoveryPort(deps: {
  readonly gateway?: Pick<
    GatewayClient,
    "discoverLocalModels" | "relayFetchModels" | "listOpenAiModels"
  >;
  readonly security?: ReturnType<typeof createSecurityDomain>;
}): ModelDiscoveryPort {
  return {
    discoverLocalViaGateway: deps.gateway
      ? (signal) => deps.gateway!.discoverLocalModels(signal)
      : undefined,
    discoverLocalViaIpc: deps.security
      ? async () => {
          const items = await deps.security!.localDiscovery.localModelsDiscover();
          return items.map((m) => ({
            id: m.id,
            name: m.id,
            group: m.service,
            baseUrl: m.baseUrl,
            protocol: "openai",
            service: m.service,
          }));
        }
      : undefined,
    relayFetchModels: deps.gateway
      ? (spec, signal) => deps.gateway!.relayFetchModels(spec, signal)
      : undefined,
    listModelsViaGateway: deps.gateway
      ? (headers, signal) => deps.gateway!.listOpenAiModels(headers, signal)
      : undefined,
  };
}

export function parseContextTokens(value: unknown): number {
  const rounded = Math.round(Number(value) || 0);
  return rounded >= MIN_CONTEXT_TOKENS && rounded <= MAX_CONTEXT_TOKENS ? rounded : 0;
}

export function sanitizeProxyString(value: unknown): string {
  if (typeof value !== "string") return "";
  const trimmed = value.trim();
  if (!trimmed || /[\s\x00-\x1f\x7f]|[^\x00-\x7F]/.test(trimmed)) {
    return "";
  }
  return trimmed;
}

/**
 * 校验并规范化模型服务基址：
 * - 强制通过 assertNoSecretInUrl()，拒绝 userinfo 凭据、query 密钥参数或 [REDACTED]；
 * - 仅允许 http: / https: 协议。
 */
export function normalizeValidatedBaseUrl(rawUrl: string): string {
  const trimmed = String(rawUrl ?? "").trim();
  if (!trimmed) {
    throw new GatewaySecurityError("模型服务地址不能为空", "invalid_url");
  }
  assertNoSecretInUrl(trimmed);

  let parsed: URL;
  try {
    parsed = new URL(trimmed);
  } catch {
    throw new GatewaySecurityError(`无效的模型服务地址: ${trimmed}`, "invalid_url");
  }

  if (parsed.protocol !== "http:" && parsed.protocol !== "https:") {
    throw new GatewaySecurityError(
      `不支持的协议 ${parsed.protocol}，仅支持 http/https`,
      "invalid_protocol",
    );
  }
  if (parsed.search || parsed.hash) {
    throw new GatewaySecurityError(
      "模型服务基址不得包含 query 参数或 hash 片段",
      "secret_in_url_query",
    );
  }

  return parsed.href.replace(/\/+$/, "");
}

/**
 * 从 OpenAI / Gemini / 中转模型列表响应中同时提取模型 ID 与上报上下文窗口。
 */
export function extractModelsAndContexts(payload: unknown): {
  models: string[];
  contexts: Record<string, number>;
} | null {
  const record = payload && typeof payload === "object" ? (payload as Record<string, unknown>) : null;
  const rows = Array.isArray(payload)
    ? payload
    : Array.isArray(record?.data)
      ? record.data
      : Array.isArray(record?.models)
        ? record.models
        : null;

  if (!Array.isArray(rows)) {
    return null;
  }

  const seen = new Set<string>();
  const models: string[] = [];
  const contexts: Record<string, number> = {};

  for (const row of rows) {
    const obj = row && typeof row === "object" ? (row as Record<string, unknown>) : null;
    const rawId =
      typeof row === "string"
        ? row
        : obj
          ? (obj.id ?? obj.slug ?? obj.name ?? obj.model ?? "")
          : "";
    const id = String(rawId).trim().replace(/^models\//, "");
    if (!id || id.includes("*")) continue;

    if (!seen.has(id)) {
      seen.add(id);
      models.push(id);
    }

    if (obj && !contexts[id]) {
      const topProvider =
        obj.top_provider && typeof obj.top_provider === "object"
          ? (obj.top_provider as Record<string, unknown>)
          : null;
      const ctx = [
        obj.context_length,
        topProvider?.context_length,
        obj.max_model_len,
        obj.max_context_length,
        obj.max_input_tokens,
        obj.inputTokenLimit,
        obj.input_token_limit,
        obj.context_window,
        obj.contextWindow,
      ]
        .map(parseContextTokens)
        .find((n) => n > 0);
      if (ctx) {
        contexts[id] = ctx;
      }
    }
  }

  return { models, contexts };
}

/**
 * 解析模型服务随清单返回的分组倍率，对齐原版 ol_model_discovery.js。
 * 支持 `groups` 与 `data.groups`，分组既可以是对象数组，也可以是 `{name: ratio}` 映射。
 */
export function extractGroupRatios(payload: unknown): GroupRatioEntry[] {
  const record =
    payload && typeof payload === "object" ? (payload as Record<string, unknown>) : null;
  const data =
    record?.data && typeof record.data === "object" && !Array.isArray(record.data)
      ? (record.data as Record<string, unknown>)
      : null;
  const groups = record?.groups || data?.groups;

  let entries: unknown[];
  if (Array.isArray(groups)) {
    entries = groups;
  } else if (groups && typeof groups === "object") {
    entries = Object.entries(groups as Record<string, unknown>).map(([name, ratio]) => ({
      name,
      ratio,
    }));
  } else {
    return [];
  }

  const ratios: GroupRatioEntry[] = [];
  for (const raw of entries) {
    if (!raw || typeof raw !== "object" || Array.isArray(raw)) continue;
    const group = raw as Record<string, unknown>;
    const ratio = Number(group.rate_multiplier ?? group.ratio ?? group.multiplier);
    const rawName = group.name || group.id || "";
    const name = rawName === "" ? "" : String(rawName);
    if (name && Number.isFinite(ratio) && ratio > 0 && ratio <= 100) {
      ratios.push({ name, ratio });
    }
  }
  return ratios;
}

function formatAuthError(status: 401 | 403, detail?: string): string {
  const base =
    status === 401
      ? "鉴权失败（HTTP 401）：API 密钥无效或已过期"
      : "鉴权失败（HTTP 403）：当前密钥无权访问模型列表";
  return detail ? `${base} — ${detail}` : base;
}

function extractErrorDetailFromBody(body: string | undefined): string {
  if (!body) return "";
  try {
    const parsed = JSON.parse(body) as Record<string, unknown>;
    if (typeof parsed.error === "string") return parsed.error;
    if (parsed.error && typeof parsed.error === "object") {
      const nested = (parsed.error as Record<string, unknown>).message;
      if (typeof nested === "string") return nested;
    }
    if (typeof parsed.detail === "string") return parsed.detail;
    if (typeof parsed.message === "string") return parsed.message;
  } catch {
    // 非 JSON 响应体保持静默回退
  }
  return "";
}

function buildDiscoveredEntries(
  extracted: { models: string[]; contexts: Record<string, number> },
  base: string,
  provider: string,
  protocol: ModelProtocol,
): DiscoveredModelEntry[] {
  return extracted.models.map((id) => ({
    id,
    displayName: id,
    provider,
    baseUrl: base,
    protocol,
    ...(extracted.contexts[id] ? { reportedContext: extracted.contexts[id] } : {}),
    isLocal: false,
    source: "custom",
  }));
}

function normalizeLocalDiscoveredItem(item: LocalDiscoveredModel): DiscoveredModelEntry | null {
  const id = String(item.id ?? "").trim();
  if (!id) return null;
  const baseUrl = String(item.baseUrl ?? "http://127.0.0.1:11434/v1").trim().replace(/\/+$/, "");
  const service = String(item.service ?? item.group ?? "local").trim() || "local";
  return {
    id: id.startsWith("custom:") ? id : `custom:local-${id}`,
    displayName: String(item.name || id).trim() || id,
    provider: service,
    baseUrl,
    protocol: (item.protocol as ModelProtocol) || "openai",
    isLocal: true,
    source: "local",
    group: item.group || service,
  };
}

/**
 * 本机模型发现（Ollama / LM Studio / LocalAI 等）。
 */
export async function discoverLocalModels(
  port: ModelDiscoveryPort,
  signal?: AbortSignal,
): Promise<readonly DiscoveredModelEntry[]> {
  let rawItems: readonly LocalDiscoveredModel[] = [];

  if (port.discoverLocalViaGateway) {
    const resp = await port.discoverLocalViaGateway(signal);
    rawItems = Array.isArray(resp?.items) ? resp.items : [];
  } else if (port.discoverLocalViaIpc) {
    rawItems = await port.discoverLocalViaIpc();
  }

  const seen = new Set<string>();
  const results: DiscoveredModelEntry[] = [];
  for (const item of rawItems) {
    const normalized = normalizeLocalDiscoveredItem(item);
    if (!normalized || seen.has(normalized.id)) continue;
    seen.add(normalized.id);
    results.push(normalized);
  }
  return results;
}

/**
 * 远端 BYO 模型列表拉取：新输入的明文密钥走 `/api/byo/relay-fetch`；
 * 已保存密钥走网关 `GET /v1/models` + 占位符请求头（见下方 withStoredCredential）。
 * 安全红线：
 * - 拉取前必调用 assertNoSecretInUrl()，拒绝任何在 URL 中携带 API Key/Token 的请求；
 * - 401/403 原样透传可读中文鉴权错误提示，不吞错。
 */
export async function fetchRemoteModels(
  options: RemoteModelFetchOptions,
  port: ModelDiscoveryPort,
): Promise<ModelDiscoveryResult> {
  // 先校验入参 URL（必须在任何网络调用之前执行）
  const base = normalizeValidatedBaseUrl(options.baseUrl);

  // relay-fetch 只接受 HTTPS。本机 HTTP 和已存凭据都由网关 /v1/models 探测。
  if (options.useStoredCredential || (base.startsWith("http://") && port.listModelsViaGateway)) {
    return await fetchModelsViaGateway(options, port, base);
  }

  if (!port.relayFetchModels) {
    return {
      models: [],
      contexts: {},
      error: "未配置网关中继端口（relayFetchModels）",
    };
  }

  const headers: Record<string, string> = { Accept: "application/json" };
  const trimmedKey = typeof options.apiKey === "string" ? options.apiKey.trim() : "";
  if (trimmedKey && /^[\x20-\x7e]+$/.test(trimmedKey)) {
    headers.Authorization = `Bearer ${trimmedKey}`;
  }

  const cleanProxy = sanitizeProxyString(options.proxy);
  const targets = [`${base}/models`];
  if (!new URL(base).pathname.endsWith("/v1")) {
    targets.push(`${base}/v1/models`);
  }

  const provider = (options.provider || "custom").trim() || "custom";
  const protocol: ModelProtocol = options.protocol || "openai";

  try {
    for (const targetUrl of targets) {
      assertNoSecretInUrl(targetUrl);
      const spec: RelayFetchSpec = {
        method: "GET",
        base_url: base,
        url: targetUrl,
        headers,
        body: null,
        timeout_secs: 20,
        ...(cleanProxy ? { proxy: cleanProxy } : {}),
      };

      const relay = await port.relayFetchModels(spec, options.signal);

      if (relay.status === 401 || relay.status === 403) {
        const detail = extractErrorDetailFromBody(relay.body);
        return {
          models: [],
          contexts: {},
          authStatus: relay.status,
          error: formatAuthError(relay.status, detail),
        };
      }

      if (relay.status === 404) {
        continue;
      }

      if (!Number.isInteger(relay.status) || relay.status < 200 || relay.status >= 300) {
        const detail = extractErrorDetailFromBody(relay.body);
        return {
          models: [],
          contexts: {},
          error:
            relay.status > 0
              ? `模型服务拒绝了请求（HTTP ${relay.status}）${detail ? `：${detail}` : ""}`
              : "本地网关未能取得模型列表",
        };
      }

      if (typeof relay.body !== "string") {
        return { models: [], contexts: {}, error: "模型服务没有返回模型列表" };
      }

      const parsed = JSON.parse(relay.body) as unknown;
      const groupRatios = extractGroupRatios(parsed);
      const extracted = extractModelsAndContexts(parsed);
      if (!extracted || extracted.models.length === 0) {
        return {
          models: [],
          contexts: extracted?.contexts ?? {},
          ...(groupRatios.length > 0 ? { groupRatios } : {}),
          error: "模型服务没有返回模型，可以手填模型名",
        };
      }

      const models = buildDiscoveredEntries(extracted, base, provider, protocol);

      return {
        models,
        contexts: extracted.contexts,
        ...(groupRatios.length > 0 ? { groupRatios } : {}),
      };
    }

    return { models: [], contexts: {}, error: "模型服务没有提供模型清单接口" };
  } catch (err) {
    if (err instanceof GatewaySecurityError) {
      throw err;
    }
    if (err instanceof GatewayHttpError) {
      if (err.status === 401 || err.status === 403) {
        const detail = extractErrorDetailFromBody(err.body);
        return {
          models: [],
          contexts: {},
          authStatus: err.status,
          error: formatAuthError(err.status, detail),
        };
      }
      return {
        models: [],
        contexts: {},
        error: `本地网关请求失败（HTTP ${err.status}）`,
      };
    }
    const message = err instanceof Error ? err.message : String(err);
    return {
      models: [],
      contexts: {},
      error: message || "无法读取模型列表，请检查服务地址或手填模型名",
    };
  }
}

/**
 * 已保存密钥的远端模型发现：走网关 `GET /v1/models`，请求头携带
 * `x-ide-byo-base` + 占位符密钥，由网关按 upstreamBase 从凭据库解析真实密钥。
 * 裸中继 `/api/byo/relay-fetch` 只能拿到请求里的密钥，无法使用已存凭据。
 */
async function fetchModelsViaGateway(
  options: RemoteModelFetchOptions,
  port: ModelDiscoveryPort,
  base: string,
): Promise<ModelDiscoveryResult> {
  if (!port.listModelsViaGateway) {
    return {
      models: [],
      contexts: {},
      error: "未配置网关模型清单端口（listModelsViaGateway），无法使用已存密钥拉取远端模型",
    };
  }

  const provider = (options.provider || "custom").trim() || "custom";
  const protocol: ModelProtocol = options.protocol || "openai";
  const cleanProxy = sanitizeProxyString(options.proxy);

  try {
    const payload = await port.listModelsViaGateway(
      {
        byoBase: base,
        byoKey: options.useStoredCredential ? STORED_CREDENTIAL_PROBE_KEY : options.apiKey?.trim() || undefined,
        byoProto: protocol,
        ...(cleanProxy ? { byoProxy: cleanProxy } : {}),
      },
      options.signal,
    );

    const groupRatios = extractGroupRatios(payload);
    const extracted = extractModelsAndContexts(payload);
    if (!extracted || extracted.models.length === 0) {
      return {
        models: [],
        contexts: extracted?.contexts ?? {},
        ...(groupRatios.length > 0 ? { groupRatios } : {}),
        error: "模型服务没有返回模型，可以手填模型名",
      };
    }

    return {
      models: buildDiscoveredEntries(extracted, base, provider, protocol),
      contexts: extracted.contexts,
      ...(groupRatios.length > 0 ? { groupRatios } : {}),
    };
  } catch (err) {
    if (err instanceof GatewaySecurityError) {
      throw err;
    }
    if (err instanceof GatewayHttpError) {
      const detail = extractErrorDetailFromBody(err.body);
      if (err.status === 401 || err.status === 403) {
        return {
          models: [],
          contexts: {},
          authStatus: err.status,
          error: formatAuthError(err.status, detail),
        };
      }
      return {
        models: [],
        contexts: {},
        error:
          err.status > 0
            ? `本地网关请求失败（HTTP ${err.status}）${detail ? `：${detail}` : ""}`
            : "本地网关未能取得模型列表",
      };
    }
    const message = err instanceof Error ? err.message : String(err);
    return {
      models: [],
      contexts: {},
      error: message || "无法读取模型列表，请检查服务地址或手填模型名",
    };
  }
}

/**
 * 聚合本机与远端模型发现结果（按 id 去重，合并上下文窗口映射）。
 */
export async function discoverAllModels(params: {
  readonly port: ModelDiscoveryPort;
  readonly remote?: RemoteModelFetchOptions;
  readonly signal?: AbortSignal;
}): Promise<ModelDiscoveryResult> {
  const [localResult, remoteResult] = await Promise.allSettled([
    discoverLocalModels(params.port, params.signal),
    params.remote
      ? fetchRemoteModels({ ...params.remote, signal: params.signal }, params.port)
      : Promise.resolve<ModelDiscoveryResult>({ models: [], contexts: {} }),
  ]);

  if (remoteResult.status === "rejected" && remoteResult.reason instanceof GatewaySecurityError) {
    throw remoteResult.reason;
  }

  const combined: DiscoveredModelEntry[] = [];
  const seen = new Set<string>();
  const contexts: Record<string, number> = {};
  let groupRatios: readonly GroupRatioEntry[] | undefined;
  const errors: string[] = [];
  let authStatus: 401 | 403 | undefined;

  if (localResult.status === "fulfilled") {
    for (const item of localResult.value) {
      if (!seen.has(item.id)) {
        seen.add(item.id);
        combined.push(item);
      }
    }
  } else {
    const msg = localResult.reason instanceof Error ? localResult.reason.message : String(localResult.reason);
    if (msg) errors.push(msg);
  }

  if (remoteResult.status === "fulfilled") {
    for (const item of remoteResult.value.models) {
      if (!seen.has(item.id)) {
        seen.add(item.id);
        combined.push(item);
      }
    }
    Object.assign(contexts, remoteResult.value.contexts);
    if (remoteResult.value.groupRatios?.length) {
      groupRatios = remoteResult.value.groupRatios;
    }
    if (remoteResult.value.error) {
      errors.push(remoteResult.value.error);
    }
    if (remoteResult.value.authStatus) {
      authStatus = remoteResult.value.authStatus;
    }
  } else {
    const msg = remoteResult.reason instanceof Error ? remoteResult.reason.message : String(remoteResult.reason);
    if (msg) errors.push(msg);
  }

  return {
    models: combined,
    contexts,
    ...(groupRatios ? { groupRatios } : {}),
    ...(errors.length > 0 ? { error: errors.join("；") } : {}),
    ...(authStatus ? { authStatus } : {}),
  };
}

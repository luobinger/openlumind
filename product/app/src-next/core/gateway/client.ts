/**
 * Thin HTTP/SSE facade for the OpenLumind 8787 local gateway.
 * Responsible for: wiring pure route, header, MSE, prompt, SSE, and resume modules with injected fetch/tokenProvider.
 * Not responsible for: UI state, model store persistence, or direct Tauri IPC calls.
 */

import { assertNoRedactedLeak, buildGatewayHeaders } from "./headers";
import { prepareMseEnvelope } from "./msePolicy";
import { buildAssembleRequest, buildAuxCompactRequest } from "./promptAssembler";
import {
  MAX_GATEWAY_REDIRECTS,
  isRedirectStatus,
  resolveGatewayRedirect,
} from "./redirectPolicy";
import {
  GATEWAY_ROUTES,
  buildGatewayUrl,
  customModelPath,
  isLocalUrl,
  skillPath,
} from "./routes";
import type { StreamEndpoint } from "./streamProtocol";
import { defaultGatewayBaseUrl, readRuntimeProfile } from "./runtimeProfile";
import { parseSseStream } from "./sse";
import { DEFAULT_MAX_STREAM_RESUMES, executeResumableSseStream } from "./streamResume";
import { GatewayHttpError, GatewaySecurityError } from "./types";
import type {
  AdvisorRequest,
  AdvisorResponse,
  CompactRequestOptions,
  ContextEventPayload,
  CryptoPubkeyResponse,
  CustomModelUpsertPayload,
  CustomModelUpsertResponse,
  CustomModelsListResponse,
  CustomModelsMutationResponse,
  DiscoverLocalModelsResponse,
  FetchLike,
  GatewayClientOptions,
  GatewayHeaderOptions,
  GatewayModelItem,
  HealthResponse,
  IdeAssembleRequest,
  IdeAssembleResponse,
  IdePromptsResponse,
  KnowledgeSearchRequest,
  KnowledgeSearchResponse,
  ModelsListResponse,
  MseEnvelopeAdapter,
  ProductContextRequest,
  ProductContextResponse,
  RelayFetchSpec,
  RelayFetchResponse,
  SkillBodyResponse,
  SseEvent,
  StreamChatOptions,
  StreamResumeRequest,
  TokenProvider,
} from "./types";

function generateId(prefix: string): string {
  const rand =
    typeof crypto !== "undefined" && typeof crypto.randomUUID === "function"
      ? crypto.randomUUID().replace(/-/g, "").slice(0, 16)
      : Math.random().toString(36).slice(2, 18);
  return `${prefix}_${rand}`;
}

function extractErrorCode(bodyText: string): string | undefined {
  if (!bodyText) return undefined;
  try {
    const parsed = JSON.parse(bodyText) as Record<string, unknown>;
    if (typeof parsed.code === "string") return parsed.code;
    if (parsed.error && typeof parsed.error === "object") {
      const errObj = parsed.error as Record<string, unknown>;
      if (typeof errObj.code === "string") return errObj.code;
    }
  } catch {
    // Non-JSON error body.
  }
  return undefined;
}

export class GatewayClient {
  readonly baseUrl: string;
  private readonly fetchImpl: FetchLike;
  private readonly tokenProvider?: TokenProvider;
  private readonly mseAdapter?: MseEnvelopeAdapter;
  private readonly maxStreamResumes: number;

  constructor(options: GatewayClientOptions = {}) {
    // Next 构建没有注入地址时也不能把客户端默认指回正式版 8787。
    this.baseUrl = (options.baseUrl || defaultGatewayBaseUrl(readRuntimeProfile())).replace(/\/+$/, "");
    const resolvedFetch = options.fetch ?? globalThis.fetch;
    if (typeof resolvedFetch !== "function") {
      throw new TypeError("GatewayClient requires a fetch implementation");
    }
    // 原生 WebKit 会检查 Window 接收者。直接存为实例方法会在请求发出前抛错。
    this.fetchImpl = options.fetch ?? resolvedFetch.bind(globalThis);
    this.tokenProvider = options.tokenProvider;
    this.mseAdapter = options.mseAdapter;
    this.maxStreamResumes = options.maxStreamResumes ?? DEFAULT_MAX_STREAM_RESUMES;
  }

  private async resolveToken(): Promise<string | null | undefined> {
    if (!this.tokenProvider) return undefined;
    return await this.tokenProvider();
  }

  private async fetchWithRedirectPolicy(params: {
    url: string;
    method: string;
    headers: Record<string, string>;
    body?: BodyInit | null;
    signal?: AbortSignal;
    localToken?: string | null;
    encrypted: boolean;
  }): Promise<Response> {
    let currentUrl = params.url;
    let currentMethod = params.method;
    let currentHeaders = params.headers;
    let currentBody = params.body;

    for (let redirects = 0; ; redirects += 1) {
      const local = isLocalUrl(currentUrl);
      const response = await this.fetchImpl(currentUrl, {
        method: currentMethod,
        headers: currentHeaders,
        body: currentBody,
        signal: params.signal,
        redirect: local ? "error" : "manual",
      });

      if (response.type === "opaqueredirect") {
        await response.body?.cancel().catch(() => undefined);
        throw new GatewaySecurityError(
          "Gateway redirect could not be inspected safely; refusing to follow",
          "redirect_uninspectable",
        );
      }

      if (!isRedirectStatus(response.status)) {
        return response;
      }

      await response.body?.cancel().catch(() => undefined);

      if (local) {
        throw new GatewaySecurityError(
          `Refusing local gateway redirect (HTTP ${response.status})`,
          "local_redirect_refused",
        );
      }

      if (redirects >= MAX_GATEWAY_REDIRECTS) {
        throw new GatewaySecurityError(
          `Gateway redirect limit (${MAX_GATEWAY_REDIRECTS}) exceeded`,
          "too_many_redirects",
        );
      }

      const next = resolveGatewayRedirect({
        currentUrl,
        status: response.status,
        location: response.headers.get("location"),
        method: currentMethod,
        headers: currentHeaders,
        body: currentBody,
      });

      if (params.encrypted && next.crossOrigin) {
        throw new GatewaySecurityError(
          "Refusing cross-origin redirect for encrypted gateway request",
          "cross_origin_redirect_encrypted",
        );
      }

      assertNoRedactedLeak(next.url, next.body, next.headers, params.localToken);
      currentUrl = next.url;
      currentMethod = next.method;
      currentHeaders = next.headers;
      currentBody = next.body;
    }
  }

  private async requestRaw(params: {
    method: string;
    path: string;
    query?: Record<string, string | number | boolean | undefined | null>;
    headers?: GatewayHeaderOptions;
    body?: unknown;
    signal?: AbortSignal;
    accept?: string;
  }): Promise<Response> {
    const url = buildGatewayUrl(this.baseUrl, params.path, params.query);
    const localToken = await this.resolveToken();

    const builtHeaders = buildGatewayHeaders(
      {
        ...(params.headers ?? {}),
        localToken: params.headers?.localToken ?? localToken,
      },
      url,
    );

    if (params.accept && !builtHeaders.accept) {
      builtHeaders.accept = params.accept;
    }
    if (params.body !== undefined && params.body !== null && !builtHeaders["content-type"]) {
      builtHeaders["content-type"] = "application/json";
    }

    assertNoRedactedLeak(url, params.body, builtHeaders, localToken);

    const envelope = await prepareMseEnvelope({
      method: params.method,
      path: params.path,
      headers: builtHeaders,
      body: params.body,
      adapter: this.mseAdapter,
    });

    const response = await this.fetchWithRedirectPolicy({
      url,
      method: params.method,
      headers: envelope.headers,
      body: envelope.body,
      signal: params.signal,
      localToken,
      encrypted: envelope.encrypted,
    });

    if (!response.ok) {
      const errBody = await response.text().catch(() => "");
      throw new GatewayHttpError({
        status: response.status,
        statusText: response.statusText,
        body: errBody,
        url,
        code: extractErrorCode(errBody),
      });
    }

    if (envelope.encrypted && this.mseAdapter?.unsealResponse) {
      return await this.mseAdapter.unsealResponse(response);
    }

    return response;
  }

  private async requestJson<T>(params: {
    method: string;
    path: string;
    query?: Record<string, string | number | boolean | undefined | null>;
    headers?: GatewayHeaderOptions;
    body?: unknown;
    signal?: AbortSignal;
  }): Promise<T> {
    const response = await this.requestRaw({
      ...params,
      accept: "application/json",
    });
    return (await response.json()) as T;
  }

  async health(challenge?: string, signal?: AbortSignal): Promise<HealthResponse> {
    return await this.requestJson<HealthResponse>({
      method: "GET",
      path: GATEWAY_ROUTES.HEALTH,
      query: challenge ? { challenge } : undefined,
      signal,
    });
  }

  async listModels(headers?: GatewayHeaderOptions, signal?: AbortSignal): Promise<ModelsListResponse> {
    const raw = await this.requestJson<ModelsListResponse | GatewayModelItem[]>({
      method: "GET",
      path: GATEWAY_ROUTES.API_MODELS,
      headers,
      signal,
    });
    if (Array.isArray(raw)) {
      return { object: "list", data: raw };
    }
    return raw;
  }

  /** 单次无工具探测。只认上游返回的实际回复，模型列表与 HTTP 200 都不能证明可推理。 */
  async testCustomModel(model: string, headers: GatewayHeaderOptions, signal?: AbortSignal): Promise<void> {
    const result = await this.requestJson<{choices?: {message?: {content?: unknown}}[]}>({
      method: "POST", path: GATEWAY_ROUTES.V1_CHAT_COMPLETIONS,
      headers: {...headers, mode: "ask", tools: "", aux: "1"},
      body: {model, stream: false, messages: [{role: "user", content: "Reply OK."}], max_tokens: 64},
      signal,
    });
    const reply = result.choices?.[0]?.message?.content;
    if (typeof reply !== "string" || !reply.trim()) throw new Error("模型未返回有效回复");
  }

  async listCustomModels(signal?: AbortSignal): Promise<CustomModelsListResponse> {
    return await this.requestJson<CustomModelsListResponse>({
      method: "GET",
      path: GATEWAY_ROUTES.API_CUSTOM_MODELS,
      signal,
    });
  }

  async upsertCustomModel(
    payload: CustomModelUpsertPayload,
    signal?: AbortSignal,
  ): Promise<CustomModelUpsertResponse> {
    return await this.requestJson<CustomModelUpsertResponse>({
      method: "POST",
      path: GATEWAY_ROUTES.API_CUSTOM_MODELS,
      body: payload,
      signal,
    });
  }

  async setActiveCustomModel(
    modelId: string,
    signal?: AbortSignal,
  ): Promise<CustomModelsMutationResponse> {
    return await this.requestJson<CustomModelsMutationResponse>({
      method: "POST",
      path: GATEWAY_ROUTES.API_CUSTOM_MODELS_ACTIVE,
      body: { id: modelId },
      signal,
    });
  }

  async deleteCustomModel(
    modelId: string,
    signal?: AbortSignal,
  ): Promise<CustomModelsMutationResponse> {
    return await this.requestJson<CustomModelsMutationResponse>({
      method: "DELETE",
      path: customModelPath(modelId),
      signal,
    });
  }

  async listOpenAiModels(
    headers?: GatewayHeaderOptions,
    signal?: AbortSignal,
  ): Promise<ModelsListResponse> {
    return await this.requestJson<ModelsListResponse>({
      method: "GET",
      path: GATEWAY_ROUTES.V1_MODELS,
      headers,
      signal,
    });
  }

  async listRootModels(
    headers?: GatewayHeaderOptions,
    signal?: AbortSignal,
  ): Promise<ModelsListResponse> {
    return await this.requestJson<ModelsListResponse>({
      method: "GET",
      path: GATEWAY_ROUTES.MODELS,
      headers,
      signal,
    });
  }

  async discoverLocalModels(signal?: AbortSignal): Promise<DiscoverLocalModelsResponse> {
    return await this.requestJson<DiscoverLocalModelsResponse>({
      method: "GET",
      path: GATEWAY_ROUTES.DISCOVER_LOCAL_MODELS,
      signal,
    });
  }

  async relayFetchModels(
    spec: RelayFetchSpec,
    signal?: AbortSignal,
  ): Promise<RelayFetchResponse> {
    return await this.requestJson<RelayFetchResponse>({
      method: "POST",
      path: GATEWAY_ROUTES.BYO_RELAY_FETCH,
      body: spec,
      signal,
    });
  }

  async getCryptoPubkey(signal?: AbortSignal): Promise<CryptoPubkeyResponse> {
    return await this.requestJson<CryptoPubkeyResponse>({
      method: "GET",
      path: GATEWAY_ROUTES.CRYPTO_PUBKEY,
      signal,
    });
  }

  async assemblePrompt(
    request: IdeAssembleRequest,
    headers?: GatewayHeaderOptions,
    signal?: AbortSignal,
  ): Promise<IdeAssembleResponse> {
    const built = buildAssembleRequest(request, headers);
    return await this.requestJson<IdeAssembleResponse>({
      method: "POST",
      path: built.path,
      headers: built.headers,
      body: built.body,
      signal,
    });
  }

  async getIdePrompts(signal?: AbortSignal): Promise<IdePromptsResponse> {
    return await this.requestJson<IdePromptsResponse>({
      method: "GET",
      path: GATEWAY_ROUTES.IDE_PROMPTS,
      signal,
    });
  }

  async postContextEvent(
    payload: ContextEventPayload,
    headers: GatewayHeaderOptions,
    signal?: AbortSignal,
  ): Promise<Record<string, unknown>> {
    return await this.requestJson<Record<string, unknown>>({
      method: "POST",
      path: GATEWAY_ROUTES.IDE_CONTEXT_EVENT,
      headers: {
        ...headers,
        contextEvents: headers.contextEvents ?? "host-v1",
        sessionId: headers.sessionId ?? payload.sessionId,
        projectRoot: headers.projectRoot ?? encodeURIComponent(payload.root),
      },
      body: payload,
      signal,
    });
  }

  async getProductContext(
    payload: ProductContextRequest,
    headers?: GatewayHeaderOptions,
    signal?: AbortSignal,
  ): Promise<ProductContextResponse> {
    return await this.requestJson<ProductContextResponse>({
      method: "POST",
      path: GATEWAY_ROUTES.IDE_PRODUCT_CONTEXT,
      headers,
      body: payload,
      signal,
    });
  }

  /**
   * 查询宿主本地知识库（POST /api/knowledge/search）。
   * baseUrl / 运行令牌 / 重定向与取消策略全部继承本客户端，不接受调用方传入地址或头。
   */
  async searchKnowledge(
    payload: KnowledgeSearchRequest,
    signal?: AbortSignal,
  ): Promise<KnowledgeSearchResponse> {
    return await this.requestJson<KnowledgeSearchResponse>({
      method: "POST",
      path: GATEWAY_ROUTES.KNOWLEDGE_SEARCH,
      body: { query: payload.query, ...(payload.domain ? { domain: payload.domain } : {}), ...(payload.top_k !== undefined ? { top_k: payload.top_k } : {}) },
      signal,
    });
  }

  async getSkill(name: string, signal?: AbortSignal): Promise<SkillBodyResponse> {
    return await this.requestJson<SkillBodyResponse>({
      method: "GET",
      path: skillPath(name),
      signal,
    });
  }

  async consultAdvisor(
    payload: AdvisorRequest,
    headers?: GatewayHeaderOptions,
    signal?: AbortSignal,
  ): Promise<AdvisorResponse> {
    return await this.requestJson<AdvisorResponse>({
      method: "POST",
      path: GATEWAY_ROUTES.AGENT_ADVISOR,
      headers,
      body: payload,
      signal,
    });
  }

  private async *streamEndpoint(
    path: StreamEndpoint,
    options: StreamChatOptions,
  ): AsyncGenerator<SseEvent, void, unknown> {
    const resumable = options.resumable ?? true;
    const sessionId = options.headers?.sessionId || generateId("sess");
    const runId = options.headers?.runId || generateId("run");
    const maxResumes = options.maxResumes ?? this.maxStreamResumes;

    const openStreamFromResponse = (resp: Response, fallbackSession: string, fallbackRun: string) => {
      if (!resp.body) {
        throw new Error(`Gateway stream response has no body (${path})`);
      }
      const resumeHeader = resp.headers.get("x-ide-stream-resume");
      const serverResumable = resumeHeader === null ? resumable : resumeHeader !== "0";
      return {
        stream: resp.body,
        resumable: serverResumable,
        sessionId: resp.headers.get("x-ide-session-id") || fallbackSession,
        runId: resp.headers.get("x-ide-run-id") || fallbackRun,
      };
    };

    yield* executeResumableSseStream({
      endpoint: path,
      sessionId,
      runId,
      resumable,
      maxResumes,
      signal: options.signal,
      openInitial: async () => {
        const resp = await this.requestRaw({
          method: "POST",
          path,
          accept: "text/event-stream",
          signal: options.signal,
          headers: {
            ...(options.headers ?? {}),
            sessionId,
            runId,
            streamResume: resumable ? "1" : "0",
          },
          body: {
            ...options.body,
            stream: true,
          },
        });
        return openStreamFromResponse(resp, sessionId, runId);
      },
      openResume: async (resumeParams) => {
        const resp = await this.requestRaw({
          method: "POST",
          path: GATEWAY_ROUTES.V1_STREAM_RESUME,
          accept: "text/event-stream",
          signal: options.signal,
          headers: {
            ...(options.headers ?? {}),
            sessionId: resumeParams.sessionId,
            runId: resumeParams.runId,
            streamResume: "1",
            streamOffset: resumeParams.offset,
            streamResumeCount: resumeParams.resumeCount,
          },
          body: {
            session: resumeParams.sessionId,
            run: resumeParams.runId,
            offset: resumeParams.offset,
          },
        });
        return openStreamFromResponse(resp, resumeParams.sessionId, resumeParams.runId);
      },
    });
  }

  streamChatCompletions(options: StreamChatOptions): AsyncGenerator<SseEvent, void, unknown> {
    return this.streamEndpoint(GATEWAY_ROUTES.V1_CHAT_COMPLETIONS, options);
  }

  streamMessages(options: StreamChatOptions): AsyncGenerator<SseEvent, void, unknown> {
    return this.streamEndpoint(GATEWAY_ROUTES.V1_MESSAGES, options);
  }

  streamResponses(options: StreamChatOptions): AsyncGenerator<SseEvent, void, unknown> {
    return this.streamEndpoint(GATEWAY_ROUTES.V1_RESPONSES, options);
  }

  async *resumeStream(
    req: StreamResumeRequest,
    headers?: GatewayHeaderOptions,
    signal?: AbortSignal,
  ): AsyncGenerator<SseEvent, void, unknown> {
    const resp = await this.requestRaw({
      method: "POST",
      path: GATEWAY_ROUTES.V1_STREAM_RESUME,
      accept: "text/event-stream",
      signal,
      headers: {
        ...(headers ?? {}),
        sessionId: req.sessionId,
        runId: req.runId,
        streamResume: "1",
        streamOffset: req.offset,
      },
      body: {
        session: req.sessionId,
        run: req.runId,
        offset: req.offset,
      },
    });
    if (!resp.body) {
      throw new Error("Gateway stream resume response has no body");
    }
    yield* parseSseStream(resp.body, {
      signal,
      initialByteOffset: req.offset,
    });
  }

  async compactSummary(options: CompactRequestOptions): Promise<Record<string, unknown>> {
    const built = buildAuxCompactRequest(options);
    const endpoint = options.endpoint ?? GATEWAY_ROUTES.V1_CHAT_COMPLETIONS;
    const maxAttempts = 1 + built.retryPolicy.retryLimit;

    let lastError: unknown;
    for (let attempt = 1; attempt <= maxAttempts; attempt++) {
      try {
        return await this.requestJson<Record<string, unknown>>({
          method: "POST",
          path: endpoint,
          headers: built.headers,
          body: built.body,
          signal: options.signal,
        });
      } catch (err) {
        lastError = err;
        if (options.signal?.aborted) {
          throw err;
        }
        if (err instanceof GatewayHttpError) {
          if (err.isAuthError) {
            throw err;
          }
          if (err.status >= 400 && err.status < 500 && err.status !== 408 && err.status !== 429) {
            throw err;
          }
        }
        if (attempt >= maxAttempts) {
          throw err;
        }
      }
    }
    throw lastError;
  }
}

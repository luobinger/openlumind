/**
 * Pure type definitions and error classes for the 8787 local gateway client.
 * Responsible for: request/response contracts, error types, and DI interfaces.
 * Not responsible for: network I/O, URL construction, header assembly, or SSE parsing.
 */

export type FetchLike = (input: RequestInfo | URL, init?: RequestInit) => Promise<Response>;

export type TokenProvider = () => string | null | undefined | Promise<string | null | undefined>;

export class GatewayHttpError extends Error {
  readonly status: number;
  readonly statusText: string;
  readonly body: string;
  readonly url: string;
  readonly isAuthError: boolean;
  readonly code?: string;

  constructor(params: {
    status: number;
    statusText: string;
    body: string;
    url: string;
    code?: string;
    message?: string;
  }) {
    const isAuthError = params.status === 401 || params.status === 403;
    super(params.message ?? `Gateway HTTP ${params.status} ${params.statusText} (${params.url})`);
    this.name = "GatewayHttpError";
    this.status = params.status;
    this.statusText = params.statusText;
    this.body = params.body;
    this.url = params.url;
    this.isAuthError = isAuthError;
    this.code = params.code;
  }
}

export class GatewaySecurityError extends Error {
  readonly reason: string;

  constructor(message: string, reason = "security_violation") {
    super(message);
    this.name = "GatewaySecurityError";
    this.reason = reason;
  }
}

export class GatewayStreamResumeError extends Error {
  readonly sessionId: string;
  readonly runId: string;
  readonly offset: number;
  readonly resumeCount: number;

  constructor(
    message: string,
    details: { sessionId: string; runId: string; offset: number; resumeCount: number },
  ) {
    super(message);
    this.name = "GatewayStreamResumeError";
    this.sessionId = details.sessionId;
    this.runId = details.runId;
    this.offset = details.offset;
    this.resumeCount = details.resumeCount;
  }
}

export type GatewayByoProtocol = "openai" | "anthropic" | "xai" | "xai_responses" | string;

export interface GatewayHeaderOptions {
  localToken?: string | null;
  includeBearerForLocalToken?: boolean;
  authorization?: string;
  apiKey?: string;
  googApiKey?: string;
  modelId?: string;
  byoBase?: string;
  byoKey?: string;
  byoModel?: string;
  byoProto?: GatewayByoProtocol;
  byoProxy?: string;
  contextWindow?: number;
  mode?: string;
  tools?: string;
  aux?: string;
  semantic?: string;
  semanticProfile?: string;
  subagentRole?: string;
  voice?: string;
  projectRoot?: string;
  sessionId?: string;
  runId?: string;
  loadable?: string;
  contextEvents?: string;
  streamOffset?: number;
  streamResume?: boolean | string;
  streamResumeCount?: number;
  mse?: string;
  mseKey?: string;
  mseQuery?: string;
  mseSeq?: string | number;
  mseSid?: string;
  mseStream?: string | boolean;
  extra?: Record<string, string | undefined>;
}

export interface HealthResponse {
  status: string;
  gateway: string;
  prompts?: string;
  knowledge_chunks?: number;
  tools?: number;
  tools_legacy_v3?: number;
  version?: string;
  [key: string]: unknown;
}

export interface GatewayModelItem {
  id: string;
  object?: string;
  owned_by?: string;
  context_window?: number;
  display_name?: string;
  billing_mode?: string;
  local_id?: string;
  [key: string]: unknown;
}

export interface ModelsListResponse {
  object: string;
  data: GatewayModelItem[];
  [key: string]: unknown;
}

export interface LocalDiscoveredModel {
  id: string;
  name?: string;
  group?: string;
  baseUrl?: string;
  protocol?: string;
  service?: string;
  [key: string]: unknown;
}

export interface DiscoverLocalModelsResponse {
  items: LocalDiscoveredModel[];
}

export interface RelayFetchSpec {
  method: "GET";
  base_url: string;
  url: string;
  headers?: Record<string, string>;
  body?: null;
  timeout_secs?: number;
  proxy?: string;
}

export interface RelayFetchResponse {
  status: number;
  body?: string;
  error?: string;
}

export interface CryptoPubkeyResponse {
  alg?: string;
  kty?: string;
  crv?: string;
  x?: string;
  y?: string;
  kid?: string;
  [key: string]: unknown;
}

export interface IdeAssembleRequest {
  messages: Array<Record<string, unknown>>;
  model?: string;
  tools?: unknown[];
  tool_choice?: unknown;
  system?: unknown;
  max_tokens?: number;
  max_completion_tokens?: number;
  temperature?: number;
  top_p?: number;
  stream?: boolean;
  metadata?: Record<string, unknown>;
  mode?: string;
  thinking?: unknown;
}

export interface IdeAssembleResponse {
  messages: Array<Record<string, unknown>>;
  version?: string;
  tools: unknown[];
}

export interface IdePromptsResponse {
  version: string;
  prompts: Record<string, unknown>;
  tools: unknown[];
  flags?: Record<string, boolean>;
  policyRevision?: string;
}

export interface ContextEventPayload {
  root: string;
  sessionId: string;
  event: string;
  turnId?: string;
  prompt?: string;
  targets?: unknown[];
  tool?: string;
  success?: boolean;
  command?: string;
}

export interface ProductContextRequest {
  prompt: string;
  model?: string;
}

export interface ProductContextResponse {
  context: string;
}

export interface SkillBodyResponse {
  name: string;
  body: string;
  path: string;
  description: string;
}

/** 本地宿主 POST /api/knowledge/search 请求体；模型只能决定这三个字段。 */
export interface KnowledgeSearchRequest {
  readonly query: string;
  readonly domain?: string;
  readonly top_k?: number;
}

/** 本地宿主返回的命中段落；source 为 curated / official_docs（本地无 real_api 代码语料腿）。 */
export interface KnowledgeSearchHit {
  readonly domain: string;
  readonly topic: string;
  readonly section: string;
  readonly text: string;
  readonly score: number;
  readonly source: string;
}

export interface KnowledgeSearchResponse {
  readonly results: readonly KnowledgeSearchHit[];
  readonly query?: string;
  [key: string]: unknown;
}

export interface AdvisorRequest {
  messages: Array<Record<string, unknown>>;
  wallAutoAdvisor?: boolean;
  [key: string]: unknown;
}

export interface AdvisorResponse {
  advice?: string;
  status?: string;
  [key: string]: unknown;
}

export interface StreamResumeRequest {
  sessionId: string;
  runId: string;
  offset: number;
}

export interface SseEvent {
  event: string;
  data: string;
  id?: string;
  retry?: number;
  isDone: boolean;
  byteOffset: number;
}

export interface SseParseOptions {
  signal?: AbortSignal;
  initialByteOffset?: number;
  onChunkBytes?: (bytes: number) => void;
}

export interface StreamChatOptions {
  body: Record<string, unknown>;
  headers?: GatewayHeaderOptions;
  signal?: AbortSignal;
  resumable?: boolean;
  maxResumes?: number;
}

export interface CompactRetryPolicy {
  readonly retryLimit: number;
  readonly resumeLimit: number;
  readonly stallRetryLimit: number;
  readonly quietRetries: number;
  readonly retryBaseMs: number;
  readonly retryMaxMs: number;
  readonly gatewayBusyLimit: number;
  readonly rateLimitLimit: number;
}

export interface CompactRequestOptions {
  body: Record<string, unknown>;
  headers?: GatewayHeaderOptions;
  contextWindow?: number;
  auxKind?: string;
  signal?: AbortSignal;
  endpoint?: string;
}

export interface MseEnvelopeAdapter {
  sealRequest(params: {
    method: string;
    path: string;
    headers: Record<string, string>;
    body?: unknown;
    pubkey?: CryptoPubkeyResponse;
  }): Promise<{
    headers: Record<string, string>;
    body: BodyInit;
  }>;
  unsealResponse?(response: Response): Promise<Response>;
  unsealSseEvent?(rawData: string): Promise<string>;
}

export interface GatewayAccountMeResponse {
  id?: string;
  email?: string;
  name?: string;
  displayName?: string;
  first_name?: string;
  last_name?: string;
  language?: string;
  role?: string;
  plan?: string;
  member?: boolean;
  premium?: boolean;
  premium_unlocked?: boolean;
  admin?: boolean;
  isAdmin?: boolean;
  is_super_admin?: boolean;
  superAdmin?: boolean;
  avatar?: string | null;
  local?: boolean;
  michael_compression?: {
    tier?: string;
    max_input_tokens?: number;
    [key: string]: unknown;
  };
  [key: string]: unknown;
}

export interface GatewayCustomModelItem {
  id: string;
  group?: string;
  name: string;
  baseUrl: string;
  protocol: string;
  reportedContext?: number;
  context?: number;
  upstreamBase?: string;
  upstreamModel?: string;
  proxy?: string;
  provider?: unknown;
  responsesFirst?: boolean;
  advisor?: boolean;
  groupRatio?: number;
  apiKey?: string;
  hasUpstream?: boolean;
  hasUpstreamKey?: boolean;
  [key: string]: unknown;
}

export interface CustomModelsListResponse {
  items: GatewayCustomModelItem[];
  active?: string | null;
}

export interface CustomModelUpsertPayload {
  id: string;
  name: string;
  group?: string;
  baseUrl: string;
  upstreamBase?: string;
  upstreamModel?: string;
  protocol?: string;
  upstreamKey?: string;
  apiKey?: string;
  clearUpstreamKey?: boolean;
  reportedContext?: number;
  context?: number;
  proxy?: string;
  responsesFirst?: boolean;
  advisor?: boolean;
  groupRatio?: number;
}

export interface CustomModelUpsertResponse {
  ok: boolean;
  model?: GatewayCustomModelItem;
  error?: string;
}

export interface CustomModelsMutationResponse {
  ok: boolean;
  data?: CustomModelsListResponse;
  error?: string;
}

export interface GatewayClientOptions {
  baseUrl?: string;
  fetch?: FetchLike;
  tokenProvider?: TokenProvider;
  mseAdapter?: MseEnvelopeAdapter;
  maxStreamResumes?: number;
}

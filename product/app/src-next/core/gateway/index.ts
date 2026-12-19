/**
 * Public entry point for the 8787 local gateway HTTP/SSE client module.
 * Responsible for: re-exporting pure policies, builders, types, and `GatewayClient`.
 * Not responsible for: implementing transport or business logic directly.
 */

export { GatewayClient } from "./client";
export {
  CONTEXT_WINDOW_MAX,
  CONTEXT_WINDOW_MIN,
  GATEWAY_HEADER_NAMES,
  assertNoRedactedLeak,
  buildGatewayHeaders,
  normalizeContextWindow,
} from "./headers";
export {
  MSE_EXEMPT_EXACT_PATHS,
  MSE_EXEMPT_PREFIXES,
  PASSTHROUGH_MSE_ADAPTER,
  isMseExemptPath,
  prepareMseEnvelope,
} from "./msePolicy";
export {
  COMPACT_RETRY_POLICY,
  NO_SIMPLIFIED_PROMPT,
  REASONING_KEYS_TO_STRIP,
  buildAssembleRequest,
  buildAuxCompactRequest,
} from "./promptAssembler";
export {
  DEFAULT_GATEWAY_BASE_URL,
  GATEWAY_ROUTES,
  assertNoSecretInUrl,
  buildGatewayUrl,
  customModelPath,
  isLocalUrl,
  localApiPath,
  skillPath,
} from "./routes";
export {
  MAX_GATEWAY_REDIRECTS,
  isPrivateGatewayHeader,
  isRedirectStatus,
  resolveGatewayRedirect,
  stripPrivateHeadersForCrossOrigin,
  type GatewayRedirectInput,
  type GatewayRedirectResult,
} from "./redirectPolicy";
export {
  createRuntimeGatewayClient,
  createRuntimeTokenProvider,
  readOpenLumindRuntime,
  type OpenLumindRuntimeConfig,
} from "./runtimeAuth";
export {
  NEXT_GATEWAY_BASE_URL,
  RUNTIME_PROFILE_MARKER_KEY,
  defaultGatewayBaseUrl,
  defaultGatewayHealthUrl,
  readRuntimeProfile,
  sharesGatewayOrigin,
  validateConfiguredGatewayBaseUrl,
  type OpenLumindRuntimeProfile,
} from "./runtimeProfile";
export { GatewayStreamProtocolError } from "./streamProtocol";
export { parseSseStream } from "./sse";
export { DEFAULT_MAX_STREAM_RESUMES, executeResumableSseStream } from "./streamResume";
export {
  GatewayHttpError,
  GatewaySecurityError,
  GatewayStreamResumeError,
} from "./types";
export type {
  AdvisorRequest,
  AdvisorResponse,
  CompactRequestOptions,
  CompactRetryPolicy,
  ContextEventPayload,
  CryptoPubkeyResponse,
  CustomModelUpsertPayload,
  CustomModelUpsertResponse,
  CustomModelsListResponse,
  CustomModelsMutationResponse,
  DiscoverLocalModelsResponse,
  FetchLike,
  GatewayAccountMeResponse,
  GatewayByoProtocol,
  GatewayClientOptions,
  GatewayCustomModelItem,
  GatewayHeaderOptions,
  GatewayModelItem,
  HealthResponse,
  IdeAssembleRequest,
  IdeAssembleResponse,
  IdePromptsResponse,
  KnowledgeSearchHit,
  KnowledgeSearchRequest,
  KnowledgeSearchResponse,
  LocalDiscoveredModel,
  ModelsListResponse,
  MseEnvelopeAdapter,
  ProductContextRequest,
  ProductContextResponse,
  RelayFetchResponse,
  RelayFetchSpec,
  SkillBodyResponse,
  SseEvent,
  SseParseOptions,
  StreamChatOptions,
  StreamResumeRequest,
  TokenProvider,
} from "./types";

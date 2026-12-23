/**
 * 模型注册表、发现与 ADR-003 凭据库类型定义。
 * 依赖边界：属于 features/models，仅可依赖 core 与 shared，禁止依赖其他 features/*。
 */

export type ModelProtocol = "openai" | "anthropic" | "xai" | "xai_responses" | (string & {});

export type ModelSource = "managed" | "custom" | "local";

export const STORED_IN_VAULT_PLACEHOLDER = "[STORED_IN_VAULT]" as const;

export interface ModelOptions {
  readonly routing?: {allow_fallbacks: boolean; data_collection: "deny" | "allow"; order: string[]};
  readonly advisor?: boolean;
  readonly price?: {in: number; out: number; cacheRead?: number; cacheWrite?: number} | null;
}

export interface ModelDefinition extends ModelOptions {
  readonly id: string;
  readonly provider: string;
  readonly displayName: string;
  readonly baseUrl: string;
  readonly protocol: ModelProtocol;
  readonly credentialRef?: string;
  readonly hasSecret: boolean;
  readonly reportedContext?: number;
  readonly context?: number;
  readonly upstreamBase?: string;
  readonly upstreamModel?: string;
  readonly proxy?: string;
  readonly managed: boolean;
  readonly source: ModelSource;
  readonly isLocal: boolean;
  readonly group?: string;
  readonly groupRatio?: number;
}

/**
 * 持久化到 localStorage / custom-models.json 的安全快照类型（ADR-003）：
 * 显式排除任何明文密钥字段，仅允许保留 credentialRef 与无权限占位符。
 */
export interface PersistedModelSnapshot extends Omit<ModelDefinition, "hasSecret"> {
  readonly hasSecret: boolean;
  readonly maskedPreview: typeof STORED_IN_VAULT_PLACEHOLDER | "";
  readonly apiKey?: never;
  readonly secret?: never;
  readonly token?: never;
  readonly upstreamKey?: never;
  readonly byoKey?: never;
}

export interface PersistedModelRegistryCache {
  readonly version: 1;
  readonly activeModelId: string | null;
  readonly models: readonly PersistedModelSnapshot[];
}

export interface ModelInput extends ModelOptions {
  readonly id?: string;
  readonly provider?: string;
  readonly displayName: string;
  readonly baseUrl: string;
  readonly protocol?: ModelProtocol;
  /** 仅在保存瞬间传入，立即转交 ModelVaultPort 写入 0600 凭据库，绝不落盘到前端缓存。 */
  readonly apiKey?: string;
  readonly clearSecret?: boolean;
  readonly credentialRef?: string;
  readonly reportedContext?: number;
  readonly context?: number;
  readonly upstreamBase?: string;
  readonly upstreamModel?: string;
  readonly proxy?: string;
  readonly managed?: boolean;
  readonly source?: ModelSource;
  readonly isLocal?: boolean;
  readonly group?: string;
  /** 传入 null 表示显式清空整家倍率；缺省表示保留已有值。 */
  readonly groupRatio?: number | null;
}

export interface ModelVaultPort {
  setSecret(credentialRef: string, secretValue: string, note?: string): Promise<void>;
  deleteSecret(credentialRef: string): Promise<void>;
  hasSecret?(credentialRef: string): Promise<boolean>;
  listSecretRefs?(): Promise<readonly string[]>;
}

export type GatewaySyncStatus = "unknown" | "online" | "offline" | "unauthorized" | "error";

export interface ModelStoreState {
  readonly models: readonly ModelDefinition[];
  readonly activeModelId: string | null;
  readonly loading: boolean;
  readonly saving: boolean;
  readonly error: string | null;
  readonly gatewayStatus?: GatewaySyncStatus;
  readonly lastSyncedAt: number | null;
}

export type ModelStoreEventMap = {
  "model:selected": { modelId: string | null; model: ModelDefinition | null };
  "models:updated": { models: readonly ModelDefinition[] };
  "model:error": { message: string };
};

export interface DiscoveredModelEntry {
  readonly id: string;
  readonly displayName: string;
  readonly provider: string;
  readonly baseUrl: string;
  readonly protocol: ModelProtocol;
  readonly reportedContext?: number;
  readonly isLocal: boolean;
  readonly source: "local" | "custom";
  readonly group?: string;
}

export interface GroupRatioEntry {
  readonly name: string;
  readonly ratio: number;
}

export interface RemoteModelFetchOptions {
  readonly baseUrl: string;
  readonly apiKey?: string;
  /**
   * 用网关凭据库里已存的密钥探测模型清单：只在请求头里发送占位符，
   * 由本地网关按 upstreamBase 解析真实密钥，前端永远拿不到明文。
   */
  readonly useStoredCredential?: boolean;
  readonly proxy?: string;
  readonly provider?: string;
  readonly protocol?: ModelProtocol;
  readonly signal?: AbortSignal;
}

export interface ModelDiscoveryResult {
  readonly models: readonly DiscoveredModelEntry[];
  readonly contexts: Readonly<Record<string, number>>;
  readonly groupRatios?: readonly GroupRatioEntry[];
  readonly error?: string;
  readonly authStatus?: 401 | 403;
}

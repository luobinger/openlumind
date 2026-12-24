/**
 * 托管/自定义模型注册表状态容器（脱离 React，支持 useSyncExternalStore + DisposableStore）。
 *
 * ADR-003 铁律：
 * - 上游自定义模型密钥统一通过 ModelVaultPort 写入后端 0600 原子文件保险库；
 * - 前端 localStorage / custom-models 本地缓存只保留 credentialRef 与无权限占位符 `[STORED_IN_VAULT]`，
 *   严禁持久化任何明文 API Key 或原文前缀。
 *
 * 依赖边界：仅依赖 core/* 与 shared/disposable，禁止依赖其他 features/* 或 JSX 桶。
 */

import { TypedEventBus, type TypedEventBusOptions } from "../../core/events";
import type { createSecurityDomain } from "../../core/ipc/domains/security";
import {
  MemoryStorage,
  readString,
  resolveBrowserStorage,
  writeString,
  type StorageLike,
} from "../../core/storage/safeStorage";
import { DisposableStore, type Disposable } from "../../shared/disposable";
import {
  STORED_IN_VAULT_PLACEHOLDER,
  type GatewaySyncStatus,
  type ModelDefinition,
  type ModelInput,
  type ModelStoreEventMap,
  type ModelStoreState,
  type ModelVaultPort,
  type PersistedModelRegistryCache,
  type PersistedModelSnapshot,
} from "./types";

export const MODEL_REGISTRY_STORAGE_KEY = "openlumind.models.registry.v1";
export const DEFAULT_CONTEXT_WINDOW = 128_000;
export const MIN_CONTEXT_WINDOW = 1_024;
export const MAX_CONTEXT_WINDOW = 20_000_000;

const FORBIDDEN_SECRET_KEYS = [
  "apiKey",
  "secret",
  "token",
  "upstreamKey",
  "byoKey",
  "password",
] as const;

const PUBLIC_CACHE_TEXT_FIELDS = new Set([
  "id",
  "activeModelId",
  "provider",
  "displayName",
  "baseUrl",
  "upstreamBase",
  "upstreamModel",
  "protocol",
  "source",
  "group",
  "proxy",
  "credentialRef",
]);

const HIGH_CONFIDENCE_SECRET_PREFIX_RE = /^(?:sk-|pk-|rk-|ghp_|gho_|ghu_|ghs_|AIza|xoxb-|xoxp-)/;

function isHighConfidenceSecret(secret: string): boolean {
  return secret.length >= 16 || HIGH_CONFIDENCE_SECRET_PREFIX_RE.test(secret);
}

function assertSafeCacheValue(
  value: unknown,
  forbiddenSecrets: readonly string[],
  keyName: string | null,
): void {
  if (typeof value === "string") {
    if (keyName === "maskedPreview" && value !== "" && value !== STORED_IN_VAULT_PLACEHOLDER) {
      throw new Error("ADR-003 violation: plaintext credential detected in local cache payload");
    }
    const isPublicField = keyName !== null && PUBLIC_CACHE_TEXT_FIELDS.has(keyName);
    for (const secret of forbiddenSecrets) {
      if (!secret || !value.includes(secret)) continue;
      // 公开元字段（如分组名 magpie、地址 .../v1）可能与本地短占位密钥巧合重名；
      // 仅对高置信度密钥（长串或常见密钥前缀）及所有非公开字段做值拦截，避免误杀。
      if (!isPublicField || isHighConfidenceSecret(secret)) {
        throw new Error("ADR-003 violation: plaintext credential detected in local cache payload");
      }
    }
    return;
  }
  if (Array.isArray(value)) {
    for (const item of value) {
      assertSafeCacheValue(item, forbiddenSecrets, keyName);
    }
    return;
  }
  if (value && typeof value === "object") {
    const forbiddenKeySet = new Set<string>(FORBIDDEN_SECRET_KEYS);
    for (const [k, v] of Object.entries(value as Record<string, unknown>)) {
      if (forbiddenKeySet.has(k)) {
        throw new Error("ADR-003 violation: plaintext credential detected in local cache payload");
      }
      assertSafeCacheValue(v, forbiddenSecrets, k);
    }
  }
}

export type SecurityDomainPort = ReturnType<typeof createSecurityDomain>;

/**
 * 将上下文窗口规范化到合法区间 [1024, 20_000_000]；无效值返回 undefined。
 */
export function normalizeModelContextWindow(value: unknown): number | undefined {
  if (value === undefined || value === null || typeof value === "boolean") {
    return undefined;
  }
  const rounded = Math.round(Number(value));
  if (!Number.isFinite(rounded) || rounded < MIN_CONTEXT_WINDOW || rounded > MAX_CONTEXT_WINDOW) {
    return undefined;
  }
  return rounded;
}

/**
 * 判别是否为非明文占位符（如 `[STORED_IN_VAULT]` 或旧版含非 ASCII 圆点的回显掩码）。
 */
export function isPlaceholderSecret(value: unknown): boolean {
  if (typeof value !== "string") return false;
  const trimmed = value.trim();
  if (!trimmed) return false;
  if (trimmed === STORED_IN_VAULT_PLACEHOLDER) return true;
  if (trimmed === "****") return true;
  return /[^\x00-\x7F]/.test(trimmed);
}

/**
 * 校验密钥库条目名称（严格对齐 `src-tauri/src/secret_vault.rs:155-170` 的 `valid_name`）。
 */
export function isValidVaultSecretName(name: string): boolean {
  return /^[A-Za-z_][A-Za-z0-9_]{0,63}$/.test(name);
}

function hashModelRef(raw: string): string {
  let hash = 2166136261;
  for (let i = 0; i < raw.length; i += 1) {
    hash ^= raw.charCodeAt(i);
    hash = Math.imul(hash, 16777619);
  }
  return (hash >>> 0).toString(16).padStart(8, "0");
}

/**
 * 生成稳定的凭据库引用键：严格匹配 Rust `secret_vault::valid_name`
 * （仅 `[A-Za-z0-9_]`、首字符字母或下划线、总长 `<= 64`），并用完整 modelId 的
 * 8 位 FNV-1a 哈希避免 `a-b`/`a_b`/长 ID 截断碰撞。
 */
export function buildCredentialRef(modelId: string): string {
  const raw = String(modelId || "").trim();
  const suffix = hashModelRef(raw || "custom");
  const stripped = raw.replace(/^custom:/, "");
  const cleaned = stripped
    .replace(/[^A-Za-z0-9_]+/g, "_")
    .replace(/^_+|_+$/g, "")
    .slice(0, 44);
  return cleaned ? `ol_model_${cleaned}_${suffix}` : `ol_model_${suffix}`;
}

/**
 * 剥离任意潜在明文密钥字段，生成可安全落盘的 ADR-003 快照。
 */
export function sanitizeModelForCache(model: ModelDefinition): PersistedModelSnapshot {
  const clone: Record<string, unknown> = {
    id: model.id,
    provider: model.provider,
    displayName: model.displayName,
    baseUrl: model.baseUrl,
    protocol: model.protocol,
    credentialRef: model.credentialRef,
    hasSecret: Boolean(model.hasSecret),
    reportedContext: normalizeModelContextWindow(model.reportedContext),
    context: normalizeModelContextWindow(model.context),
    upstreamBase: model.upstreamBase,
    upstreamModel: model.upstreamModel,
    proxy: model.proxy,
    managed: Boolean(model.managed),
    source: model.source,
    isLocal: Boolean(model.isLocal),
    group: model.group,
    groupRatio: model.groupRatio,
    routing: model.routing, advisor: model.advisor, price: model.price,
    maskedPreview: model.hasSecret ? STORED_IN_VAULT_PLACEHOLDER : "",
  };

  for (const forbidden of FORBIDDEN_SECRET_KEYS) {
    delete clone[forbidden];
  }

  return clone as unknown as PersistedModelSnapshot;
}

/**
 * 对接后端 0600 secret_vault_* IPC 的默认凭据库适配器。
 */
export function createIpcModelVaultPort(security: SecurityDomainPort): ModelVaultPort {
  return {
    async setSecret(credentialRef, secretValue, note) {
      await security.secretVault.set({
        name: credentialRef,
        value: secretValue,
        note: note ?? "OpenLumind model upstream credential (ADR-003)",
      });
    },
    async deleteSecret(credentialRef) {
      if (!isValidVaultSecretName(credentialRef)) {
        return;
      }
      try {
        await security.secretVault.secretVaultDelete({ name: credentialRef });
      } catch (err) {
        const message = err instanceof Error ? err.message : String(err);
        if (message.includes("SECRET_VAULT_UNKNOWN")) {
          return;
        }
        throw err;
      }
    },
    async listSecretRefs() {
      const result = await security.secretVault.list();
      if (Array.isArray(result)) {
        return result.map((entry) =>
          typeof entry === "string"
            ? entry
            : entry && typeof entry === "object" && "name" in entry
              ? String((entry as { name: unknown }).name)
              : "",
        ).filter(Boolean);
      }
      if (result && typeof result === "object" && "items" in result) {
        const items = (result as { items?: unknown }).items;
        if (Array.isArray(items)) {
          return items
            .map((entry) =>
              typeof entry === "string"
                ? entry
                : entry && typeof entry === "object" && "name" in entry
                  ? String((entry as { name: unknown }).name)
                  : "",
            )
            .filter(Boolean);
        }
      }
      return [];
    },
  };
}

/**
 * 纯内存凭据库（仅供无宿主环境或单测回退使用，不落盘）。
 */
export function createMemoryModelVaultPort(): ModelVaultPort & {
  readSecretForTest(ref: string): string | undefined;
} {
  const secrets = new Map<string, string>();
  return {
    async setSecret(credentialRef, secretValue) {
      secrets.set(credentialRef, secretValue);
    },
    async deleteSecret(credentialRef) {
      secrets.delete(credentialRef);
    },
    async hasSecret(credentialRef) {
      return secrets.has(credentialRef);
    },
    async listSecretRefs() {
      return Array.from(secrets.keys());
    },
    readSecretForTest(ref) {
      return secrets.get(ref);
    },
  };
}

export interface CreateModelStoreOptions {
  readonly storage?: StorageLike | null;
  readonly storageKey?: string;
  readonly vaultPort?: ModelVaultPort;
  readonly useGatewayCredentialVault?: boolean;
  readonly initialModels?: readonly ModelDefinition[];
  readonly initialActiveModelId?: string | null;
  readonly eventBus?: TypedEventBus<ModelStoreEventMap>;
  readonly eventBusOptions?: TypedEventBusOptions<ModelStoreEventMap>;
}

export class ModelStore implements Disposable {
  private readonly disposables = new DisposableStore();
  private readonly listeners = new Set<() => void>();
  private readonly storage: StorageLike | null;
  private readonly storageKey: string;
  private readonly vaultPort: ModelVaultPort;
  private readonly useGatewayCredentialVault: boolean;
  readonly events: TypedEventBus<ModelStoreEventMap>;

  private state: ModelStoreState;
  private disposed = false;

  constructor(options: CreateModelStoreOptions = {}) {
    this.storage =
      options.storage === undefined
        ? (resolveBrowserStorage() ?? new MemoryStorage())
        : options.storage;
    this.storageKey = options.storageKey || MODEL_REGISTRY_STORAGE_KEY;
    this.vaultPort = options.vaultPort ?? createMemoryModelVaultPort();
    this.useGatewayCredentialVault = options.useGatewayCredentialVault ?? false;
    this.events = options.eventBus ?? this.disposables.add(new TypedEventBus<ModelStoreEventMap>(options.eventBusOptions));

    const hydrated = this.loadFromStorage();
    const initialModels = options.initialModels ?? hydrated?.models ?? [];
    const initialActiveId =
      options.initialActiveModelId !== undefined
        ? options.initialActiveModelId
        : (hydrated?.activeModelId ?? initialModels[0]?.id ?? null);

    this.state = {
      models: initialModels.map((m) => this.normalizeDefinition(m)),
      activeModelId: initialActiveId,
      loading: false,
      saving: false,
      error: null,
      gatewayStatus: "unknown",
      lastSyncedAt: hydrated ? Date.now() : null,
    };
  }

  private normalizeDefinition(input: ModelDefinition): ModelDefinition {
    const id = String(input.id).trim();
    const reportedContext = normalizeModelContextWindow(input.reportedContext);
    const context = normalizeModelContextWindow(input.context);
    return {
      id,
      provider: String(input.provider || "custom").trim() || "custom",
      displayName: String(input.displayName || id).trim() || id,
      baseUrl: String(input.baseUrl || "").trim().replace(/\/+$/, ""),
      protocol: input.protocol || "openai",
      credentialRef: input.credentialRef,
      hasSecret: Boolean(input.hasSecret),
      ...(reportedContext !== undefined ? { reportedContext } : {}),
      ...(context !== undefined ? { context } : {}),
      ...(input.upstreamBase ? { upstreamBase: input.upstreamBase.trim().replace(/\/+$/, "") } : {}),
      ...(input.upstreamModel ? { upstreamModel: input.upstreamModel.trim() } : {}),
      ...(input.proxy ? { proxy: input.proxy.trim() } : {}),
      managed: Boolean(input.managed),
      source: input.source,
      isLocal: Boolean(input.isLocal),
      ...(input.group ? { group: input.group } : {}),
      routing: input.routing, advisor: input.advisor, price: input.price,
      ...(typeof input.groupRatio === "number" ? { groupRatio: input.groupRatio } : {}),
    };
  }

  private loadFromStorage(): PersistedModelRegistryCache | null {
    const raw = readString(this.storage, this.storageKey);
    if (!raw) return null;
    try {
      const parsed = JSON.parse(raw) as Partial<PersistedModelRegistryCache>;
      if (!parsed || !Array.isArray(parsed.models)) return null;
      const models = parsed.models
        .filter((item): item is PersistedModelSnapshot => Boolean(item && typeof item.id === "string" && item.id.trim()))
        .map((item) => sanitizeModelForCache(item as unknown as ModelDefinition));
      return {
        version: 1,
        activeModelId: typeof parsed.activeModelId === "string" ? parsed.activeModelId : null,
        models,
      };
    } catch {
      return null;
    }
  }

  private serializeModelsForLocalCache(
    models: readonly ModelDefinition[],
    activeModelId: string | null,
  ): PersistedModelRegistryCache {
    return {
      version: 1,
      activeModelId,
      models: models.map((model) => sanitizeModelForCache(model)),
    };
  }

  /**
   * 序列化用于本地缓存 / localStorage 的注册表快照（ADR-003：零明文密钥）。
   */
  serializeForLocalCache(): PersistedModelRegistryCache {
    return this.serializeModelsForLocalCache(this.state.models, this.state.activeModelId);
  }

  private writeCachePayload(
    models: readonly ModelDefinition[],
    activeModelId: string | null,
    forbiddenSecrets: readonly string[] = [],
  ): void {
    const cache = this.serializeModelsForLocalCache(models, activeModelId);
    assertSafeCacheValue(cache, forbiddenSecrets, null);
    writeString(this.storage, this.storageKey, JSON.stringify(cache));
  }

  private persistToStorage(forbiddenSecrets: readonly string[] = []): void {
    this.writeCachePayload(this.state.models, this.state.activeModelId, forbiddenSecrets);
  }

  private setState(patch: Partial<ModelStoreState>): void {
    this.state = {
      ...this.state,
      ...patch,
    };
    this.notify();
  }

  private notify(): void {
    for (const listener of Array.from(this.listeners)) {
      listener();
    }
  }

  readonly subscribe = (listener: () => void): (() => void) => {
    if (this.disposed) {
      return () => {};
    }
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  };

  readonly getSnapshot = (): ModelStoreState => this.state;

  setLoading(loading: boolean): void {
    this.setState({ loading });
  }

  setGatewayStatus(gatewayStatus: GatewaySyncStatus): void {
    this.setState({ gatewayStatus });
  }

  setSyncError(error: string | null, gatewayStatus: GatewaySyncStatus = "error"): void {
    this.setState({
      loading: false,
      saving: false,
      error,
      gatewayStatus: error ? gatewayStatus : this.state.gatewayStatus,
    });
    if (error) {
      this.events.emit("model:error", { message: error });
    }
  }

  getActiveModel(): ModelDefinition | null {
    const { activeModelId, models } = this.state;
    if (!activeModelId) return null;
    return models.find((m) => m.id === activeModelId) ?? null;
  }

  getModelById(modelId: string | null | undefined): ModelDefinition | null {
    if (!modelId) return null;
    return this.state.models.find((m) => m.id === modelId) ?? null;
  }

  /**
   * 按模型 ID 解析动态上下文窗口：优先 reportedContext，其次 context，最终兜底 DEFAULT_CONTEXT_WINDOW。
   */
  resolveContextWindow(modelId?: string | null): number {
    const targetId = modelId ?? this.state.activeModelId;
    const model = this.getModelById(targetId);
    if (!model) return DEFAULT_CONTEXT_WINDOW;
    return (
      normalizeModelContextWindow(model.reportedContext) ??
      normalizeModelContextWindow(model.context) ??
      DEFAULT_CONTEXT_WINDOW
    );
  }

  selectModel(modelId: string | null): ModelDefinition | null {
    if (modelId === null) {
      this.setState({ activeModelId: null, error: null });
      this.persistToStorage();
      this.events.emit("model:selected", { modelId: null, model: null });
      return null;
    }

    const found = this.getModelById(modelId);
    if (!found) {
      const msg = `未找到模型: ${modelId}`;
      this.setState({ error: msg });
      this.events.emit("model:error", { message: msg });
      return null;
    }

    this.setState({ activeModelId: found.id, error: null });
    this.persistToStorage();
    this.events.emit("model:selected", { modelId: found.id, model: found });
    return found;
  }

  replaceModels(models: readonly ModelDefinition[], nextActiveId?: string | null): void {
    const normalized = models.map((m) => this.normalizeDefinition(m));
    const resolvedActiveId =
      nextActiveId !== undefined
        ? nextActiveId
        : this.state.activeModelId && normalized.some((m) => m.id === this.state.activeModelId)
          ? this.state.activeModelId
          : (normalized[0]?.id ?? null);

    this.setState({
      models: normalized,
      activeModelId: resolvedActiveId,
      loading: false,
      lastSyncedAt: Date.now(),
      error: null,
      gatewayStatus: "online",
    });
    this.persistToStorage();
    this.events.emit("models:updated", { models: normalized });
  }

  /**
   * 保存或更新自定义模型：
   * - 明文 apiKey 仅转交 ModelVaultPort（后端 0600 凭据库），绝不落盘到本地缓存；
   * - 本地缓存仅保存 credentialRef 与 `[STORED_IN_VAULT]` 占位符。
   */
  async saveCustomModel(input: ModelInput): Promise<ModelDefinition> {
    const rawId = (input.id || input.displayName || "").trim();
    if (!rawId) {
      throw new Error("模型 ID 或显示名称不能为空");
    }
    const id = rawId.startsWith("custom:") || input.managed ? rawId : `custom:${rawId}`;
    const displayName = (input.displayName || rawId).trim();
    const baseUrl = (input.baseUrl || "").trim().replace(/\/+$/, "");
    if (!baseUrl) {
      throw new Error("模型服务地址不能为空");
    }

    const existing = this.getModelById(id);
    const candidateRef = input.credentialRef || existing?.credentialRef;
    const credentialRef =
      candidateRef && isValidVaultSecretName(candidateRef)
        ? candidateRef
        : buildCredentialRef(id);
    const rawSecret = typeof input.apiKey === "string" ? input.apiKey.trim() : "";
    const hasNewPlaintextSecret = Boolean(rawSecret) && !isPlaceholderSecret(rawSecret);

    this.setState({ saving: true, error: null });
    let wroteNewVaultSecret = false;
    try {
      let hasSecret = existing?.hasSecret ?? false;

      if (this.useGatewayCredentialVault) {
        if (input.clearSecret || hasNewPlaintextSecret) {
          hasSecret = hasNewPlaintextSecret && !input.clearSecret;
        } else if (existing?.hasSecret) {
          hasSecret = true;
        } else if ((input as { hasSecret?: boolean }).hasSecret) {
          hasSecret = true;
        } else {
          hasSecret = false;
        }
      } else if (input.clearSecret) {
        await this.vaultPort.deleteSecret(credentialRef);
        hasSecret = false;
      } else if (hasNewPlaintextSecret) {
        await this.vaultPort.setSecret(
          credentialRef,
          rawSecret,
          `Model ${displayName} (${id})`,
        );
        wroteNewVaultSecret = !existing;
        hasSecret = true;
      }

      const nextModel = this.normalizeDefinition({
        id,
        provider: input.provider ?? existing?.provider ?? "custom",
        displayName,
        baseUrl,
        protocol: input.protocol ?? existing?.protocol ?? "openai",
        credentialRef: hasSecret ? credentialRef : undefined,
        hasSecret,
        reportedContext: input.reportedContext ?? existing?.reportedContext,
        context: input.context ?? existing?.context,
        upstreamBase: input.upstreamBase ?? existing?.upstreamBase,
        upstreamModel: input.upstreamModel ?? existing?.upstreamModel,
        proxy: input.proxy ?? existing?.proxy,
        managed: input.managed ?? existing?.managed ?? false,
        source: input.source ?? existing?.source ?? (input.isLocal ? "local" : "custom"),
        isLocal: input.isLocal ?? existing?.isLocal ?? false,
        group: input.group ?? existing?.group,
        groupRatio: input.groupRatio === null ? undefined : (input.groupRatio ?? existing?.groupRatio),
        advisor: input.advisor ?? existing?.advisor,
        routing: input.routing ?? existing?.routing,
        price: input.price === undefined ? existing?.price : input.price,
      });

      const nextModels = existing
        ? this.state.models.map((m) => (m.id === id ? nextModel : m))
        : [...this.state.models, nextModel];

      const nextActiveId = this.state.activeModelId ?? nextModel.id;
      // 先完成 ADR-003 校验与本地持久化，再提交内存状态；避免落盘失败后残留幽灵模型导致重试重复。
      this.writeCachePayload(
        nextModels,
        nextActiveId,
        hasNewPlaintextSecret ? [rawSecret] : [],
      );
      this.setState({
        models: nextModels,
        activeModelId: nextActiveId,
        saving: false,
        lastSyncedAt: Date.now(),
        error: null,
      });

      this.events.emit("models:updated", { models: nextModels });
      if (nextActiveId === nextModel.id && !existing) {
        this.events.emit("model:selected", { modelId: nextModel.id, model: nextModel });
      }
      return nextModel;
    } catch (err) {
      if (wroteNewVaultSecret) {
        try {
          await this.vaultPort.deleteSecret(credentialRef);
        } catch {
          // 最佳努力回收新建凭据；保留原始错误继续上抛。
        }
      }
      const message = err instanceof Error ? err.message : String(err);
      this.setState({ saving: false, error: message });
      this.events.emit("model:error", { message });
      throw err;
    }
  }

  async deleteCustomModel(modelId: string): Promise<boolean> {
    const existing = this.getModelById(modelId);
    if (!existing) {
      return false;
    }
    if (existing.managed) {
      throw new Error("托管模型不可删除");
    }

    this.setState({ saving: true, error: null });
    try {
      if (!this.useGatewayCredentialVault && existing.credentialRef && existing.hasSecret) {
        await this.vaultPort.deleteSecret(existing.credentialRef);
      }
      const nextModels = this.state.models.filter((m) => m.id !== modelId);
      const activeChanged = this.state.activeModelId === modelId;
      const nextActiveId = activeChanged ? (nextModels[0]?.id ?? null) : this.state.activeModelId;

      this.setState({
        models: nextModels,
        activeModelId: nextActiveId,
        saving: false,
        lastSyncedAt: Date.now(),
        error: null,
      });

      this.persistToStorage();
      this.events.emit("models:updated", { models: nextModels });
      if (activeChanged) {
        const nextActive = nextModels.find((m) => m.id === nextActiveId) ?? null;
        this.events.emit("model:selected", { modelId: nextActiveId, model: nextActive });
      }
      return true;
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      this.setState({ saving: false, error: message });
      this.events.emit("model:error", { message });
      throw err;
    }
  }

  dispose(): void {
    if (this.disposed) return;
    this.disposed = true;
    this.listeners.clear();
    this.disposables.dispose();
  }
}

export function createModelStore(options: CreateModelStoreOptions = {}): ModelStore {
  return new ModelStore(options);
}

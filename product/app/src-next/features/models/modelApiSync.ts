/**
 * 真实网关模型同步服务（脱离 React）。
 * - 对接 `/api/models`、`/api/custom-models`、`/api/custom-models/active`、
 *   `/api/custom-models/{id}`、`/api/custom-models/discover-local`。
 * - 遇到网关离线或 401/403 返回诚实错误态，保留上一次成功同步的列表。
 * - 保存自定义模型密钥时强制走 ModelStore -> ModelVaultPort（0600 凭据库，ADR-003）。
 */

import {
  GatewayHttpError,
  defaultGatewayBaseUrl,
  isLocalUrl,
  readRuntimeProfile,
  type CustomModelUpsertPayload,
  type GatewayClient,
  type GatewayCustomModelItem,
  type GatewayModelItem,
} from "../../core/gateway";
import { normalizeValidatedBaseUrl } from "./modelDiscovery";
import {
  ModelStore,
  buildCredentialRef,
  isPlaceholderSecret,
  normalizeModelContextWindow,
} from "./modelStore";
import type {
  DiscoveredModelEntry,
  GatewaySyncStatus,
  ModelDefinition,
  ModelInput,
  ModelProtocol,
} from "./types";

export type SyncModelsResult =
  | {
      readonly ok: true;
      readonly models: readonly ModelDefinition[];
      readonly activeModelId: string | null;
      readonly gatewayStatus: "online";
    }
  | {
      readonly ok: false;
      readonly models: readonly ModelDefinition[];
      readonly error: string;
      readonly gatewayStatus: "offline" | "unauthorized" | "error";
      readonly status?: number;
      readonly isAuthError: boolean;
    };

export type DiscoverLocalGatewayResult =
  | {
      readonly ok: true;
      readonly models: readonly DiscoveredModelEntry[];
      readonly gatewayStatus: "online";
    }
  | {
      readonly ok: false;
      readonly models: readonly DiscoveredModelEntry[];
      readonly error: string;
      readonly gatewayStatus: "offline" | "unauthorized" | "error";
      readonly status?: number;
      readonly isAuthError: boolean;
    };

export function extractGatewayErrorDetail(bodyText: string): string | null {
  const trimmed = bodyText.trim();
  if (!trimmed) return null;
  try {
    const parsed = JSON.parse(trimmed) as Record<string, unknown>;
    if (typeof parsed.error === "string" && parsed.error.trim()) {
      return parsed.error.trim();
    }
    if (typeof parsed.detail === "string" && parsed.detail.trim()) {
      return parsed.detail.trim();
    }
    if (typeof parsed.message === "string" && parsed.message.trim()) {
      return parsed.message.trim();
    }
    if (parsed.error && typeof parsed.error === "object") {
      const msg = (parsed.error as Record<string, unknown>).message;
      if (typeof msg === "string" && msg.trim()) {
        return msg.trim();
      }
    }
  } catch {
    // 非 JSON 错误体直接返回文本摘要
  }
  return trimmed.slice(0, 240);
}

export function classifyGatewayError(err: unknown): {
  gatewayStatus: Exclude<GatewaySyncStatus, "unknown" | "online">;
  message: string;
  status?: number;
  isAuthError: boolean;
} {
  if (err instanceof GatewayHttpError) {
    const detail = extractGatewayErrorDetail(err.body);
    if (err.isAuthError || err.status === 401 || err.status === 403) {
      return {
        gatewayStatus: "unauthorized",
        message: detail
          ? `网关鉴权失败（HTTP ${err.status}）：${detail}`
          : `网关鉴权失败（HTTP ${err.status}）：未授权或本地运行时令牌无效`,
        status: err.status,
        isAuthError: true,
      };
    }
    return {
      gatewayStatus: "error",
      message: detail ? `网关请求失败（HTTP ${err.status}）：${detail}` : `网关请求失败（HTTP ${err.status}）`,
      status: err.status,
      isAuthError: false,
    };
  }

  const rawMsg = err instanceof Error ? err.message : String(err);
  const lower = rawMsg.toLowerCase();
  const isNetworkOffline =
    err instanceof TypeError ||
    lower.includes("fetch") ||
    lower.includes("network") ||
    lower.includes("econnrefused") ||
    lower.includes("failed to fetch") ||
    lower.includes("abort") ||
    lower.includes("timeout");

  if (isNetworkOffline) {
    return {
      gatewayStatus: "offline",
      message: `无法连接本地网关（网关离线或未启动）：${rawMsg}`,
      isAuthError: false,
    };
  }

  return {
    gatewayStatus: "error",
    message: rawMsg || "未知网关错误",
    isAuthError: false,
  };
}

function normalizeCustomModelItem(
  item: GatewayCustomModelItem,
  gatewayBaseUrl: string,
): ModelDefinition {
  const id = String(item.id || "").trim();
  const upstreamBase = typeof item.upstreamBase === "string" && item.upstreamBase.trim()
    ? item.upstreamBase.trim().replace(/\/+$/, "")
    : undefined;
  const baseUrl = String(item.baseUrl || gatewayBaseUrl || defaultGatewayBaseUrl(readRuntimeProfile()))
    .trim()
    .replace(/\/+$/, "");
  const isLocal = Boolean(
    id.startsWith("custom:local-") || (upstreamBase && isLocalUrl(upstreamBase)),
  );
  const hasSecret = Boolean(item.hasUpstreamKey);
  const providerLabel =
    typeof item.provider === "string" && item.provider.trim()
      ? item.provider.trim()
      : String(item.group || "custom").trim() || "custom";

  const routing = item.provider && typeof item.provider === "object" ? item.provider as Record<string, unknown> : null;
  const price = item.price && typeof item.price === "object" ? item.price as Record<string, unknown> : null;
  return {
    id,
    advisor: item.advisor,
    routing: routing ? {
      allow_fallbacks: routing.allow_fallbacks !== false,
      data_collection: routing.data_collection === "allow" ? "allow" : "deny",
      order: Array.isArray(routing.order) ? routing.order.filter((x): x is string => typeof x === "string") : [],
    } : undefined,
    price: price && typeof price.in === "number" && typeof price.out === "number" ? {
      in: price.in, out: price.out,
      cacheRead: typeof price.cacheRead === "number" ? price.cacheRead : undefined,
      cacheWrite: typeof price.cacheWrite === "number" ? price.cacheWrite : undefined,
    } : undefined,
    provider: providerLabel,
    displayName: String(item.name || id).trim() || id,
    baseUrl,
    protocol: (item.protocol || "openai") as ModelProtocol,
    ...(hasSecret ? { credentialRef: buildCredentialRef(id) } : {}),
    hasSecret,
    reportedContext: normalizeModelContextWindow(item.reportedContext),
    context: normalizeModelContextWindow(item.context),
    ...(upstreamBase ? { upstreamBase } : {}),
    ...(typeof item.upstreamModel === "string" && item.upstreamModel.trim()
      ? { upstreamModel: item.upstreamModel.trim() }
      : {}),
    ...(typeof item.proxy === "string" && item.proxy.trim() ? { proxy: item.proxy.trim() } : {}),
    managed: false,
    source: isLocal ? "local" : "custom",
    isLocal,
    ...(typeof item.group === "string" && item.group.trim() ? { group: item.group.trim() } : {}),
    ...(typeof item.groupRatio === "number" ? { groupRatio: item.groupRatio } : {}),
  };
}

function normalizeManagedModelItem(
  item: GatewayModelItem,
  gatewayBaseUrl: string,
): ModelDefinition {
  const id = String(item.id || "").trim();
  const ownedBy = String(item.owned_by || "openlumind").trim() || "openlumind";
  return {
    id,
    provider: ownedBy,
    displayName: String(item.display_name || id).trim() || id,
    baseUrl: gatewayBaseUrl.replace(/\/+$/, ""),
    protocol: "openai",
    hasSecret: false,
    reportedContext: normalizeModelContextWindow(item.context_window),
    managed: true,
    source: "managed",
    isLocal: ownedBy === "local",
    group: ownedBy,
  };
}

/**
 * 并行拉取 `GET /api/models`（托管模型）与 `GET /api/custom-models`（自定义模型），
 * 合并写入 ModelStore；网关离线或 401/403 返回诚实错误态，绝不写入假模型。
 */
export async function syncModelsFromGateway(params: {
  readonly client: Pick<GatewayClient, "baseUrl" | "listModels" | "listCustomModels">;
  readonly store: ModelStore;
  readonly signal?: AbortSignal;
}): Promise<SyncModelsResult> {
  const { client, store, signal } = params;
  store.setLoading(true);

  try {
    const [managedRes, customRes] = await Promise.all([
      client.listModels(undefined, signal),
      client.listCustomModels(signal),
    ]);

    const gatewayBaseUrl = client.baseUrl || defaultGatewayBaseUrl(readRuntimeProfile());
    // A host error envelope is not an empty inventory. Keep the previous cache
    // unless *both* lists are complete, including the legitimate empty case.
    const validId = (entry: GatewayModelItem | GatewayCustomModelItem) =>
      entry && typeof entry.id === "string" && entry.id.trim().length > 0;
    if (!Array.isArray(managedRes?.data) || !managedRes.data.every(validId) ||
        !Array.isArray(customRes?.items) || !customRes.items.every(validId)) {
      throw new Error("模型列表格式异常，已保留上次同步结果。");
    }
    const customModels = customRes.items.map(item => normalizeCustomModelItem(item, gatewayBaseUrl));
    const customById = new Map(customModels.map((m) => [m.id, m]));
    const merged: ModelDefinition[] = [...customModels];

    for (const item of managedRes.data) {
      const localId = typeof item.local_id === "string" ? item.local_id.trim() : "";
      if (localId && customById.has(localId)) {
        // 网关 `/api/models` 回显的 local_id 已在 `/api/custom-models` 中存在，不重复叠加
        continue;
      }
      if (!customById.has(item.id.trim())) {
        merged.push(normalizeManagedModelItem(item, gatewayBaseUrl));
      }
    }

    const activeCandidate =
      typeof customRes?.active === "string" && customRes.active.trim()
        ? customRes.active.trim()
        : store.getSnapshot().activeModelId;
    const resolvedActiveId =
      activeCandidate && merged.some((m) => m.id === activeCandidate)
        ? activeCandidate
        : (merged[0]?.id ?? null);

    store.replaceModels(merged, resolvedActiveId);
    store.setGatewayStatus("online");

    return {
      ok: true,
      models: store.getSnapshot().models,
      activeModelId: store.getSnapshot().activeModelId,
      gatewayStatus: "online",
    };
  } catch (err) {
    const classified = classifyGatewayError(err);
    store.setSyncError(classified.message, classified.gatewayStatus);
    return {
      ok: false,
      models: store.getSnapshot().models,
      error: classified.message,
      gatewayStatus: classified.gatewayStatus,
      status: classified.status,
      isAuthError: classified.isAuthError,
    };
  }
}

/**
 * 保存/更新自定义模型：
 * 1. 先调用 `POST /api/custom-models` 同步到本地网关；网关拒绝或离线时绝不写入本地缓存与凭据库，
 *    避免出现前端已显示但未落盘的幽灵条目；
 * 2. 网关确认成功后再通过 ModelStore -> ModelVaultPort（0600 凭据库）落库密钥并更新内存状态。
 */
export async function saveCustomModelToGateway(params: {
  readonly client: Pick<GatewayClient, "baseUrl" | "upsertCustomModel"> & {
    readonly deleteCustomModel?: GatewayClient["deleteCustomModel"];
  };
  readonly store: ModelStore;
  readonly input: ModelInput;
  readonly signal?: AbortSignal;
}): Promise<ModelDefinition> {
  const { client, store, input, signal } = params;
  const rawId = (input.id || input.displayName || "").trim();
  if (!rawId) {
    throw new Error("模型 ID 或显示名称不能为空");
  }
  const id = rawId.startsWith("custom:") || input.managed ? rawId : `custom:${rawId}`;
  const normalizedBaseUrl = normalizeValidatedBaseUrl(input.upstreamBase || input.baseUrl);
  const rawSecret = typeof input.apiKey === "string" ? input.apiKey.trim() : "";
  const hasNewPlaintextSecret = Boolean(rawSecret) && !isPlaceholderSecret(rawSecret);

  const existing = store.getModelById(id);
  const reportedContext =
    input.reportedContext !== undefined
      ? normalizeModelContextWindow(input.reportedContext)
      : existing?.reportedContext;
  const context =
    input.context !== undefined
      ? normalizeModelContextWindow(input.context)
      : existing?.context;
  const groupRatio =
    input.groupRatio === null
      ? null
      : (input.groupRatio ?? existing?.groupRatio);

  const payload: CustomModelUpsertPayload = {
    id,
    name: (input.displayName || rawId).trim(),
    group:
      input.group !== undefined
        ? input.group.trim()
        : (existing?.group || existing?.provider || "自定义模型"),
    baseUrl: normalizedBaseUrl,
    upstreamBase: normalizedBaseUrl,
    ...(input.upstreamModel !== undefined
      ? { upstreamModel: input.upstreamModel.trim() }
      : {}),
    protocol: input.protocol ?? existing?.protocol ?? "openai",
    ...(input.routing ? { provider: input.routing } : {}),
    ...(input.price !== undefined ? { price: input.price } : {}),
    ...(input.advisor !== undefined ? { advisor: input.advisor } : {}),
    ...(hasNewPlaintextSecret ? { upstreamKey: rawSecret } : {}),
    ...(input.clearSecret ? { clearUpstreamKey: true } : {}),
    ...(reportedContext !== undefined ? { reportedContext } : {}),
    ...(context !== undefined ? { context } : {}),
    // 以调用方入参判断“是否显式提交”：空串表示清空代理，缺省才保留网关旧值。
    ...(input.proxy !== undefined ? { proxy: input.proxy.trim() } : {}),
    ...(groupRatio !== undefined ? { groupRatio } : {}),
  };

  let res: Awaited<ReturnType<typeof client.upsertCustomModel>>;
  try {
    res = await client.upsertCustomModel(payload, signal);
    if (!res?.ok) {
      throw new Error(res?.error || "网关保存自定义模型失败");
    }
  } catch (err) {
    const classified = classifyGatewayError(err);
    store.setSyncError(classified.message, classified.gatewayStatus);
    throw new Error(classified.message);
  }

  let localSaved: ModelDefinition;
  try {
    localSaved = await store.saveCustomModel({
      ...input,
      id,
      baseUrl: normalizedBaseUrl,
      upstreamBase: normalizedBaseUrl,
    });
  } catch (err) {
    if (!existing && typeof client.deleteCustomModel === "function") {
      try {
        await client.deleteCustomModel(id, signal);
      } catch {
        // 最佳努力回滚网关；保留原始本地/凭据库错误继续上抛。
      }
    }
    throw err;
  }

  if (res.model) {
    const synced = normalizeCustomModelItem(
      res.model,
      client.baseUrl || defaultGatewayBaseUrl(readRuntimeProfile()),
    );
    const nextModels = store
      .getSnapshot()
      .models.map((m) =>
        m.id === synced.id
          ? {
              ...synced,
              credentialRef: localSaved.credentialRef ?? synced.credentialRef,
              hasSecret: synced.hasSecret || localSaved.hasSecret,
            }
          : m,
      );
    store.replaceModels(nextModels, store.getSnapshot().activeModelId ?? synced.id);
    return store.getModelById(synced.id) ?? localSaved;
  }

  store.setGatewayStatus("online");
  return localSaved;
}

/**
 * 调用 `DELETE /api/custom-models/{id}` 删除自定义模型，并同步清理 0600 凭据库与 ModelStore。
 */
export async function deleteCustomModelFromGateway(params: {
  readonly client: Pick<GatewayClient, "deleteCustomModel">;
  readonly store: ModelStore;
  readonly modelId: string;
  readonly signal?: AbortSignal;
}): Promise<boolean> {
  const { client, store, modelId, signal } = params;
  const existing = store.getModelById(modelId);
  if (existing?.managed) {
    throw new Error("托管模型不可删除");
  }

  try {
    const res = await client.deleteCustomModel(modelId, signal);
    if (res && res.ok === false) {
      throw new Error(res.error || "网关删除自定义模型失败");
    }
    store.setGatewayStatus("online");
    return await store.deleteCustomModel(modelId);
  } catch (err) {
    const classified = classifyGatewayError(err);
    store.setSyncError(classified.message, classified.gatewayStatus);
    throw new Error(classified.message);
  }
}

/**
 * 切换当前激活模型并同步到网关 `/api/custom-models/active`。
 */
export async function selectActiveModelInGateway(params: {
  readonly client: Pick<GatewayClient, "setActiveCustomModel">;
  readonly store: ModelStore;
  readonly modelId: string;
  readonly signal?: AbortSignal;
}): Promise<ModelDefinition | null> {
  const { client, store, modelId, signal } = params;
  const existing = store.getModelById(modelId);
  if (!existing) {
    return store.selectModel(modelId);
  }

  if (!existing.managed) {
    try {
      await client.setActiveCustomModel(modelId, signal);
      store.setGatewayStatus("online");
    } catch (err) {
      const classified = classifyGatewayError(err);
      store.setSyncError(classified.message, classified.gatewayStatus);
      throw new Error(classified.message);
    }
  }
  return store.selectModel(modelId);
}

/**
 * 调用 `GET /api/custom-models/discover-local` 发现本机模型服务（Ollama / LM Studio 等）。
 */
export async function discoverLocalModelsFromGateway(params: {
  readonly client: Pick<GatewayClient, "discoverLocalModels">;
  readonly signal?: AbortSignal;
}): Promise<DiscoverLocalGatewayResult> {
  const { client, signal } = params;
  try {
    const res = await client.discoverLocalModels(signal);
    const rows = Array.isArray(res?.items) ? res.items : [];
    const models: DiscoveredModelEntry[] = rows
      .filter((item) => item && typeof item.id === "string" && item.id.trim())
      .map((item) => ({
        id: String(item.id).trim(),
        displayName: String(item.name || item.id).trim(),
        provider: String(item.service || item.group || "local").trim(),
        baseUrl: String(item.baseUrl || "").trim().replace(/\/+$/, ""),
        protocol: (item.protocol || "openai") as ModelProtocol,
        isLocal: true,
        source: "local",
        group: typeof item.group === "string" ? item.group : undefined,
      }));
    return {
      ok: true,
      models,
      gatewayStatus: "online",
    };
  } catch (err) {
    const classified = classifyGatewayError(err);
    return {
      ok: false,
      models: [],
      error: classified.message,
      gatewayStatus: classified.gatewayStatus,
      status: classified.status,
      isAuthError: classified.isAuthError,
    };
  }
}

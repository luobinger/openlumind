/**
 * 真实网关账号与模型同步服务（脱离 React）。
 * - 对接 `/api/me`、`/api/models`、`/api/custom-models`、`/api/custom-models/active`、
 *   `/api/custom-models/{id}`、`/api/custom-models/discover-local`。
 * - 遇到网关离线或 401/403 返回诚实错误态，绝不回退 DEMO_MODELS 或硬编码假账号。
 * - 保存自定义模型密钥时强制走 ModelStore -> ModelVaultPort（0600 凭据库，ADR-003）。
 */

import {
  GatewayHttpError,
  defaultGatewayBaseUrl,
  isLocalUrl,
  readRuntimeProfile,
  type CustomModelUpsertPayload,
  type GatewayAccountMeResponse,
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

export interface AccountMeProfile {
  readonly id: string;
  readonly displayName: string;
  readonly email: string;
  readonly avatar: string | null;
  readonly role: string;
  readonly plan: string;
  readonly isAuthenticated: boolean;
  readonly isLocal: boolean;
  readonly isAdmin: boolean;
  readonly isPremium: boolean;
  readonly raw: GatewayAccountMeResponse;
}

export type AccountMeResult =
  | {
      readonly ok: true;
      readonly account: AccountMeProfile;
      readonly gatewayStatus: "online";
    }
  | {
      readonly ok: false;
      readonly account: null;
      readonly error: string;
      readonly gatewayStatus: "offline" | "unauthorized" | "error";
      readonly status?: number;
      readonly isAuthError: boolean;
    };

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

  return {
    id,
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
 * 调用 `GET /api/me` 拉取真实账号信息；401/403 明确返回未授权错误，绝不回退假账号。
 */
export async function fetchAccountMe(
  client: Pick<GatewayClient, "getMe">,
  signal?: AbortSignal,
): Promise<AccountMeResult> {
  try {
    const raw = await client.getMe(signal);
    const id = typeof raw.id === "string" ? raw.id.trim() : "";
    const email = typeof raw.email === "string" ? raw.email.trim() : "";
    const displayName = String(raw.displayName || raw.name || email || id || "").trim();
    const avatar = typeof raw.avatar === "string" && raw.avatar.trim() ? raw.avatar.trim() : null;
    const role = typeof raw.role === "string" ? raw.role.trim() : "";
    const plan = typeof raw.plan === "string" ? raw.plan.trim() : "";
    const isAuthenticated = Boolean(id || email || displayName);
    const isAdmin = Boolean(
      raw.admin || raw.isAdmin || raw.is_super_admin || raw.superAdmin || role === "superadmin",
    );
    const isPremium = Boolean(raw.premium || raw.premium_unlocked || raw.member);

    return {
      ok: true,
      gatewayStatus: "online",
      account: {
        id,
        displayName,
        email,
        avatar,
        role,
        plan,
        isAuthenticated,
        isLocal: Boolean(raw.local),
        isAdmin,
        isPremium,
        raw,
      },
    };
  } catch (err) {
    const classified = classifyGatewayError(err);
    return {
      ok: false,
      account: null,
      error: classified.message,
      gatewayStatus: classified.gatewayStatus,
      status: classified.status,
      isAuthError: classified.isAuthError,
    };
  }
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
    const customRawItems = Array.isArray(customRes?.items) ? customRes.items : [];
    const customModels = customRawItems
      .filter((item) => item && typeof item.id === "string" && item.id.trim())
      .map((item) => normalizeCustomModelItem(item, gatewayBaseUrl));

    const customById = new Map(customModels.map((m) => [m.id, m]));
    const managedRawItems = Array.isArray(managedRes?.data) ? managedRes.data : [];
    const merged: ModelDefinition[] = [...customModels];

    for (const item of managedRawItems) {
      if (!item || typeof item.id !== "string" || !item.id.trim()) continue;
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
 * 1. 先通过 ModelStore -> ModelVaultPort（0600 凭据库）落库密钥，绝不写入 localStorage 明文；
 * 2. 再调用 `POST /api/custom-models` 同步到 8787 本地网关。
 */
export async function saveCustomModelToGateway(params: {
  readonly client: Pick<GatewayClient, "baseUrl" | "upsertCustomModel">;
  readonly store: ModelStore;
  readonly input: ModelInput;
  readonly signal?: AbortSignal;
}): Promise<ModelDefinition> {
  const { client, store, input, signal } = params;
  const normalizedBaseUrl = normalizeValidatedBaseUrl(input.upstreamBase || input.baseUrl);
  const rawSecret = typeof input.apiKey === "string" ? input.apiKey.trim() : "";
  const hasNewPlaintextSecret = Boolean(rawSecret) && !isPlaceholderSecret(rawSecret);

  const localSaved = await store.saveCustomModel({
    ...input,
    baseUrl: normalizedBaseUrl,
    upstreamBase: normalizedBaseUrl,
  });

  const payload: CustomModelUpsertPayload = {
    id: localSaved.id,
    name: localSaved.displayName,
    group: localSaved.group || localSaved.provider || "自定义模型",
    baseUrl: normalizedBaseUrl,
    upstreamBase: normalizedBaseUrl,
    ...(localSaved.upstreamModel ? { upstreamModel: localSaved.upstreamModel } : {}),
    protocol: localSaved.protocol,
    ...(hasNewPlaintextSecret ? { upstreamKey: rawSecret } : {}),
    ...(input.clearSecret ? { clearUpstreamKey: true } : {}),
    ...(localSaved.reportedContext !== undefined
      ? { reportedContext: localSaved.reportedContext }
      : {}),
    ...(localSaved.context !== undefined ? { context: localSaved.context } : {}),
    ...(localSaved.proxy !== undefined ? { proxy: localSaved.proxy } : {}),
    ...(localSaved.groupRatio !== undefined ? { groupRatio: localSaved.groupRatio } : {}),
  };

  try {
    const res = await client.upsertCustomModel(payload, signal);
    if (!res?.ok) {
      throw new Error(res?.error || "网关保存自定义模型失败");
    }
    if (res.model) {
      const synced = normalizeCustomModelItem(
        res.model,
        client.baseUrl || defaultGatewayBaseUrl(readRuntimeProfile()),
      );
      const nextModels = store
        .getSnapshot()
        .models.map((m) => (m.id === synced.id ? { ...synced, credentialRef: localSaved.credentialRef ?? synced.credentialRef, hasSecret: synced.hasSecret || localSaved.hasSecret } : m));
      store.replaceModels(nextModels, store.getSnapshot().activeModelId ?? synced.id);
      return store.getModelById(synced.id) ?? localSaved;
    }
    store.setGatewayStatus("online");
    return localSaved;
  } catch (err) {
    const classified = classifyGatewayError(err);
    store.setSyncError(classified.message, classified.gatewayStatus);
    throw new Error(classified.message);
  }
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

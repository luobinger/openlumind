/**
 * 自定义模型表单的纯状态转换：不依赖 React，便于单测字段往返与密钥状态重置。
 * 依赖边界：仅依赖 ./modelStore 与 ./types，禁止依赖其他 features/* 或 JSX。
 */

import { DEFAULT_CONTEXT_WINDOW, normalizeModelContextWindow } from "./modelStore";
import {
  STORED_IN_VAULT_PLACEHOLDER,
  type DiscoveredModelEntry,
  type ModelDefinition,
  type ModelInput,
  type ModelProtocol,
} from "./types";

export interface ModelFormState {
  readonly editingId: string | null;
  readonly id: string;
  readonly displayName: string;
  readonly group: string;
  readonly upstreamModel: string;
  readonly provider: string;
  readonly baseUrl: string;
  readonly protocol: ModelProtocol;
  readonly apiKey: string;
  readonly hasStoredSecret: boolean;
  readonly clearSecret: boolean;
  readonly reportedContext: string;
  readonly proxy: string;
}

export const EMPTY_MODEL_FORM: ModelFormState = Object.freeze({
  editingId: null,
  id: "",
  displayName: "",
  group: "",
  upstreamModel: "",
  provider: "custom",
  baseUrl: "",
  protocol: "openai",
  apiKey: "",
  hasStoredSecret: false,
  clearSecret: false,
  reportedContext: "128000",
  proxy: "",
});

/**
 * 未显式填写模型 ID 时，从显示名称生成稳定、可放进 HTTP 头的 ASCII ID。
 * 中文名称不能原样进入 WebKit 请求头；保留 ASCII 片段并用名称哈希避免碰撞。
 */
export function deriveCustomModelId(displayName: string): string {
  const trimmed = String(displayName ?? "").trim();
  if (!trimmed) return "";

  const ascii = trimmed
    .normalize("NFKD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/[^A-Za-z0-9._:-]+/g, "-")
    .replace(/-+/g, "-")
    .replace(/^[-._:]+|[-._:]+$/g, "")
    .slice(0, 48);
  const hasNonAscii = /[^\x00-\x7F]/.test(trimmed);
  if (!hasNonAscii && ascii) return ascii;

  let hash = 2166136261;
  for (let index = 0; index < trimmed.length; index += 1) {
    hash ^= trimmed.charCodeAt(index);
    hash = Math.imul(hash, 16777619);
  }
  const suffix = (hash >>> 0).toString(16).padStart(8, "0");
  return ascii ? `${ascii}-${suffix}` : `model-${suffix}`;
}

export function modelToFormState(model: ModelDefinition): ModelFormState {
  return {
    editingId: model.id,
    id: model.id,
    displayName: model.displayName,
    group: model.group ?? "",
    upstreamModel: model.upstreamModel ?? "",
    provider: model.provider,
    baseUrl: model.upstreamBase || model.baseUrl,
    protocol: model.protocol,
    apiKey: model.hasSecret ? STORED_IN_VAULT_PLACEHOLDER : "",
    hasStoredSecret: model.hasSecret,
    clearSecret: false,
    reportedContext: String(model.reportedContext ?? model.context ?? DEFAULT_CONTEXT_WINDOW),
    proxy: model.proxy ?? "",
  };
}

/**
 * 把发现结果填入表单：这是一条全新的本地模型，绝不继承上一条已存密钥的状态。
 * 远端模型把发现到的模型 ID 固定为上游模型名；本机模型的 ID 带 `custom:local-` 前缀，
 * 不能当作上游模型名发送，因此留空并回退为显示名称。
 */
export function applyDiscoveredModelToForm(
  previous: ModelFormState,
  entry: DiscoveredModelEntry,
): ModelFormState {
  return {
    ...previous,
    editingId: null,
    id: entry.id,
    displayName: entry.displayName,
    provider: entry.provider,
    baseUrl: entry.baseUrl,
    protocol: entry.protocol,
    upstreamModel: entry.isLocal ? "" : entry.id,
    reportedContext: String(
      entry.reportedContext ?? previous.reportedContext ?? DEFAULT_CONTEXT_WINDOW,
    ),
    hasStoredSecret: false,
    clearSecret: false,
    apiKey: "",
  };
}

export function modelInputFromForm(form: ModelFormState): ModelInput {
  const explicitId = form.id.trim();
  return {
    id: form.editingId ?? (explicitId || deriveCustomModelId(form.displayName)),
    displayName: form.displayName.trim() || form.id.trim(),
    group: form.group.trim(),
    upstreamModel: form.upstreamModel.trim(),
    provider: form.provider.trim() || "custom",
    baseUrl: form.baseUrl.trim(),
    protocol: form.protocol,
    apiKey: form.clearSecret ? "" : form.apiKey,
    clearSecret: form.clearSecret,
    reportedContext: normalizeModelContextWindow(form.reportedContext),
    proxy: form.proxy.trim(),
  };
}

/** 提取 http/https URL 的 origin（协议+主机+端口），解析失败返回 null。 */
export function urlOriginOf(rawUrl: string): string | null {
  try {
    const parsed = new URL(String(rawUrl ?? "").trim());
    return parsed.protocol === "http:" || parsed.protocol === "https:" ? parsed.origin : null;
  } catch {
    return null;
  }
}

/**
 * 只有编辑中且当前 baseUrl 与原模型记录同源时，才允许继续引用已存密钥占位符。
 * 地址切到其它主机/端口/协议时强制失效，防止把旧密钥发送给陌生主机。
 */
export function isOriginMatchingStoredModel(
  currentBaseUrl: string,
  storedModel: Pick<ModelDefinition, "upstreamBase" | "baseUrl" | "hasSecret"> | null | undefined,
): boolean {
  if (!storedModel?.hasSecret) return false;
  const storedOrigin = urlOriginOf(storedModel.upstreamBase || storedModel.baseUrl);
  const currentOrigin = urlOriginOf(currentBaseUrl);
  return Boolean(storedOrigin && currentOrigin && storedOrigin === currentOrigin);
}

/**
 * 解析可选整家倍率：
 * - 空串返回 null（显式清空）
 * - 合法 (0, 100] 数字返回数值
 * - 其它非法输入抛错
 */
export function parseOptionalGroupRatio(raw: string): number | null {
  const trimmed = String(raw ?? "").trim();
  if (!trimmed) return null;
  const num = Number(trimmed);
  if (!Number.isFinite(num) || num <= 0 || num > 100) {
    throw new Error("整家倍率必须是大于 0 且不超过 100 的数字");
  }
  return num;
}

/**
 * 按分组收集可删除的自定义模型（托管模型不可随组删除）。
 */
export function findCustomModelsInGroup(
  models: readonly ModelDefinition[],
  groupName: string,
): ModelDefinition[] {
  const target = String(groupName ?? "").trim() || "自定义模型";
  return models.filter(
    (model) => !model.managed && ((model.group ?? "").trim() || "自定义模型") === target,
  );
}

export function formatModelSavedMessage(
  saved: Pick<ModelDefinition, "displayName" | "hasSecret">,
  clearedSecret: boolean,
): string {
  if (saved.hasSecret) {
    return `已保存「${saved.displayName}」（密钥已安全写入本机 0600 凭据库）`;
  }
  if (clearedSecret) {
    return `已保存「${saved.displayName}」（已清空密钥）`;
  }
  return `已保存「${saved.displayName}」`;
}

export function splitModelNames(value: string): string[] {
  return [...new Set(value.split(/[,;，；]/).map((name) => name.trim()).filter(Boolean))];
}

/** 拉取结果和手填共用一份选中值，避免拉取时冲掉草稿。 */
export function toggleModelName(value: string, name: string): string {
  const names = new Set(splitModelNames(value));
  if (!names.delete(name)) names.add(name);
  return [...names].join(", ");
}

/** 名称相同的模型可能属于不同中转站。新增不能走同 ID 的更新路径。 */
export function modelBatchFromForm(form: ModelFormState, models: readonly ModelDefinition[]): ModelInput[] {
  const names = splitModelNames(form.displayName);
  const ids = new Set(models.map((model) => model.id));
  if (!names.length) throw new Error("请填写模型名称");
  if (form.editingId && !ids.has(form.editingId)) throw new Error("模型已移除，请重新添加");
  if (models.filter((m) => !m.managed).length + names.length - Number(!!form.editingId) > 64) {
    throw new Error("自定义模型上限 64 个，请减少本次添加的数量");
  }
  if (names.length > 1 && form.hasStoredSecret && !form.clearSecret &&
      (!form.apiKey.trim() || form.apiKey === STORED_IN_VAULT_PLACEHOLDER)) {
    throw new Error("新增模型需要单独授权，请重新输入密钥或分开添加");
  }
  return names.map((displayName, index) => {
    const input = modelInputFromForm({
      ...form, displayName, group: form.group.trim() || "自定义模型",
      editingId: index ? null : form.editingId,
      id: index ? "" : form.id,
      upstreamModel: index || form.upstreamModel === displayName ? "" : form.upstreamModel,
    });
    if (!index && form.editingId) return input;
    const base = input.id!.replace(/^custom:/, "");
    if (!base) throw new Error("请填写有效的模型 ID");
    if (!index && form.id.trim() && ids.has("custom:" + base)) throw new Error("模型 ID 已存在，请改用其他 ID");
    let id = base;
    for (let n = 2; ids.has("custom:" + id); n++) id = base + "-" + n;
    ids.add("custom:" + id);
    return { ...input, id };
  });
}

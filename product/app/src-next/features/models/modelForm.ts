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
  return {
    id: form.editingId ?? (form.id.trim() || form.displayName.trim()),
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

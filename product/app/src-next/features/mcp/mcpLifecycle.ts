/**
 * MCP 运行时生命周期类型与纯函数解析器（纯 TS，脱离 React）。
 * 覆盖：OAuth 待授权、Elicitation 交互式询问、工具钉扎审查/批准、清单变更合并、环境清单解析。
 * 依赖边界：仅依赖 `core/ipc` 类型；禁止依赖 React 或其他 `features/*`。
 */

import type { JsonValue, McpChanges } from "../../core/ipc";

export type McpElicitationAction = "accept" | "decline" | "cancel";

export interface McpPendingElicitation {
  readonly token: string;
  readonly server: string;
  readonly root: string;
  readonly message: string;
  readonly schema: JsonValue;
}

export interface McpElicitationField {
  readonly name: string;
  readonly title: string;
  readonly description: string;
  readonly type: "string" | "number" | "integer" | "boolean";
  readonly required: boolean;
  readonly enumValues: readonly string[] | null;
  readonly defaultValue: string | number | boolean | undefined;
}

export interface McpToolPinEntry {
  readonly server: string;
  readonly tool: string;
  readonly approved: string | null;
  readonly current: string;
  readonly frozen: boolean;
  readonly reason: string | null;
  readonly reasons: readonly string[];
  readonly reasonDetail: string | null;
  readonly baseline: JsonValue | null;
  readonly pending: JsonValue | null;
}

export interface McpEnvironmentEntry {
  readonly key: string;
  readonly source: string;
}

export function isPlainObject(value: unknown): value is Record<string, JsonValue> {
  return Boolean(value) && typeof value === "object" && !Array.isArray(value);
}

export function parsePendingElicitation(raw: JsonValue | null | undefined): McpPendingElicitation | null {
  if (!isPlainObject(raw)) {
    return null;
  }
  const token = typeof raw.token === "string" ? raw.token.trim() : "";
  if (!token) {
    return null;
  }
  const server = typeof raw.server === "string" ? raw.server : "";
  const root = typeof raw.root === "string" ? raw.root : "";
  const message = typeof raw.message === "string" ? raw.message : "";
  const schema: JsonValue = raw.schema !== undefined ? raw.schema : {};
  return { token, server, root, message, schema };
}

export function extractElicitationFields(schema: JsonValue | null | undefined): McpElicitationField[] {
  if (!isPlainObject(schema) || !isPlainObject(schema.properties)) {
    return [];
  }
  const requiredSet = new Set(
    Array.isArray(schema.required)
      ? schema.required.filter((item): item is string => typeof item === "string")
      : [],
  );

  const fields: McpElicitationField[] = [];
  for (const [name, prop] of Object.entries(schema.properties)) {
    if (!isPlainObject(prop)) {
      continue;
    }
    const rawType = typeof prop.type === "string" ? prop.type : "string";
    const type: McpElicitationField["type"] =
      rawType === "boolean" || rawType === "number" || rawType === "integer" ? rawType : "string";
    const enumValues = Array.isArray(prop.enum)
      ? prop.enum.map((item) => String(item))
      : null;
    const defaultValue =
      typeof prop.default === "string" ||
      typeof prop.default === "number" ||
      typeof prop.default === "boolean"
        ? prop.default
        : undefined;

    fields.push({
      name,
      title: typeof prop.title === "string" && prop.title.trim() ? prop.title.trim() : name,
      description: typeof prop.description === "string" ? prop.description : "",
      type,
      required: requiredSet.has(name),
      enumValues,
      defaultValue,
    });
  }
  return fields;
}

export function parseToolPinReview(
  server: string,
  raw: JsonValue | null | undefined,
): McpToolPinEntry[] {
  if (!isPlainObject(raw)) {
    return [];
  }
  const entries: McpToolPinEntry[] = [];
  const toolNames = Object.keys(raw).sort((a, b) => a.localeCompare(b));
  for (const tool of toolNames) {
    const item = raw[tool];
    if (!isPlainObject(item)) {
      continue;
    }
    const current = typeof item.current === "string" ? item.current : "";
    if (!current) {
      continue;
    }
    const approved = typeof item.approved === "string" ? item.approved : null;
    const frozen = item.frozen === true;
    const reason = typeof item.reason === "string" && item.reason.trim() ? item.reason.trim() : null;
    const reasons = Array.isArray(item.reasons)
      ? item.reasons.filter((r): r is string => typeof r === "string" && r.trim().length > 0)
      : reason
        ? [reason]
        : [];
    const reasonDetail =
      typeof item.reason_detail === "string" && item.reason_detail.trim()
        ? item.reason_detail.trim()
        : null;
    const baseline = isPlainObject(item.baseline) ? item.baseline : null;
    const pending = isPlainObject(item.pending) ? item.pending : null;

    entries.push({
      server,
      tool,
      approved,
      current,
      frozen,
      reason,
      reasons,
      reasonDetail,
      baseline,
      pending,
    });
  }
  return entries;
}

export function parseEnvironmentManifest(raw: JsonValue | null | undefined): McpEnvironmentEntry[] {
  if (!isPlainObject(raw) || !Array.isArray(raw.environment)) {
    return [];
  }
  const out: McpEnvironmentEntry[] = [];
  for (const item of raw.environment) {
    if (!isPlainObject(item)) {
      continue;
    }
    const key = typeof item.key === "string" ? item.key.trim() : "";
    if (!key) {
      continue;
    }
    const source = typeof item.source === "string" ? item.source.trim() : "unknown";
    out.push({ key, source });
  }
  return out;
}

export function hasAnyMcpChange(changes: McpChanges | null | undefined): boolean {
  if (!changes) {
    return false;
  }
  return Boolean(changes.tools || changes.resources || changes.prompts);
}

export function mergeMcpChanges(
  prev: McpChanges | null | undefined,
  next: McpChanges | null | undefined,
): McpChanges | null {
  if (!hasAnyMcpChange(prev) && !hasAnyMcpChange(next)) {
    return null;
  }
  return {
    tools: Boolean(prev?.tools || next?.tools),
    resources: Boolean(prev?.resources || next?.resources),
    prompts: Boolean(prev?.prompts || next?.prompts),
  };
}

export function describePinSnapshot(snapshot: JsonValue | null | undefined): string {
  if (!isPlainObject(snapshot)) {
    return "（无快照）";
  }
  const desc = typeof snapshot.description === "string" ? snapshot.description.trim() : "";
  const schema = isPlainObject(snapshot.input_schema) ? snapshot.input_schema : null;
  const props = schema && isPlainObject(schema.properties) ? Object.keys(schema.properties) : [];
  const parts: string[] = [];
  if (desc) {
    parts.push(desc.length > 140 ? `${desc.slice(0, 140)}…` : desc);
  }
  if (props.length > 0) {
    parts.push(`参数: ${props.join(", ")}`);
  }
  return parts.length > 0 ? parts.join(" | ") : "（空描述/无参数）";
}

export function formatMcpChangeLabels(changes: McpChanges): string[] {
  const labels: string[] = [];
  if (changes.tools) labels.push("工具清单");
  if (changes.resources) labels.push("资源列表");
  if (changes.prompts) labels.push("提示词");
  return labels;
}

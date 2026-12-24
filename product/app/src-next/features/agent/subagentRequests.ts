export interface SubagentSpawnRequest {
  readonly prompt: string;
  readonly role?: string;
  readonly model?: string;
  readonly workspace?: string;
  readonly scope: readonly string[];
  readonly writable?: boolean;
  readonly isolation?: string;
  readonly raw: Record<string, unknown>;
}

export interface SubagentSpawnResult {
  readonly ok: boolean;
  readonly content: string;
  readonly raw?: unknown;
}

type Params = Record<string, unknown>;

function text(raw: Params, ...keys: string[]): string | undefined {
  for (const key of keys) {
    const value = raw[key];
    if (typeof value === "string" && value.trim()) return value.trim();
  }
}

function textList(raw: Params, ...keys: string[]): string[] {
  const out: string[] = [];
  for (const key of keys) {
    const value = raw[key];
    const items = Array.isArray(value) ? value : value == null ? [] : [value];
    for (const item of items) {
      if (typeof item !== "string") continue;
      const trimmed = item.trim();
      if (trimmed && !out.includes(trimmed)) out.push(trimmed);
    }
  }
  return out;
}

function optionalBoolean(raw: Params, ...keys: string[]): boolean | undefined {
  for (const key of keys) {
    const value = raw[key];
    if (typeof value === "boolean") return value;
  }
  return undefined;
}

// tools_01431.json 的 run_subagent 既可单发，也可一次传 1–4 项任务。
// 一次性校验整组，避免前半已经启动、后半才发现参数无效。
export function parseSubagentRequests(raw: Params): SubagentSpawnRequest[] | string {
  if (raw.to || raw.fork) return "暂不支持续用旧代理或复制对话上下文，请传入独立任务。";
  const items = raw.tasks === undefined ? [raw] : raw.tasks;
  if (!Array.isArray(items) || !items.length || items.length > 4) return "tasks 需要 1–4 个任务。";
  const result: SubagentSpawnRequest[] = [];
  for (const item of items) {
    const data = typeof item === "string" ? { task: item } : item;
    if (!data || typeof data !== "object" || Array.isArray(data)) return "无效的子代理任务。";
    const prompt = text(data, "prompt", "task", "instruction");
    if (!prompt) return "missing required argument: prompt";
    const taskHasScope =
      Object.prototype.hasOwnProperty.call(data, "scope") ||
      Object.prototype.hasOwnProperty.call(data, "scopes");
    const rawScope = taskHasScope
      ? textList(data, "scope", "scopes")
      : textList(raw, "scope", "scopes");
    const writable =
      optionalBoolean(data, "writable", "write") ??
      optionalBoolean(raw, "writable", "write");
    const isolation = text(data, "isolation") ?? text(raw, "isolation");
    result.push({
      prompt,
      role: text(data, "role") ?? text(raw, "role"),
      model: text(data, "model") ?? text(raw, "model"),
      workspace: text(data, "workspace") ?? text(raw, "workspace"),
      scope: rawScope,
      ...(writable !== undefined ? { writable } : {}),
      ...(isolation ? { isolation } : {}),
      raw,
    });
  }
  return result;
}

export function mergeSubagentReports(reports: SubagentSpawnResult[]): SubagentSpawnResult {
  if (reports.length === 1) return reports[0]!;
  return {
    ok: reports.length > 0 && reports.every((r) => r.ok),
    content: reports.map((r, i) => `[${i + 1} · ${r.ok ? "完成" : "失败"}] ${r.content}`).join("\n"),
    raw: reports.map((r) => r.raw),
  };
}

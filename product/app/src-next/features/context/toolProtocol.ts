/**
 * Wave3 上下文工具协议映射：模型可见工具名 ↔ 宿主内部调用类型。
 *
 * 现行协议（对齐 `_mapToolCall` / `tools_01431.json` / `tools.json`）：
 * - `memory` / `remember` → `memory` { content, scope, path }
 * - `skill` / `read_skill` → `skill` { name, args?, why? }
 * - `saveskill` / `save_skill` → `saveskill` { slug, name, description, body, allowedTools, why? }
 * - `advisor` → `advisor` {}
 *
 * 只映射这四类上下文工具；其他工具原名原参返回，通用分发仍由 features/agent 负责。
 * 为什么不在通用分发里做全量映射：工具目录与审批策略归能力目录/通用分发，本模块只接
 * 通 Wave3 的记忆、技能读存与顾问主链，避免把两套协议表悄悄分叉。
 */

export type ContextToolType = "memory" | "skill" | "saveskill" | "advisor";

export const CONTEXT_TOOL_TYPES: ReadonlySet<string> = new Set<ContextToolType>([
  "memory",
  "skill",
  "saveskill",
  "advisor",
]);

export interface CanonicalToolCall {
  readonly name: string;
  readonly args: Record<string, unknown>;
  /** 独立于模型参数，不能由模型伪造，也不回放到 function.arguments。 */
  readonly argumentError?: string;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return Boolean(value) && typeof value === "object" && !Array.isArray(value);
}

export function isContextToolType(type: unknown): type is ContextToolType {
  return CONTEXT_TOOL_TYPES.has(canonicalContextToolType(type));
}

/**
 * 仅把四类上下文工具名归一为内部类型；其余返回原字符串（保留大小写）。
 */
export function canonicalContextToolType(rawName: unknown): string {
  const raw = String(rawName ?? "").trim();
  const lower = raw.toLowerCase();
  if (lower === "remember" || lower === "memory") return "memory";
  if (lower === "read_skill" || lower === "skill") return "skill";
  if (lower === "save_skill" || lower === "saveskill") return "saveskill";
  if (lower === "advisor") return "advisor";
  return raw;
}

/**
 * 技能目录名归一：与旧 `_mapToolCall` 一致，只收字母/数字/下划线/点/连字符。
 * 名字里出现中文或斜杠时 slug 为空，由执行器明确报参数错误，而不是拼出越界路径。
 */
export function slugifySkillName(name: unknown): string {
  return String(name ?? "")
    .trim()
    .toLowerCase()
    .replace(/[^\w.-]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 60);
}

export function normalizeAllowedTools(raw: unknown): string[] {
  const list = Array.isArray(raw)
    ? raw.map((item) => String(item ?? "").trim())
    : String(raw ?? "")
        .split(/[,\s]+/)
        .map((item) => item.trim());
  return Array.from(new Set(list.filter(Boolean))).slice(0, 32);
}

function cleanWhy(raw: unknown): string {
  return String(raw ?? "")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, 200);
}

const SKILL_NAME_KEYS = ["name", "skill", "id"];
const SKILL_REASON_KEYS = ["why", "reason", "purpose"];
const SKILL_FIELDS = new Set([...SKILL_NAME_KEYS, ...SKILL_REASON_KEYS, "args"]);
export const MAX_SKILL_CHARS = 24_000;

// 输入层只接受目录参数及历史别名。宿主二次规范化时另有 type 和编排器补的 paths: undefined；
// 这些不能成为模型白名单，尤其不能把参数里的 id 当外层 tool_call_id。
export function canonicalSkillRead(raw: object, source: "model" | "host"): CanonicalToolCall {
  const fields = raw as Record<string, unknown>;
  const hasArgs = Object.hasOwn(fields, "args");
  const invalid = (argumentError: string): CanonicalToolCall => ({
    name: "skill",
    // 保留显式性供同批 Plan 判定；不把超长或非法载荷再发往下一轮。
    args: hasArgs ? { args: null } : {},
    argumentError,
  });
  for (const key of Object.keys(fields)) {
    if (source === "host" && (key === "type" || (key === "paths" && fields.paths === undefined))) continue;
    if (!SKILL_FIELDS.has(key)) return invalid("read_skill 含不支持的字段。未读取技能。");
    if (typeof fields[key] !== "string") return invalid("read_skill 各参数必须为字符串。未读取技能。");
  }
  const aliases = (keys: string[]) => new Set(keys.filter(k => Object.hasOwn(fields, k))
    .map(k => (fields[k] as string).trim()));
  const names = aliases(SKILL_NAME_KEYS);
  const reasons = aliases(SKILL_REASON_KEYS);
  const [name] = names;
  if (names.size !== 1 || !name || reasons.size > 1) {
    return invalid("read_skill 需要非空 name，且同一参数的别名不能冲突。未读取技能。");
  }
  if (hasArgs && (fields.args as string).length > MAX_SKILL_CHARS) {
    return invalid(`read_skill 的 args 超过 ${MAX_SKILL_CHARS} 字符上限。未读取技能。`);
  }
  const why = cleanWhy([...reasons][0]);
  return { name: "skill", args: { name, ...(hasArgs ? { args: fields.args } : {}), ...(why ? { why } : {}) } };
}

// 宿主调用已展开，不能当作模型参数重新校验 type。技能只透传校验过的字段，
// 防止原别名与截短后的 why 冲突，也不把非法字段作为路径或控制信息送往宿主。
export function normalizeContextCall(call: { type: string }) {
  if (canonicalContextToolType(call.type) === "skill") {
    const parsed = canonicalSkillRead(call, "host");
    return { ...parsed.args, type: "skill" };
  }
  const canonical = canonicalizeModelToolCall(call.type, call);
  return { ...call, ...canonical.args, type: canonical.name };
}

/**
 * 把模型发出的原始工具名与参数转成内部规范化调用；非上下文工具原样返回。
 * 注意 save_skill 不写入 `path`：技能库在 `~/.openlumind/skills`，通用路径门禁对
 * `~` 写目标 fail-closed；路径由 Rust `skills_dir`/`skills_write_file` 自己解析并回填。
 */
export function canonicalizeModelToolCall(
  rawName: unknown,
  rawArgs: unknown,
): CanonicalToolCall {
  const originalName = String(rawName ?? "").trim();
  const type = canonicalContextToolType(originalName);
  const args = isRecord(rawArgs) ? rawArgs : {};

  if (type === "memory") {
    const scope =
      String(args.scope ?? "").trim().toLowerCase() === "global" ? "global" : "project";
    const content =
      typeof args.content === "string"
        ? args.content
        : typeof args.text === "string"
          ? args.text
          : "";
    return {
      name: "memory",
      args: {
        content,
        scope,
        path: scope === "global" ? "全局记忆" : "项目记忆",
      },
    };
  }

  if (type === "skill") return canonicalSkillRead(args, "model");

  if (type === "saveskill") {
    const name = String(args.name ?? "").trim();
    const description = String(args.description ?? "")
      .trim()
      .replace(/\s+/g, " ");
    const body = typeof args.body === "string" ? args.body : "";
    const allowedTools = normalizeAllowedTools(args.allowed_tools ?? args.allowedTools);
    const why = cleanWhy(args.why);
    const providedSlug =
      typeof args.slug === "string" && args.slug.trim() ? args.slug.trim() : "";
    return {
      name: "saveskill",
      args: {
        slug: providedSlug || slugifySkillName(name),
        name,
        description,
        body,
        ...(allowedTools.length ? { allowedTools, allowed_tools: allowedTools } : {}),
        ...(why ? { why } : {}),
      },
    };
  }

  if (type === "advisor") {
    return { name: "advisor", args: {} };
  }

  return { name: originalName, args };
}

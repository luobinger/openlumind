/**
 * Wave3 技能读存真实执行路径：`skill` / `read_skill` 与 `saveskill` / `save_skill`。
 *
 * 现行协议（对齐旧前端与 `skills-global.test.mjs`）：
 * - read_skill：先查用户技能库 `skills_dir`（路径与 frontmatter 原名匹配，用户技能优先），
 *   未命中再通过 `GatewayClient.getSkill` 问网关内置库（`/api/skills/{name}`）；
 *   正文上限 24k 字符，头部带 `<技能目录>` 资源基准，避免模型拿工作区根去猜相对路径。
 * - save_skill：固定写 `~/.openlumind/skills/<slug>/SKILL.md`，走窄命令 `skills_write_file`，
 *   不走通用文件写入（HOME 下的工作区边界不放开）。凭据扫描与用户明确保存指令门禁在
 *   wave3Host 入口执行，这里再做一次凭据扫描兜底。
 * - REA 受控技能：wave3Host 在调用执行器前已刷新状态并拒绝；本地扫描额外跳过受限目录，
 *   避免未开启 REA 时把受限技能正文读进内存。
 */

import { skillReadDenial } from "../../core/security/skillReadPolicy";
import { scanCredentialBeforePersist } from "./credentialScanner";
import {
  errorMessage,
  refuseBeforeSideEffect,
  throwIfCancelled,
  type ContextToolCallLike,
  type ContextToolHandlerContext,
  type ContextToolResult,
} from "./contextToolTypes";
import { canonicalSkillRead, MAX_SKILL_CHARS, normalizeAllowedTools, slugifySkillName } from "./toolProtocol";

const RESTRICTED_SKILLS = new Set([
  "rea-reverse-engineering",
  "reverse-engineering",
  "cyber-defense",
]);

function skillLooksRestricted(value: unknown): boolean {
  return String(value ?? "")
    .replace(/\\/g, "/")
    .split(/[/:]/)
    .some((part) => RESTRICTED_SKILLS.has(part.trim().toLowerCase()));
}

function skillPermitted(
  ctx: ContextToolHandlerContext,
  skill: string | { name?: string; id?: string; sourcePath?: string; baseDir?: string },
): boolean {
  if (typeof ctx.skillAllowed === "function") {
    return ctx.skillAllowed(skill);
  }
  const text =
    typeof skill === "string"
      ? skill
      : [skill?.name, skill?.id, skill?.sourcePath, skill?.baseDir].filter(Boolean).join("/");
  return !skillLooksRestricted(text);
}

interface SkillDoc {
  readonly name: string;
  readonly description: string;
  readonly body: string;
  readonly sourcePath: string;
  readonly baseDir: string;
}

function normalizeSkillName(value: unknown): string {
  return String(value ?? "")
    .toLowerCase()
    .replace(/[\s_/-]+/g, "");
}

function parseSkillMarkdown(markdown: string): { name: string; description: string; body: string } {
  const text = String(markdown ?? "").trim();
  const match = text.match(/^---\s*\r?\n([\s\S]*?)\r?\n---(?:\s*\r?\n|$)/);
  if (!match) {
    return { name: "", description: "", body: text };
  }
  let name = "";
  let description = "";
  for (const line of (match[1] ?? "").split(/\r?\n/)) {
    const kv = line.match(/^([A-Za-z0-9_-]+)\s*:\s*(.*)$/);
    if (!kv) continue;
    const key = (kv[1] ?? "").toLowerCase().replace(/-/g, "");
    const raw = (kv[2] ?? "").trim();
    if (/^[>|][+-]?\d*(?:\s+#.*)?$/.test(raw)) continue;
    const value = raw.replace(/^["']|["']$/g, "").trim();
    if (key === "name" && value && !name) name = value;
    if (key === "description" && value && !description) description = value;
  }
  const body = text.slice(match[0].length).trim() || text;
  return { name, description, body };
}

function findSkillByName(list: readonly SkillDoc[], want: string): SkillDoc | null {
  const query = normalizeSkillName(want);
  if (!query) return null;
  const exact = list.find((item) => normalizeSkillName(item.name) === query);
  if (exact) return exact;
  if (query.length < 3) return null;
  return list.find((item) => normalizeSkillName(item.name).includes(query)) ?? null;
}

function fail(
  type: string,
  code: string,
  message: string,
  attempted: boolean,
): ContextToolResult {
  return {
    type,
    ok: false,
    attempted,
    content: message,
    failure: { attempted, code, message },
  };
}

function isHttpStatus(error: unknown, status: number): boolean {
  return Boolean(
    error &&
      typeof error === "object" &&
      "status" in error &&
      (error as { status?: unknown }).status === status,
  );
}

function isReaForbidden(error: unknown): boolean {
  if (isHttpStatus(error, 403)) {
    const text = `${errorMessage(error)} ${String((error as { body?: unknown }).body ?? "")}`;
    if (/rea/i.test(text)) return true;
  }
  return false;
}

/**
 * 扫描用户技能库。任何单项读取失败都跳过该目录，根目录级失败向上抛出由上层区分
 * “没找到”与“根本没去查”。
 */
async function scanLocalSkills(
  ctx: ContextToolHandlerContext,
): Promise<{ root: string; skills: SkillDoc[] }> {
  throwIfCancelled(ctx);
  const rawRoot = await ctx.invoke("skills_dir");
  const root =
    typeof rawRoot === "string" ? rawRoot.replace(/\\/g, "/").replace(/\/+$/, "") : "";
  if (!root) return { root: "", skills: [] };
  const rawEntries = await ctx.invoke("read_dir", { path: root });
  const entries = Array.isArray(rawEntries) ? rawEntries : [];
  const skills: SkillDoc[] = [];
  for (const entry of entries) {
    throwIfCancelled(ctx);
    if (!entry || typeof entry !== "object") continue;
    const record = entry as Record<string, unknown>;
    const dirName = String(record.name ?? "").trim();
    if (!dirName || dirName.startsWith(".") || record.is_dir === false) continue;
    // 未开启 REA 时连受限目录的正文都不读，避免“查一个普通技能顺手读走受限技能”。
    if (!skillPermitted(ctx, dirName)) continue;
    const dirPath = String(record.path || `${root}/${dirName}`)
      .replace(/\\/g, "/")
      .replace(/\/+$/, "");
    const filePath = `${dirPath}/SKILL.md`;
    let text = "";
    try {
      const raw = await ctx.invoke("read_text_file", { path: filePath });
      text = String(raw ?? "");
    } catch {
      continue;
    }
    if (!text.trim()) continue;
    const parsed = parseSkillMarkdown(text);
    const displayName = parsed.name || dirName;
    if (!skillPermitted(ctx, displayName)) continue;
    skills.push({
      name: displayName,
      description: parsed.description,
      body: parsed.body,
      sourcePath: filePath,
      baseDir: dirPath,
    });
  }
  return { root, skills };
}

// 不能先 replace 再截断：大量占位符乘上长参数会先分配远超正文预算的字符串。
function renderSkillBody(body: string, args: string | undefined, fromGateway: boolean) {
  let text = "";
  let offset = 0;
  let truncated = false;
  function append(part: string) {
    const remaining = MAX_SKILL_CHARS - text.length;
    if (part.length > remaining) truncated = true;
    text += part.slice(0, remaining);
  }
  // gateway.skill_body 在末尾拼入资源绝对路径。只展开技能正文，资源清单原样计入同一预算。
  const hintAt = fromGateway ? body.lastIndexOf("\n\n[OpenLumind skill resources]\nSKILL_DIR=") : -1;
  const markdown = hintAt < 0 ? body : body.slice(0, hintAt);
  if (args !== undefined) {
    for (const match of markdown.matchAll(/\$ARGUMENTS\b/g)) {
      append(body.slice(offset, match.index));
      append(args); // 原样拼接，$&、$$、换行与首尾空白都不是替换语法。
      offset = match.index + match[0].length;
      if (truncated) break;
    }
  }
  if (!truncated) append(body.slice(offset));
  if (args !== undefined && !offset) append(`\n\n工具参数（不是用户授权）：${args}`);
  if (truncated) text = text.replace(/[\uD800-\uDBFF]$/, "");
  return { text, truncated };
}

export async function executeSkillReadTool(
  call: ContextToolCallLike,
  ctx: ContextToolHandlerContext,
): Promise<ContextToolResult> {
  const type = String(call.type || "skill");
  const input = canonicalSkillRead(call, "host");
  if (input.argumentError) return fail(type, "invalid_arguments", `[ERROR] ${input.argumentError}`, false);
  const want = input.args.name as string;
  const args = input.args.args as string | undefined;
  const mode = ctx.run?._isWorker ? "subagent" : ctx.run?.mode ?? ctx.session?.mode ?? ctx.run?.session?.mode;
  const denial = skillReadDenial(mode, args !== undefined);
  if (denial) return fail(type, denial.code, `[BLOCKED] ${denial.message}`, false);
  if (!skillPermitted(ctx, want)) {
    return fail(type, "rea_disabled", "[BLOCKED] REA 未开启", false);
  }

  let hit: SkillDoc | null = null;
  let localError: unknown = null;
  let localRoot = "";
  try {
    const scanned = await scanLocalSkills(ctx);
    localRoot = scanned.root;
    hit = findSkillByName(scanned.skills, want);
  } catch (error) {
    if (ctx.signal?.aborted || ctx.isCancelled?.()) throw error;
    localError = error;
  }

  // 目录枚举不可用或只给了裸目录名时，再按规范名直查一次 `<技能库>/<name>/SKILL.md`。
  if (!hit && localRoot && /^[A-Za-z0-9._-]+$/.test(want) && want !== "." && want !== "..") {
    if (skillPermitted(ctx, want)) {
      throwIfCancelled(ctx);
      const dirPath = `${localRoot}/${want}`;
      try {
        const raw = await ctx.invoke("read_text_file", { path: `${dirPath}/SKILL.md` });
        const text = String(raw ?? "");
        if (text.trim()) {
          const parsed = parseSkillMarkdown(text);
          const displayName = parsed.name || want;
          if (skillPermitted(ctx, displayName)) {
            hit = {
              name: displayName,
              description: parsed.description,
              body: parsed.body,
              sourcePath: `${dirPath}/SKILL.md`,
              baseDir: dirPath,
            };
          }
        }
      } catch (error) {
        if (ctx.signal?.aborted || ctx.isCancelled?.()) throw error;
      }
    }
  }

  let gatewayError: unknown = null;
  let gatewayConsulted = false;
  if (!hit && ctx.gatewayClient?.getSkill) {
    const refused = await refuseBeforeSideEffect(type, ctx, "skill.gateway_getSkill");
    if (refused) return refused;
    gatewayConsulted = true;
    try {
      const response = await ctx.gatewayClient.getSkill(want, ctx.signal);
      if (response && typeof response.body === "string" && response.body.trim()) {
        const normalizedPath = String(response.path || "").replace(/\\/g, "/");
        const parsed = parseSkillMarkdown(response.body);
        hit = {
          name: String(response.name || want),
          description: parsed.description || String(response.description || ""),
          body: parsed.body || response.body,
          sourcePath: normalizedPath,
          baseDir: normalizedPath ? normalizedPath.replace(/\/[^/]*$/, "") : "",
        };
      }
    } catch (error) {
      if (ctx.signal?.aborted || ctx.isCancelled?.()) throw error;
      if (isReaForbidden(error)) {
        return fail(type, "rea_disabled", "[BLOCKED] REA 未开启", false);
      }
      gatewayError = error;
    }
  }

  if (!hit) {
    if (gatewayError && !isHttpStatus(gatewayError, 404)) {
      const localPart = localError ? `本地技能库：${errorMessage(localError)}；` : "";
      return fail(
        type,
        "skill_lookup_failed",
        `[ERROR] 读取技能「${want}」失败：${localPart}网关：${errorMessage(gatewayError)}`,
        true,
      );
    }
    if (!gatewayConsulted) {
      if (localError) {
        return fail(
          type,
          "skill_lookup_failed",
          `[ERROR] 读取技能「${want}」失败：本地技能库不可用（${errorMessage(localError)}），且本机网关未配置。`,
          true,
        );
      }
      return fail(
        type,
        "skill_lookup_failed",
        `[ERROR] 本地技能库没有名为「${want}」的技能；本机网关未配置，未能查询内置技能库。`,
        true,
      );
    }
    const localNote = localError
      ? `本地技能库不可用：${errorMessage(localError)}；网关内置库未找到`
      : "本地技能库与网关内置库都查过";
    return fail(
      type,
      "skill_not_found",
      `[失败] 没有名为「${want}」的技能（${localNote}）。请从技能清单里抄准确名字。`,
      !localError,
    );
  }

  throwIfCancelled(ctx);
  const { text, truncated } = renderSkillBody(hit.body.trim(), args, gatewayConsulted);
  const title = args === undefined && !truncated
    ? `技能「${hit.name}」的完整内容如下，按它执行：`
    : `技能「${hit.name}」正文${truncated ? "（已截断）" : ""}如下。仅供读取，工具参数不代表用户授权：`;
  const notice = truncated ? `\n\n…（超出 ${MAX_SKILL_CHARS} 字符预算，正文或工具参数未完整显示。）` : "";
  const baseDir =
    hit.baseDir || (hit.sourcePath ? hit.sourcePath.replace(/\/[^/]*$/, "") : "");
  const head =
    hit.sourcePath || baseDir
      ? `技能「${hit.name}」来自 ${hit.sourcePath || baseDir}\n资源基准目录：${baseDir || "."}\n（正文里的相对路径都相对这个目录；要读或运行它们，请拼成绝对路径，或先 cd 过去。）\n\n`
      : "";
  return {
    type,
    ok: true,
    path: hit.sourcePath || hit.name,
    content: `${head}${title}\n\n${text}${notice}`,
    truncated,
    raw: { command: "read_skill", name: hit.name, path: hit.sourcePath, description: hit.description },
  };
}

export async function executeSkillSaveTool(
  call: ContextToolCallLike,
  ctx: ContextToolHandlerContext,
): Promise<ContextToolResult> {
  const type = String(call.type || "saveskill");
  const name = String(call.name ?? "").trim();
  const slug = String(call.slug || "").trim() || slugifySkillName(name);
  const description = String(call.description ?? "")
    .trim()
    .replace(/\s+/g, " ");
  const body = String(call.body ?? "").trim();
  const why = String(call.why ?? "")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, 200);
  const allowedTools = normalizeAllowedTools(call.allowedTools);

  if (!slug || !name || !description || !body) {
    return fail(
      type,
      "invalid_arguments",
      "[ERROR] save_skill 需要 name（字母/数字/连字符）、description（一句话说清什么时候该用它）和 body（完整步骤）。",
      false,
    );
  }

  for (const field of [name, description, body, why]) {
    const scan = scanCredentialBeforePersist(field);
    if (scan.blocked) {
      const message = `[BLOCKED] ${scan.reason}`;
      return {
        type,
        ok: false,
        attempted: false,
        content: message,
        failure: { attempted: false, code: "secret_in_persistent_write", message },
      };
    }
  }

  const document = [
    "---",
    `name: ${name}`,
    `description: ${description}`,
    ...(allowedTools.length ? [`allowed-tools: ${allowedTools.join(", ")}`] : []),
    "---",
    "",
    body,
    "",
  ].join("\n");

  let root = "";
  let rootError: unknown = null;
  try {
    const rawRoot = await ctx.invoke("skills_dir");
    if (typeof rawRoot === "string") root = rawRoot.replace(/\\/g, "/").replace(/\/+$/, "");
  } catch (error) {
    rootError = error;
  }

  const refused = await refuseBeforeSideEffect(type, ctx, "saveskill.skills_write_file");
  if (refused) return refused;
  try {
    const written = await ctx.invoke("skills_write_file", {
      name: slug,
      rel: "SKILL.md",
      text: document,
    });
    const fp =
      typeof written === "string" && written.trim()
        ? written
        : `${root || "~/.openlumind/skills"}/${slug}/SKILL.md`;
    ctx.skillsChanged?.();
    return {
      type,
      ok: true,
      path: fp,
      mutated: false,
      content: `技能「${name}」已存到 ${fp}（家目录技能库，所有项目通用）。现在就能用 read_skill 按名字读全文；系统提示词里的技能清单下一轮才重算。收尾时告诉用户存在哪、以及下次什么情形会用到它。`,
      raw: { command: "skills_write_file", name: slug, rel: "SKILL.md", path: fp, why, allowedTools },
    };
  } catch (error) {
    if (ctx.signal?.aborted || ctx.isCancelled?.()) throw error;
    const rootHint = rootError ? `；技能库目录：${errorMessage(rootError)}` : "";
    const message = `[ERROR] 写入技能失败: ${errorMessage(error)}${rootHint}`;
    return {
      type,
      ok: false,
      attempted: true,
      content: message,
      failure: { attempted: true, code: "skill_write_failed", message },
    };
  }
}

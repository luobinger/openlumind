/**
 * 从聊天提示词或已确认方案正文中保守提取显式约定的验证目录与检查命令（N04）。
 *
 * 原则：
 * - 只提取带有明确执行意图（运行/执行/重跑/复测/验证、run/execute/verify）且通过 `classifyCheckCommand` 识别的命令；
 * - 过滤否定句（不要运行、别跑、无需执行、do not run、skip 等）；
 * - 支持项目根默认目录 `"."`、显式 `cd <dir> && <cmd>` 以及中英文目录说明（`在 sub 目录运行 ...`、`in packages/app run ...`）；
 * - 拒绝包含 `..` 的越界相对目录。
 */

import { classifyCheckCommand, splitCd } from "./evidenceLedger";

export interface RequiredCheckSpec {
  readonly dir: string;
  readonly command: string;
}

const CLAUSE_SPLIT_RE = /[\n。！？；;]+/;
const NEGATION_RE =
  /(?:不要|不得|别|不用|无需|不必|禁止|勿|暂不|先不|先别|跳过|\bdo\s+not\b|\bdon't\b|\bnever\b|\bwithout\b|\bavoid\b|\bskip\b)/i;

const ACTION_TRIGGER_RE =
  /(?:(?:必须|需要|请|务必|再|重新|并|且|先|后|最后|然后)\s*)*(?:运行|执行|重跑|复测|验证|跑)(?:一下|一次|一遍|测试|检查|命令)?\s*[:：]?\s*|(?:\b(?:must|need\s+to|needs\s+to|please|should|then|re-?run|finally)\b\s+)*\b(?:run|execute|verify)\b(?:\s+(?:the\s+)?(?:tests?|checks?|command))?\s*[:：]?\s*/gi;

const ZH_ROOT_DIR_RE = /(?:在|于)\s*(?:项目)?根(?:目录)?(?:下|中|里)?/;
const ZH_EXPLICIT_DIR_RE =
  /(?:在|于)\s*(?:[`"'「『]([./A-Za-z0-9_-]+(?:\/[A-Za-z0-9_.-]+)*)[`"'」』]\s*(?:(?:子)?目录(?:下|中|里)?|下|中|里)|([./A-Za-z0-9_-]+\/[A-Za-z0-9_./-]*)\s*(?:(?:子)?目录(?:下|中|里)?|下|中|里)|([./A-Za-z0-9_-]+)\s*(?:子)?目录(?:下|中|里)?)/g;
const EN_ROOT_DIR_RE = /\b(?:in|under)\s+(?:the\s+)?(?:project|repo|workspace)\s+root\b/i;
const EN_EXPLICIT_DIR_RE =
  /\b(?:in|under)\s+(?:the\s+)?(?:(?:dir|directory|folder|package|subdir)\s+)?[`"']?(\.?\/?[A-Za-z0-9_-]+(?:\/[A-Za-z0-9_.-]+)*)[`"']?(?:\s+(?:dir|directory|folder))?/gi;
const EN_SKIP_DIRS = new Set([
  "the", "a", "an", "this", "that", "it", "root", "ci", "order", "parallel", "turn",
  "plan", "agent", "ask", "mode", "terminal", "shell", "bash", "chat", "background",
]);

function normalizeDirToken(raw: string | null | undefined): string | null {
  const cleaned = String(raw ?? "")
    .trim()
    .replace(/^[`"']+|[`"']+$/g, "")
    .replace(/\\/g, "/")
    .replace(/^\.\//, "")
    .replace(/\/+$/, "");
  if (!cleaned || cleaned === ".") {
    return ".";
  }
  const parts = cleaned.split("/");
  if (parts.some((part) => part === "..")) {
    return null;
  }
  return cleaned;
}

function extractDirHint(prefix: string): string | null {
  const text = prefix.trim();
  if (!text) return ".";
  let lastZh: { index: number; dir: string | null } | null = null;
  ZH_EXPLICIT_DIR_RE.lastIndex = 0;
  let match: RegExpExecArray | null;
  while ((match = ZH_EXPLICIT_DIR_RE.exec(text)) !== null) {
    lastZh = { index: match.index, dir: normalizeDirToken(match[1] ?? match[2] ?? match[3]) };
  }
  if (lastZh) {
    const rootAfter = text.slice(lastZh.index).match(ZH_ROOT_DIR_RE);
    if (!rootAfter) return lastZh.dir;
  }
  if (ZH_ROOT_DIR_RE.test(text) || EN_ROOT_DIR_RE.test(text)) {
    return ".";
  }
  let lastEn: string | null | undefined;
  EN_EXPLICIT_DIR_RE.lastIndex = 0;
  while ((match = EN_EXPLICIT_DIR_RE.exec(text)) !== null) {
    const candidate = (match[1] ?? "").trim();
    if (!candidate || EN_SKIP_DIRS.has(candidate.toLowerCase())) continue;
    lastEn = normalizeDirToken(candidate);
  }
  return lastEn === undefined ? "." : lastEn;
}

function trimCommandSlice(raw: string): string {
  let text = String(raw ?? "").trim();
  if (text.startsWith("`")) {
    const closeIdx = text.indexOf("`", 1);
    if (closeIdx > 1) {
      return text.slice(1, closeIdx).trim();
    }
    text = text.slice(1).trim();
  }
  // 截断到中文分隔标点或常见“命令后的中文动作衔接词”
  const cut = text.search(/[，；！？、]|(?:\s+(?:以|来|并|然后|确保|确认|验证|汇报|再|即可|后)\b)/);
  if (cut >= 0) {
    text = text.slice(0, cut);
  }
  // 常见场景：`运行 node --test sum.test.mjs 确认通过` 或 `运行 npm test，汇报`
  const zhTail = text.search(/[\u3400-\u9fff]/);
  if (zhTail > 0 && !/['"]/.test(text.slice(0, zhTail))) {
    text = text.slice(0, zhTail);
  }
  text = text.trim().replace(/^['"`]+|['"`]+$/g, "").replace(/[,;:.!?]+$/, "").trim();
  return text;
}

function extractTrailingInDir(afterRaw: string): string | null {
  const m = afterRaw.match(
    /`[^`]+`\s+\b(?:in|under)\s+(?:the\s+)?(?:(?:dir|directory|folder|package|subdir)\s+)?[`"']?(\.?\/?[A-Za-z0-9_-]+(?:\/[A-Za-z0-9_.-]+)*)[`"']?/i,
  );
  if (!m?.[1]) return null;
  const candidate = m[1].trim();
  if (EN_SKIP_DIRS.has(candidate.toLowerCase())) return null;
  return normalizeDirToken(candidate);
}

/**
 * 从提示词/方案正文提取约定的 `{ dir, command }` 检查项列表（按首次出现去重）。
 */
export function extractRequiredChecks(prompt: string): RequiredCheckSpec[] {
  const source = String(prompt ?? "").trim();
  if (!source) return [];

  const specs: RequiredCheckSpec[] = [];
  const seen = new Set<string>();
  const add = (rawDir: string | null, rawCommand: string) => {
    const parsed = splitCd(rawCommand);
    const body = parsed.command.trim();
    if (!body || !classifyCheckCommand(body)) return;
    const dir = parsed.dir ? normalizeDirToken(parsed.dir) : normalizeDirToken(rawDir ?? ".");
    if (!dir) return;
    const key = `${dir}\0${body}`;
    if (seen.has(key)) return;
    seen.add(key);
    specs.push({ dir, command: body });
  };

  for (const clause of source.split(CLAUSE_SPLIT_RE)) {
    const trimmedClause = clause.trim();
    if (!trimmedClause) continue;
    ACTION_TRIGGER_RE.lastIndex = 0;
    let match: RegExpExecArray | null;
    while ((match = ACTION_TRIGGER_RE.exec(trimmedClause)) !== null) {
      const triggerStart = match.index;
      const before = trimmedClause.slice(0, triggerStart);
      const localBefore = before.split(/[，,]/).at(-1) ?? before;
      if (NEGATION_RE.test(localBefore.slice(-24))) {
        continue;
      }
      const after = trimmedClause.slice(triggerStart + match[0].length);
      const command = trimCommandSlice(after);
      if (!command) continue;
      // 优先使用命令自带 cd；其次是 `run `cmd` in <dir>`；再其次是动作前同分句里的目录提示。
      const dirHint = extractTrailingInDir(after) ?? extractDirHint(before);
      if (!dirHint) continue;
      add(dirHint, command);
    }
  }

  return specs;
}

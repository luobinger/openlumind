/**
 * 编辑器内的确定性文本改写与模型协作辅助（纯 TS，无 Monaco/React 依赖）。
 *
 * 这些改写会直接改用户已经写下的源码，所以每条规则都保留旧版的保守边界：
 * - 拼写修正只看“用户刚改过的行”，不扫全文；
 * - 中文标识符翻译只收代码区 token，不碰字符串、注释、UI 文案；
 * - 灰字补全只生成建议，不自动写入模型。
 */

export interface EditorTextEdit {
  readonly lineNumber: number;
  readonly startColumn: number;
  readonly endColumn: number;
  readonly text: string;
}

export type EditorCommentStyle = "c-like" | "hash" | "dash" | "none";

const HASH_COMMENT_LANGS = new Set([
  "python", "shell", "bash", "zsh", "sh", "ruby", "yaml", "toml", "perl", "r", "powershell",
]);
const DASH_COMMENT_LANGS = new Set(["sql", "lua", "haskell", "elm"]);
const NO_COMMENT_LANGS = new Set(["markdown", "plaintext", "json", "jsonc"]);

export function commentStyleForLanguage(languageId: string): EditorCommentStyle {
  const lang = String(languageId ?? "").trim().toLowerCase();
  if (NO_COMMENT_LANGS.has(lang)) return "none";
  if (HASH_COMMENT_LANGS.has(lang)) return "hash";
  if (DASH_COMMENT_LANGS.has(lang)) return "dash";
  return "c-like";
}

// 从旧版 `_LANG_KEYWORDS` 迁移；只用于“和关键字差一个字母”的候选，不承担语法分析。
const KEYWORDS = new Set([
  "abstract", "and", "arguments", "as", "assert", "async", "await",
  "boolean", "break", "byte", "case", "catch", "char", "class", "const", "constructor",
  "continue", "debugger", "declare", "def", "default", "defer",
  "delete", "do", "double", "elif", "else", "enum", "eval", "except", "export",
  "extends", "extern", "false", "final", "finally", "float", "for", "foreach",
  "from", "func", "function", "get", "global", "go", "goto", "if", "implements",
  "import", "in", "include", "instanceof", "int", "interface",
  "internal", "is", "lambda", "let", "long", "match", "module", "mut",
  "namespace", "new", "nil", "none", "not", "null", "number", "object", "of",
  "operator", "or", "out", "override", "package", "pass", "private", "protected",
  "pub", "public", "raise", "range", "readonly", "ref", "require", "return",
  "sealed", "select", "self", "short", "signed", "sizeof", "slice", "static",
  "string", "struct", "super", "switch", "then", "this", "throw", "throws",
  "trait", "true", "try", "type", "typedef", "typeof", "uint", "undefined",
  "union", "unsigned", "use", "using", "val", "var", "virtual", "void",
  "volatile", "while", "with", "yield",
]);

const IMPORT_LINE = /^\s*(import|from|require|use|include|#include|using|require_once|include_once)\b/;
const COMMENT_LINE = /^\s*(#|\/\/|--|\/\*|\*)/;
const IDENTIFIER_WORD = /\b([a-zA-Z_][a-zA-Z]*)\b/g;
const IDENTIFIER_TOKEN = /[\p{L}_$][\p{L}\p{N}_$]*/gu;
const CJK_CHAR = /[\u3400-\u9fff\uf900-\ufaff]/;

function isCamelOrPascal(word: string): boolean {
  return /[a-z][A-Z]/.test(word) || /^[A-Z][a-z]+[A-Z]/.test(word);
}

/** 与旧版逐字符扫描一致：只认本行的单/双引号与反引号字符串。 */
export function isInString(line: string, position: number): boolean {
  let inSingle = false;
  let inDouble = false;
  let inBacktick = false;
  for (let index = 0; index < position; index += 1) {
    const char = line[index];
    const previous = index > 0 ? line[index - 1] : "";
    if (previous === "\\") continue;
    if (char === "'" && !inDouble && !inBacktick) inSingle = !inSingle;
    else if (char === "\"" && !inSingle && !inBacktick) inDouble = !inDouble;
    else if (char === "`" && !inSingle && !inDouble) inBacktick = !inBacktick;
  }
  return inSingle || inDouble || inBacktick;
}

function isOneEditApart(left: string, right: string): boolean {
  if (left === right) return false;
  const lengthDelta = left.length - right.length;
  if (lengthDelta > 1 || lengthDelta < -1) return false;
  if (left.length === right.length) {
    let differences = 0;
    for (let index = 0; index < left.length; index += 1) {
      if (left[index] !== right[index] && ++differences > 1) return false;
    }
    return differences === 1;
  }
  const shorter = left.length < right.length ? left : right;
  const longer = left.length < right.length ? right : left;
  let shortIndex = 0;
  let longIndex = 0;
  let skipped = false;
  while (shortIndex < shorter.length && longIndex < longer.length) {
    if (shorter[shortIndex] === longer[longIndex]) {
      shortIndex += 1;
      longIndex += 1;
      continue;
    }
    if (skipped) return false;
    skipped = true;
    longIndex += 1;
  }
  return shortIndex === shorter.length;
}

function fileSymbols(lines: readonly string[], changedLines: ReadonlySet<number>): Set<string> {
  const symbols = new Set<string>();
  for (let index = 0; index < lines.length; index += 1) {
    if (changedLines.has(index + 1)) continue;
    const line = lines[index];
    if (!line || line.length > 2000) continue;
    IDENTIFIER_WORD.lastIndex = 0;
    let match: RegExpExecArray | null;
    while ((match = IDENTIFIER_WORD.exec(line)) !== null) {
      const symbol = match[1];
      if (symbol && symbol.length >= 2) symbols.add(symbol.toLowerCase());
    }
  }
  return symbols;
}

/**
 * 找“只差一个字母的关键字拼写”。与旧版一致：跳过驼峰/下划线缩写/全大写/短词，
 * 并跳过文件其他位置已经作为标识符出现的词，避免把有意的短变量名改掉。
 */
export function findKeywordTypoEdits(
  lines: readonly string[],
  changedLines: Iterable<number>,
  languageId = "",
): EditorTextEdit[] {
  const lang = String(languageId).trim().toLowerCase();
  if (lang === "markdown" || lang === "plaintext") return [];
  const scope = new Set<number>();
  for (const line of changedLines) {
    if (Number.isInteger(line) && line >= 1 && line <= lines.length) scope.add(line);
  }
  if (scope.size === 0) return [];
  const known = fileSymbols(lines, scope);
  const edits: EditorTextEdit[] = [];
  for (const lineNumber of scope) {
    const line = lines[lineNumber - 1] ?? "";
    if (!line || line.length > 2000) continue;
    if (IMPORT_LINE.test(line) || COMMENT_LINE.test(line)) continue;
    IDENTIFIER_WORD.lastIndex = 0;
    let match: RegExpExecArray | null;
    while ((match = IDENTIFIER_WORD.exec(line)) !== null) {
      const word = match[1];
      if (!word || word.length < 3 || word.startsWith("_")) continue;
      if (isCamelOrPascal(word) || word.includes("_") || /^[A-Z]{2,}$/.test(word)) continue;
      if (isInString(line, match.index)) continue;
      const lower = word.toLowerCase();
      if (known.has(lower)) continue;
      let fix: string | null = null;
      for (const keyword of KEYWORDS) {
        if (Math.abs(keyword.length - lower.length) > 1) continue;
        if (isOneEditApart(lower, keyword)) {
          fix = keyword;
          break;
        }
      }
      if (!fix || fix === lower) continue;
      const first = word[0] ?? "";
      const fixFirst = fix[0] ?? "";
      const corrected = first && first === first.toUpperCase()
        ? fixFirst.toUpperCase() + fix.slice(1)
        : fix;
      edits.push({
        lineNumber,
        startColumn: match.index + 1,
        endColumn: match.index + 1 + word.length,
        text: corrected,
      });
    }
  }
  return edits;
}

export interface IdentifierSpan {
  readonly name: string;
  readonly lineNumber: number;
  readonly startColumn: number;
  readonly endColumn: number;
}

interface ScanState {
  blockComment: boolean;
  quote: "'" | "\"" | "`" | null;
  triple: "\"\"\"" | "'''" | null;
}

/**
 * 扫描代码区标识符（1-based 行列）。字符串和注释里的中文绝不进入结果——
 * 旧版会连 UI 文案和注释一起改，这里收窄到真正能安全改名的代码 token。
 */
export function findIdentifiers(text: string, languageId: string): IdentifierSpan[] {
  const style = commentStyleForLanguage(languageId);
  const lang = String(languageId).trim().toLowerCase();
  const out: IdentifierSpan[] = [];
  let state: ScanState = { blockComment: false, quote: null, triple: null };
  let lineNumber = 1;
  let column = 1;
  let index = 0;
  while (index < text.length) {
    const char = text[index];
    const next = text[index + 1] ?? "";
    const nextTwo = text.slice(index + 2, index + 3);
    if (char === "\n") {
      if (state.quote !== "`" && state.triple === null) state.quote = null;
      lineNumber += 1;
      column = 1;
      index += 1;
      continue;
    }
    if (state.blockComment) {
      if (char === "*" && next === "/") {
        state.blockComment = false;
        index += 2;
        column += 2;
        continue;
      }
      index += 1;
      column += 1;
      continue;
    }
    if (state.triple) {
      if (text.startsWith(state.triple, index)) {
        index += 3;
        column += 3;
        state.triple = null;
        continue;
      }
      index += 1;
      column += 1;
      continue;
    }
    if (state.quote) {
      if (char === "\\" && state.quote !== "`") {
        index += 2;
        column += 2;
        continue;
      }
      if (char === state.quote) {
        state.quote = null;
      }
      index += 1;
      column += 1;
      continue;
    }
    if ((char === "\"" || char === "'") && next === char && nextTwo === char) {
      state.triple = (char + char + char) as "\"\"\"" | "'''";
      index += 3;
      column += 3;
      continue;
    }
    if (char === "\"" || char === "'" || char === "`") {
      state.quote = char;
      index += 1;
      column += 1;
      continue;
    }
    if (char === "/" && next === "*") {
      state.blockComment = true;
      index += 2;
      column += 2;
      continue;
    }
    if (style !== "none" && char === "/" && next === "/") {
      const newline = text.indexOf("\n", index);
      if (newline === -1) break;
      column += newline - index;
      index = newline;
      continue;
    }
    if ((style === "hash" && char === "#") || (style === "dash" && char === "-" && next === "-")) {
      const newline = text.indexOf("\n", index);
      if (newline === -1) break;
      column += newline - index;
      index = newline;
      continue;
    }
    const codepoint = text.codePointAt(index) ?? 0;
    const matched = String.fromCodePoint(codepoint).match(/[\p{L}_$]/u);
    if (matched) {
      const startColumn = column;
      let end = index;
      while (end < text.length) {
        const ch = String.fromCodePoint(text.codePointAt(end) ?? 0);
        if (!/[\p{L}\p{N}_$]/u.test(ch)) break;
        end += ch.length;
      }
      const name = text.slice(index, end);
      out.push({
        name,
        lineNumber,
        startColumn,
        endColumn: startColumn + (name.length),
      });
      column += name.length;
      index = end;
      continue;
    }
    index += 1;
    column += 1;
  }
  return out;
}

export function findIdentifiersNamed(
  text: string,
  languageId: string,
  names: ReadonlySet<string>,
): IdentifierSpan[] {
  return findIdentifiers(text, languageId).filter((span) => names.has(span.name));
}

export function collectChineseIdentifiers(text: string, languageId: string): string[] {
  const found = new Set<string>();
  for (const span of findIdentifiers(text, languageId)) {
    if (CJK_CHAR.test(span.name)) found.add(span.name);
  }
  return [...found];
}

/** 把模型给出的中文→英文映射限制在合法、且确实出现在代码区的标识符上。 */
export function sanitizeIdentifierMapping(
  raw: unknown,
  sourceText: string,
  languageId: string,
): Record<string, string> {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return {};
  const present = new Set(collectChineseIdentifiers(sourceText, languageId));
  const out: Record<string, string> = {};
  const usedTargets = new Set<string>();
  for (const [from, to] of Object.entries(raw as Record<string, unknown>)) {
    const target = typeof to === "string" ? to.trim() : "";
    if (!present.has(from)) continue;
    if (!/^[A-Za-z_$][A-Za-z0-9_$]*$/.test(target)) continue;
    if (CJK_CHAR.test(target) || usedTargets.has(target)) continue;
    usedTargets.add(target);
    out[from] = target;
  }
  return out;
}

export function buildRenameEdits(
  text: string,
  languageId: string,
  mapping: Readonly<Record<string, string>>,
): EditorTextEdit[] {
  const names = new Set(Object.keys(mapping));
  if (names.size === 0) return [];
  return findIdentifiersNamed(text, languageId, names).map((span) => ({
    lineNumber: span.lineNumber,
    startColumn: span.startColumn,
    endColumn: span.endColumn,
    text: mapping[span.name] ?? span.name,
  }));
}

export function extractFileStructure(lines: readonly string[], maxLines = 40): string {
  const out: string[] = [];
  for (const line of lines.slice(0, Math.max(0, maxLines))) {
    if (/^\s*(import |from |require\(|#include|using |package |module )/.test(line) ||
        /^\s*(class |def |function |const |let |var |export |interface |type |struct |enum |pub fn |fn |async fn )/.test(line) ||
        /^\s*@/.test(line)) {
      out.push(line);
    }
  }
  return out.join("\n");
}

export function detectCommentIntent(textBefore: string): string | null {
  const lines = textBefore.split("\n");
  for (let index = lines.length - 1; index >= Math.max(0, lines.length - 5); index -= 1) {
    const trimmed = (lines[index] ?? "").trim();
    if (/^(\/\/|#|\/\*|\*|--|"""|''')/.test(trimmed) && trimmed.length > 8) {
      return trimmed;
    }
    if (trimmed.length > 0) break;
  }
  return null;
}

export interface CompletionPromptRequest {
  readonly languageId: string;
  readonly fileName: string;
  readonly textBefore: string;
  readonly textAfter: string;
  readonly structure?: string;
  readonly commentIntent?: string | null;
}

export function buildInlineCompletionMessages(request: CompletionPromptRequest) {
  let systemPrompt = `You are an inline code completion engine doing fill-in-the-middle.
The user's code is given as <|fim_prefix|>BEFORE<|fim_suffix|>AFTER<|fim_middle|>.
Output ONLY the code that belongs at the cursor — the text to insert between BEFORE and AFTER.
Hard rules:
1. Raw code ONLY. No markdown, no code fences, no explanations, no leading/trailing prose.
2. Do NOT repeat any code already present in BEFORE or AFTER.
3. Match the surrounding indentation and style exactly.
4. Continue naturally and stop once the current logical unit is complete (usually 1-8 lines); never leave syntax half-open.`;
  if (request.commentIntent) {
    systemPrompt += `\nThe line above the cursor is a comment describing intent: "${request.commentIntent}". Implement it.`;
  }
  const beforeContext = request.textBefore.slice(-1500);
  const afterContext = request.textAfter.slice(0, 400);
  let userContent = `${request.fileName} (${request.languageId})`;
  if (request.structure) userContent += `\n${request.structure}`;
  userContent += `\n\n<|fim_prefix|>${beforeContext}<|fim_suffix|>${afterContext}<|fim_middle|>`;
  return [
    { role: "system", content: systemPrompt },
    { role: "user", content: userContent },
  ];
}

/** 去掉代码围栏、前言和与前后文重复的片段，避免灰字把周边代码再贴一遍。 */
export function sanitizeInlineCompletion(
  text: string,
  textBefore: string,
  textAfter: string,
): string {
  if (!text) return "";
  let cleaned = text.replace(/<\|fim_[a-z]+\|>/g, "");
  cleaned = cleaned.replace(/^\s*```[\w-]*\n?/, "").replace(/\n?```\s*$/, "");
  cleaned = cleaned.replace(/^[ \t]*(here(?:'s| is)|sure|okay|certainly|the completion)\b.*\n/i, "");
  for (let count = Math.min(cleaned.length, 160); count > 0; count -= 1) {
    if (textBefore.endsWith(cleaned.slice(0, count))) {
      cleaned = cleaned.slice(count);
      break;
    }
  }
  const afterHead = textAfter.replace(/^[ \t]*\n?/, "");
  for (let count = Math.min(cleaned.length, afterHead.length, 200); count >= 6; count -= 1) {
    const tail = cleaned.slice(cleaned.length - count);
    if (afterHead.startsWith(tail) && tail.trim().length >= 4) {
      cleaned = cleaned.slice(0, cleaned.length - count);
      break;
    }
  }
  return cleaned.replace(/^\n+/, "");
}

/** 异步中文标识符翻译返回前确认模型与全文均未变化，避免把旧映射套用到新文件或新改动上。 */
export function shouldApplyChineseRename(params: {
  readonly aborted: boolean;
  readonly expectedUri: string;
  readonly expectedText: string;
  readonly currentUri: string | null | undefined;
  readonly currentText: string | null | undefined;
}): boolean {
  if (params.aborted || !params.currentUri || !params.currentText) return false;
  return params.currentUri === params.expectedUri && params.currentText === params.expectedText;
}

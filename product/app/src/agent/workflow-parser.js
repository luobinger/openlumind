/**
 * 声明式 `workflow` 的脚本解析（JSON / 安全 YAML 子集）、模板替换与安全 `check` 表达式求值。
 *
 * 显式拒绝任何 JavaScript 语法（`export const meta` / `import` / `require` / `eval`），
 * `check` 表达式仅允许 `{{var.field}}` 比较与逻辑运算符，不执行任意代码。
 */

const MAX_SCRIPT_CHARS = 128 * 1024;

/** 规范化 `args` 入参（支持对象或 JSON 字符串）。 */
export function normalizeWorkflowArgs(rawArgs) {
  if (rawArgs == null || rawArgs === "") return {};
  if (typeof rawArgs === "string") {
    const trimmed = rawArgs.trim();
    if (!trimmed) return {};
    try {
      const parsed = JSON.parse(trimmed);
      if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) return parsed;
      throw new Error("workflow args 必须是 JSON 对象。");
    } catch (e) {
      throw new Error(`workflow args 解析失败：${String(e?.message || e)}`);
    }
  }
  if (typeof rawArgs === "object" && !Array.isArray(rawArgs)) return rawArgs;
  throw new Error("workflow args 必须是对象。");
}

function stripYamlComment(line) {
  let inSingle = false;
  let inDouble = false;
  for (let i = 0; i < line.length; i++) {
    const ch = line[i];
    if (ch === "'" && !inDouble) {
      if (inSingle && line[i + 1] === "'") { i++; continue; }
      inSingle = !inSingle;
    } else if (ch === '"' && !inSingle) {
      if (ch === "\\") { i++; continue; }
      inDouble = !inDouble;
    } else if (ch === "#" && !inSingle && !inDouble) {
      if (i === 0 || /\s/.test(line[i - 1])) return line.slice(0, i);
    }
    if (ch === "\\" && inDouble) i++;
  }
  return line;
}

function splitTopLevelComma(text) {
  const parts = [];
  let cur = "";
  let depth = 0;
  let inSingle = false;
  let inDouble = false;
  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if (ch === "\\" && inDouble) { cur += ch + (text[i + 1] || ""); i++; continue; }
    if (ch === "'" && !inDouble) inSingle = !inSingle;
    else if (ch === '"' && !inSingle) inDouble = !inDouble;
    else if (!inSingle && !inDouble) {
      if (ch === "[" || ch === "{") depth++;
      else if (ch === "]" || ch === "}") depth--;
      else if (ch === "," && depth === 0) { parts.push(cur.trim()); cur = ""; continue; }
    }
    cur += ch;
  }
  if (cur.trim()) parts.push(cur.trim());
  return parts;
}

function parseYamlScalar(raw) {
  const s = String(raw ?? "").trim();
  if (!s) return "";
  if (s === "true") return true;
  if (s === "false") return false;
  if (s === "null" || s === "~") return null;
  if (/^-?\d+(?:\.\d+)?$/.test(s)) return Number(s);
  if (s.startsWith('"') && s.endsWith('"') && s.length >= 2) {
    try { return JSON.parse(s); } catch { return s.slice(1, -1); }
  }
  if (s.startsWith("'") && s.endsWith("'") && s.length >= 2) {
    return s.slice(1, -1).replace(/''/g, "'");
  }
  if (s.startsWith("[") && s.endsWith("]")) {
    try { return JSON.parse(s); } catch {
      const inner = s.slice(1, -1).trim();
      return inner ? splitTopLevelComma(inner).map(parseYamlScalar) : [];
    }
  }
  if (s.startsWith("{") && s.endsWith("}")) {
    try { return JSON.parse(s); } catch {
      const obj = {};
      const inner = s.slice(1, -1).trim();
      if (!inner) return obj;
      for (const pair of splitTopLevelComma(inner)) {
        const colon = pair.indexOf(":");
        if (colon < 0) throw new Error(`无效的内联 YAML 对象项：${pair}`);
        obj[String(parseYamlScalar(pair.slice(0, colon))).trim()] = parseYamlScalar(pair.slice(colon + 1));
      }
      return obj;
    }
  }
  return s;
}

function findUnquotedColon(text) {
  let inSingle = false;
  let inDouble = false;
  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if (ch === "\\" && inDouble) { i++; continue; }
    if (ch === "'" && !inDouble) inSingle = !inSingle;
    else if (ch === '"' && !inSingle) inDouble = !inDouble;
    else if (ch === ":" && !inSingle && !inDouble) {
      if (i + 1 === text.length || /\s/.test(text[i + 1])) return i;
    }
  }
  return -1;
}

/** 解析声明式 YAML 子集（对象、列表、缩进嵌套、内联数组/对象、`|` / `>` 多行块）。 */
export function parseSimpleYaml(text) {
  const rawLines = String(text || "").replace(/\r\n/g, "\n").split("\n");
  const lines = [];
  for (let i = 0; i < rawLines.length; i++) {
    const cleaned = stripYamlComment(rawLines[i]).replace(/\s+$/, "");
    if (!cleaned.trim() || cleaned.trim() === "---" || cleaned.trim() === "...") continue;
    const indent = cleaned.length - cleaned.trimStart().length;
    lines.push({ indent, text: cleaned.trimStart(), raw: rawLines[i], lineNo: i + 1 });
  }
  if (!lines.length) throw new Error("YAML 内容为空。");

  let pos = 0;

  function readBlockScalar(parentIndent, folded) {
    const collected = [];
    let baseIndent = -1;
    while (pos < lines.length) {
      const cur = lines[pos];
      if (cur.indent <= parentIndent) break;
      if (baseIndent < 0) baseIndent = cur.indent;
      collected.push(cur.raw.slice(Math.min(cur.raw.length, baseIndent)));
      pos++;
    }
    return folded ? collected.join(" ").replace(/\s+/g, " ").trim() : collected.join("\n");
  }

  function parseNode(expectedIndent) {
    if (pos >= lines.length) return {};
    if (lines[pos].text.startsWith("- ") || lines[pos].text === "-") return parseArray(lines[pos].indent);
    return parseObject(expectedIndent);
  }

  function parseArray(arrIndent) {
    const arr = [];
    while (pos < lines.length) {
      const cur = lines[pos];
      if (cur.indent < arrIndent || cur.indent !== arrIndent || !(cur.text === "-" || cur.text.startsWith("- "))) break;
      const rest = cur.text === "-" ? "" : cur.text.slice(2).trimStart();
      pos++;
      if (!rest) {
        arr.push(pos < lines.length && lines[pos].indent > arrIndent ? parseNode(lines[pos].indent) : null);
        continue;
      }
      if (rest === "|" || rest === ">") { arr.push(readBlockScalar(arrIndent, rest === ">")); continue; }
      const colonIdx = findUnquotedColon(rest);
      if (colonIdx > 0) {
        const obj = {};
        const key = String(parseYamlScalar(rest.slice(0, colonIdx))).trim();
        const valText = rest.slice(colonIdx + 1).trim();
        const itemIndent = arrIndent + 2;
        if (valText === "|" || valText === ">") obj[key] = readBlockScalar(arrIndent, valText === ">");
        else if (valText) obj[key] = parseYamlScalar(valText);
        else if (pos < lines.length && lines[pos].indent > arrIndent) obj[key] = parseNode(lines[pos].indent);
        else obj[key] = null;
        if (pos < lines.length && lines[pos].indent >= itemIndent && !(lines[pos].indent === arrIndent && lines[pos].text.startsWith("-"))) {
          Object.assign(obj, parseObject(lines[pos].indent));
        }
        arr.push(obj);
      } else {
        arr.push(parseYamlScalar(rest));
      }
    }
    return arr;
  }

  function parseObject(objIndent) {
    const obj = {};
    while (pos < lines.length) {
      const cur = lines[pos];
      if (cur.indent < objIndent) break;
      if (cur.indent > objIndent) throw new Error(`YAML 第 ${cur.lineNo} 行缩进异常：「${cur.text}」`);
      if (cur.text === "-" || cur.text.startsWith("- ")) break;
      const colonIdx = findUnquotedColon(cur.text);
      if (colonIdx <= 0) throw new Error(`YAML 第 ${cur.lineNo} 行缺少冒号分隔符：「${cur.text}」`);
      const key = String(parseYamlScalar(cur.text.slice(0, colonIdx))).trim();
      const valText = cur.text.slice(colonIdx + 1).trim();
      pos++;
      if (valText === "|" || valText === ">") obj[key] = readBlockScalar(objIndent, valText === ">");
      else if (valText) obj[key] = parseYamlScalar(valText);
      else if (pos < lines.length && lines[pos].indent > objIndent) obj[key] = parseNode(lines[pos].indent);
      else if (pos < lines.length && lines[pos].indent === objIndent && (lines[pos].text === "-" || lines[pos].text.startsWith("- "))) {
        obj[key] = parseArray(objIndent);
      } else obj[key] = null;
    }
    return obj;
  }

  const out = parseNode(lines[0].indent);
  if (!out || typeof out !== "object" || Array.isArray(out)) throw new Error("workflow 脚本顶层必须是对象。");
  return out;
}

/** 识别传入的脚本是否为 0.14.31 原生 JS 模块风格（`export const meta = ...`）。 */
export function isNativeJsWorkflowScript(script) {
  const s = String(script || "").trim();
  return /^(?:\/\/[^\n]*\n|\/\*[\s\S]*?\*\/\s*)*export\s+const\s+meta\s*=/.test(s);
}

/** 解析工作流脚本（JSON 或声明式 YAML），显式拒绝任意 JavaScript 代码。 */
export function parseWorkflowScript(script) {
  if (script && typeof script === "object" && !Array.isArray(script)) return script;
  const raw = String(script || "");
  const trimmed = raw.trim();
  if (!trimmed) throw new Error("workflow script 不能为空。");
  if (raw.length > MAX_SCRIPT_CHARS) {
    throw new Error(`workflow script 过长（${raw.length} 字，上限 ${MAX_SCRIPT_CHARS}）。`);
  }
  if (
    isNativeJsWorkflowScript(trimmed)
    || /^\s*(?:import|export)\s+/m.test(trimmed)
    || /\b(?:require|eval|Function)\s*\(/.test(trimmed)
    || /\b(?:async\s+)?function\s*\w*\s*\(/.test(trimmed)
  ) {
    throw new Error("workflow 只接受声明式 JSON 或 YAML 脚本，不执行任意 JavaScript。");
  }
  if (trimmed.startsWith("{") || trimmed.startsWith("[")) {
    let parsed;
    try { parsed = JSON.parse(trimmed); }
    catch (e) { throw new Error(`workflow JSON 解析失败：${String(e?.message || e)}`); }
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
      throw new Error("workflow JSON 顶层必须是对象。");
    }
    return parsed;
  }
  return parseSimpleYaml(trimmed);
}

/** 从文本中提取所有 `{{var.field}}` 模板引用名。 */
export function extractTemplateRefs(text) {
  const refs = [];
  const re = /\{\{\s*([A-Za-z_][A-Za-z0-9_]*(?:\.[A-Za-z_][A-Za-z0-9_]*)*)\s*\}\}/g;
  let m;
  while ((m = re.exec(String(text || ""))) !== null) refs.push(m[1]);
  return refs;
}

export function lookupTemplatePath(rootObj, parts) {
  let cur = rootObj;
  for (const part of parts) {
    if (cur == null || (typeof cur !== "object" && typeof cur !== "function")) return undefined;
    if (!Object.prototype.hasOwnProperty.call(cur, part)) return undefined;
    cur = cur[part];
  }
  return cur;
}

/** 解析单个模板路径 `args.x` 或 `stepId.field` 到运行时值。 */
export function resolveTemplateValue(ref, vars, args) {
  const parts = String(ref || "").split(".").filter(Boolean);
  if (!parts.length) return undefined;
  if (parts[0] === "args") return lookupTemplatePath(args || {}, parts.slice(1));
  const base = vars instanceof Map ? vars.get(parts[0]) : vars?.[parts[0]];
  if (parts.length === 1) return base;
  return lookupTemplatePath(base, parts.slice(1));
}

export function valueToTemplateString(val) {
  if (val == null) return "";
  if (typeof val === "string") return val;
  if (typeof val === "number" || typeof val === "boolean") return String(val);
  if (typeof val === "object") {
    if (typeof val.content === "string") return val.content;
    if (typeof val.stdout === "string") return val.stdout;
    try { return JSON.stringify(val); } catch { return String(val); }
  }
  return String(val);
}

/** 将模板字符串中的所有 `{{...}}` 替换为对应变量值。 */
export function interpolateTemplate(tpl, vars, args) {
  return String(tpl ?? "").replace(
    /\{\{\s*([A-Za-z_][A-Za-z0-9_]*(?:\.[A-Za-z_][A-Za-z0-9_]*)*)\s*\}\}/g,
    (_, ref) => valueToTemplateString(resolveTemplateValue(ref, vars, args)),
  );
}

function tokenizeCheckExpr(expr) {
  const src = String(expr || "");
  const tokens = [];
  let i = 0;
  while (i < src.length) {
    const ch = src[i];
    if (/\s/.test(ch)) { i++; continue; }
    if (src.startsWith("{{", i)) {
      const end = src.indexOf("}}", i + 2);
      if (end < 0) throw new Error("check 表达式存在未闭合的 {{...}}。");
      const ref = src.slice(i + 2, end).trim();
      if (!/^[A-Za-z_][A-Za-z0-9_]*(?:\.[A-Za-z_][A-Za-z0-9_]*)*$/.test(ref)) {
        throw new Error(`check 表达式变量引用无效：{{${ref}}}`);
      }
      tokens.push({ kind: "var", value: ref });
      i = end + 2;
      continue;
    }
    const three = src.slice(i, i + 3);
    if (three === "===" || three === "!==") { tokens.push({ kind: "op", value: three }); i += 3; continue; }
    const two = src.slice(i, i + 2);
    if (["==", "!=", ">=", "<=", "&&", "||"].includes(two)) { tokens.push({ kind: "op", value: two }); i += 2; continue; }
    if (ch === "(" || ch === ")") { tokens.push({ kind: "paren", value: ch }); i++; continue; }
    if (ch === "!" || ch === ">" || ch === "<") { tokens.push({ kind: "op", value: ch }); i++; continue; }
    if (ch === '"' || ch === "'") {
      const q = ch;
      let val = "";
      i++;
      let closed = false;
      while (i < src.length) {
        const c = src[i];
        if (c === "\\" && i + 1 < src.length) {
          const next = src[i + 1];
          val += next === "n" ? "\n" : next === "t" ? "\t" : next;
          i += 2;
          continue;
        }
        if (c === q) { closed = true; i++; break; }
        val += c;
        i++;
      }
      if (!closed) throw new Error("check 表达式字符串字面量未闭合。");
      tokens.push({ kind: "lit", value: val });
      continue;
    }
    const numMatch = /^-?\d+(?:\.\d+)?/.exec(src.slice(i));
    if (numMatch && (ch !== "-" || tokens.length === 0 || tokens[tokens.length - 1].kind !== "lit")) {
      tokens.push({ kind: "lit", value: Number(numMatch[0]) });
      i += numMatch[0].length;
      continue;
    }
    const identMatch = /^[A-Za-z_][A-Za-z0-9_]*/.exec(src.slice(i));
    if (identMatch) {
      const word = identMatch[0];
      if (word === "true") tokens.push({ kind: "lit", value: true });
      else if (word === "false") tokens.push({ kind: "lit", value: false });
      else if (word === "null") tokens.push({ kind: "lit", value: null });
      else if (word === "undefined") tokens.push({ kind: "lit", value: undefined });
      else throw new Error(`check 表达式不支持标识符或函数调用「${word}」，变量请用 {{var.field}}。`);
      i += word.length;
      continue;
    }
    throw new Error(`check 表达式包含不支持的字符：「${src.slice(i, i + 16)}」`);
  }
  if (!tokens.length) throw new Error("check 表达式不能为空。");
  return tokens;
}

export function parseCheckAst(expr) {
  const tokens = tokenizeCheckExpr(expr);
  let pos = 0;
  const peek = () => tokens[pos] || null;
  const next = () => tokens[pos++];

  function parseOr() {
    let left = parseAnd();
    while (peek()?.kind === "op" && peek().value === "||") {
      left = { kind: "logic", op: next().value, left, right: parseAnd() };
    }
    return left;
  }
  function parseAnd() {
    let left = parseCmp();
    while (peek()?.kind === "op" && peek().value === "&&") {
      left = { kind: "logic", op: next().value, left, right: parseCmp() };
    }
    return left;
  }
  function parseCmp() {
    const left = parseUnary();
    const t = peek();
    if (t?.kind === "op" && ["===", "!==", "==", "!=", ">=", "<=", ">", "<"].includes(t.value)) {
      return { kind: "cmp", op: next().value, left, right: parseUnary() };
    }
    return left;
  }
  function parseUnary() {
    if (peek()?.kind === "op" && peek().value === "!") { next(); return { kind: "not", arg: parseUnary() }; }
    return parsePrimary();
  }
  function parsePrimary() {
    const t = peek();
    if (!t) throw new Error("check 表达式意外结束。");
    if (t.kind === "paren" && t.value === "(") {
      next();
      const inner = parseOr();
      const close = next();
      if (!close || close.kind !== "paren" || close.value !== ")") throw new Error("check 表达式括号未闭合。");
      return inner;
    }
    if (t.kind === "var" || t.kind === "lit") { next(); return t; }
    throw new Error(`check 表达式语法错误：意外的「${t.value}」`);
  }

  const ast = parseOr();
  if (pos < tokens.length) throw new Error(`check 表达式存在多余记号：「${tokens[pos].value}」`);
  return ast;
}

function evalAst(node, vars, args) {
  switch (node.kind) {
    case "lit": return node.value;
    case "var": {
      const val = resolveTemplateValue(node.value, vars, args);
      if (!node.value.includes(".") && val && typeof val === "object" && typeof val.content === "string") {
        return val.content;
      }
      return val;
    }
    case "not": return !evalAst(node.arg, vars, args);
    case "logic": {
      const l = evalAst(node.left, vars, args);
      return node.op === "&&" ? (l ? evalAst(node.right, vars, args) : l) : (l ? l : evalAst(node.right, vars, args));
    }
    case "cmp": {
      const l = evalAst(node.left, vars, args);
      const r = evalAst(node.right, vars, args);
      if (node.op === "===") return l === r;
      if (node.op === "!==") return l !== r;
      if (node.op === "==") return l == r; // eslint-disable-line eqeqeq
      if (node.op === "!=") return l != r; // eslint-disable-line eqeqeq
      if (node.op === ">") return l > r;
      if (node.op === ">=") return l >= r;
      if (node.op === "<") return l < r;
      if (node.op === "<=") return l <= r;
      throw new Error(`未知比较运算符：${node.op}`);
    }
    default: throw new Error("无效的 check AST 节点。");
  }
}

/** 安全求值 `check` 条件表达式：仅支持 `{{var.field}}` 比较与 `&&` / `||` / `!`，禁止函数调用与 JS 注入。 */
export function evaluateCheckExpr(expr, vars, args = {}) {
  return Boolean(evalAst(parseCheckAst(expr), vars, args));
}

/**
 * 声明式 Workflow 解析与静态校验（纯 TS，脱离 React）。
 * 支持 JSON 与简明 YAML 子集，校验必填字段、环依赖、路径逃逸（`..`）与安全 `when` 条件表达式。
 * 依赖边界：零外部重依赖，不依赖 React 或其他 `features/*`。
 */

export type WorkflowStepKind = "run" | "delegate" | "check" | "report" | (string & {});

export interface WorkflowStepSpec {
  readonly id: string;
  readonly name: string;
  readonly kind: WorkflowStepKind;
  readonly needs: readonly string[];
  readonly when?: string;
  readonly writeScope: readonly string[];
  readonly writeTargets: readonly string[];
  readonly timeoutMs: number;
  readonly retries: number;
  readonly command?: string;
  readonly prompt?: string;
  readonly expr?: string;
  readonly template?: string;
  readonly continueOnError: boolean;
}

export interface WorkflowDefinition {
  readonly name: string;
  readonly description: string;
  readonly writeScope: readonly string[];
  readonly timeoutMs: number;
  readonly retries: number;
  readonly steps: readonly WorkflowStepSpec[];
}

const DEFAULT_TIMEOUT_MS = 120_000;
const MAX_TIMEOUT_MS = 3_600_000;
const MAX_RETRIES = 5;
const MAX_SCRIPT_CHARS = 128 * 1024;

export class WorkflowValidationError extends Error {
  readonly code: string;
  constructor(code: string, message: string) {
    super(message);
    this.name = "WorkflowValidationError";
    this.code = code;
  }
}

export function isNativeJsWorkflowScript(source: string): boolean {
  const s = String(source || "");
  return /^\s*(?:export\s+const\s+meta\b|import\s+|require\s*\()/m.test(s);
}

/**
 * 规范化并严格校验单条 `writeScope` 路径：
 * 拒绝绝对路径、空路径、`..` 路径逃逸、通配符（`*`/`?`）与控制字符。
 */
export function normalizeSafeScopePath(rawPath: unknown): string {
  if (typeof rawPath !== "string") {
    throw new WorkflowValidationError("INVALID_WRITE_SCOPE", "writeScope 项必须是字符串。");
  }
  const trimmed = rawPath.trim().replace(/\\/g, "/").replace(/^\.\//, "").replace(/\/+$/, "");
  if (!trimmed) {
    throw new WorkflowValidationError("INVALID_WRITE_SCOPE", "writeScope 不允许包含空路径。");
  }
  if (/^(?:\/|[A-Za-z]:\/)/.test(trimmed)) {
    throw new WorkflowValidationError(
      "WRITE_SCOPE_ESCAPE",
      `writeScope 禁止使用绝对路径「${rawPath}」，仅允许工作区相对路径。`,
    );
  }
  if (/[:*?\x00-\x1f]/.test(trimmed)) {
    throw new WorkflowValidationError(
      "INVALID_WRITE_SCOPE",
      `writeScope 包含非法字符或通配符「${rawPath}」。`,
    );
  }
  const segments = trimmed.split("/");
  if (segments.some((seg) => !seg || seg === "." || seg === "..")) {
    throw new WorkflowValidationError(
      "WRITE_SCOPE_ESCAPE",
      `writeScope 禁止路径逃逸或空段「${rawPath}」。`,
    );
  }
  return trimmed;
}

export function normalizeWriteScopeList(rawScope: unknown): readonly string[] {
  if (rawScope == null) {
    return [];
  }
  const list = Array.isArray(rawScope) ? rawScope : [rawScope];
  const seen = new Set<string>();
  const normalized: string[] = [];
  for (const item of list) {
    const clean = normalizeSafeScopePath(item);
    if (!seen.has(clean)) {
      seen.add(clean);
      normalized.push(clean);
    }
  }
  return normalized;
}

function stripYamlComment(line: string): string {
  let inSingle = false;
  let inDouble = false;
  for (let i = 0; i < line.length; i += 1) {
    const ch = line[i]!;
    if (inDouble && ch === "\\") {
      i += 1;
      continue;
    }
    if (ch === "'" && !inDouble) {
      if (inSingle && line[i + 1] === "'") {
        i += 1;
        continue;
      }
      inSingle = !inSingle;
    } else if (ch === '"' && !inSingle) {
      inDouble = !inDouble;
    } else if (ch === "#" && !inSingle && !inDouble) {
      if (i === 0 || /\s/.test(line[i - 1]!)) {
        return line.slice(0, i);
      }
    }
  }
  return line;
}

function splitTopLevelComma(text: string): string[] {
  const parts: string[] = [];
  let cur = "";
  let depth = 0;
  let inSingle = false;
  let inDouble = false;
  for (let i = 0; i < text.length; i += 1) {
    const ch = text[i]!;
    if (ch === "\\" && inDouble) {
      cur += ch + (text[i + 1] ?? "");
      i += 1;
      continue;
    }
    if (ch === "'" && !inDouble) inSingle = !inSingle;
    else if (ch === '"' && !inSingle) inDouble = !inDouble;
    else if (!inSingle && !inDouble) {
      if (ch === "[" || ch === "{") depth += 1;
      else if (ch === "]" || ch === "}") depth -= 1;
      else if (ch === "," && depth === 0) {
        parts.push(cur.trim());
        cur = "";
        continue;
      }
    }
    cur += ch;
  }
  if (cur.trim()) parts.push(cur.trim());
  return parts;
}

function parseYamlScalar(raw: string): unknown {
  const s = String(raw ?? "").trim();
  if (!s) return "";
  if (s === "true") return true;
  if (s === "false") return false;
  if (s === "null" || s === "~") return null;
  if (/^-?\d+(?:\.\d+)?$/.test(s)) return Number(s);
  if (s.startsWith('"') && s.endsWith('"') && s.length >= 2) {
    try {
      return JSON.parse(s);
    } catch {
      return s.slice(1, -1);
    }
  }
  if (s.startsWith("'") && s.endsWith("'") && s.length >= 2) {
    return s.slice(1, -1).replace(/''/g, "'");
  }
  if (s.startsWith("[") && s.endsWith("]")) {
    try {
      return JSON.parse(s);
    } catch {
      const inner = s.slice(1, -1).trim();
      return inner ? splitTopLevelComma(inner).map(parseYamlScalar) : [];
    }
  }
  if (s.startsWith("{") && s.endsWith("}")) {
    try {
      return JSON.parse(s);
    } catch {
      const obj: Record<string, unknown> = {};
      const inner = s.slice(1, -1).trim();
      if (!inner) return obj;
      for (const pair of splitTopLevelComma(inner)) {
        const colon = pair.indexOf(":");
        if (colon < 0) {
          throw new WorkflowValidationError("YAML_SYNTAX", `无效的内联 YAML 对象项：${pair}`);
        }
        obj[String(parseYamlScalar(pair.slice(0, colon))).trim()] = parseYamlScalar(pair.slice(colon + 1));
      }
      return obj;
    }
  }
  return s;
}

function findUnquotedColon(text: string): number {
  let inSingle = false;
  let inDouble = false;
  for (let i = 0; i < text.length; i += 1) {
    const ch = text[i]!;
    if (ch === "\\" && inDouble) {
      i += 1;
      continue;
    }
    if (ch === "'" && !inDouble) inSingle = !inSingle;
    else if (ch === '"' && !inSingle) inDouble = !inDouble;
    else if (ch === ":" && !inSingle && !inDouble) {
      if (i + 1 === text.length || /\s/.test(text[i + 1]!)) return i;
    }
  }
  return -1;
}

interface YamlLine {
  indent: number;
  text: string;
  raw: string;
  lineNo: number;
}

/**
 * 解析简明 YAML 子集（对象、列表、缩进嵌套、内联数组/对象）。
 */
export function parseSimpleYaml(text: string): unknown {
  const rawLines = String(text || "").replace(/\r\n/g, "\n").split("\n");
  const lines: YamlLine[] = [];
  for (let i = 0; i < rawLines.length; i += 1) {
    const cleaned = stripYamlComment(rawLines[i]!).replace(/\s+$/, "");
    if (!cleaned.trim() || cleaned.trim() === "---" || cleaned.trim() === "...") continue;
    const indent = cleaned.length - cleaned.trimStart().length;
    lines.push({ indent, text: cleaned.trimStart(), raw: rawLines[i]!, lineNo: i + 1 });
  }
  if (lines.length === 0) {
    throw new WorkflowValidationError("EMPTY_YAML", "YAML 内容为空。");
  }

  let pos = 0;

  function parseNode(expectedIndent: number): unknown {
    if (pos >= lines.length) return {};
    const cur = lines[pos]!;
    if (cur.text.startsWith("- ") || cur.text === "-") {
      return parseArray(cur.indent);
    }
    return parseObject(expectedIndent);
  }

  function parseArray(arrIndent: number): unknown[] {
    const out: unknown[] = [];
    while (pos < lines.length) {
      const cur = lines[pos]!;
      if (cur.indent < arrIndent) break;
      if (cur.indent > arrIndent || !(cur.text.startsWith("- ") || cur.text === "-")) break;

      const afterDash = cur.text === "-" ? "" : cur.text.slice(2).trimStart();
      pos += 1;

      if (!afterDash) {
        if (pos < lines.length && lines[pos]!.indent > arrIndent) {
          out.push(parseNode(lines[pos]!.indent));
        } else {
          out.push(null);
        }
        continue;
      }

      const colonIdx = findUnquotedColon(afterDash);
      if (colonIdx >= 0) {
        const key = String(parseYamlScalar(afterDash.slice(0, colonIdx))).trim();
        const rest = afterDash.slice(colonIdx + 1).trim();
        const itemObj: Record<string, unknown> = {};
        if (rest) {
          itemObj[key] = parseYamlScalar(rest);
        } else if (pos < lines.length && lines[pos]!.indent > arrIndent) {
          itemObj[key] = parseNode(lines[pos]!.indent);
        } else {
          itemObj[key] = null;
        }
        const itemIndent = arrIndent + 2;
        while (pos < lines.length && lines[pos]!.indent >= itemIndent) {
          const next = lines[pos]!;
          if (next.text.startsWith("- ") || next.text === "-") break;
          const nextColon = findUnquotedColon(next.text);
          if (nextColon < 0) {
            throw new WorkflowValidationError("YAML_SYNTAX", `第 ${next.lineNo} 行缺少冒号：${next.text}`);
          }
          const k = String(parseYamlScalar(next.text.slice(0, nextColon))).trim();
          const vRaw = next.text.slice(nextColon + 1).trim();
          pos += 1;
          if (vRaw) {
            itemObj[k] = parseYamlScalar(vRaw);
          } else if (pos < lines.length && lines[pos]!.indent > next.indent) {
            itemObj[k] = parseNode(lines[pos]!.indent);
          } else {
            itemObj[k] = null;
          }
        }
        out.push(itemObj);
      } else {
        out.push(parseYamlScalar(afterDash));
      }
    }
    return out;
  }

  function parseObject(objIndent: number): Record<string, unknown> {
    const out: Record<string, unknown> = {};
    while (pos < lines.length) {
      const cur = lines[pos]!;
      if (cur.indent < objIndent) break;
      if (cur.text.startsWith("- ") || cur.text === "-") break;
      const colonIdx = findUnquotedColon(cur.text);
      if (colonIdx < 0) {
        throw new WorkflowValidationError("YAML_SYNTAX", `第 ${cur.lineNo} 行缺少冒号：${cur.text}`);
      }
      const key = String(parseYamlScalar(cur.text.slice(0, colonIdx))).trim();
      const rest = cur.text.slice(colonIdx + 1).trim();
      pos += 1;
      if (rest) {
        out[key] = parseYamlScalar(rest);
      } else if (pos < lines.length && lines[pos]!.indent > cur.indent) {
        out[key] = parseNode(lines[pos]!.indent);
      } else {
        out[key] = null;
      }
    }
    return out;
  }

  return parseNode(lines[0]!.indent);
}

/**
 * 安全求值 `when` 条件表达式（仅支持 boolean 字面量、`!`、`&&`、`||`、变量存在性或 `==`/`!=` 比较，禁止任意 JS）。
 */
export function evaluateWhenCondition(
  expr: string | undefined,
  context: Readonly<Record<string, unknown>>,
): boolean {
  if (!expr || !expr.trim()) {
    return true;
  }
  const trimmed = expr.trim();
  if (trimmed === "true") return true;
  if (trimmed === "false") return false;

  if (trimmed.includes("||")) {
    return trimmed.split("||").some((part) => evaluateWhenCondition(part, context));
  }
  if (trimmed.includes("&&")) {
    return trimmed.split("&&").every((part) => evaluateWhenCondition(part, context));
  }
  if (trimmed.startsWith("!")) {
    return !evaluateWhenCondition(trimmed.slice(1), context);
  }

  const eqMatch = /^([A-Za-z0-9_.]+)\s*(==|!=)\s*(.+)$/.exec(trimmed);
  if (eqMatch) {
    const [, lhsKey, op, rawRhs] = eqMatch;
    const lhs = lookupContextPath(context, lhsKey!);
    const rhs = parseYamlScalar(rawRhs!);
    return op === "==" ? lhs === rhs : lhs !== rhs;
  }

  if (/^[A-Za-z0-9_.]+$/.test(trimmed)) {
    return Boolean(lookupContextPath(context, trimmed));
  }

  throw new WorkflowValidationError("INVALID_WHEN_EXPR", `不支持的 when 条件表达式：${expr}`);
}

function lookupContextPath(obj: Readonly<Record<string, unknown>>, path: string): unknown {
  const parts = path.split(".");
  let cur: unknown = obj;
  for (const part of parts) {
    if (cur == null || typeof cur !== "object") {
      return undefined;
    }
    cur = (cur as Record<string, unknown>)[part];
  }
  return cur;
}

function detectCycle(steps: readonly WorkflowStepSpec[]): void {
  const byId = new Map<string, WorkflowStepSpec>();
  for (const step of steps) {
    byId.set(step.id, step);
  }

  const state = new Map<string, "visiting" | "visited">();

  function dfs(id: string, stack: string[]): void {
    const curState = state.get(id);
    if (curState === "visited") return;
    if (curState === "visiting") {
      const cycleStart = stack.indexOf(id);
      const cyclePath = [...stack.slice(cycleStart), id].join(" -> ");
      throw new WorkflowValidationError("CYCLE_DEPENDENCY", `检测到步骤环依赖：${cyclePath}`);
    }

    state.set(id, "visiting");
    const step = byId.get(id)!;
    for (const depId of step.needs) {
      if (!byId.has(depId)) {
        throw new WorkflowValidationError(
          "UNKNOWN_DEPENDENCY",
          `步骤「${id}」依赖了不存在的步骤「${depId}」。`,
        );
      }
      dfs(depId, [...stack, id]);
    }
    state.set(id, "visited");
  }

  for (const step of steps) {
    dfs(step.id, []);
  }
}

export function validateWorkflowDefinition(raw: unknown): WorkflowDefinition {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) {
    throw new WorkflowValidationError("INVALID_SPEC", "workflow 定义必须是对象。");
  }
  const spec = raw as Record<string, unknown>;
  const name = String(spec.name ?? "").trim();
  if (!name) {
    throw new WorkflowValidationError("MISSING_NAME", "workflow 缺少必填字段 name。");
  }
  const description = String(spec.description ?? "").trim();

  const worktreeSpec =
    spec.worktree && typeof spec.worktree === "object" && !Array.isArray(spec.worktree)
      ? (spec.worktree as Record<string, unknown>)
      : null;
  const globalWriteScope = normalizeWriteScopeList(spec.writeScope ?? worktreeSpec?.writeScope);

  const rawTimeout = spec.timeoutMs ?? spec.timeout_ms ?? DEFAULT_TIMEOUT_MS;
  const defaultTimeoutMs = Math.round(Number(rawTimeout));
  if (!Number.isFinite(defaultTimeoutMs) || defaultTimeoutMs <= 0 || defaultTimeoutMs > MAX_TIMEOUT_MS) {
    throw new WorkflowValidationError("INVALID_TIMEOUT", "workflow timeoutMs 必须是 1..3600000 之间的正整数。");
  }

  const rawRetries = spec.retries ?? 0;
  const defaultRetries = Math.round(Number(rawRetries));
  if (!Number.isFinite(defaultRetries) || defaultRetries < 0 || defaultRetries > MAX_RETRIES) {
    throw new WorkflowValidationError("INVALID_RETRIES", `workflow retries 必须是 0..${MAX_RETRIES} 之间的整数。`);
  }

  if (!Array.isArray(spec.steps) || spec.steps.length === 0) {
    throw new WorkflowValidationError("MISSING_STEPS", "workflow 必须包含非空 steps 数组。");
  }

  const seenIds = new Set<string>();
  const steps: WorkflowStepSpec[] = spec.steps.map((rawStep, idx) => {
    if (!rawStep || typeof rawStep !== "object" || Array.isArray(rawStep)) {
      throw new WorkflowValidationError("INVALID_STEP", `第 ${idx + 1} 个 step 必须是对象。`);
    }
    const s = rawStep as Record<string, unknown>;
    const id = String(s.id ?? "").trim();
    if (!id || !/^[A-Za-z_][A-Za-z0-9_-]*$/.test(id)) {
      throw new WorkflowValidationError("INVALID_STEP_ID", `第 ${idx + 1} 步缺少合法 id：${id || "(空)"}`);
    }
    if (seenIds.has(id)) {
      throw new WorkflowValidationError("DUPLICATE_STEP_ID", `步骤 id 重复：「${id}」。`);
    }
    seenIds.add(id);

    const stepName = String(s.name ?? id).trim() || id;
    const kind = String(s.kind ?? s.type ?? "run").trim() || "run";
    const rawNeeds = s.needs ?? s.depends_on ?? [];
    const needs = Array.isArray(rawNeeds)
      ? rawNeeds.map((d) => String(d ?? "").trim()).filter(Boolean)
      : rawNeeds
        ? [String(rawNeeds).trim()].filter(Boolean)
        : [];

    const stepScope = normalizeWriteScopeList(s.writeScope);
    const writeScope = stepScope.length > 0 ? stepScope : globalWriteScope;

    const rawTargets = s.writeTargets ?? [];
    const writeTargets = Array.isArray(rawTargets)
      ? rawTargets.map((t) => String(t ?? "").trim()).filter(Boolean)
      : [];

    const timeoutMs =
      s.timeoutMs != null || s.timeout_ms != null
        ? Math.round(Number(s.timeoutMs ?? s.timeout_ms))
        : defaultTimeoutMs;
    if (!Number.isFinite(timeoutMs) || timeoutMs <= 0 || timeoutMs > MAX_TIMEOUT_MS) {
      throw new WorkflowValidationError("INVALID_TIMEOUT", `步骤「${id}」timeoutMs 无效。`);
    }

    const retries = s.retries != null ? Math.round(Number(s.retries)) : defaultRetries;
    if (!Number.isFinite(retries) || retries < 0 || retries > MAX_RETRIES) {
      throw new WorkflowValidationError("INVALID_RETRIES", `步骤「${id}」retries 无效。`);
    }

    const when = s.when != null ? String(s.when).trim() : undefined;
    if (when) {
      evaluateWhenCondition(when, {});
    }

    return {
      id,
      name: stepName,
      kind,
      needs,
      when,
      writeScope,
      writeTargets,
      timeoutMs,
      retries,
      command: s.command != null ? String(s.command) : undefined,
      prompt: s.prompt != null ? String(s.prompt) : undefined,
      expr: s.expr != null ? String(s.expr) : undefined,
      template: s.template != null ? String(s.template) : undefined,
      continueOnError: s.continueOnError === true || s.continue_on_error === true,
    };
  });

  detectCycle(steps);

  return {
    name,
    description,
    writeScope: globalWriteScope,
    timeoutMs: defaultTimeoutMs,
    retries: defaultRetries,
    steps,
  };
}

/**
 * 解析 JSON 或简明 YAML 声明式工作流文本并执行静态校验。
 */
export function parseWorkflowDefinition(source: string): WorkflowDefinition {
  const text = String(source || "").trim();
  if (!text) {
    throw new WorkflowValidationError("EMPTY_WORKFLOW", "工作流定义不能为空。");
  }
  if (text.length > MAX_SCRIPT_CHARS) {
    throw new WorkflowValidationError("TOO_LARGE", `工作流定义超出 ${MAX_SCRIPT_CHARS} 字符上限。`);
  }
  if (isNativeJsWorkflowScript(text)) {
    throw new WorkflowValidationError("NATIVE_JS_REJECTED", "声明式工作流解析器禁止原生 JS 脚本语法。");
  }

  let raw: unknown;
  if (text.startsWith("{")) {
    try {
      raw = JSON.parse(text);
    } catch (err) {
      throw new WorkflowValidationError(
        "JSON_SYNTAX",
        `JSON 解析失败：${err instanceof Error ? err.message : String(err)}`,
      );
    }
  } else {
    raw = parseSimpleYaml(text);
  }

  return validateWorkflowDefinition(raw);
}

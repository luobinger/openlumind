/**
 * 8 类正文信息卡片纯 TS 解析器（脱离 React，支持流式防闪烁、XSS 协议拦截与畸形回退）。
 * 与 `product/release/frontend/ui/cards.js` 保持 1:1 语法与容错等价。
 */

import {
  CALLOUT_KINDS,
  type CalloutCardData,
  type CalloutKind,
  type CardInlineToken,
  type CardParseOptions,
  type CardParseResult,
  type CardsEntryItem,
  type CheckCardItem,
  type CheckStatus,
  type CompareCardData,
  type CompareColumn,
  type KnownCardFenceType,
  type KpiAccent,
  type KpiCardItem,
  type SpecCardData,
  type SpecRow,
  type StepCardItem,
  type StepStatus,
  type SummaryCardData,
} from "./types";

const MAX_CARD_BYTES = 100_000;
const MAX_CARD_LINES = 500;
const MAX_JSON_DEPTH = 16;

const KPI_ACCENTS = new Set<KpiAccent>(["title", "accent", "good", "warn", "meta"]);
const STEP_STATES = new Set<StepStatus>(["done", "active", "warn", "pending"]);
const CHECK_STATES = new Set<CheckStatus>(["pass", "warn", "fail", "skip"]);

const CALLOUT_DEFAULT_TITLES: Record<CalloutKind, string> = {
  note: "说明",
  tip: "提示",
  warning: "注意",
  caution: "警示",
  important: "重要",
  summary: "摘要",
};

const CALLOUT_ALIASES: Record<string, CalloutKind> = {
  info: "note",
  hint: "tip",
  attention: "warning",
  danger: "caution",
  error: "caution",
};

export function splitPipe(line: string): string[] {
  return String(line).split(/[|｜]/).map((part) => part.trim());
}

export function splitKeyValue(line: string): { key: string; value: string } | null {
  const match = /^\s*([^:：]+?)\s*[:：]\s*(.*)$/.exec(String(line));
  return match && match[1] !== undefined && match[2] !== undefined
    ? { key: match[1].trim(), value: match[2].trim() }
    : null;
}

export function splitTags(value: string | string[] | undefined): string[] {
  if (Array.isArray(value)) {
    return value.map((tag) => String(tag).trim()).filter(Boolean);
  }
  return String(value ?? "")
    .split(/[,，、]/)
    .map((tag) => tag.trim())
    .filter(Boolean);
}

/**
 * 识别 `ol-summary`、`ol_kpi`、`language-ol-cards` 等围栏语言标识。
 */
export function parseCardFenceType(value: string): KnownCardFenceType | null {
  const text = String(value || "").trim();
  if (!text) return null;
  const exact = /^(?:language[-_])?ol[-_](summary|kpi|cards|spec|compare|steps|check)$/i.exec(text);
  if (exact && exact[1]) return exact[1].toLowerCase() as KnownCardFenceType;
  const embedded =
    /(?:^|[^a-z0-9_-])(?:language[-_])?ol[-_](summary|kpi|cards|spec|compare|steps|check)(?:$|[^a-z0-9_-])/i.exec(
      text,
    );
  return embedded && embedded[1] ? (embedded[1].toLowerCase() as KnownCardFenceType) : null;
}

/**
 * 统一链接协议白名单消毒：
 * 仅放行 `http:`、`https:`、`mailto:` 及合法本地相对路径（`#`、`/`、`./`、`../`），
 * 彻底阻断 `javascript:`、`vbscript:`、`data:`、控制字符及协议相对路径 `//`。
 */
export function sanitizeHref(value: string | undefined): string | null {
  const raw = String(value ?? "").trim();
  if (!raw) return null;
  // 拦截空白/控制字符混淆（如 `java\tscript:`、`data:text/html`）
  if (/[\u0000-\u0020\u007f]/.test(raw)) return null;

  const normalized = raw.toLowerCase();
  if (
    normalized.startsWith("javascript:") ||
    normalized.startsWith("vbscript:") ||
    normalized.startsWith("data:")
  ) {
    return null;
  }

  // 允许锚点与本地相对路径，但拒绝协议相对外链 `//evil.com`
  if (raw.startsWith("#")) return raw;
  if (raw.startsWith("//")) return null;
  if (raw.startsWith("/") || raw.startsWith("./") || raw.startsWith("../")) {
    return raw;
  }

  try {
    const parsed = new URL(raw);
    if (parsed.protocol === "http:" || parsed.protocol === "https:") {
      return parsed.hostname ? raw : null;
    }
    if (parsed.protocol === "mailto:") {
      return raw.length > "mailto:".length ? raw : null;
    }
    return null;
  } catch {
    return null;
  }
}

/**
 * 卡片外链消毒（与 `cards.js` 保持一致，只允许 `http:` / `https:`）。
 */
export function sanitizeCardUrl(value: string | undefined): string | null {
  const safe = sanitizeHref(value);
  if (!safe) return null;
  return /^https?:\/\//i.test(safe) ? safe : null;
}

function normalizeLines(text: string): string[] {
  return String(text || "").replace(/\r\n?/g, "\n").split("\n");
}

function exceedsJsonDepth(value: unknown, depth = 0): boolean {
  if (depth > MAX_JSON_DEPTH) return true;
  if (Array.isArray(value)) {
    return value.some((item) => exceedsJsonDepth(item, depth + 1));
  }
  if (value !== null && typeof value === "object") {
    return Object.values(value).some((item) => exceedsJsonDepth(item, depth + 1));
  }
  return false;
}

function tryParseJson(text: string): { ok: true; value: unknown } | { ok: false; depthExceeded: boolean } {
  const trimmed = text.trim();
  if (!trimmed.startsWith("{") && !trimmed.startsWith("[")) {
    return { ok: false, depthExceeded: false };
  }
  try {
    const parsed: unknown = JSON.parse(trimmed);
    if (exceedsJsonDepth(parsed)) {
      return { ok: false, depthExceeded: true };
    }
    return { ok: true, value: parsed };
  } catch {
    return { ok: false, depthExceeded: false };
  }
}

function asString(value: unknown): string {
  return typeof value === "string" ? value.trim() : typeof value === "number" ? String(value) : "";
}

function asRecord(value: unknown): Record<string, unknown> | null {
  return value !== null && typeof value === "object" && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : null;
}

export function parseSummary(text: string): SummaryCardData | null {
  const json = tryParseJson(text);
  if (json.ok) {
    const obj = asRecord(json.value);
    if (obj) {
      const title = asString(obj.title);
      const desc = asString(obj.desc);
      if (!title && !desc) return null;
      return {
        title,
        meta: asString(obj.meta),
        desc,
        tags: Array.isArray(obj.tags) ? splitTags(obj.tags.map(asString)) : splitTags(asString(obj.tags)),
        icon: asString(obj.icon).toLowerCase(),
      };
    }
  }

  const out: SummaryCardData = { title: "", meta: "", desc: "", tags: [], icon: "" };
  let recognized = 0;
  for (const raw of normalizeLines(text)) {
    const line = raw.trim();
    if (!line) continue;
    const pair = splitKeyValue(line);
    if (!pair) continue;
    const key = pair.key.toLowerCase();
    if (key === "title") {
      recognized += 1;
      out.title = pair.value;
    } else if (key === "meta") {
      recognized += 1;
      out.meta = pair.value;
    } else if (key === "desc") {
      recognized += 1;
      out.desc = pair.value;
    } else if (key === "tags") {
      recognized += 1;
      out.tags = splitTags(pair.value);
    } else if (key === "icon") {
      recognized += 1;
      out.icon = pair.value.toLowerCase();
    }
  }
  return recognized > 0 && (out.title || out.desc) ? out : null;
}

export function parseKpi(text: string): KpiCardItem[] | null {
  const json = tryParseJson(text);
  if (json.ok && Array.isArray(json.value)) {
    const items: KpiCardItem[] = [];
    for (const entry of json.value) {
      const obj = asRecord(entry);
      if (!obj) continue;
      const label = asString(obj.label);
      const value = asString(obj.value);
      if (!label || !value) continue;
      const accentRaw = asString(obj.accent).toLowerCase() as KpiAccent;
      items.push({
        label,
        value,
        note: asString(obj.note),
        accent: KPI_ACCENTS.has(accentRaw) ? accentRaw : "title",
        icon: asString(obj.icon).toLowerCase(),
      });
    }
    return items.length > 0 ? items : null;
  }

  const items: KpiCardItem[] = [];
  for (const raw of normalizeLines(text)) {
    const line = raw.trim();
    if (!line) continue;
    const fields = splitPipe(line);
    if (fields.length < 2 || !fields[0] || !fields[1]) continue;
    const accentRaw = String(fields[3] || "").toLowerCase() as KpiAccent;
    items.push({
      label: fields[0],
      value: fields[1],
      note: fields[2] || "",
      accent: KPI_ACCENTS.has(accentRaw) ? accentRaw : "title",
      icon: String(fields[4] || "").toLowerCase(),
    });
  }
  return items.length > 0 ? items : null;
}

function parseCardBlock(lines: string[]): CardsEntryItem[] | null {
  const items: CardsEntryItem[] = [];
  let current: {
    title: string;
    badges: string;
    desc: string;
    meta: string;
    url: string;
    icon: string;
  } | null = null;

  const flush = () => {
    if (!current) return;
    if (current.title) {
      items.push({
        title: current.title,
        badges: splitTags(current.badges),
        desc: current.desc,
        meta: current.meta,
        url: sanitizeCardUrl(current.url) ?? "",
        icon: current.icon.toLowerCase(),
      });
    }
    current = null;
  };

  for (const raw of lines) {
    const line = raw.trim();
    if (!line) continue;
    const bullet = /^[-*]\s+(.*)$/.exec(line);
    if (bullet && bullet[1] !== undefined) {
      const pair = splitKeyValue(bullet[1]);
      if (!pair || pair.key.toLowerCase() !== "title") continue;
      flush();
      current = { title: pair.value, badges: "", desc: "", meta: "", url: "", icon: "" };
      continue;
    }
    if (!current) continue;
    const pair = splitKeyValue(line);
    if (!pair) continue;
    const key = pair.key.toLowerCase();
    if (key === "badges") current.badges = pair.value;
    else if (key === "desc") current.desc = pair.value;
    else if (key === "meta") current.meta = pair.value;
    else if (key === "url") current.url = pair.value;
    else if (key === "icon") current.icon = pair.value;
  }
  flush();
  return items.length > 0 ? items : null;
}

function parseCardRows(lines: string[]): CardsEntryItem[] | null {
  const items: CardsEntryItem[] = [];
  for (const raw of lines) {
    let line = raw.trim();
    if (!line) continue;
    line = line.replace(/^[-*]\s+/, "");
    if (splitKeyValue(line) && /^title\s*[:：]/i.test(line)) continue;
    const fields = splitPipe(line);
    if (fields.length < 2 || !fields[0]) continue;
    items.push({
      title: fields[0],
      badges: splitTags(fields[1]),
      desc: fields[2] || "",
      meta: fields[3] || "",
      url: sanitizeCardUrl(fields[4]) ?? "",
      icon: String(fields[5] || "").toLowerCase(),
    });
  }
  return items.length > 0 ? items : null;
}

export function parseCards(text: string): CardsEntryItem[] | null {
  const json = tryParseJson(text);
  if (json.ok && Array.isArray(json.value)) {
    const items: CardsEntryItem[] = [];
    for (const entry of json.value) {
      const obj = asRecord(entry);
      if (!obj) continue;
      const title = asString(obj.title);
      if (!title) continue;
      items.push({
        title,
        badges: Array.isArray(obj.badges) ? splitTags(obj.badges.map(asString)) : splitTags(asString(obj.badges)),
        desc: asString(obj.desc),
        meta: asString(obj.meta),
        url: sanitizeCardUrl(asString(obj.url)) ?? "",
        icon: asString(obj.icon).toLowerCase(),
      });
    }
    return items.length > 0 ? items : null;
  }

  const lines = normalizeLines(text);
  const blockLike = lines.some((line) => /^\s*[-*]\s+title\s*[:：]/i.test(line));
  return blockLike ? parseCardBlock(lines) : parseCardRows(lines);
}

export function parseSpec(text: string): SpecCardData | null {
  const json = tryParseJson(text);
  if (json.ok) {
    const obj = asRecord(json.value);
    if (obj && Array.isArray(obj.rows)) {
      const rows: SpecRow[] = [];
      for (const r of obj.rows) {
        const row = asRecord(r);
        if (!row) continue;
        const key = asString(row.key);
        const value = asString(row.value);
        if (key && value) rows.push({ key, value });
      }
      if (rows.length > 0) {
        return {
          title: asString(obj.title),
          badge: asString(obj.badge),
          icon: asString(obj.icon).toLowerCase(),
          rows,
        };
      }
    }
  }

  const out: SpecCardData = { title: "", badge: "", icon: "", rows: [] };
  for (const raw of normalizeLines(text)) {
    const line = raw.trim();
    if (!line) continue;
    const pipes = splitPipe(line);
    if (pipes.length >= 2 && pipes[0]) {
      out.rows.push({ key: pipes[0], value: pipes.slice(1).join(" | ") });
      continue;
    }
    const pair = splitKeyValue(line);
    if (!pair || !pair.key) continue;
    const key = pair.key.toLowerCase();
    if (pipes.length === 1 && !/[|｜]/.test(line)) {
      if (key === "title") {
        out.title = pair.value;
        continue;
      }
      if (key === "badge") {
        out.badge = pair.value;
        continue;
      }
      if (key === "icon") {
        out.icon = pair.value.toLowerCase();
        continue;
      }
    }
    if (pair.value) {
      out.rows.push({ key: pair.key, value: pair.value });
    }
  }
  return out.rows.length > 0 ? out : null;
}

export function parseCompare(text: string): CompareCardData | null {
  const columns: CompareColumn[] = [];
  let current: CompareColumn | null = null;

  for (const raw of normalizeLines(text)) {
    const line = raw.trim();
    if (!line) continue;
    const head = /^\[(.+)\]$/.exec(line);
    if (head && head[1] !== undefined) {
      const fields = splitPipe(head[1]);
      if (!fields[0]) continue;
      current = {
        title: fields[0],
        recommended: fields.slice(1).some((field) => /^(推荐|recommended?)$/i.test(field)),
        points: [],
      };
      columns.push(current);
      continue;
    }
    const bullet = /^[-*•]\s+(.+)$/.exec(line);
    if (bullet && bullet[1] !== undefined && current) {
      current.points.push(bullet[1].trim());
    }
  }

  if (columns.length >= 2 && columns.length <= 3 && columns.every((col) => col.points.length > 0)) {
    return { columns };
  }

  const json = tryParseJson(text);
  if (json.ok) {
    const obj = asRecord(json.value);
    const rawCols = obj && Array.isArray(obj.columns) ? obj.columns : Array.isArray(json.value) ? json.value : null;
    if (rawCols) {
      const parsedCols: CompareColumn[] = [];
      for (const col of rawCols) {
        const c = asRecord(col);
        if (!c) continue;
        const title = asString(c.title);
        const points = Array.isArray(c.points) ? c.points.map(asString).filter(Boolean) : [];
        if (title && points.length > 0) {
          parsedCols.push({ title, recommended: Boolean(c.recommended), points });
        }
      }
      if (parsedCols.length >= 2 && parsedCols.length <= 3) {
        return { columns: parsedCols };
      }
    }
  }

  return null;
}

export function parseSteps(text: string): StepCardItem[] | null {
  const json = tryParseJson(text);
  if (json.ok && Array.isArray(json.value)) {
    const items: StepCardItem[] = [];
    for (const entry of json.value) {
      const obj = asRecord(entry);
      if (!obj) continue;
      const status = asString(obj.status).toLowerCase() as StepStatus;
      const title = asString(obj.title);
      if (!STEP_STATES.has(status) || !title) continue;
      items.push({
        status,
        title,
        meta: asString(obj.meta),
        desc: asString(obj.desc),
      });
    }
    return items.length > 0 ? items : null;
  }

  const items: StepCardItem[] = [];
  for (const raw of normalizeLines(text)) {
    const line = raw.trim();
    if (!line) continue;
    const fields = splitPipe(line);
    const status = String(fields[0] || "").toLowerCase() as StepStatus;
    if (fields.length < 2 || !STEP_STATES.has(status) || !fields[1]) continue;
    items.push({
      status,
      title: fields[1],
      meta: fields[2] || "",
      desc: fields.slice(3).join(" | "),
    });
  }
  return items.length > 0 ? items : null;
}

export function parseCheck(text: string): CheckCardItem[] | null {
  const json = tryParseJson(text);
  if (json.ok && Array.isArray(json.value)) {
    const items: CheckCardItem[] = [];
    for (const entry of json.value) {
      const obj = asRecord(entry);
      if (!obj) continue;
      const status = asString(obj.status).toLowerCase() as CheckStatus;
      const title = asString(obj.title);
      if (!CHECK_STATES.has(status) || !title) continue;
      items.push({
        status,
        title,
        note: asString(obj.note),
      });
    }
    return items.length > 0 ? items : null;
  }

  const items: CheckCardItem[] = [];
  for (const raw of normalizeLines(text)) {
    const line = raw.trim();
    if (!line) continue;
    const fields = splitPipe(line);
    const status = String(fields[0] || "").toLowerCase() as CheckStatus;
    if (fields.length < 2 || !CHECK_STATES.has(status) || !fields[1]) continue;
    items.push({
      status,
      title: fields[1],
      note: fields.slice(2).join(" | "),
    });
  }
  return items.length > 0 ? items : null;
}

function normalizeCalloutKind(rawKind: string): CalloutKind | null {
  const lower = rawKind.trim().toLowerCase();
  const mapped = CALLOUT_ALIASES[lower] ?? lower;
  return (CALLOUT_KINDS as readonly string[]).includes(mapped) ? (mapped as CalloutKind) : null;
}

/**
 * 解析 GitHub/GFM 风格的 Callout 引用块首行：`[!NOTE] 可选自定义标题`。
 */
export function parseCalloutLines(lines: readonly string[]): CalloutCardData | null {
  if (lines.length === 0) return null;
  const firstLine = lines[0] ?? "";
  const match = /^\s*\[!([a-z]+)\](?:[ \t]+(.*))?$/i.exec(firstLine);
  if (!match || !match[1]) return null;
  const kind = normalizeCalloutKind(match[1]);
  if (!kind) return null;
  const rawTitle = (match[2] ?? "").trim();
  const customTitle = rawTitle.length > 0;
  const title = customTitle ? rawTitle : CALLOUT_DEFAULT_TITLES[kind];
  const body = lines.slice(1).join("\n").trim();
  return { kind, title, customTitle, body };
}

/**
 * 围栏信息卡片统一解析入口：
 * - 流式未闭合直接跳过卡片化，返回 `streaming_unclosed`；
 * - 超长/超深嵌套返回 `depth_exceeded`；
 * - 语法残缺或必填字段缺失绝不抛异常，优雅降级为 `fallbackCode`。
 */
export function parseCardFence(
  fenceLang: string,
  rawBody: string,
  options: CardParseOptions = {},
): CardParseResult {
  const fallbackCode = { lang: fenceLang, code: rawBody };

  if (options.streaming === true && options.closed === false) {
    return { ok: false, reason: "streaming_unclosed", fallbackCode };
  }

  const kind = parseCardFenceType(fenceLang);
  if (!kind) {
    return { ok: false, reason: "unknown_fence", fallbackCode };
  }

  if (rawBody.length > MAX_CARD_BYTES || normalizeLines(rawBody).length > MAX_CARD_LINES) {
    return { ok: false, reason: "depth_exceeded", fallbackCode };
  }

  const jsonProbe = tryParseJson(rawBody);
  if (!jsonProbe.ok && jsonProbe.depthExceeded) {
    return { ok: false, reason: "depth_exceeded", fallbackCode };
  }

  try {
    switch (kind) {
      case "summary": {
        const data = parseSummary(rawBody);
        return data ? { ok: true, kind, data } : { ok: false, reason: "malformed", fallbackCode };
      }
      case "kpi": {
        const data = parseKpi(rawBody);
        return data ? { ok: true, kind, data } : { ok: false, reason: "malformed", fallbackCode };
      }
      case "cards": {
        const data = parseCards(rawBody);
        return data ? { ok: true, kind, data } : { ok: false, reason: "malformed", fallbackCode };
      }
      case "spec": {
        const data = parseSpec(rawBody);
        return data ? { ok: true, kind, data } : { ok: false, reason: "malformed", fallbackCode };
      }
      case "compare": {
        const data = parseCompare(rawBody);
        return data ? { ok: true, kind, data } : { ok: false, reason: "malformed", fallbackCode };
      }
      case "steps": {
        const data = parseSteps(rawBody);
        return data ? { ok: true, kind, data } : { ok: false, reason: "malformed", fallbackCode };
      }
      case "check": {
        const data = parseCheck(rawBody);
        return data ? { ok: true, kind, data } : { ok: false, reason: "malformed", fallbackCode };
      }
    }
  } catch {
    return { ok: false, reason: "malformed", fallbackCode };
  }
}

/**
 * 卡片字段内联微语法分词（仅支持 `` `code` `` 与 `**bold**`）。
 */
export function tokenizeCardInline(text: string): CardInlineToken[] {
  const source = String(text ?? "");
  const tokens: CardInlineToken[] = [];
  const pattern = /`([^`\n]+)`|\*\*((?:(?!\*\*).)+)\*\*/g;
  let last = 0;
  let match: RegExpExecArray | null;
  while ((match = pattern.exec(source)) !== null) {
    if (match.index > last) {
      tokens.push({ type: "text", text: source.slice(last, match.index) });
    }
    if (match[1] !== undefined) {
      tokens.push({ type: "code", text: match[1] });
    } else if (match[2] !== undefined) {
      tokens.push({ type: "strong", text: match[2] });
    }
    last = pattern.lastIndex;
  }
  if (last < source.length) {
    tokens.push({ type: "text", text: source.slice(last) });
  }
  return tokens;
}

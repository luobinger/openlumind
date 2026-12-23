/**
 * 安全 Markdown 纯 TS 解析管线（脱离 React）。
 * - 支持块级语法：h1–h6、段落（含 data-ol-heading/lead 语义）、有序/无序/任务列表、GFM 表格、
 *   围栏代码块、8 类正文信息卡片、Callout 引用块、普通引用块、水平分割线；
 * - 支持行内语法：粗体、斜体、删除线、行内代码、安全链接（阻断 javascript:/vbscript:/data: XSS）；
 * - 流式防闪烁：isStreaming=true 且围栏未闭合时，跳过卡片化，保留渐进代码块占位。
 */

import {
  parseCalloutLines,
  parseCardFence,
  sanitizeHref,
} from "../cards/cardParser";
import type { CalloutCardData, ParsedCardPayload } from "../cards/types";

export type InlineNode =
  | { type: "text"; text: string }
  | { type: "strong"; children: InlineNode[] }
  | { type: "em"; children: InlineNode[] }
  | { type: "del"; children: InlineNode[] }
  | { type: "code"; text: string }
  | { type: "link"; href: string; children: InlineNode[] }
  | { type: "break" };

export interface ListItemNode {
  inlines: InlineNode[];
  checked?: boolean;
  lead?: boolean;
}

export type TableAlign = "left" | "center" | "right" | null;

export type MarkdownBlock =
  | { type: "heading"; depth: 1 | 2 | 3 | 4 | 5 | 6; inlines: InlineNode[] }
  | { type: "paragraph"; inlines: InlineNode[]; role?: "heading" | "lead" }
  | { type: "list"; ordered: boolean; start: number; items: ListItemNode[] }
  | {
      type: "table";
      headers: InlineNode[][];
      aligns: TableAlign[];
      rows: InlineNode[][][];
    }
  | {
      type: "code";
      lang: string;
      code: string;
      closed: boolean;
      streaming: boolean;
    }
  | {
      type: "card";
      fenceType: string;
      raw: string;
      payload: ParsedCardPayload;
    }
  | {
      type: "callout";
      data: CalloutCardData;
      blocks: MarkdownBlock[];
    }
  | {
      type: "blockquote";
      blocks: MarkdownBlock[];
    }
  | { type: "hr" };

export interface MarkdownParseOptions {
  /** 是否处于流式输出阶段（未闭合围栏不进行卡片化以防闪烁） */
  isStreaming?: boolean;
}

const MAX_QUOTE_DEPTH = 4;

/**
 * 解析行内 Markdown 语法，所有链接经过 `sanitizeHref` 协议白名单过滤。
 */
export function parseInlines(input: string): InlineNode[] {
  const src = String(input ?? "");
  const nodes: InlineNode[] = [];
  let i = 0;

  const pushText = (text: string) => {
    if (!text) return;
    const prev = nodes[nodes.length - 1];
    if (prev && prev.type === "text") {
      prev.text += text;
    } else {
      nodes.push({ type: "text", text });
    }
  };

  while (i < src.length) {
    // 硬换行
    if (src[i] === "\n") {
      nodes.push({ type: "break" });
      i += 1;
      continue;
    }

    // 反斜杠转义
    if (src[i] === "\\" && i + 1 < src.length) {
      const nextChar = src[i + 1] ?? "";
      if (/[\\`*_{}[\]()#+\-.!~|]/.test(nextChar)) {
        pushText(nextChar);
        i += 2;
        continue;
      }
    }

    // 行内代码 `...`
    if (src[i] === "`") {
      const closeIdx = src.indexOf("`", i + 1);
      if (closeIdx !== -1 && !src.slice(i + 1, closeIdx).includes("\n")) {
        nodes.push({ type: "code", text: src.slice(i + 1, closeIdx) });
        i = closeIdx + 1;
        continue;
      }
    }

    // 链接 [label](url)
    if (src[i] === "[") {
      const closeBracket = src.indexOf("]", i + 1);
      if (closeBracket !== -1 && src[closeBracket + 1] === "(") {
        const closeParen = src.indexOf(")", closeBracket + 2);
        if (closeParen !== -1) {
          const label = src.slice(i + 1, closeBracket);
          const rawUrl = src.slice(closeBracket + 2, closeParen).trim();
          const safeUrl = sanitizeHref(rawUrl);
          if (safeUrl) {
            nodes.push({
              type: "link",
              href: safeUrl,
              children: parseInlines(label),
            });
          } else {
            // 危险协议（javascript:/vbscript:/data: 等）直接剥离链接，仅保留安全文本
            pushText(label);
          }
          i = closeParen + 1;
          continue;
        }
      }
    }

    // 粗体 **...** 或 __...__
    if (
      (src.startsWith("**", i) || src.startsWith("__", i)) &&
      src[i + 2] !== " "
    ) {
      const marker = src.slice(i, i + 2);
      const closeIdx = src.indexOf(marker, i + 2);
      if (closeIdx !== -1 && closeIdx > i + 2 && !src.slice(i + 2, closeIdx).includes("\n")) {
        nodes.push({
          type: "strong",
          children: parseInlines(src.slice(i + 2, closeIdx)),
        });
        i = closeIdx + 2;
        continue;
      }
    }

    // 删除线 ~~...~~
    if (src.startsWith("~~", i)) {
      const closeIdx = src.indexOf("~~", i + 2);
      if (closeIdx !== -1 && closeIdx > i + 2 && !src.slice(i + 2, closeIdx).includes("\n")) {
        nodes.push({
          type: "del",
          children: parseInlines(src.slice(i + 2, closeIdx)),
        });
        i = closeIdx + 2;
        continue;
      }
    }

    // 斜体 *...* 或 _..._
    if ((src[i] === "*" || src[i] === "_") && src[i + 1] !== src[i] && src[i + 1] !== " ") {
      const marker = src[i] as string;
      const closeIdx = src.indexOf(marker, i + 1);
      if (closeIdx !== -1 && closeIdx > i + 1 && !src.slice(i + 1, closeIdx).includes("\n")) {
        nodes.push({
          type: "em",
          children: parseInlines(src.slice(i + 1, closeIdx)),
        });
        i = closeIdx + 1;
        continue;
      }
    }

    pushText(src[i] ?? "");
    i += 1;
  }

  return nodes;
}

function splitTableRow(line: string): string[] {
  const trimmed = line.trim().replace(/^\|/, "").replace(/\|$/, "");
  return trimmed.split("|").map((cell) => cell.trim());
}

function parseTableAlignRow(line: string): TableAlign[] | null {
  if (!line.includes("|")) return null;
  const cells = splitTableRow(line);
  if (cells.length === 0) return null;
  const aligns: TableAlign[] = [];
  for (const cell of cells) {
    if (!/^:?-{3,}:?$/.test(cell)) return null;
    if (cell.startsWith(":") && cell.endsWith(":")) aligns.push("center");
    else if (cell.endsWith(":")) aligns.push("right");
    else if (cell.startsWith(":")) aligns.push("left");
    else aligns.push(null);
  }
  return aligns;
}

function isHrLine(line: string): boolean {
  return /^\s*(?:---+|___+|\*\*\*+)\s*$/.test(line);
}

function isHeadingLine(line: string): RegExpExecArray | null {
  return /^\s*(#{1,6})\s+(.+?)\s*#*\s*$/.exec(line);
}

function isFenceOpen(line: string): { fenceChar: "`" | "~"; fenceLen: number; lang: string } | null {
  const match = /^\s*(`{3,}|~{3,})\s*([^\s`~]*)(?:[ \t].*)?$/.exec(line);
  if (!match || !match[1]) return null;
  const marker = match[1];
  const fenceChar = marker[0] === "~" ? "~" : "`";
  return {
    fenceChar,
    fenceLen: marker.length,
    lang: (match[2] ?? "").trim(),
  };
}

function isListLine(line: string): {
  ordered: boolean;
  start: number;
  content: string;
  checked?: boolean;
} | null {
  const ul = /^\s*[-*+]\s+(.*)$/.exec(line);
  if (ul && ul[1] !== undefined) {
    const task = /^\[([ xX])\]\s+(.*)$/.exec(ul[1]);
    if (task && task[1] !== undefined && task[2] !== undefined) {
      return {
        ordered: false,
        start: 1,
        content: task[2],
        checked: task[1].toLowerCase() === "x",
      };
    }
    return { ordered: false, start: 1, content: ul[1] };
  }
  const ol = /^\s*(\d+)\.\s+(.*)$/.exec(line);
  if (ol && ol[1] !== undefined && ol[2] !== undefined) {
    return {
      ordered: true,
      start: Number.parseInt(ol[1], 10) || 1,
      content: ol[2],
    };
  }
  return null;
}

function detectParagraphRole(inlines: InlineNode[]): "heading" | "lead" | undefined {
  const first = inlines[0];
  if (!first || first.type !== "strong") return undefined;
  if (inlines.length === 1) return "heading";
  return "lead";
}

function hasLeadPrefix(inlines: InlineNode[]): boolean {
  const first = inlines[0];
  return Boolean(first && first.type === "strong" && inlines.length > 1);
}

function parseBlocks(
  lines: string[],
  options: MarkdownParseOptions,
  quoteDepth: number,
): MarkdownBlock[] {
  const blocks: MarkdownBlock[] = [];
  const isStreaming = Boolean(options.isStreaming);
  let i = 0;

  while (i < lines.length) {
    const line = lines[i] ?? "";
    const trimmed = line.trim();

    if (!trimmed) {
      i += 1;
      continue;
    }

    // 1. 围栏代码块 / 7 类信息卡片
    const fence = isFenceOpen(line);
    if (fence) {
      const codeLines: string[] = [];
      let closed = false;
      i += 1;
      while (i < lines.length) {
        const candidate = lines[i] ?? "";
        const closeRe = new RegExp(`^\\s*${fence.fenceChar}{${fence.fenceLen},}\\s*$`);
        if (closeRe.test(candidate)) {
          closed = true;
          i += 1;
          break;
        }
        codeLines.push(candidate);
        i += 1;
      }

      const code = codeLines.join("\n");
      const cardResult = parseCardFence(fence.lang, code, {
        streaming: isStreaming,
        closed,
      });

      if (cardResult.ok) {
        blocks.push({
          type: "card",
          fenceType: cardResult.kind,
          raw: code,
          payload: cardResult,
        });
      } else {
        blocks.push({
          type: "code",
          lang: fence.lang,
          code,
          closed,
          // 流式期间保持长代码展开，方便看着代码写入；回复收尾后再按行数默认折叠。
          streaming: isStreaming,
        });
      }
      continue;
    }

    // 2. 水平分割线
    if (isHrLine(line)) {
      blocks.push({ type: "hr" });
      i += 1;
      continue;
    }

    // 3. 标题 h1-h6
    const heading = isHeadingLine(line);
    if (heading && heading[1] && heading[2] !== undefined) {
      const depth = Math.min(6, Math.max(1, heading[1].length)) as 1 | 2 | 3 | 4 | 5 | 6;
      blocks.push({
        type: "heading",
        depth,
        inlines: parseInlines(heading[2]),
      });
      i += 1;
      continue;
    }

    // 4. 引用块 / Callout `[!NOTE]`
    if (/^\s*>/.test(line)) {
      const quoteLines: string[] = [];
      while (i < lines.length && /^\s*>/.test(lines[i] ?? "")) {
        quoteLines.push((lines[i] ?? "").replace(/^\s*>\s?/, ""));
        i += 1;
      }

      const callout = parseCalloutLines(quoteLines);
      if (callout) {
        const bodyLines = quoteLines.slice(1);
        const nestedBlocks =
          quoteDepth < MAX_QUOTE_DEPTH
            ? parseBlocks(bodyLines, options, quoteDepth + 1)
            : [];
        blocks.push({
          type: "callout",
          data: callout,
          blocks: nestedBlocks,
        });
      } else {
        const nestedBlocks =
          quoteDepth < MAX_QUOTE_DEPTH
            ? parseBlocks(quoteLines, options, quoteDepth + 1)
            : [];
        blocks.push({
          type: "blockquote",
          blocks: nestedBlocks,
        });
      }
      continue;
    }

    // 5. GFM 表格
    const nextLine = lines[i + 1] ?? "";
    const aligns = line.includes("|") ? parseTableAlignRow(nextLine) : null;
    if (aligns) {
      const headerCells = splitTableRow(line).map((cell) => parseInlines(cell));
      i += 2;
      const rows: InlineNode[][][] = [];
      while (i < lines.length) {
        const rowLine = lines[i] ?? "";
        if (!rowLine.trim() || !rowLine.includes("|")) break;
        rows.push(splitTableRow(rowLine).map((cell) => parseInlines(cell)));
        i += 1;
      }
      blocks.push({
        type: "table",
        headers: headerCells,
        aligns,
        rows,
      });
      continue;
    }

    // 6. 有序 / 无序 / 任务列表
    const listFirst = isListLine(line);
    if (listFirst) {
      const ordered = listFirst.ordered;
      const start = listFirst.start;
      const items: ListItemNode[] = [];
      while (i < lines.length) {
        const candidate = isListLine(lines[i] ?? "");
        if (!candidate || candidate.ordered !== ordered) break;
        const inlines = parseInlines(candidate.content);
        const item: ListItemNode = { inlines };
        if (candidate.checked !== undefined) {
          item.checked = candidate.checked;
        }
        if (hasLeadPrefix(inlines)) {
          item.lead = true;
        }
        items.push(item);
        i += 1;
      }
      blocks.push({ type: "list", ordered, start, items });
      continue;
    }

    // 7. 普通段落
    const paraLines: string[] = [];
    while (i < lines.length) {
      const cur = lines[i] ?? "";
      if (
        !cur.trim() ||
        isFenceOpen(cur) ||
        isHrLine(cur) ||
        isHeadingLine(cur) ||
        /^\s*>/.test(cur) ||
        isListLine(cur) ||
        (cur.includes("|") && parseTableAlignRow(lines[i + 1] ?? "") !== null)
      ) {
        break;
      }
      paraLines.push(cur);
      i += 1;
    }

    if (paraLines.length > 0) {
      const inlines = parseInlines(paraLines.join("\n"));
      const role = detectParagraphRole(inlines);
      blocks.push({ type: "paragraph", inlines, role });
    } else {
      i += 1;
    }
  }

  return blocks;
}

/**
 * 将 Markdown 文本解析为结构化 AST 块序列。
 */
export function parseMarkdown(
  markdown: string,
  options: MarkdownParseOptions = {},
): MarkdownBlock[] {
  const normalized = String(markdown ?? "").replace(/\r\n?/g, "\n");
  if (!normalized.trim()) return [];
  return parseBlocks(normalized.split("\n"), options, 0);
}

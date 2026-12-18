/**
 * 有界 ANSI 环形缓冲与高频流式合帧队列（脱离 React，纯 TS）。
 * - 限制最大行数与最大字节数，防止长时间高频日志刷爆内存；
 * - 提供 ANSI CSI/OSC 剥离与 `\r` 覆盖写语义的纯文本摘要；
 * - 提供基于帧/时间窗口的高频输出合帧队列，支持 Disposable 彻底释放。
 */

import { toDisposable, type Disposable } from "../../shared/disposable";

const CSI_RE = /\x1b\[([0-9;:?]*)([ -/]*)([@-~])/y;
const OSC_RE = /\x1b\][\s\S]*?(?:\x07|\x1b\\)/y;
const NEEDS_PARSE_RE = /[\x1b\r\b]/;
const MAX_COL = 4096;

const DEFAULT_MAX_LINES = 4000;
const DEFAULT_MAX_BYTES = 512 * 1024;

const utf8Encoder = new TextEncoder();

export function utf8ByteLength(text: string): number {
  if (text.length === 0) {
    return 0;
  }
  return utf8Encoder.encode(text).byteLength;
}

/**
 * 剥离 ANSI 转义序列，同时保留 `\r` / `ESC[K` / `ESC[G` 的行内覆盖语义，
 * 生成适合状态摘要、复制或无 Tauri 预览的可读纯文本。
 */
export function stripAnsiToPlainText(input: string | null | undefined, maxChars = Number.POSITIVE_INFINITY): string {
  const raw = input == null ? "" : String(input);
  const limit = Number.isInteger(maxChars) && maxChars >= 0 ? maxChars : Number.POSITIVE_INFINITY;

  if (!NEEDS_PARSE_RE.test(raw)) {
    return raw.length > limit ? `${raw.slice(0, limit)}\n… 输出已截断` : raw;
  }

  const lines: string[][] = [];
  let line: string[] = [];
  let col = 0;
  let visible = 0;
  let truncated = false;

  const flushLine = () => {
    lines.push(line);
    line = [];
    col = 0;
  };

  let i = 0;
  while (i < raw.length && !truncated) {
    const ch = raw[i];
    if (ch === "\x1b") {
      CSI_RE.lastIndex = i;
      const csi = CSI_RE.exec(raw);
      if (csi && csi.index === i) {
        const paramStr = csi[1] ?? "";
        const finalChar = csi[3] ?? "";
        const isPrivate = paramStr.includes("?");
        if (!isPrivate) {
          const params = paramStr
            .split(";")
            .map((part) => (part === "" ? 0 : Number.parseInt(part.split(":")[0] ?? "0", 10)))
            .map((num) => (Number.isFinite(num) ? num : 0));
          const p0 = params[0] ?? 0;

          if (finalChar === "K") {
            if (p0 === 1) {
              for (let k = 0; k <= col && k < line.length; k += 1) {
                line[k] = " ";
              }
            } else if (p0 === 2) {
              line.length = 0;
            } else if (line.length > col) {
              line.length = col;
            }
          } else if (finalChar === "G") {
            col = Math.min(MAX_COL, Math.max(0, (params.length > 0 ? p0 : 1) - 1));
          } else if (finalChar === "C") {
            col = Math.min(MAX_COL, col + Math.max(1, p0));
          } else if (finalChar === "D") {
            col = Math.max(0, col - Math.max(1, p0));
          }
        }
        i = CSI_RE.lastIndex;
        continue;
      }

      OSC_RE.lastIndex = i;
      const osc = OSC_RE.exec(raw);
      if (osc && osc.index === i) {
        i = OSC_RE.lastIndex;
        continue;
      }

      i += 1;
      continue;
    }

    if (visible >= limit) {
      truncated = true;
      break;
    }

    if (ch === "\n") {
      flushLine();
      visible += 1;
      i += 1;
      continue;
    }

    if (ch === "\r") {
      if (raw[i + 1] === "\n") {
        flushLine();
        visible += 1;
        i += 2;
        continue;
      }
      col = 0;
      i += 1;
      continue;
    }

    if (ch === "\b") {
      if (col > 0) {
        col -= 1;
      }
      i += 1;
      continue;
    }

    if (col >= MAX_COL) {
      i += 1;
      continue;
    }

    while (line.length < col) {
      line.push(" ");
    }
    line[col] = ch ?? "";
    col += 1;
    visible += 1;
    i += 1;
  }

  flushLine();
  const text = lines.map((cells) => cells.join("")).join("\n");
  return truncated ? `${text}\n… 输出已截断` : text;
}

export interface AnsiBufferOptions {
  readonly maxLines?: number;
  readonly maxBytes?: number;
}

export interface AnsiBufferStats {
  readonly totalBytes: number;
  readonly lineCount: number;
  readonly droppedBytes: number;
  readonly droppedLines: number;
  readonly maxBytes: number;
  readonly maxLines: number;
}

interface ChunkEntry {
  text: string;
  bytes: number;
  newlines: number;
}

function countNewlines(text: string): number {
  let count = 0;
  for (let i = 0; i < text.length; i += 1) {
    if (text.charCodeAt(i) === 10) {
      count += 1;
    }
  }
  return count;
}

function sliceTailByBytes(text: string, maxBytes: number): string {
  if (maxBytes <= 0 || text.length === 0) {
    return "";
  }
  if (utf8ByteLength(text) <= maxBytes) {
    return text;
  }
  // 从末尾按字符步进逼近，确保不会截断 UTF-16 代理对
  let accBytes = 0;
  let startIndex = text.length;
  for (let i = text.length - 1; i >= 0; i -= 1) {
    const code = text.charCodeAt(i);
    let ch = text[i] ?? "";
    if (code >= 0xdc00 && code <= 0xdfff && i > 0) {
      const prev = text.charCodeAt(i - 1);
      if (prev >= 0xd800 && prev <= 0xdbff) {
        ch = text.slice(i - 1, i + 1);
        i -= 1;
        const chBytes = utf8ByteLength(ch);
        if (accBytes + chBytes > maxBytes) {
          break;
        }
        accBytes += chBytes;
        startIndex = i;
        continue;
      }
    }
    const chBytes = utf8ByteLength(ch);
    if (accBytes + chBytes > maxBytes) {
      break;
    }
    accBytes += chBytes;
    startIndex = i;
  }
  return text.slice(startIndex);
}

/**
 * 单终端实例的有界 ANSI 环形缓冲。
 */
export class BoundedAnsiBuffer {
  private readonly maxLines: number;
  private readonly maxBytes: number;
  private readonly chunks: ChunkEntry[] = [];
  private totalBytes = 0;
  private totalNewlines = 0;
  private droppedBytes = 0;
  private droppedLines = 0;

  constructor(options: AnsiBufferOptions = {}) {
    this.maxLines = Math.max(1, options.maxLines ?? DEFAULT_MAX_LINES);
    this.maxBytes = Math.max(64, options.maxBytes ?? DEFAULT_MAX_BYTES);
  }

  append(rawChunk: string): void {
    if (!rawChunk) {
      return;
    }

    let text = rawChunk;
    let bytes = utf8ByteLength(text);

    if (bytes > this.maxBytes) {
      const trimmed = sliceTailByBytes(text, this.maxBytes);
      const trimmedBytes = utf8ByteLength(trimmed);
      this.droppedBytes += bytes - trimmedBytes;
      this.droppedLines += countNewlines(text) - countNewlines(trimmed);
      text = trimmed;
      bytes = trimmedBytes;
    }

    const newlines = countNewlines(text);
    this.chunks.push({ text, bytes, newlines });
    this.totalBytes += bytes;
    this.totalNewlines += newlines;

    this.evictOverflow();
  }

  clear(): void {
    this.chunks.length = 0;
    this.totalBytes = 0;
    this.totalNewlines = 0;
  }

  getRawText(): string {
    if (this.chunks.length === 0) {
      return "";
    }
    return this.chunks.map((c) => c.text).join("");
  }

  getPlainText(maxChars?: number): string {
    const raw = this.getRawText();
    if (!raw) {
      return "";
    }
    return stripAnsiToPlainText(raw, maxChars);
  }

  getLines(maxLines = this.maxLines): readonly string[] {
    const plain = this.getPlainText();
    if (!plain) {
      return [];
    }
    const allLines = plain.split("\n");
    if (allLines.length <= maxLines) {
      return allLines;
    }
    return allLines.slice(allLines.length - maxLines);
  }

  getStats(): AnsiBufferStats {
    const lineCount = this.chunks.length === 0 ? 0 : this.totalNewlines + 1;
    return Object.freeze({
      totalBytes: this.totalBytes,
      lineCount,
      droppedBytes: this.droppedBytes,
      droppedLines: this.droppedLines,
      maxBytes: this.maxBytes,
      maxLines: this.maxLines,
    });
  }

  private evictOverflow(): void {
    while (
      this.chunks.length > 1 &&
      (this.totalBytes > this.maxBytes || this.totalNewlines + 1 > this.maxLines)
    ) {
      const oldest = this.chunks.shift();
      if (!oldest) {
        break;
      }
      this.totalBytes -= oldest.bytes;
      this.totalNewlines -= oldest.newlines;
      this.droppedBytes += oldest.bytes;
      this.droppedLines += oldest.newlines;
    }

    // 若仅剩最后 1 个 chunk 但换行数仍超限，则按行截断该 chunk 头部
    if (this.chunks.length === 1 && this.totalNewlines + 1 > this.maxLines) {
      const only = this.chunks[0];
      if (only) {
        const parts = only.text.split("\n");
        if (parts.length > this.maxLines) {
          const dropCount = parts.length - this.maxLines;
          const keptText = parts.slice(dropCount).join("\n");
          const keptBytes = utf8ByteLength(keptText);
          const keptNewlines = countNewlines(keptText);
          this.droppedBytes += only.bytes - keptBytes;
          this.droppedLines += dropCount;
          only.text = keptText;
          only.bytes = keptBytes;
          only.newlines = keptNewlines;
          this.totalBytes = keptBytes;
          this.totalNewlines = keptNewlines;
        }
      }
    }
  }
}

export interface AnsiBatchQueueOptions {
  readonly flushIntervalMs?: number;
  readonly onFlush: (combinedChunk: string) => void;
}

export interface AnsiBatchQueue extends Disposable {
  enqueue(chunk: string): void;
  flush(): void;
  pendingCount(): number;
}

/**
 * 高频流式输出合帧队列：在短时间窗口内合并多个 PTY 输出分片，减少终端写入与 React 刷新频次。
 */
export function createAnsiBatchQueue(options: AnsiBatchQueueOptions): AnsiBatchQueue {
  const intervalMs = Math.max(0, options.flushIntervalMs ?? 16);
  const pending: string[] = [];
  let timer: ReturnType<typeof setTimeout> | null = null;
  let disposed = false;

  const cancelTimer = () => {
    if (timer !== null) {
      clearTimeout(timer);
      timer = null;
    }
  };

  const flush = () => {
    cancelTimer();
    if (disposed || pending.length === 0) {
      return;
    }
    const combined = pending.join("");
    pending.length = 0;
    options.onFlush(combined);
  };

  const enqueue = (chunk: string) => {
    if (disposed || !chunk) {
      return;
    }
    pending.push(chunk);
    if (intervalMs === 0) {
      flush();
      return;
    }
    if (timer === null) {
      timer = setTimeout(flush, intervalMs);
    }
  };

  const disposer = toDisposable(() => {
    disposed = true;
    cancelTimer();
    pending.length = 0;
  });

  return {
    enqueue,
    flush,
    pendingCount: () => pending.length,
    dispose: () => disposer.dispose(),
  };
}

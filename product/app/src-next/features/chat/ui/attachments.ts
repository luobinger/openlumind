/**
 * 图片与文件附件真实管线（`features/chat/ui/attachments.ts`）。
 * - 对接真实 `core/ipc` (`read_file_data_url` / `read_text_file`)，零假数据；
 * - 浏览器端自动使用 Canvas 缩放/压缩超大图片，防止炸穿 2MB 会话快照；
 * - 构建兼容 OpenAI 多模态协议的 `content` 数组（`image_url` + `text`）。
 * 依赖边界：纯 TS，不导入 `@/shared` 顶层 JSX 桶。
 */

import { ipc } from "../../../core/ipc";
import type { ChatMessageAttachment } from "../engine";

export type ChatAttachment = ChatMessageAttachment;
export type ChatAttachmentKind = ChatMessageAttachment["kind"];

export type ChatContentPart =
  | { readonly type: "text"; readonly text: string }
  | { readonly type: "image_url"; readonly image_url: { readonly url: string } };

export type ChatMessageContent = string | readonly ChatContentPart[];

export interface AttachmentFilePort {
  readFileDataUrl(path: string): Promise<string>;
  readTextFile(path: string): Promise<string>;
}

export interface CompressImageOptions {
  readonly maxDimension?: number;
  readonly maxBytes?: number;
  readonly initialQuality?: number;
  readonly minQuality?: number;
}

export interface AttachmentValidationResult {
  readonly ok: boolean;
  readonly reason?: string;
}

export const MAX_ATTACHMENT_COUNT = 8;
export const MAX_IMAGE_DIMENSION = 1280;
export const MAX_IMAGE_BYTES = 512 * 1024; // 512 KB per compressed image
export const MAX_TOTAL_ATTACHMENTS_BYTES = 1_500_000; // < 2 MB snapshot budget
export const MAX_TEXT_FILE_BYTES = 256 * 1024; // 256 KB raw text excerpt
export const MAX_SOURCE_IMAGE_BYTES = 20 * 1024 * 1024; // 20 MB before compression

const EXTENSION_MIME_MAP: Readonly<Record<string, string>> = {
  png: "image/png",
  jpg: "image/jpeg",
  jpeg: "image/jpeg",
  gif: "image/gif",
  webp: "image/webp",
  bmp: "image/bmp",
  svg: "image/svg+xml",
  ico: "image/x-icon",
  avif: "image/avif",
  txt: "text/plain",
  md: "text/markdown",
  markdown: "text/markdown",
  json: "application/json",
  js: "text/javascript",
  mjs: "text/javascript",
  cjs: "text/javascript",
  ts: "text/typescript",
  tsx: "text/tsx",
  jsx: "text/jsx",
  css: "text/css",
  html: "text/html",
  htm: "text/html",
  xml: "application/xml",
  yaml: "application/yaml",
  yml: "application/yaml",
  toml: "application/toml",
  csv: "text/csv",
  tsv: "text/tab-separated-values",
  py: "text/x-python",
  rs: "text/x-rust",
  go: "text/x-go",
  java: "text/x-java",
  sh: "text/x-shellscript",
  zsh: "text/x-shellscript",
  sql: "application/sql",
  log: "text/plain",
  pdf: "application/pdf",
};

const TEXT_EXTENSIONS = new Set([
  "txt",
  "md",
  "markdown",
  "json",
  "js",
  "mjs",
  "cjs",
  "ts",
  "tsx",
  "jsx",
  "css",
  "html",
  "htm",
  "xml",
  "yaml",
  "yml",
  "toml",
  "csv",
  "tsv",
  "py",
  "rs",
  "go",
  "java",
  "c",
  "cc",
  "cpp",
  "h",
  "hpp",
  "sh",
  "zsh",
  "bash",
  "sql",
  "log",
  "ini",
  "conf",
  "env",
  "gitignore",
  "dockerfile",
  "makefile",
]);

function generateAttachmentId(): string {
  if (typeof globalThis.crypto?.randomUUID === "function") {
    return `att_${globalThis.crypto.randomUUID().slice(0, 12)}`;
  }
  return `att_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 8)}`;
}

export function extractFileName(filePath: string): string {
  const normalized = filePath.replace(/\\/g, "/");
  const idx = normalized.lastIndexOf("/");
  return idx >= 0 ? normalized.slice(idx + 1) || normalized : normalized;
}

function getExtension(name: string): string {
  const base = extractFileName(name);
  const dot = base.lastIndexOf(".");
  if (dot <= 0 || dot === base.length - 1) {
    return base.toLowerCase();
  }
  return base.slice(dot + 1).toLowerCase();
}

export function inferMimeType(name: string, fallback?: string): string {
  const ext = getExtension(name);
  if (ext && EXTENSION_MIME_MAP[ext]) {
    return EXTENSION_MIME_MAP[ext];
  }
  if (fallback && fallback.trim()) {
    return fallback.trim();
  }
  return "application/octet-stream";
}

export function isImageMimeOrName(mimeType: string, name: string): boolean {
  const normalizedMime = mimeType.trim().toLowerCase();
  if (normalizedMime.startsWith("image/")) {
    return true;
  }
  const ext = getExtension(name);
  return (
    ext === "png" ||
    ext === "jpg" ||
    ext === "jpeg" ||
    ext === "gif" ||
    ext === "webp" ||
    ext === "bmp" ||
    ext === "svg" ||
    ext === "avif"
  );
}

export function isTextLikeAttachment(mimeType: string, name: string): boolean {
  const normalized = mimeType.trim().toLowerCase();
  if (
    normalized.startsWith("text/") ||
    normalized === "application/json" ||
    normalized === "application/xml" ||
    normalized === "application/yaml" ||
    normalized === "application/toml" ||
    normalized === "application/sql" ||
    normalized === "application/javascript" ||
    normalized === "application/typescript"
  ) {
    return true;
  }
  return TEXT_EXTENSIONS.has(getExtension(name));
}

export function estimateDataUrlBytes(dataUrl: string): number {
  const commaIdx = dataUrl.indexOf(",");
  if (commaIdx < 0) return dataUrl.length;
  const header = dataUrl.slice(0, commaIdx);
  const payload = dataUrl.slice(commaIdx + 1);
  if (/;base64/i.test(header)) {
    const padding = payload.endsWith("==") ? 2 : payload.endsWith("=") ? 1 : 0;
    return Math.max(0, Math.floor((payload.length * 3) / 4) - padding);
  }
  return new TextEncoder().encode(payload).byteLength;
}

export function estimateAttachmentBytes(attachment: ChatAttachment): number {
  let bytes = 0;
  if (attachment.dataUrl) {
    bytes += estimateDataUrlBytes(attachment.dataUrl);
  }
  if (attachment.textContent) {
    bytes += new TextEncoder().encode(attachment.textContent).byteLength;
  }
  return bytes || attachment.sizeBytes || 0;
}

export function estimateTotalAttachmentsBytes(
  attachments: readonly ChatAttachment[],
): number {
  let total = 0;
  for (const item of attachments) {
    total += estimateAttachmentBytes(item);
  }
  return total;
}

export function formatAttachmentSize(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return "0 B";
  if (bytes < 1024) return `${Math.round(bytes)} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(bytes >= 10 * 1024 ? 0 : 1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

export function validateAttachmentBatch(
  existing: readonly ChatAttachment[],
  incoming: readonly ChatAttachment[],
  maxCount = MAX_ATTACHMENT_COUNT,
  maxTotalBytes = MAX_TOTAL_ATTACHMENTS_BYTES,
): AttachmentValidationResult {
  if (existing.length + incoming.length > maxCount) {
    return {
      ok: false,
      reason: `最多只能附加 ${maxCount} 个文件或图片`,
    };
  }
  const totalBytes =
    estimateTotalAttachmentsBytes(existing) + estimateTotalAttachmentsBytes(incoming);
  if (totalBytes > maxTotalBytes) {
    return {
      ok: false,
      reason: `附件总大小 (${formatAttachmentSize(totalBytes)}) 超出快照安全上限 (${formatAttachmentSize(maxTotalBytes)})`,
    };
  }
  return { ok: true };
}

/**
 * 在浏览器环境中按最大边长与体积上限压缩图片 dataURL；
 * Node/无 DOM 环境原样返回并标记 `compressed: false`。
 */
export async function compressImageDataUrl(
  dataUrl: string,
  options: CompressImageOptions = {},
): Promise<{ dataUrl: string; mimeType: string; sizeBytes: number; compressed: boolean }> {
  const maxDimension = options.maxDimension ?? MAX_IMAGE_DIMENSION;
  const maxBytes = options.maxBytes ?? MAX_IMAGE_BYTES;
  const initialQuality = options.initialQuality ?? 0.85;
  const minQuality = options.minQuality ?? 0.45;

  const originalBytes = estimateDataUrlBytes(dataUrl);
  const mimeMatch = /^data:([^;,]+)/i.exec(dataUrl);
  const originalMime = mimeMatch?.[1]?.toLowerCase() || "image/png";

  // SVG / GIF 动图或已足够小的图片跳过重编码
  if (originalMime === "image/svg+xml" || originalBytes <= maxBytes) {
    return {
      dataUrl,
      mimeType: originalMime,
      sizeBytes: originalBytes,
      compressed: false,
    };
  }

  if (
    typeof document === "undefined" ||
    typeof Image === "undefined" ||
    typeof document.createElement !== "function"
  ) {
    return {
      dataUrl,
      mimeType: originalMime,
      sizeBytes: originalBytes,
      compressed: false,
    };
  }

  try {
    const img = await new Promise<HTMLImageElement>((resolve, reject) => {
      const el = new Image();
      el.onload = () => resolve(el);
      el.onerror = () => reject(new Error("图片解码失败"));
      el.src = dataUrl;
    });

    let targetW = img.naturalWidth || img.width || 1;
    let targetH = img.naturalHeight || img.height || 1;
    if (targetW > maxDimension || targetH > maxDimension) {
      const scale = Math.min(maxDimension / targetW, maxDimension / targetH);
      targetW = Math.max(1, Math.round(targetW * scale));
      targetH = Math.max(1, Math.round(targetH * scale));
    }

    const canvas = document.createElement("canvas");
    canvas.width = targetW;
    canvas.height = targetH;
    const ctx = canvas.getContext("2d");
    if (!ctx) {
      return {
        dataUrl,
        mimeType: originalMime,
        sizeBytes: originalBytes,
        compressed: false,
      };
    }
    // JPEG 不保留透明度，先垫白以免透明截图整片变黑（对齐原版 ol_chat_media.js）。
    ctx.fillStyle = "#ffffff";
    ctx.fillRect(0, 0, targetW, targetH);
    ctx.drawImage(img, 0, 0, targetW, targetH);

    const outMime = "image/jpeg";
    let quality = initialQuality;
    let bestUrl = canvas.toDataURL(outMime, quality);
    let bestBytes = estimateDataUrlBytes(bestUrl);

    while (bestBytes > maxBytes && quality > minQuality) {
      quality = Math.max(minQuality, Number((quality - 0.12).toFixed(2)));
      const candidate = canvas.toDataURL(outMime, quality);
      const candidateBytes = estimateDataUrlBytes(candidate);
      bestUrl = candidate;
      bestBytes = candidateBytes;
      if (quality <= minQuality) break;
    }

    // 若仍超过上限，继续按 0.75 倍缩放一次
    if (bestBytes > maxBytes && (targetW > 480 || targetH > 480)) {
      const scaledW = Math.max(1, Math.round(targetW * 0.7));
      const scaledH = Math.max(1, Math.round(targetH * 0.7));
      canvas.width = scaledW;
      canvas.height = scaledH;
      ctx.fillStyle = "#ffffff";
      ctx.fillRect(0, 0, scaledW, scaledH);
      ctx.drawImage(img, 0, 0, scaledW, scaledH);
      const shrunk = canvas.toDataURL(outMime, minQuality);
      const shrunkBytes = estimateDataUrlBytes(shrunk);
      if (shrunkBytes < bestBytes) {
        bestUrl = shrunk;
        bestBytes = shrunkBytes;
      }
    }

    if (bestBytes < originalBytes) {
      return {
        dataUrl: bestUrl,
        mimeType: outMime,
        sizeBytes: bestBytes,
        compressed: true,
      };
    }
    return {
      dataUrl,
      mimeType: originalMime,
      sizeBytes: originalBytes,
      compressed: false,
    };
  } catch {
    return {
      dataUrl,
      mimeType: originalMime,
      sizeBytes: originalBytes,
      compressed: false,
    };
  }
}

export function createDefaultAttachmentFilePort(): AttachmentFilePort {
  return {
    readFileDataUrl: (path) => ipc.files.readFileDataUrl({ path }),
    readTextFile: (path) => ipc.files.readTextFile({ path }),
  };
}

/**
 * 通过真实 Rust IPC (`read_file_data_url` / `read_text_file`) 从本地路径构造附件。
 */
export async function loadAttachmentFromPath(
  path: string,
  port: AttachmentFilePort = createDefaultAttachmentFilePort(),
  compressOptions?: CompressImageOptions,
): Promise<ChatAttachment> {
  const trimmedPath = path.trim();
  if (!trimmedPath) {
    throw new Error("附件路径为空");
  }
  const name = extractFileName(trimmedPath);
  const guessedMime = inferMimeType(name);

  if (isImageMimeOrName(guessedMime, name)) {
    const rawDataUrl = await port.readFileDataUrl(trimmedPath);
    const compressed = await compressImageDataUrl(rawDataUrl, compressOptions);
    return {
      id: generateAttachmentId(),
      kind: "image",
      name,
      mimeType: compressed.mimeType || guessedMime,
      sizeBytes: compressed.sizeBytes,
      dataUrl: compressed.dataUrl,
      path: trimmedPath,
      compressed: compressed.compressed,
    };
  }

  if (isTextLikeAttachment(guessedMime, name)) {
    const rawText = await port.readTextFile(trimmedPath);
    const encoded = new TextEncoder().encode(rawText);
    const clipped =
      encoded.byteLength > MAX_TEXT_FILE_BYTES
        ? `${rawText.slice(0, MAX_TEXT_FILE_BYTES)}\n\n...(内容已截断，原始大小 ${formatAttachmentSize(encoded.byteLength)})`
        : rawText;
    return {
      id: generateAttachmentId(),
      kind: "file",
      name,
      mimeType: guessedMime,
      sizeBytes: encoded.byteLength,
      textContent: clipped,
      path: trimmedPath,
    };
  }

  const dataUrl = await port.readFileDataUrl(trimmedPath);
  const sizeBytes = estimateDataUrlBytes(dataUrl);
  return {
    id: generateAttachmentId(),
    kind: "file",
    name,
    mimeType: guessedMime,
    sizeBytes,
    path: trimmedPath,
    dataUrl: sizeBytes <= MAX_IMAGE_BYTES ? dataUrl : undefined,
  };
}

export async function loadAttachmentsFromPaths(
  paths: readonly string[],
  port: AttachmentFilePort = createDefaultAttachmentFilePort(),
  compressOptions?: CompressImageOptions,
): Promise<ChatAttachment[]> {
  const results: ChatAttachment[] = [];
  for (const path of paths) {
    results.push(await loadAttachmentFromPath(path, port, compressOptions));
  }
  return results;
}

function readFileAsDataUrl(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => {
      if (typeof reader.result === "string") {
        resolve(reader.result);
      } else {
        reject(new Error("无法读取文件内容为 data URL"));
      }
    };
    reader.onerror = () => reject(reader.error ?? new Error("文件读取失败"));
    reader.readAsDataURL(file);
  });
}

function readFileAsText(file: File): Promise<string> {
  if (typeof file.text === "function") {
    return file.text();
  }
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => {
      if (typeof reader.result === "string") {
        resolve(reader.result);
      } else {
        reject(new Error("无法读取文本文件内容"));
      }
    };
    reader.onerror = () => reject(reader.error ?? new Error("文本读取失败"));
    reader.readAsText(file);
  });
}

/**
 * 从浏览器 `File` 对象（`<input type="file">` / 粘贴 / 拖拽）构造附件。
 */
export async function loadAttachmentFromFile(
  file: File,
  compressOptions?: CompressImageOptions,
): Promise<ChatAttachment> {
  const name = file.name || "attachment";
  const mimeType = inferMimeType(name, file.type);

  if (isImageMimeOrName(mimeType, name)) {
    if (file.size > MAX_SOURCE_IMAGE_BYTES) {
      throw new Error(`图片 ${name} 超过 ${formatAttachmentSize(MAX_SOURCE_IMAGE_BYTES)} 上限`);
    }
    const rawDataUrl = await readFileAsDataUrl(file);
    const compressed = await compressImageDataUrl(rawDataUrl, compressOptions);
    return {
      id: generateAttachmentId(),
      kind: "image",
      name,
      mimeType: compressed.mimeType || mimeType,
      sizeBytes: compressed.sizeBytes,
      dataUrl: compressed.dataUrl,
      compressed: compressed.compressed,
    };
  }

  if (isTextLikeAttachment(mimeType, name)) {
    const rawText = await readFileAsText(file);
    const clipped =
      rawText.length > MAX_TEXT_FILE_BYTES
        ? `${rawText.slice(0, MAX_TEXT_FILE_BYTES)}\n\n...(内容已截断，原始大小 ${formatAttachmentSize(file.size)})`
        : rawText;
    return {
      id: generateAttachmentId(),
      kind: "file",
      name,
      mimeType,
      sizeBytes: file.size || new TextEncoder().encode(rawText).byteLength,
      textContent: clipped,
    };
  }

  return {
    id: generateAttachmentId(),
    kind: "file",
    name,
    mimeType,
    sizeBytes: file.size,
  };
}

/**
 * 将文本与附件序列化为兼容 OpenAI Chat Completions 的 `content`。
 * - 无图片附件时：返回纯字符串（包含文本文件摘录或附件元数据，保持兼容）；
 * - 含图片附件时：返回多模态内容数组 `[{ type: "text", text }, { type: "image_url", image_url: { url } }, ...]`。
 */
export function buildChatContentParts(
  text: string,
  attachments?: readonly ChatAttachment[],
): ChatMessageContent {
  const trimmed = text.trim();
  if (!attachments || attachments.length === 0) {
    return trimmed;
  }

  const fileBlocks: string[] = [];
  const imageUrls: string[] = [];

  for (const att of attachments) {
    if (att.kind === "image" && att.dataUrl) {
      imageUrls.push(att.dataUrl);
    } else if (att.kind === "file" && att.textContent) {
      fileBlocks.push(`[附件: ${att.name}]\n\`\`\`\n${att.textContent}\n\`\`\``);
    } else {
      fileBlocks.push(`[附件: ${att.name} (${att.mimeType}, ${formatAttachmentSize(att.sizeBytes)})]`);
    }
  }

  const combinedText = [trimmed, ...fileBlocks].filter(Boolean).join("\n\n");

  if (imageUrls.length === 0) {
    return combinedText;
  }

  const parts: ChatContentPart[] = [];
  if (combinedText) {
    parts.push({ type: "text", text: combinedText });
  }
  for (const url of imageUrls) {
    parts.push({ type: "image_url", image_url: { url } });
  }
  return parts;
}

export function extractPlainTextFromContent(content: ChatMessageContent): string {
  if (typeof content === "string") {
    return content;
  }
  return content
    .filter((part): part is { readonly type: "text"; readonly text: string } => part.type === "text")
    .map((part) => part.text)
    .join("\n");
}

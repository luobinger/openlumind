/**
 * OpenLumind 独立本地测试预览调试桥宿主端控制器（纯 TS，脱离 React）。
 *
 * 与单一自有脚本 `./preview-bridge.js` 配对使用：
 * - 严格只允许本地回环 HTTP(S) 测试预览地址（localhost / 127.0.0.1 / 0.0.0.0 / [::1]）；
 * - 收发消息均校验 exact origin 与 `event.source === iframe.contentWindow`，禁止 `"*"` 广播；
 * - 日志与拾取元素做长度裁剪与凭据脱敏，不收集 cookie / storage / 表单值；
 * - 模块级监听器与控制器实例分离，保证 `dispose()` 干净释放，绝不随渲染叠加。
 *
 * 依赖边界：仅依赖 `shared/disposable`，不依赖 React 或其他 `features/*`。
 */

import { DisposableStore, toDisposable, type Disposable } from "../../shared/disposable";

export const PREVIEW_BRIDGE_KEY = "__openlumind";
export const PREVIEW_BRIDGE_GLOBAL_FLAG = "__openlumindPreviewBridge";
export const PREVIEW_LAST_LOCAL_URL_KEY = "openlumind.preview.last-local-url";
export const PREVIEW_BRIDGE_MAX_LOGS = 200;

const LOOPBACK_HOST_RE = /^(localhost|127\.0\.0\.1|0\.0\.0\.0|\[::1\]|::1)$/i;
const UNSAFE_PREVIEW_PROTOCOLS = new Set([
  "javascript:",
  "vbscript:",
  "data:",
  "file:",
  "blob:",
  "tauri:",
]);

export type PreviewLogLevel = "info" | "warn" | "error";

export interface PreviewLogEntry {
  readonly id: number;
  readonly level: PreviewLogLevel;
  readonly message: string;
  readonly source: string;
  readonly timestamp: number;
}

export interface PreviewSourceLocation {
  readonly file: string;
  readonly line: number;
}

export interface PreviewPickedElement {
  readonly tag: string;
  readonly selector: string;
  readonly text: string;
  readonly cls: string;
  readonly isLeaf: boolean;
  readonly source: PreviewSourceLocation | null;
  readonly color: string;
  readonly background: string;
  readonly fontSize: string;
  readonly fontWeight: string;
  readonly padding: string;
  readonly margin: string;
  readonly borderRadius: string;
  readonly size: string;
  readonly outerHTML: string;
}

export type PreviewBridgeIncomingMessage =
  | { readonly kind: "preview-ready" }
  | {
      readonly kind: "preview-log";
      readonly level: PreviewLogLevel;
      readonly message: string;
      readonly source: string;
    }
  | {
      readonly kind: "preview-picked";
      readonly element: PreviewPickedElement | null;
    };

export type PreviewBridgeOutgoingCommand =
  | { readonly kind: "preview-handshake" }
  | { readonly kind: "preview-pick"; readonly on: boolean };

export interface PreviewBridgeMessageEventLike {
  readonly origin: string;
  readonly source: unknown;
  readonly data: unknown;
}

export interface PreviewBridgeTargetWindowLike {
  postMessage(message: unknown, targetOrigin: string): void;
}

export interface PreviewBridgeSnapshot {
  readonly bridgeSeen: boolean;
  readonly picking: boolean;
  readonly previewUrl: string;
  readonly logs: readonly PreviewLogEntry[];
  readonly lastPicked: PreviewPickedElement | null;
}

export function isLocalPreviewUrl(rawUrl: string): boolean {
  if (typeof rawUrl !== "string") return false;
  let parsed: URL;
  try {
    parsed = new URL(rawUrl.trim());
  } catch {
    return false;
  }
  if (parsed.protocol !== "http:" && parsed.protocol !== "https:") return false;
  return LOOPBACK_HOST_RE.test(parsed.hostname);
}

/**
 * 规范化预览地址栏输入：
 * - 拒绝非 http(s) 协议（防止注入应用源）；
 * - 识别纯端口号（`3000`）与端口号带路径（`5174/index.html`）；
 * - 将 `0.0.0.0` 归一化为 `127.0.0.1` 以便跨平台访问；
 * - 省略协议的公网域名默认走 `https://`。
 */
export function normalizePreviewUrl(rawInput: string | null | undefined, baseUrl = ""): string {
  if (typeof rawInput !== "string") return "";
  const trimmed = rawInput.trim();
  if (!trimmed || trimmed === "://") return "";

  const schemeMatch = /^([a-zA-Z][a-zA-Z0-9+.-]*:)/.exec(trimmed);
  if (schemeMatch && schemeMatch[1]) {
    const scheme = schemeMatch[1].toLowerCase();
    if (UNSAFE_PREVIEW_PROTOCOLS.has(scheme)) {
      return "";
    }
  }

  let candidate = trimmed;
  if (/^\d{1,5}(?:[/?#].*)?$/.test(trimmed)) {
    const portPart = trimmed.match(/^\d{1,5}/)?.[0] ?? "";
    const portNum = Number(portPart);
    if (!Number.isInteger(portNum) || portNum <= 0 || portNum > 65535) return "";
    candidate = `http://localhost:${trimmed}`;
  } else if (trimmed.startsWith("/")) {
    if (!baseUrl) return "";
    try {
      const resolved = new URL(trimmed, baseUrl);
      if (resolved.protocol !== "http:" && resolved.protocol !== "https:") return "";
      return resolved.href;
    } catch {
      return "";
    }
  } else if (!/^https?:\/\//i.test(trimmed)) {
    if (/^[a-zA-Z][a-zA-Z0-9+.-]*:/.test(trimmed)) {
      // 非 http(s) 协议（如 ftp: 等）且未匹配 hostname:port
      if (!/^(?:localhost|127\.0\.0\.1|0\.0\.0\.0|\[::1\]):\d+/i.test(trimmed)) {
        return "";
      }
      candidate = `http://${trimmed}`;
    } else if (/^(?:localhost|127\.0\.0\.1|0\.0\.0\.0|\[::1\])(?::\d+)?(?:[/?#].*)?$/i.test(trimmed)) {
      candidate = `http://${trimmed}`;
    } else {
      candidate = `https://${trimmed}`;
    }
  }

  let parsed: URL;
  try {
    parsed = new URL(candidate);
  } catch {
    return "";
  }
  if (parsed.protocol !== "http:" && parsed.protocol !== "https:") return "";

  if (parsed.hostname === "0.0.0.0") {
    parsed.hostname = "127.0.0.1";
  }
  return parsed.href;
}

export function redactPreviewLogText(input: unknown): string {
  const raw = String(input ?? "");
  return raw
    .replace(/\bBearer\s+[A-Za-z0-9._\-+/=]{8,}/gi, "Bearer [REDACTED]")
    .replace(/\bsk-[A-Za-z0-9_\-]{12,}/g, "[REDACTED_KEY]")
    .replace(
      /\b(password|passwd|secret|token|api[_-]?key|authorization|cookie)\s*([:=])\s*([^\s&,;]+)/gi,
      "$1$2[REDACTED]",
    );
}

function sanitizeSourceLocation(raw: unknown): PreviewSourceLocation | null {
  if (!raw || typeof raw !== "object") return null;
  const obj = raw as Record<string, unknown>;
  if (typeof obj.file !== "string" || !obj.file.trim()) return null;
  const line = typeof obj.line === "number" && Number.isFinite(obj.line) ? Math.max(0, Math.floor(obj.line)) : 0;
  return { file: redactPreviewLogText(obj.file).slice(0, 300), line };
}

function sanitizePickedElement(raw: unknown): PreviewPickedElement | null {
  if (raw === null) return null;
  if (!raw || typeof raw !== "object") return null;
  const obj = raw as Record<string, unknown>;
  if (typeof obj.tag !== "string" || typeof obj.selector !== "string") return null;
  return {
    tag: obj.tag.slice(0, 64),
    selector: obj.selector.slice(0, 400),
    text: redactPreviewLogText(typeof obj.text === "string" ? obj.text : "").slice(0, 200),
    cls: typeof obj.cls === "string" ? obj.cls.slice(0, 200) : "",
    isLeaf: obj.isLeaf === true,
    source: sanitizeSourceLocation(obj.source),
    color: typeof obj.color === "string" ? obj.color.slice(0, 64) : "",
    background: typeof obj.background === "string" ? obj.background.slice(0, 64) : "",
    fontSize: typeof obj.fontSize === "string" ? obj.fontSize.slice(0, 32) : "",
    fontWeight: typeof obj.fontWeight === "string" ? obj.fontWeight.slice(0, 32) : "",
    padding: typeof obj.padding === "string" ? obj.padding.slice(0, 64) : "",
    margin: typeof obj.margin === "string" ? obj.margin.slice(0, 64) : "",
    borderRadius: typeof obj.borderRadius === "string" ? obj.borderRadius.slice(0, 64) : "",
    size: typeof obj.size === "string" ? obj.size.slice(0, 40) : "",
    outerHTML: redactPreviewLogText(typeof obj.outerHTML === "string" ? obj.outerHTML : "").slice(0, 400),
  };
}

/**
 * 严格校验子帧发来的预览桥消息：
 * - 必须来自预期的 iframe contentWindow；
 * - expectedPreviewUrl 必须是本地回环 HTTP(S) 且 origin 精确匹配 event.origin；
 * - 必须携带自有协议标记 `__openlumind`。
 */
export function parsePreviewBridgeMessage(
  event: PreviewBridgeMessageEventLike,
  expectedSource: unknown,
  expectedPreviewUrl: string,
): PreviewBridgeIncomingMessage | null {
  if (!expectedSource || event.source !== expectedSource) return null;
  if (!isLocalPreviewUrl(expectedPreviewUrl)) return null;

  let expectedOrigin: string;
  try {
    expectedOrigin = new URL(expectedPreviewUrl.trim()).origin;
  } catch {
    return null;
  }
  if (!event.origin || event.origin === "null" || event.origin !== expectedOrigin) {
    return null;
  }

  const data = event.data;
  if (!data || typeof data !== "object") return null;
  const record = data as Record<string, unknown>;
  const kind = record[PREVIEW_BRIDGE_KEY];

  if (kind === "preview-ready") {
    return { kind: "preview-ready" };
  }

  if (kind === "preview-log") {
    const rawLevel = record.level;
    const level: PreviewLogLevel =
      rawLevel === "error" || rawLevel === "warn" || rawLevel === "info" ? rawLevel : "info";
    const message = redactPreviewLogText(record.msg).slice(0, 600);
    const source = redactPreviewLogText(record.src).slice(0, 240);
    return { kind: "preview-log", level, message, source };
  }

  if (kind === "preview-picked") {
    if (record.el === null) {
      return { kind: "preview-picked", element: null };
    }
    const element = sanitizePickedElement(record.el);
    if (!element) return null;
    return { kind: "preview-picked", element };
  }

  return null;
}

/**
 * 向本地预览子帧发送控制命令（仅限本地回环精确 origin，禁止 `"*"`）。
 */
export function sendPreviewBridgeCommand(
  frameWindow: PreviewBridgeTargetWindowLike | null | undefined,
  targetUrl: string,
  command: PreviewBridgeOutgoingCommand,
): boolean {
  if (!frameWindow || typeof frameWindow.postMessage !== "function") return false;
  if (!isLocalPreviewUrl(targetUrl)) return false;

  let targetOrigin: string;
  try {
    targetOrigin = new URL(targetUrl.trim()).origin;
  } catch {
    return false;
  }

  const payload: Record<string, unknown> = {
    [PREVIEW_BRIDGE_KEY]: command.kind,
  };
  if (command.kind === "preview-pick") {
    payload.on = command.on;
  }
  frameWindow.postMessage(payload, targetOrigin);
  return true;
}

/**
 * 将拾取到的元素描述格式化为给 AI / 开发者参考的上下文说明。
 * 有源码定位时直接给出文件:行；无源码定位时明确提醒不要照抄 computed 值。
 */
export function formatPickedElementContext(element: PreviewPickedElement | null | undefined): string {
  if (!element) return "";
  const lines = [
    `元素：<${element.tag}> (${element.size})`,
    `选择器：${element.selector}`,
  ];
  if (element.cls) lines.push(`类名：${element.cls}`);
  if (element.text) lines.push(`文本：${element.text}`);
  if (element.source) {
    const loc = element.source.line > 0 ? `${element.source.file}:${element.source.line}` : element.source.file;
    lines.push(`源码：${loc}`);
    lines.push("有源码定位，直接改那一处。");
  } else {
    lines.push("未检测到源码定位。别照着上面的 computed 值硬写，先搜索组件/样式源定义。");
  }
  lines.push(
    `计算样式：color=${element.color}; background=${element.background}; fontSize=${element.fontSize}; fontWeight=${element.fontWeight}; padding=${element.padding}; margin=${element.margin}; borderRadius=${element.borderRadius}`,
  );
  if (element.outerHTML) {
    lines.push(`片段：${element.outerHTML}`);
  }
  return lines.join("\n");
}

export interface PreviewStorageLike {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
  removeItem(key: string): void;
}

/**
 * 仅记住用户主动打开过的本地回环地址作为候选；读取时不自动导航。
 */
export function rememberLastLocalPreviewUrl(url: string, storage?: PreviewStorageLike | null): void {
  if (!isLocalPreviewUrl(url)) return;
  const target = storage ?? (typeof localStorage !== "undefined" ? localStorage : null);
  if (!target) return;
  try {
    target.setItem(PREVIEW_LAST_LOCAL_URL_KEY, url.trim());
  } catch {
    // 忽略隐私模式或配额异常
  }
}

export function readLastLocalPreviewUrl(storage?: PreviewStorageLike | null): string {
  const target = storage ?? (typeof localStorage !== "undefined" ? localStorage : null);
  if (!target) return "";
  try {
    const saved = target.getItem(PREVIEW_LAST_LOCAL_URL_KEY) ?? "";
    return isLocalPreviewUrl(saved) ? saved.trim() : "";
  } catch {
    return "";
  }
}

type SnapshotListener = (snapshot: PreviewBridgeSnapshot) => void;

export class PreviewBridgeHostController implements Disposable {
  private readonly disposables = new DisposableStore();
  private readonly listeners = new Set<SnapshotListener>();
  private frameWindow: PreviewBridgeTargetWindowLike | null = null;
  private previewUrl = "";
  private bridgeSeen = false;
  private picking = false;
  private logs: PreviewLogEntry[] = [];
  private lastPicked: PreviewPickedElement | null = null;
  private nextLogId = 1;
  private disposed = false;

  attachWindow(win?: Pick<Window, "addEventListener" | "removeEventListener"> | null): Disposable {
    const target = win ?? (typeof window !== "undefined" ? window : null);
    if (!target || typeof target.addEventListener !== "function" || this.disposed) {
      return toDisposable(() => {});
    }
    const handler = (event: MessageEvent) => {
      this.handleMessage({
        origin: event.origin,
        source: event.source,
        data: event.data,
      });
    };
    target.addEventListener("message", handler);
    const sub = toDisposable(() => target.removeEventListener("message", handler));
    this.disposables.add(sub);
    return sub;
  }

  attachFrame(frameWindow: PreviewBridgeTargetWindowLike | null, previewUrl: string): void {
    const normalized = isLocalPreviewUrl(previewUrl) ? previewUrl.trim() : "";
    const urlChanged = normalized !== this.previewUrl;
    this.frameWindow = normalized ? frameWindow : null;
    this.previewUrl = normalized;
    if (urlChanged) {
      this.bridgeSeen = false;
      this.picking = false;
      this.lastPicked = null;
      this.logs = [];
    }
    this.emit();
  }

  detachFrame(): void {
    this.frameWindow = null;
    this.bridgeSeen = false;
    this.picking = false;
    this.emit();
  }

  sendHandshake(): boolean {
    return sendPreviewBridgeCommand(this.frameWindow, this.previewUrl, {
      kind: "preview-handshake",
    });
  }

  setPicking(on: boolean): boolean {
    if (!this.bridgeSeen || !this.frameWindow || !isLocalPreviewUrl(this.previewUrl)) {
      this.picking = false;
      this.emit();
      return false;
    }
    const sent = sendPreviewBridgeCommand(this.frameWindow, this.previewUrl, {
      kind: "preview-pick",
      on,
    });
    this.picking = sent ? on : false;
    this.emit();
    return sent;
  }

  clearLogs(): void {
    this.logs = [];
    this.emit();
  }

  clearPicked(): void {
    this.lastPicked = null;
    this.emit();
  }

  handleMessage(event: PreviewBridgeMessageEventLike): boolean {
    if (this.disposed) return false;
    const parsed = parsePreviewBridgeMessage(event, this.frameWindow, this.previewUrl);
    if (!parsed) return false;

    if (parsed.kind === "preview-ready") {
      this.bridgeSeen = true;
      this.emit();
      return true;
    }
    if (parsed.kind === "preview-log") {
      this.bridgeSeen = true;
      const entry: PreviewLogEntry = {
        id: this.nextLogId++,
        level: parsed.level,
        message: parsed.message,
        source: parsed.source,
        timestamp: Date.now(),
      };
      this.logs = [...this.logs, entry].slice(-PREVIEW_BRIDGE_MAX_LOGS);
      this.emit();
      return true;
    }
    if (parsed.kind === "preview-picked") {
      this.bridgeSeen = true;
      this.picking = false;
      this.lastPicked = parsed.element;
      this.emit();
      return true;
    }
    return false;
  }

  getSnapshot(): PreviewBridgeSnapshot {
    return {
      bridgeSeen: this.bridgeSeen,
      picking: this.picking,
      previewUrl: this.previewUrl,
      logs: this.logs,
      lastPicked: this.lastPicked,
    };
  }

  subscribe(listener: SnapshotListener): () => void {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  }

  dispose(): void {
    if (this.disposed) return;
    this.disposed = true;
    this.disposables.dispose();
    this.frameWindow = null;
    this.bridgeSeen = false;
    this.picking = false;
    this.listeners.clear();
  }

  private emit(): void {
    const snap = this.getSnapshot();
    for (const listener of this.listeners) {
      listener(snap);
    }
  }
}

export function createPreviewBridgeHostController(): PreviewBridgeHostController {
  return new PreviewBridgeHostController();
}

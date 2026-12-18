/**
 * 内置原生子 WKWebView 浏览器执行器与双模链接路由器（纯 TS，脱离 React）。
 * 承接 `patch_browser_wave3.py` 会话作用域隔离、显式 Cookie 门控与 ADR-002 双模外链策略。
 * 依赖边界：仅依赖 `core/ipc`；禁止依赖 React、`features/git` 或其他 `features/*`。
 */

import { createTauriIpcTransport, ipc } from "../../core/ipc";
import type { BrowserState, JsonValue } from "../../core/ipc";

export interface BrowserSessionScope {
  readonly sessionId: string;
  readonly conversationId?: string;
  readonly allowCookies?: boolean;
}

export interface LinkOpenModifiers {
  readonly metaKey?: boolean;
  readonly ctrlKey?: boolean;
  readonly shiftKey?: boolean;
  readonly altKey?: boolean;
  readonly button?: number;
  readonly explicitExternal?: boolean;
}

export type LinkOpenAction = "embedded_panel" | "external_browser" | "reject";

export interface LinkOpenDecision {
  readonly action: LinkOpenAction;
  readonly url: string;
  readonly reason?: string;
}

export interface BrowserCookieOptions {
  readonly domain?: string | null;
  readonly url?: string | null;
  readonly includeValues?: boolean;
  readonly allowCookies?: boolean;
}

export interface BrowserExecutorPort {
  navigate(args: { url: string; on?: JsonValue | null }): Promise<BrowserState>;
  cookies(args?: {
    domain?: string | null;
    url?: string | null;
    includeValues?: boolean | null;
    on?: JsonValue | null;
  }): Promise<BrowserState>;
  paneTabs(args?: { on?: JsonValue | null; conv?: string | null }): Promise<JsonValue>;
  openExternal(url: string): Promise<void>;
}

const UNSAFE_PROTOCOLS = new Set([
  "javascript:",
  "vbscript:",
  "data:",
  "file:",
  "tauri:",
  "blob:",
]);

export function createDefaultBrowserExecutorPort(): BrowserExecutorPort {
  const rawTransport = createTauriIpcTransport();
  return {
    navigate: (args) => ipc.browser.navigate(args),
    cookies: (args) => ipc.browser.cookies(args),
    paneTabs: (args) => ipc.browserParity.browserPaneTabs(args),
    openExternal: async (url) => {
      await rawTransport.invoke("plugin:opener|open_url", { url });
    },
  };
}

/**
 * ADR-002 双模外链路由与协议安全守卫：
 * - 拦截 `javascript:` / `vbscript:` / `data:` / `file:` / `tauri:` 等非 http(s) 协议；
 * - 普通左键 `http(s):` → `"embedded_panel"`（右侧原生子 WKWebView 面板）；
 * - `⌘+Click` (`metaKey`) / `Ctrl+Click` / 中键 (`button === 1`) / 显式 `[↗]` → `"external_browser"`（系统默认 Chrome）。
 */
export function resolveLinkOpenAction(
  rawUrl: string,
  modifiers: LinkOpenModifiers = {},
): LinkOpenDecision {
  if (typeof rawUrl !== "string") {
    return { action: "reject", url: "", reason: "URL 必须是字符串" };
  }

  const trimmed = rawUrl.trim();
  if (!trimmed) {
    return { action: "reject", url: "", reason: "URL 不能为空" };
  }

  const schemeMatch = /^([a-zA-Z][a-zA-Z0-9+.-]*:)/.exec(trimmed);
  const rawScheme = schemeMatch?.[1];
  if (rawScheme) {
    const scheme = rawScheme.toLowerCase();
    if (UNSAFE_PROTOCOLS.has(scheme)) {
      return { action: "reject", url: trimmed, reason: `已拦截不安全协议: ${scheme}` };
    }
  }

  let parsed: URL;
  try {
    parsed = new URL(trimmed);
  } catch {
    return { action: "reject", url: trimmed, reason: "无效的 URL 格式" };
  }

  if (parsed.protocol !== "http:" && parsed.protocol !== "https:") {
    return {
      action: "reject",
      url: trimmed,
      reason: `仅允许 http/https 协议，已拒绝: ${parsed.protocol}`,
    };
  }

  const isMiddleClick = modifiers.button === 1;
  const isModifierClick =
    Boolean(modifiers.metaKey || modifiers.ctrlKey) &&
    !modifiers.shiftKey &&
    !modifiers.altKey;
  const isExplicitExternal = Boolean(modifiers.explicitExternal);

  if (isExplicitExternal || isMiddleClick || isModifierClick) {
    return {
      action: "external_browser",
      url: parsed.href,
    };
  }

  return {
    action: "embedded_panel",
    url: parsed.href,
  };
}

export function assertValidBrowserScope(
  scope: BrowserSessionScope | null | undefined,
): asserts scope is BrowserSessionScope {
  if (!scope || typeof scope.sessionId !== "string" || scope.sessionId.trim().length === 0) {
    throw new Error("browser 操作必须携带有效的会话作用域 (sessionId)");
  }
}

export class BrowserExecutor {
  constructor(private readonly port: BrowserExecutorPort = createDefaultBrowserExecutorPort()) {}

  async navigate(scope: BrowserSessionScope | null | undefined, rawUrl: string): Promise<BrowserState> {
    assertValidBrowserScope(scope);
    const decision = resolveLinkOpenAction(rawUrl);
    if (decision.action === "reject") {
      throw new Error(decision.reason ?? "无效或被拦截的 URL");
    }
    return this.port.navigate({
      url: decision.url,
      on: scope.sessionId.trim(),
    });
  }

  async readCookies(
    scope: BrowserSessionScope | null | undefined,
    options: BrowserCookieOptions = {},
  ): Promise<BrowserState> {
    assertValidBrowserScope(scope);
    const authorized = scope.allowCookies === true || options.allowCookies === true;
    if (!authorized) {
      throw new Error("Cookie 读取未获显式授权（需要 allowCookies: true）");
    }
    return this.port.cookies({
      domain: options.domain ?? null,
      url: options.url ?? null,
      includeValues: options.includeValues === true,
      on: scope.sessionId.trim(),
    });
  }

  async getPaneTabs(scope: BrowserSessionScope | null | undefined): Promise<JsonValue> {
    assertValidBrowserScope(scope);
    return this.port.paneTabs({
      on: scope.sessionId.trim(),
      conv: scope.conversationId ?? null,
    });
  }

  async openLink(
    scope: BrowserSessionScope | null | undefined,
    rawUrl: string,
    modifiers: LinkOpenModifiers = {},
  ): Promise<{ decision: LinkOpenDecision; state?: BrowserState }> {
    const decision = resolveLinkOpenAction(rawUrl, modifiers);
    if (decision.action === "reject") {
      throw new Error(decision.reason ?? "无效或被拦截的 URL");
    }
    if (decision.action === "external_browser") {
      await this.port.openExternal(decision.url);
      return { decision };
    }
    const state = await this.navigate(scope, decision.url);
    return { decision, state };
  }
}

export function createBrowserExecutor(port?: BrowserExecutorPort): BrowserExecutor {
  return new BrowserExecutor(port);
}

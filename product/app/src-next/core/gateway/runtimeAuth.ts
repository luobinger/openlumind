/**
 * Tauri 桌面运行时注入的 8787 网关认证辅助。
 * - Rust 启动脚本通过 `window.__OPENLUMIND_RUNTIME__ = { managed, baseUrl, token }` 注入受管令牌；
 * - 本模块提供动态读取、回环地址校验与预配置 `GatewayClient` 工厂。
 */

import { GatewayClient } from "./client";
import { DEFAULT_GATEWAY_BASE_URL, isLocalUrl } from "./routes";
import type { GatewayClientOptions, TokenProvider } from "./types";

export interface OpenLumindRuntimeConfig {
  readonly managed: boolean;
  readonly baseUrl: string;
  readonly token: string | null;
}

interface RawOpenLumindRuntime {
  managed?: unknown;
  baseUrl?: unknown;
  token?: unknown;
}

function normalizeBaseUrl(rawBaseUrl: unknown): string {
  if (typeof rawBaseUrl !== "string") {
    return DEFAULT_GATEWAY_BASE_URL;
  }
  const trimmed = rawBaseUrl.trim().replace(/\/+$/, "");
  if (!trimmed) {
    return DEFAULT_GATEWAY_BASE_URL;
  }
  try {
    const parsed = new URL(trimmed);
    if (parsed.protocol === "http:" || parsed.protocol === "https:") {
      return parsed.href.replace(/\/+$/, "");
    }
  } catch {
    // 非法 URL 回退默认本地网关地址
  }
  return DEFAULT_GATEWAY_BASE_URL;
}

/**
 * 安全读取 `globalThis.__OPENLUMIND_RUNTIME__`，返回规范化的 `{ managed, baseUrl, token }`。
 * 非受管模式或非回环地址下，`token` 一律返回 `null`。
 */
export function readOpenLumindRuntime(): OpenLumindRuntimeConfig {
  const host = globalThis as { __OPENLUMIND_RUNTIME__?: unknown };
  const raw = host.__OPENLUMIND_RUNTIME__;
  if (!raw || typeof raw !== "object") {
    return {
      managed: false,
      baseUrl: DEFAULT_GATEWAY_BASE_URL,
      token: null,
    };
  }

  const record = raw as RawOpenLumindRuntime;
  const managed = record.managed === true;
  const baseUrl = normalizeBaseUrl(record.baseUrl);
  const rawToken = typeof record.token === "string" ? record.token.trim() : "";
  const token = managed && rawToken && isLocalUrl(baseUrl) ? rawToken : null;

  return {
    managed,
    baseUrl,
    token,
  };
}

/**
 * 创建动态令牌提供器：每次请求实时读取最新 runtime 配置；
 * 在非受管模式或目标地址非本机回环时安全返回 `null`。
 */
export function createRuntimeTokenProvider(targetBaseUrl?: string): TokenProvider {
  return () => {
    const runtime = readOpenLumindRuntime();
    if (!runtime.managed || !runtime.token) {
      return null;
    }
    const effectiveUrl = targetBaseUrl ?? runtime.baseUrl;
    if (!isLocalUrl(effectiveUrl)) {
      return null;
    }
    return runtime.token;
  };
}

/**
 * 创建预配置 runtime `baseUrl` 与 `tokenProvider` 的 `GatewayClient`。
 */
export function createRuntimeGatewayClient(options: GatewayClientOptions = {}): GatewayClient {
  const runtime = readOpenLumindRuntime();
  const baseUrl = normalizeBaseUrl(options.baseUrl ?? runtime.baseUrl);
  const tokenProvider = options.tokenProvider ?? createRuntimeTokenProvider(baseUrl);

  return new GatewayClient({
    ...options,
    baseUrl,
    tokenProvider,
  });
}

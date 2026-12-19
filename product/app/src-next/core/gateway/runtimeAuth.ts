/**
 * Tauri 桌面运行时注入的本地网关认证辅助。
 * - Rust 启动脚本通过 `window.__OPENLUMIND_PROFILE__` 注入运行配置身份，
 *   通过 `window.__OPENLUMIND_RUNTIME__ = { managed, profile, baseUrl, token }` 注入受管令牌；
 * - 本模块提供动态读取、按 profile 校验地址与预配置 `GatewayClient` 工厂。
 */

import { GatewayClient } from "./client";
import { isLocalUrl } from "./routes";
import {
  defaultGatewayBaseUrl,
  readRuntimeProfile,
  sharesGatewayOrigin,
  validateConfiguredGatewayBaseUrl,
} from "./runtimeProfile";
import type { GatewayClientOptions, TokenProvider } from "./types";

export interface OpenLumindRuntimeConfig {
  readonly managed: boolean;
  readonly baseUrl: string;
  readonly token: string | null;
}

interface RawOpenLumindRuntime {
  managed?: unknown;
  profile?: unknown;
  baseUrl?: unknown;
  token?: unknown;
}

/**
 * 安全读取 `__OPENLUMIND_RUNTIME__`，返回规范化的 `{ managed, baseUrl, token }`。
 *
 * 受管地址必须通过当前 profile 的校验：Next 只接受 127.0.0.1:18787，缺失/非法
 * 时退回 Next 自己的地址（绝不会是正式版 8787），且 token 为 null（fail-closed）。
 * 正式版保留原有 http(s) 地址回退与本地回环 token 规则。
 */
export function readOpenLumindRuntime(scope: unknown = globalThis): OpenLumindRuntimeConfig {
  const profile = readRuntimeProfile(scope);
  const fallbackBaseUrl = defaultGatewayBaseUrl(profile);
  const host =
    scope && typeof scope === "object"
      ? (scope as { __OPENLUMIND_RUNTIME__?: unknown })
      : null;
  const raw = host?.__OPENLUMIND_RUNTIME__;
  if (!raw || typeof raw !== "object") {
    return {
      managed: false,
      baseUrl: fallbackBaseUrl,
      token: null,
    };
  }

  const record = raw as RawOpenLumindRuntime;
  const managed = record.managed === true;
  const validatedBaseUrl = validateConfiguredGatewayBaseUrl(record.baseUrl, profile);
  const baseUrl = validatedBaseUrl ?? fallbackBaseUrl;
  const rawToken = typeof record.token === "string" ? record.token.trim() : "";
  const tokenAllowed =
    managed &&
    rawToken !== "" &&
    validatedBaseUrl !== null &&
    isLocalUrl(validatedBaseUrl);

  return {
    managed,
    baseUrl,
    token: tokenAllowed ? rawToken : null,
  };
}

/**
 * 创建动态令牌提供器：每次请求实时读取最新 runtime 配置；
 * 在非受管模式、目标地址非本机回环，或目标 origin 与当前 runtime 声明的 origin
 * 不一致时安全返回 `null`。只判断 isLocalUrl（仅按主机）会把令牌发给同机的
 * 另一个端口（例如 Next 请求发到正式版 8787），因此还必须精确匹配 origin。
 */
export function createRuntimeTokenProvider(
  targetBaseUrl?: string,
  scope: unknown = globalThis,
): TokenProvider {
  return () => {
    const runtime = readOpenLumindRuntime(scope);
    if (!runtime.managed || !runtime.token) {
      return null;
    }
    const effectiveUrl = targetBaseUrl ?? runtime.baseUrl;
    if (!isLocalUrl(effectiveUrl)) {
      return null;
    }
    if (!sharesGatewayOrigin(effectiveUrl, runtime.baseUrl)) {
      return null;
    }
    return runtime.token;
  };
}

/**
 * 创建预配置 runtime `baseUrl` 与 `tokenProvider` 的 `GatewayClient`。
 */
export function createRuntimeGatewayClient(
  options: GatewayClientOptions = {},
  scope: unknown = globalThis,
): GatewayClient {
  const profile = readRuntimeProfile(scope);
  const runtime = readOpenLumindRuntime(scope);
  const requestedBaseUrl = options.baseUrl ?? runtime.baseUrl;
  const baseUrl =
    validateConfiguredGatewayBaseUrl(requestedBaseUrl, profile) ?? defaultGatewayBaseUrl(profile);
  const tokenProvider = options.tokenProvider ?? createRuntimeTokenProvider(baseUrl, scope);

  return new GatewayClient({
    ...options,
    baseUrl,
    tokenProvider,
  });
}

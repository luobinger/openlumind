import { detectTauriDesktopRuntime } from "../features/terminal/terminalStore";

export const DEFAULT_GATEWAY_HEALTH_URL = "http://127.0.0.1:8787/health";

/**
 * 解析启动期 8787 网关健康探活目标：
 * - Tauri 桌面运行时：始终自动探测（优先使用运行时注入的 baseUrl，否则回退默认 8787）。
 * - 纯网页预览（非 Tauri）：仅当显式配置了网关地址或开启 `probeGateway=1` 时探测，
 *   避免首屏无条件发请求在未启动网关时产生 ERR_CONNECTION_REFUSED 控制台噪音。
 */
export function resolveGatewayAutoProbeTarget(scope: unknown = globalThis): string | null {
  const runtimeScope =
    scope && typeof scope === "object"
      ? (scope as {
          __OPENLUMIND_RUNTIME__?: { baseUrl?: unknown };
          __OPENLUMIND_GATEWAY_AUTO_PROBE__?: unknown;
          location?: { search?: unknown };
        })
      : null;

  const configuredBaseUrl =
    typeof runtimeScope?.__OPENLUMIND_RUNTIME__?.baseUrl === "string"
      ? runtimeScope.__OPENLUMIND_RUNTIME__.baseUrl.trim().replace(/\/+$/, "")
      : "";

  if (detectTauriDesktopRuntime(scope)) {
    return configuredBaseUrl ? `${configuredBaseUrl}/health` : DEFAULT_GATEWAY_HEALTH_URL;
  }

  if (configuredBaseUrl) {
    return `${configuredBaseUrl}/health`;
  }

  if (runtimeScope?.__OPENLUMIND_GATEWAY_AUTO_PROBE__ === true) {
    return DEFAULT_GATEWAY_HEALTH_URL;
  }

  const search = typeof runtimeScope?.location?.search === "string" ? runtimeScope.location.search : "";
  if (search) {
    const params = new URLSearchParams(search);
    const gatewayParam = params.get("gateway")?.trim().replace(/\/+$/, "");
    if (gatewayParam) {
      return `${gatewayParam}/health`;
    }
    if (params.get("probeGateway") === "1") {
      return DEFAULT_GATEWAY_HEALTH_URL;
    }
  }

  return null;
}

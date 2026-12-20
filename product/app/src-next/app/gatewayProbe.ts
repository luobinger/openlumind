import { detectTauriDesktopRuntime } from "../features/terminal/terminalStore";
import {
  defaultGatewayHealthUrl,
  readRuntimeProfile,
  validateConfiguredGatewayBaseUrl,
} from "../core/gateway/runtimeProfile";

export const DEFAULT_GATEWAY_HEALTH_URL = "http://127.0.0.1:8787/health";
export const NEXT_GATEWAY_HEALTH_URL = "http://127.0.0.1:18787/health";

/**
 * 解析启动期网关健康探活目标：
 * - Tauri 桌面运行时：始终自动探测（优先使用运行时注入且通过当前 profile 校验的 baseUrl）。
 *   Next 配置缺失/非法时只用 Next 自己的 18787，绝不回退正式版 8787。
 * - 纯网页预览（非 Tauri）：仅当显式配置了网关地址或开启 `probeGateway=1` 时探测，
 *   避免首屏无条件发请求在未启动网关时产生 ERR_CONNECTION_REFUSED 控制台噪音。
 */
export function resolveGatewayAutoProbeTarget(scope: unknown = globalThis): string | null {
  const profile = readRuntimeProfile(scope);
  const defaultHealthUrl =
    profile === "next" ? NEXT_GATEWAY_HEALTH_URL : defaultGatewayHealthUrl("release");
  const runtimeScope =
    scope && typeof scope === "object"
      ? (scope as {
          __OPENLUMIND_RUNTIME__?: { baseUrl?: unknown };
          __OPENLUMIND_GATEWAY_AUTO_PROBE__?: unknown;
          location?: { search?: unknown };
        })
      : null;

  const configuredBaseUrl =
    validateConfiguredGatewayBaseUrl(runtimeScope?.__OPENLUMIND_RUNTIME__?.baseUrl, profile) ?? "";

  if (detectTauriDesktopRuntime(scope)) {
    return configuredBaseUrl ? `${configuredBaseUrl}/health` : defaultHealthUrl;
  }

  if (configuredBaseUrl) {
    return `${configuredBaseUrl}/health`;
  }

  if (runtimeScope?.__OPENLUMIND_GATEWAY_AUTO_PROBE__ === true) {
    return defaultHealthUrl;
  }

  const search = typeof runtimeScope?.location?.search === "string" ? runtimeScope.location.search : "";
  if (search) {
    const params = new URLSearchParams(search);
    const gatewayParam = params.get("gateway")?.trim().replace(/\/+$/, "");
    if (gatewayParam) {
      const validated = validateConfiguredGatewayBaseUrl(gatewayParam, profile);
      if (validated) {
        return `${validated}/health`;
      }
      // Next 不接受任何非自身 origin 的探活目标（包括正式版 8787）；正式版保留旧回显行为。
      return profile === "next" ? null : `${gatewayParam}/health`;
    }
    if (params.get("probeGateway") === "1") {
      return defaultHealthUrl;
    }
  }

  return null;
}

// Health has a public, token-free contract. A 200 HTML fallback (e.g. a dev
// server on the wrong port) is not evidence of a running local gateway.
export function createGatewayProbe(
  target: string | null,
  publish: (online: boolean, baseUrl: string) => void,
  request: typeof fetch = globalThis.fetch,
) {
  let current: AbortController | undefined;
  let disposed = false;
  return {
    async check(): Promise<void> {
      if (disposed || !target || !request) return;
      current?.abort();
      const controller = new AbortController();
      current = controller;
      const timer = setTimeout(() => controller.abort(), 1500);
      let online = false;
      try {
        const response = await request(target, {
          method: "GET", signal: controller.signal, redirect: "error", credentials: "omit", cache: "no-store",
        });
        const report = response.status === 200 ? await response.json() : null;
        online = report?.status === "ok" && report.gateway === "local-brain";
      } catch {
        // Network errors, timeouts and non-JSON replies all mean unconfirmed health.
      } finally {
        clearTimeout(timer);
      }
      if (current !== controller || disposed) return;
      current = undefined;
      publish(online && !controller.signal.aborted, target.replace(/\/health$/, ""));
    },
    dispose() {
      disposed = true;
      current?.abort();
    },
  };
}

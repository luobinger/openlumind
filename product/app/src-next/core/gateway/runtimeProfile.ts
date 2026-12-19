/**
 * Runtime profile identity and gateway origin policy.
 *
 * One frontend bundle ships in both the release app (`ai.openlumind`, gateway
 * 127.0.0.1:8787) and the isolated Next app (`ai.openlumind.next`, gateway
 * 127.0.0.1:18787). Rust injects `__OPENLUMIND_PROFILE__` before any page
 * script, independent of the managed runtime object, so a missing or malformed
 * managed config can never make Next fall back to the release gateway.
 */

import { DEFAULT_GATEWAY_BASE_URL } from "./routes";

export type OpenLumindRuntimeProfile = "release" | "next";

export const RUNTIME_PROFILE_MARKER_KEY = "__OPENLUMIND_PROFILE__" as const;
export const NEXT_GATEWAY_BASE_URL = "http://127.0.0.1:18787" as const;

const NEXT_HOST = "127.0.0.1";
const NEXT_PORT = "18787";

export function readRuntimeProfile(scope: unknown = globalThis): OpenLumindRuntimeProfile {
  if (!scope || typeof scope !== "object") {
    return "release";
  }
  const record = scope as {
    __OPENLUMIND_PROFILE__?: unknown;
    __OPENLUMIND_RUNTIME__?: { profile?: unknown } | null;
  };
  if (record.__OPENLUMIND_PROFILE__ === "next") {
    return "next";
  }
  if (record.__OPENLUMIND_PROFILE__ === "release") {
    return "release";
  }
  if (record.__OPENLUMIND_RUNTIME__ && typeof record.__OPENLUMIND_RUNTIME__ === "object") {
    if (record.__OPENLUMIND_RUNTIME__.profile === "next") {
      return "next";
    }
  }
  return "release";
}

export function defaultGatewayBaseUrl(
  profile: OpenLumindRuntimeProfile = readRuntimeProfile(),
): string {
  return profile === "next" ? NEXT_GATEWAY_BASE_URL : DEFAULT_GATEWAY_BASE_URL;
}

export function defaultGatewayHealthUrl(
  profile: OpenLumindRuntimeProfile = readRuntimeProfile(),
): string {
  return profile === "next" ? `${NEXT_GATEWAY_BASE_URL}/health` : `${DEFAULT_GATEWAY_BASE_URL}/health`;
}

function parseHttpUrl(raw: string): URL | null {
  try {
    const parsed = new URL(raw);
    if (parsed.protocol !== "http:" && parsed.protocol !== "https:") return null;
    if (parsed.username || parsed.password) return null;
    return parsed;
  } catch {
    return null;
  }
}

/**
 * Validate an injected/configured gateway base URL for the active profile.
 *
 * Next accepts exactly its own loopback origin. Any other value — including the
 * release 8787 gateway, a different port, `localhost` (different origin), or a
 * URL with userinfo/path/query — is rejected so callers fall back only to the
 * Next origin. Release keeps its historical behavior: any credential-free
 * http(s) URL is accepted, and token use still requires a loopback URL.
 */
export function validateConfiguredGatewayBaseUrl(
  raw: unknown,
  profile: OpenLumindRuntimeProfile = readRuntimeProfile(),
): string | null {
  if (typeof raw !== "string") return null;
  const trimmed = raw.trim().replace(/\/+$/, "");
  if (!trimmed) return null;
  const parsed = parseHttpUrl(trimmed);
  if (!parsed) return null;
  if (profile === "next") {
    if (
      parsed.protocol !== "http:" ||
      parsed.hostname !== NEXT_HOST ||
      parsed.port !== NEXT_PORT ||
      parsed.pathname !== "/" ||
      parsed.search !== "" ||
      parsed.hash !== ""
    ) {
      return null;
    }
    return NEXT_GATEWAY_BASE_URL;
  }
  return parsed.href.replace(/\/+$/, "");
}

/**
 * True only when both URLs are credential-free http(s) URLs on the same origin.
 * The raw `isLocalUrl` check is host-only (any localhost port matches), so a
 * managed token must be pinned to the exact origin declared by the runtime.
 */
export function sharesGatewayOrigin(targetUrl: string, runtimeBaseUrl: string): boolean {
  const target = parseHttpUrl(targetUrl);
  const runtime = parseHttpUrl(runtimeBaseUrl);
  if (!target || !runtime) return false;
  return target.origin === runtime.origin;
}

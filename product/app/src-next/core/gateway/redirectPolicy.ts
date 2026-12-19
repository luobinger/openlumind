/**
 * Pure gateway redirect policy for non-local requests.
 * Responsible for: validating redirect targets, stripping private headers on cross-origin hops,
 * and rewriting method/body per HTTP redirect semantics.
 * Not responsible for: network I/O or retry loops.
 */

import { GATEWAY_HEADER_NAMES } from "./headers";
import { assertNoSecretInUrl } from "./routes";
import { GatewaySecurityError } from "./types";

export const MAX_GATEWAY_REDIRECTS = 5;

const REDIRECT_STATUSES = new Set([301, 302, 303, 307, 308]);

const CROSS_ORIGIN_STRIPPED_EXACT = new Set<string>([
  "authorization",
  "proxy-authorization",
  "cookie",
  GATEWAY_HEADER_NAMES.API_KEY,
  GATEWAY_HEADER_NAMES.GOOG_API_KEY,
]);

const CROSS_ORIGIN_STRIPPED_PREFIXES = ["x-ide-", "x-openlumind-", "x-mse"];

export function isRedirectStatus(status: number): boolean {
  return REDIRECT_STATUSES.has(status);
}

export function isPrivateGatewayHeader(name: string): boolean {
  const lower = name.toLowerCase();
  if (CROSS_ORIGIN_STRIPPED_EXACT.has(lower)) {
    return true;
  }
  return CROSS_ORIGIN_STRIPPED_PREFIXES.some((prefix) => lower.startsWith(prefix));
}

export function stripPrivateHeadersForCrossOrigin(
  headers: Record<string, string>,
): Record<string, string> {
  const out: Record<string, string> = {};
  for (const [key, value] of Object.entries(headers)) {
    if (isPrivateGatewayHeader(key)) {
      continue;
    }
    out[key] = value;
  }
  return out;
}

export interface GatewayRedirectInput {
  readonly currentUrl: string;
  readonly status: number;
  readonly location: string | null;
  readonly method: string;
  readonly headers: Record<string, string>;
  readonly body?: BodyInit | null;
}

export interface GatewayRedirectResult {
  readonly url: string;
  readonly method: string;
  readonly headers: Record<string, string>;
  readonly body?: BodyInit | null;
  readonly crossOrigin: boolean;
}

function rewriteForRedirectMethod(
  status: number,
  method: string,
): { method: string; dropBody: boolean } {
  const upper = method.toUpperCase();
  if (status === 303 && upper !== "GET" && upper !== "HEAD") {
    return { method: "GET", dropBody: true };
  }
  if ((status === 301 || status === 302) && upper === "POST") {
    return { method: "GET", dropBody: true };
  }
  return { method, dropBody: false };
}

function removeBodyHeaders(headers: Record<string, string>): Record<string, string> {
  const out: Record<string, string> = {};
  for (const [key, value] of Object.entries(headers)) {
    const lower = key.toLowerCase();
    if (lower === "content-type" || lower === "content-length") {
      continue;
    }
    out[key] = value;
  }
  return out;
}

export function resolveGatewayRedirect(input: GatewayRedirectInput): GatewayRedirectResult {
  if (!isRedirectStatus(input.status)) {
    throw new GatewaySecurityError(
      `HTTP ${input.status} is not a redirect status`,
      "invalid_redirect_status",
    );
  }
  const location = input.location?.trim();
  if (!location) {
    throw new GatewaySecurityError(
      `Gateway redirect ${input.status} is missing a Location header`,
      "redirect_missing_location",
    );
  }

  let current: URL;
  let next: URL;
  try {
    current = new URL(input.currentUrl);
    next = new URL(location, current);
  } catch {
    throw new GatewaySecurityError(
      `Invalid gateway redirect target: ${location}`,
      "invalid_redirect_url",
    );
  }

  if (next.protocol !== "http:" && next.protocol !== "https:") {
    throw new GatewaySecurityError(
      `Refusing gateway redirect to unsupported protocol ${next.protocol}`,
      "invalid_redirect_protocol",
    );
  }

  assertNoSecretInUrl(next);

  const crossOrigin = next.origin !== current.origin;
  const rewritten = rewriteForRedirectMethod(input.status, input.method);
  let nextHeaders = { ...input.headers };
  if (crossOrigin) {
    nextHeaders = stripPrivateHeadersForCrossOrigin(nextHeaders);
  }
  if (rewritten.dropBody) {
    nextHeaders = removeBodyHeaders(nextHeaders);
  }

  return {
    url: next.toString(),
    method: rewritten.method,
    headers: nextHeaders,
    body: rewritten.dropBody ? undefined : input.body,
    crossOrigin,
  };
}

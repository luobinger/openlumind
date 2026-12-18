/**
 * Pure MSE (Message-level Security Envelope) exemption policy and adapter contract.
 * Responsible for: determining plaintext-exempt gateway paths and defining MSE sealing hooks.
 * Not responsible for: performing HTTP fetch calls or managing crypto key storage.
 */

import { GATEWAY_ROUTES } from "./routes";
import type { CryptoPubkeyResponse, MseEnvelopeAdapter } from "./types";

/**
 * Exact paths that must remain plaintext (never MSE-sealed), aligned with
 * `product/release/frontend/patch_mse_exempt.py`.
 */
export const MSE_EXEMPT_EXACT_PATHS: ReadonlySet<string> = new Set([
  GATEWAY_ROUTES.IDE_ASSEMBLE,
  GATEWAY_ROUTES.V1_MODELS,
  GATEWAY_ROUTES.API_MODELS,
  GATEWAY_ROUTES.API_ME,
]);

export const MSE_EXEMPT_PREFIXES: readonly string[] = ["/api/crypto/"];

function extractPathname(pathOrUrl: string): string {
  const raw = String(pathOrUrl ?? "").trim();
  if (!raw) return "/";
  try {
    if (/^[a-zA-Z][a-zA-Z\d+\-.]*:\/\//.test(raw)) {
      return new URL(raw).pathname;
    }
  } catch {
    // Fall through to relative path normalization.
  }
  const withoutHash = raw.split("#")[0] ?? "";
  const withoutQuery = withoutHash.split("?")[0] ?? "";
  return withoutQuery.startsWith("/") ? withoutQuery : `/${withoutQuery}`;
}

/**
 * Returns true if the given path or URL must bypass MSE encryption and travel as plaintext.
 */
export function isMseExemptPath(pathOrUrl: string): boolean {
  const pathname = extractPathname(pathOrUrl);
  for (const prefix of MSE_EXEMPT_PREFIXES) {
    if (pathname.startsWith(prefix)) {
      return true;
    }
  }
  return MSE_EXEMPT_EXACT_PATHS.has(pathname);
}

export const PASSTHROUGH_MSE_ADAPTER: MseEnvelopeAdapter = {
  async sealRequest({ headers, body }) {
    const serialized =
      body === undefined || body === null
        ? ""
        : typeof body === "string"
          ? body
          : JSON.stringify(body);
    return {
      headers: { ...headers },
      body: serialized,
    };
  },
};

export interface MsePreparationInput {
  method: string;
  path: string;
  headers: Record<string, string>;
  body?: unknown;
  adapter?: MseEnvelopeAdapter;
  pubkey?: CryptoPubkeyResponse;
}

export async function prepareMseEnvelope(
  input: MsePreparationInput,
): Promise<{ encrypted: boolean; headers: Record<string, string>; body?: BodyInit }> {
  const hasBody = input.body !== undefined && input.body !== null;
  if (!input.adapter || isMseExemptPath(input.path)) {
    if (!hasBody) {
      return { encrypted: false, headers: { ...input.headers } };
    }
    const body =
      typeof input.body === "string" ||
      input.body instanceof Uint8Array ||
      input.body instanceof ArrayBuffer
        ? (input.body as BodyInit)
        : JSON.stringify(input.body);
    return {
      encrypted: false,
      headers: { ...input.headers },
      body,
    };
  }

  const sealed = await input.adapter.sealRequest({
    method: input.method,
    path: input.path,
    headers: { ...input.headers },
    body: input.body,
    pubkey: input.pubkey,
  });

  return {
    encrypted: true,
    headers: sealed.headers,
    body: sealed.body,
  };
}

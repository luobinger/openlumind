/**
 * Credential & secret scanner for persistent memory/skill writes.
 *
 * Aligns with `ol_context_wave3.js` (`detectSecretCategory`) and expands coverage
 * for Google API keys (`AIza...`), JWTs, URLs with embedded passwords, and AWS keys.
 * Dependency boundary: features/context -> no external feature imports.
 */

export interface CredentialScanResult {
  blocked: boolean;
  category: string | null;
  reason: string | null;
}

const SECRET_PATTERNS: ReadonlyArray<readonly [string, RegExp]> = [
  ["private_key", /-----BEGIN [A-Z0-9 ]*PRIVATE KEY-----/],
  ["token", /\bbearer\s+[A-Za-z0-9._~+/=-]{10,}/i],
  ["jwt", /\beyJ[A-Za-z0-9_-]{10,}\.[A-Za-z0-9._-]{10,}\.[A-Za-z0-9._-]{10,}\b/],
  ["api_key", /\bsk-[A-Za-z0-9_-]{16,}/],
  ["api_key", /\bAIza[0-9A-Za-z_-]{20,}\b/],
  ["token", /\b(?:ghp|gho|ghu|ghs|ghr)_[A-Za-z0-9]{20,}\b/],
  ["token", /\bxox[baprs]-[A-Za-z0-9-]{10,}/],
  ["access_key", /\b(?:AKIA|ASIA)[0-9A-Z]{16}\b/],
  ["url_credentials", /\bhttps?:\/\/[^\s:/@]+:([^\s/@]+)@[^\s/]+/i],
];

const SECRET_KV_RE =
  /\b(api[_-]?key|access[_-]?key|secret|token|password|passwd|authorization|credential|private[_-]?key)\b['"]?\s*[:=]\s*("[^"\n]*"|'[^'\n]*'|[^\s,;]+)/gi;

const PLACEHOLDER_VALUE_RE = /^(?:null|undefined|true|false|none|\*+)$/i;

export function detectSecretCategory(text: unknown): string | null {
  const raw = typeof text === "string" ? text : text == null ? "" : String(text);
  if (!raw) {
    return null;
  }

  for (const [category, pattern] of SECRET_PATTERNS) {
    const match = pattern.exec(raw);
    if (!match) {
      continue;
    }
    if (category === "url_credentials") {
      const password = String(match[1] ?? "").trim();
      if (!password || password === "[REDACTED]" || PLACEHOLDER_VALUE_RE.test(password)) {
        continue;
      }
    }
    return category;
  }

  SECRET_KV_RE.lastIndex = 0;
  let kvMatch: RegExpExecArray | null;
  while ((kvMatch = SECRET_KV_RE.exec(raw)) !== null) {
    const val = String(kvMatch[2] ?? "")
      .replace(/^["']|["']$/g, "")
      .trim();
    if (!val || val === "[REDACTED]" || PLACEHOLDER_VALUE_RE.test(val) || val.length < 4) {
      continue;
    }
    return String(kvMatch[1]).toLowerCase();
  }

  return null;
}

/**
 * Scans content before persisting to memory or skill storage.
 * Never includes the matched secret literal in the returned `reason`.
 */
export function scanCredentialBeforePersist(text: unknown): CredentialScanResult {
  const category = detectSecretCategory(text);
  if (!category) {
    return { blocked: false, category: null, reason: null };
  }
  return {
    blocked: true,
    category,
    reason: `检测到疑似凭据（${category}），已拒绝持久化写入`,
  };
}

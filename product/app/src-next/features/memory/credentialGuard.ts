/**
 * 记忆/规则持久化前的凭据扫描拦截器（纯 TS，脱离 React）。
 *
 * 架构边界：复用 `core/security` 的 `hasSecretLeakage` 并补齐 `features/context/credentialScanner`
 * 同口径规则（JWT、短 `sk-`、无结束标记的 PEM 私钥头、URL 内嵌密码、明文键值），
 * 避免违反 `verify:arch` 的跨 feature 导入限制。
 *
 * 安全铁律：返回的 `reason` 严禁包含命中的明文密钥片段。
 */

import { hasSecretLeakage } from "../../core/security";
import type { MemoryCredentialScanResult } from "./types";

const EXTRA_SECRET_PATTERNS: ReadonlyArray<readonly [string, RegExp]> = [
  ["private_key", /-----BEGIN [A-Z0-9 ]*PRIVATE KEY-----/],
  ["token", /\bbearer\s+[A-Za-z0-9._~+/=-]{10,}/i],
  ["jwt", /\beyJ[A-Za-z0-9_-]{10,}\.[A-Za-z0-9._-]{10,}\.[A-Za-z0-9._-]{10,}\b/],
  ["api_key", /\bsk-[A-Za-z0-9_-]{16,}/],
  ["api_key", /\bAIza[0-9A-Za-z_-]{20,}\b/],
  ["token", /\b(?:ghp|gho|ghu|ghs|ghr)_[A-Za-z0-9]{20,}\b/],
  ["token", /\bgithub_pat_[A-Za-z0-9_]{20,}\b/],
  ["token", /\bxox[baprs]-[A-Za-z0-9-]{10,}/],
  ["access_key", /\b(?:AKIA|ASIA)[0-9A-Z]{16}\b/],
  ["url_credentials", /\bhttps?:\/\/[^\s:/@]+:([^\s/@]+)@[^\s/]+/i],
];

const SECRET_KV_RE =
  /\b(api[_-]?key|access[_-]?key|secret|token|password|passwd|authorization|credential|private[_-]?key)\b['"]?\s*[:=]\s*("[^"\n]*"|'[^'\n]*'|[^\s,;]+)/gi;

const PLACEHOLDER_VALUE_RE = /^(?:null|undefined|true|false|none|\*+)$/i;

function detectCategory(text: string): string | null {
  for (const [category, pattern] of EXTRA_SECRET_PATTERNS) {
    const match = pattern.exec(text);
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
  while ((kvMatch = SECRET_KV_RE.exec(text)) !== null) {
    const val = String(kvMatch[2] ?? "")
      .replace(/^["']|["']$/g, "")
      .trim();
    if (!val || val === "[REDACTED]" || PLACEHOLDER_VALUE_RE.test(val) || val.length < 4) {
      continue;
    }
    return String(kvMatch[1]).toLowerCase();
  }

  const coreLeak = hasSecretLeakage(text);
  if (coreLeak.leaked) {
    return coreLeak.matchedTypes[0]?.toLowerCase() ?? coreLeak.reason?.toLowerCase() ?? "secret";
  }

  return null;
}

/**
 * 写入记忆库或规则文件前执行明文凭据扫描；命中时拒绝写入且绝不回显原文。
 */
export function scanMemoryCredential(text: unknown): MemoryCredentialScanResult {
  const raw = typeof text === "string" ? text : text == null ? "" : String(text);
  if (!raw) {
    return { blocked: false, category: null, reason: null };
  }
  const category = detectCategory(raw);
  if (!category) {
    return { blocked: false, category: null, reason: null };
  }
  return {
    blocked: true,
    category,
    reason: `检测到疑似明文凭据或敏感占位符（${category}），已拒绝写入记忆/规则库。`,
  };
}

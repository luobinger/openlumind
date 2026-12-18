/**
 * 高危凭据模式识别、零原文前缀打码渲染，以及出网 `[REDACTED` 泄露检测。
 * 硬规则：打码输出严禁保留任何原文字符前缀（例如不得输出 `sk-12...`），一律替换为 `[REDACTED]` 或 `[REDACTED:<TYPE>]`。
 */

export interface RedactionResult {
  readonly text: string;
  readonly redactedCount: number;
  readonly matchedTypes: readonly string[];
}

export interface SecretLeakCheck {
  readonly leaked: boolean;
  readonly reason?: "REDACTED_PLACEHOLDER_EGRESS" | "RAW_SECRET_DETECTED";
  readonly matchedTypes: readonly string[];
}

interface SecretRule {
  readonly type: string;
  readonly pattern: RegExp;
  readonly replace: (match: string, ...groups: string[]) => string;
}

const SECRET_RULES: readonly SecretRule[] = [
  {
    type: "PRIVATE_KEY",
    pattern: /-----BEGIN [A-Z0-9 ]*PRIVATE KEY-----[\s\S]*?-----END [A-Z0-9 ]*PRIVATE KEY-----/g,
    replace: () => "[REDACTED:PRIVATE_KEY]",
  },
  {
    type: "URL_BASIC_AUTH",
    pattern: /\b(https?:\/\/)([^\s/:@]+):([^\s/@]+)@/gi,
    replace: (_m, scheme: string) => `${scheme}[REDACTED]@`,
  },
  {
    type: "BEARER_TOKEN",
    pattern: /\b(Bearer\s+)[A-Za-z0-9._~+/=-]{16,}\b/gi,
    replace: (_m, prefix: string) => `${prefix}[REDACTED:TOKEN]`,
  },
  {
    type: "OPENAI_ANTHROPIC_KEY",
    pattern: /\bsk-(?:ant-|proj-|svcacct-)?[A-Za-z0-9_-]{16,}\b/g,
    replace: () => "[REDACTED:API_KEY]",
  },
  {
    type: "GITHUB_TOKEN",
    pattern: /\b(?:gh[pousr]_[A-Za-z0-9]{20,}|github_pat_[A-Za-z0-9_]{20,})\b/g,
    replace: () => "[REDACTED:GITHUB_TOKEN]",
  },
  {
    type: "AWS_ACCESS_KEY",
    pattern: /\b(?:AKIA|ASIA)[0-9A-Z]{16}\b/g,
    replace: () => "[REDACTED:AWS_KEY]",
  },
  {
    type: "GOOGLE_API_KEY",
    pattern: /\bAIza[0-9A-Za-z_-]{35}\b/g,
    replace: () => "[REDACTED:GOOGLE_KEY]",
  },
  {
    type: "SLACK_TOKEN",
    pattern: /\bxox[baprs]-[A-Za-z0-9-]{10,}\b/g,
    replace: () => "[REDACTED:SLACK_TOKEN]",
  },
  {
    type: "STRIPE_KEY",
    pattern: /\b(?:sk|rk)_(?:live|test)_[A-Za-z0-9]{16,}\b/g,
    replace: () => "[REDACTED:STRIPE_KEY]",
  },
  {
    type: "HUGGINGFACE_TOKEN",
    pattern: /\bhf_[A-Za-z0-9]{20,}\b/g,
    replace: () => "[REDACTED:HF_TOKEN]",
  },
  {
    type: "ASSIGNED_SECRET",
    pattern:
      /\b((?:api_?key|secret_?key|access_?key|private_?key|client_?secret|auth_?token|access_?token|refresh_?token|password|passwd|pwd)\s*[:=]\s*["']?)([^\s"';,}{]{8,})(["']?)/gi,
    replace: (_m, lead: string, _secret: string, tail: string) => `${lead}[REDACTED]${tail}`,
  },
];

/**
 * 对文本执行高危凭据识别与打码渲染：零原文前缀泄露。
 */
export function redactSecrets(input: string): RedactionResult {
  const source = String(input ?? "");
  if (!source) {
    return { text: "", redactedCount: 0, matchedTypes: [] };
  }

  let out = source;
  let redactedCount = 0;
  const matchedTypes = new Set<string>();

  for (const rule of SECRET_RULES) {
    out = out.replace(rule.pattern, (...args) => {
      const fullMatch = String(args[0] ?? "");
      // Avoid double-counting if already replaced by an earlier rule.
      if (fullMatch.includes("[REDACTED")) {
        return fullMatch;
      }
      redactedCount += 1;
      matchedTypes.add(rule.type);
      const groups = args.slice(1, -2).map((g) => (g == null ? "" : String(g)));
      return rule.replace(fullMatch, ...groups);
    });
  }

  return {
    text: out,
    redactedCount,
    matchedTypes: Array.from(matchedTypes),
  };
}

/**
 * 检测出网载荷是否包含 `[REDACTED` 占位符（防止脱敏后的占位符被外发或误用为真实凭据）。
 */
export function containsRedactedPlaceholder(payload: string): boolean {
  return /\[REDACTED(?::[A-Z0-9_]+)?\]?/.test(String(payload ?? ""));
}

/**
 * 综合检查出网载荷是否存在凭据泄露（含 `[REDACTED` 占位符与明文高危凭据）。
 */
export function hasSecretLeakage(payload: string): SecretLeakCheck {
  const text = String(payload ?? "");
  if (!text) {
    return { leaked: false, matchedTypes: [] };
  }
  if (containsRedactedPlaceholder(text)) {
    return {
      leaked: true,
      reason: "REDACTED_PLACEHOLDER_EGRESS",
      matchedTypes: ["REDACTED_PLACEHOLDER"],
    };
  }
  const redacted = redactSecrets(text);
  if (redacted.redactedCount > 0) {
    return {
      leaked: true,
      reason: "RAW_SECRET_DETECTED",
      matchedTypes: redacted.matchedTypes,
    };
  }
  return { leaked: false, matchedTypes: [] };
}

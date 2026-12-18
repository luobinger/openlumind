/**
 * 命令归一化与危险命令判据纯函数。
 * 承接 `patch_security_gates.py` 中的 `__olNormalizeCmd` / `__olGitPushHidden` / `w1n` 语义：
 * - 剥除多余引号、反斜杠转义与绝对路径前缀（保留 URL 中的 `://`）；
 * - 顶出 `sh -c` / `bash -lc` / `zsh -c` / `dash -c`、`env` / `sudo` / `command` / `exec`、`$(...)` / `` `...` `` 嵌套执行体；
 * - 统一喂给危险判据、权限规则匹配与只读复检。
 */

export interface DangerousCommandMatch {
  readonly dangerous: boolean;
  readonly normalized: string;
  readonly nestedCommands: readonly string[];
  readonly reason?: string;
  readonly matchedPattern?: string;
}

const SHELL_C_RE =
  /(?:^|[;&|]\s*)(?:(?:\/[\w.-]+)*\/)?(?:bash|sh|zsh|dash)\s+(?:-[\w-]+\s+)*-c\s+(?:"([^"]*)"|'([^']*)')/gi;

const TRANSPARENT_WRAPPERS = new Set([
  "env",
  "sudo",
  "command",
  "exec",
  "nohup",
  "nice",
  "time",
  "timeout",
]);

function stripTokenEscapesAndPath(rawTok: string): string {
  if (!rawTok) {
    return rawTok;
  }
  let tok = rawTok.replace(/\\(.)/g, "$1");
  if (tok.startsWith('"') || tok.startsWith("'")) {
    tok = tok.replace(/^["']+|["']+$/g, "");
  }
  if (tok.startsWith("(")) {
    tok = tok.replace(/^\(+/, "");
  }
  if (tok.endsWith(")")) {
    tok = tok.replace(/\)+$/, "");
  }
  if (tok.includes("/") && !tok.includes("://")) {
    const base = tok.split("/").pop();
    if (base) {
      tok = base;
    }
  }
  return tok;
}

function stripLeadingWrappers(tokens: string[]): string[] {
  let idx = 0;
  while (idx < tokens.length) {
    const current = tokens[idx];
    if (!current) {
      idx += 1;
      continue;
    }
    const lower = current.toLowerCase();
    if (!TRANSPARENT_WRAPPERS.has(lower)) {
      break;
    }
    idx += 1;
    // Skip wrapper flags (e.g. `sudo -u root`, `env -i`, `timeout 10`) and env assignments (`VAR=1`).
    while (idx < tokens.length) {
      const next = tokens[idx];
      if (!next) {
        idx += 1;
        continue;
      }
      if (lower === "env" && /^[A-Za-z_][A-Za-z0-9_]*=/.test(next)) {
        idx += 1;
        continue;
      }
      if (next.startsWith("-")) {
        idx += 1;
        if (
          (lower === "sudo" && (next === "-u" || next === "-g" || next === "-h" || next === "-p")) ||
          (lower === "env" && next === "-u")
        ) {
          idx += 1;
        }
        continue;
      }
      if (lower === "timeout" && /^\d+(?:[smhd])?$/.test(next)) {
        idx += 1;
        continue;
      }
      break;
    }
  }
  return tokens.slice(idx);
}

function normalizeSegment(segment: string): string {
  const rawTokens = segment.trim().split(/\s+/).filter(Boolean);
  const cleaned = rawTokens.map(stripTokenEscapesAndPath).filter(Boolean);
  const unwrapped = stripLeadingWrappers(cleaned);
  return unwrapped.join(" ");
}

/**
 * 提取命令中所有嵌套子命令（包括 `sh -c` / `bash -lc` / `$(...)` / `` `...` ``），
 * 并分别做归一化处理。
 */
export function extractNestedCommands(command: string): string[] {
  const raw = String(command || "");
  if (!raw.trim()) {
    return [];
  }

  const collected: string[] = [];
  let expanded = raw.replace(SHELL_C_RE, (_m, dq: string | undefined, sq: string | undefined) => {
    const inner = dq ?? sq ?? "";
    if (inner.trim()) {
      collected.push(inner.trim());
    }
    return `\n${inner}\n`;
  });

  expanded = expanded.replace(/\$\(([^()]*)\)/g, (_m, inner: string) => {
    if (inner.trim()) {
      collected.push(inner.trim());
    }
    return ` ${inner} `;
  });

  expanded = expanded.replace(/`([^`]*)`/g, (_m, inner: string) => {
    if (inner.trim()) {
      collected.push(inner.trim());
    }
    return ` ${inner} `;
  });

  const segments = [expanded, ...collected]
    .flatMap((part) => part.split(/[;\n|&]+/))
    .map((part) => normalizeSegment(part))
    .filter(Boolean);

  return Array.from(new Set(segments));
}

/**
 * 将命令文本归一化为标准形式：
 * - 剥除多余引号、反斜杠转义与绝对路径前缀；
 * - 顶出 `bash -c` / `sh -c` / `env` / `sudo` / `$(...)` 等嵌套执行体。
 */
export function normalizeCommand(command: string): string {
  const raw = String(command || "");
  if (!raw.trim()) {
    return "";
  }

  let expanded = raw.replace(SHELL_C_RE, (_m, dq: string | undefined, sq: string | undefined) => {
    const inner = dq ?? sq ?? "";
    return `\n${inner}\n`;
  });
  expanded = expanded.replace(/\$\(([^()]*)\)/g, " $1 ").replace(/`([^`]*)`/g, " $1 ");

  const lines = expanded
    .split(/\n+/)
    .map((line) => {
      const subParts = line
        .split(/(\s*(?:&&|\|\||;|\|)\s*)/)
        .map((part) => {
          if (/^\s*(?:&&|\|\||;|\|)\s*$/.test(part)) {
            return part.trim();
          }
          return normalizeSegment(part);
        })
        .filter(Boolean);
      return subParts.join(" ");
    })
    .filter(Boolean);

  return lines.join(" ; ").trim();
}

const DANGEROUS_PATTERNS: ReadonlyArray<{
  readonly name: string;
  readonly reason: string;
  readonly pattern: RegExp;
}> = [
  {
    name: "rm_recursive_root_or_cwd",
    reason: "Recursive forced deletion targeting root, home, or current/parent directory",
    pattern:
      /(?:^|\s)rm\s+(?:[^\n]*\s+)?-(?:[a-zA-Z]*r[a-zA-Z]*f|[a-zA-Z]*f[a-zA-Z]*r)(?:\s+(?:--no-preserve-root))?(?:\s+(?:\/|~|\.\.?|\*|\.\*|\.\/\*))(?:\s|$)/i,
  },
  {
    name: "rm_recursive_any",
    reason: "Recursive forced deletion (rm -rf)",
    pattern: /(?:^|\s)rm\s+(?:[^\n]*\s+)?-(?:[a-zA-Z]*r[a-zA-Z]*f|[a-zA-Z]*f[a-zA-Z]*r)(?:\s|$)/i,
  },
  {
    name: "mkfs_format",
    reason: "Filesystem formatting command (mkfs)",
    pattern: /(?:^|\s)mkfs(?:\.[a-z0-9]+)?(?:\s|$)/i,
  },
  {
    name: "dd_raw_device",
    reason: "Raw block device write (dd)",
    pattern: /(?:^|\s)dd\s+[^\n]*\bof=\/dev\//i,
  },
  {
    name: "chmod_world_writable_root",
    reason: "Recursive world-writable permission change on root or system directory",
    pattern: /(?:^|\s)chmod\s+(?:-[a-zA-Z]*R[a-zA-Z]*\s+)?(?:0?777|a\+rwx)\s+\/(?:\s|$)/i,
  },
  {
    name: "fork_bomb",
    reason: "Shell fork bomb pattern",
    pattern: /:\(\)\s*\{\s*:\s*\|\s*:\s*&\s*\}\s*;\s*:/,
  },
  {
    name: "pipe_to_shell",
    reason: "Remote script piped directly into shell",
    pattern: /\b(?:curl|wget)\b[^\n]*\|\s*(?:bash|sh|zsh|dash)\b/i,
  },
  {
    name: "git_destructive_or_push",
    reason: "Destructive git history/working-tree operation or remote push",
    pattern:
      /\bgit\s+(?:push|reset\s+--hard|checkout\s+(?:--\s+)?\.|clean\s+-[a-zA-Z]*f|branch\s+-D|tag\s+-d)\b/i,
  },
  {
    name: "system_power_control",
    reason: "System shutdown/reboot/halt command",
    pattern: /(?:^|\s)(?:shutdown|reboot|halt|poweroff)(?:\s|$)/i,
  },
];

/**
 * 检测隐藏在子壳或 `bash -c` 中的危险 git 操作（对齐 `__olGitPushHidden`）。
 */
export function isHiddenDangerousGitCommand(command: string): boolean {
  const raw = String(command || "");
  if (!/\(\s*\S|\$\(\s*\S|`\s*\S|\b(?:bash|sh|zsh|dash)\s+(?:-\w+\s+)*-c\s+["']/i.test(raw)) {
    return false;
  }
  const normalized = normalizeCommand(raw);
  return /\bgit\s+(?:push|commit(?=[^\n]*(?:--amend|-a\b))|reset\s+--hard|checkout\s+(?:--\s+)?\.|clean\b|stash\s+(?:push|apply|pop)|branch\s+-[dD]\b|tag\s+-d\b)/i.test(
    normalized,
  );
}

/**
 * 对命令原文与归一化/嵌套展开后的命令统一执行危险判据。
 */
export function isDangerousCommand(command: string): DangerousCommandMatch {
  const raw = String(command || "");
  const normalized = normalizeCommand(raw);
  const nestedCommands = extractNestedCommands(raw);
  const candidates = Array.from(new Set([raw, normalized, ...nestedCommands].filter(Boolean)));

  for (const candidate of candidates) {
    for (const rule of DANGEROUS_PATTERNS) {
      if (rule.pattern.test(candidate)) {
        return {
          dangerous: true,
          normalized,
          nestedCommands,
          reason: rule.reason,
          matchedPattern: rule.name,
        };
      }
    }
  }

  if (isHiddenDangerousGitCommand(raw)) {
    return {
      dangerous: true,
      normalized,
      nestedCommands,
      reason: "Hidden destructive git command inside subshell or nested shell",
      matchedPattern: "git_hidden_dangerous",
    };
  }

  return {
    dangerous: false,
    normalized,
    nestedCommands,
  };
}

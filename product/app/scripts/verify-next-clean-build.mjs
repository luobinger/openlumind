#!/usr/bin/env node
/**
 * Reproducible isolated clean-build verifier for the Next frontend track.
 *
 * Prepares a brand-new staging directory strictly inside the current git
 * worktree's ignored temp area using a positive allowlist of Next inputs,
 * necessary configs/manifests, and an explicitly validated offline third-party
 * dependency directory. Legacy frontend directories, old dist outputs,
 * release patches/assets, archives, reference trees, developer .env files,
 * keys, and existing bundler caches are never copied into staging.
 *
 * Security invariants:
 * - Rejects work roots outside the current worktree or not ignored by git.
 * - Rejects symlinks anywhere along allowlisted source paths or inside staged
 *   source trees (prevents symlink escapes and hidden reads from legacy dirs).
 * - Rejects escaping symlinks inside the offline dependency directory.
 * - Rejects references that escape the staged workspace (prevents climbing
 *   out of the ignored temp dir back into the real source worktree).
 * - Fails non-zero on missing inputs, cross-directory references outside
 *   product/app (including silent import.meta.glob misses), build errors,
 *   missing/stale/invalid dist-next output, or any mutation of original
 *   dist / dist-next / deps directories.
 * - Never deletes existing files, never installs packages, never uses network.
 *
 * Usage:
 *   node scripts/verify-next-clean-build.mjs [options]
 *
 * Options:
 *   --repo-root <path>   Source worktree root (default: repo containing script)
 *   --work-root <path>   Ignored temp root inside repo-root
 *                        (default: <repo-root>/product/app/target/next-clean-build)
 *   --deps-dir <path>    Existing offline node_modules directory
 *                        (default: <repo-root>/product/app/node_modules)
 *   --timeout-ms <ms>    Build timeout in milliseconds (default: 180000)
 *   --json               Emit JSON report summary to stdout
 *   --help               Show this help text
 */

import { spawnSync } from "node:child_process";
import { randomBytes } from "node:crypto";
import {
  copyFileSync,
  existsSync,
  lstatSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  readlinkSync,
  realpathSync,
  statSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import {
  delimiter,
  dirname,
  extname,
  isAbsolute,
  join,
  relative,
  resolve,
  sep,
} from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const SCRIPT_DIR = dirname(fileURLToPath(import.meta.url));
const DEFAULT_REPO_ROOT = resolve(SCRIPT_DIR, "../../..");

const ALLOWLIST_REQUIRED_FILES = [
  "product/app/package.json",
  "product/app/vite.next.config.ts",
  "product/app/tsconfig.next.json",
  "product/app/src-tauri/tauri.conf.json",
  "product/app/public/logo.png",
];

const ALLOWLIST_OPTIONAL_FILES = [
  "product/app/package-lock.json",
  "product/app/pnpm-lock.yaml",
  "product/app/pnpm-workspace.yaml",
];

const ALLOWLIST_REQUIRED_DIRS = [
  "product/app/src-next",
];

// Top-level cache / workspace-state entries skipped when linking offline deps
// so stale bundler caches never enter staging and source deps stay untouched.
const DEPS_SKIP_TOP_LEVEL = new Set([
  ".vite",
  ".vite-temp",
  ".cache",
  ".pnpm-workspace-state.json",
  ".pnpm-workspace-state-v1.json",
  ".DS_Store",
]);

const FORBIDDEN_SOURCE_DIR_NAMES = new Set([
  "node_modules",
  "dist",
  "dist-next",
  "dist-src",
  "dist-release-source",
  "dist-official-bundle",
]);

const FORBIDDEN_LEGACY_REPO_PREFIXES = [
  "product/app/src",
  "product/app/dist",
  "product/app/dist-next",
  "product/app/dist-src",
  "product/app/dist-release-source",
  "product/app/dist-official-bundle",
  "product/release",
  "product/sources",
  "product/reference",
  "reference",
  "reverse-engineering",
];

const SCANNABLE_CODE_EXTS = new Set([".ts", ".tsx", ".mts", ".cts", ".js", ".jsx", ".mjs", ".cjs"]);
const SCANNABLE_STYLE_EXTS = new Set([".css"]);
const SCANNABLE_HTML_EXTS = new Set([".html"]);
const OUTPUT_TEXT_EXTS = new Set([".html", ".js", ".mjs", ".cjs", ".css", ".json", ".map"]);

const ENV_OR_SECRET_FILE_RE = /^(?:\.env(?:\..+)?|.*\.(?:key|pem|p12|pfx))$/i;
const FRESHNESS_SKEW_MS = 1000;
const LEGACY_HTML_RESIDUE_RE = /\bol_bootstrap\b|\bol-theme\.css\b/;
const NON_LOCAL_SCHEME_RE = /^(?:https?:|data:|blob:|about:|mailto:|tel:|javascript:|#)/i;

function isStrictlyInside(parentDir, childPath) {
  const rel = relative(parentDir, childPath);
  return rel !== "" && !rel.startsWith("..") && !isAbsolute(rel);
}

function isInsideOrEqual(parentDir, childPath) {
  const rel = relative(parentDir, childPath);
  return rel === "" || (!rel.startsWith("..") && !isAbsolute(rel));
}

function toPosix(p) {
  return p.split(sep).join("/");
}

function parseArgs(argv) {
  const opts = {
    repoRoot: DEFAULT_REPO_ROOT,
    workRoot: null,
    depsDir: null,
    timeoutMs: 180_000,
    json: false,
    help: false,
  };

  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (arg === "--help" || arg === "-h") {
      opts.help = true;
    } else if (arg === "--json") {
      opts.json = true;
    } else if (arg === "--repo-root") {
      opts.repoRoot = requireValue(argv, ++i, "--repo-root");
    } else if (arg === "--work-root") {
      opts.workRoot = requireValue(argv, ++i, "--work-root");
    } else if (arg === "--deps-dir") {
      opts.depsDir = requireValue(argv, ++i, "--deps-dir");
    } else if (arg === "--timeout-ms") {
      const raw = requireValue(argv, ++i, "--timeout-ms");
      const parsed = Number(raw);
      if (!Number.isFinite(parsed) || parsed <= 0 || !Number.isInteger(parsed)) {
        throw new CliUsageError(`Invalid --timeout-ms value: ${raw}`);
      }
      opts.timeoutMs = parsed;
    } else {
      throw new CliUsageError(`Unknown option: ${arg}`);
    }
  }

  return opts;
}

class CliUsageError extends Error {
  constructor(message) {
    super(message);
    this.name = "CliUsageError";
  }
}

function requireValue(argv, index, flag) {
  const val = argv[index];
  if (val === undefined || val === "") {
    throw new CliUsageError(`Option ${flag} requires a value`);
  }
  return val;
}

function printHelp() {
  process.stdout.write(
    [
      "Usage: node scripts/verify-next-clean-build.mjs [options]",
      "",
      "Options:",
      "  --repo-root <path>   Source worktree root (default: repo containing script)",
      "  --work-root <path>   Ignored temp root inside repo-root",
      "                       (default: <repo-root>/product/app/target/next-clean-build)",
      "  --deps-dir <path>    Existing offline node_modules directory",
      "                       (default: <repo-root>/product/app/node_modules)",
      "  --timeout-ms <ms>    Build timeout in milliseconds (default: 180000)",
      "  --json               Emit JSON report summary to stdout",
      "  --help               Show this help text",
      "",
    ].join("\n"),
  );
}

/**
 * Walk every existing path segment from `baseDir` to `targetPath` and reject
 * symlinks so neither work roots nor allowlisted inputs can redirect outside.
 */
function assertNoSymlinkSegments(baseDir, targetPath, label) {
  const rel = relative(baseDir, targetPath);
  if (rel.startsWith("..") || isAbsolute(rel)) {
    return {
      ok: false,
      code: "path_outside_root",
      message: `${label} escapes root ${baseDir}: ${targetPath}`,
    };
  }
  if (rel === "") return { ok: true };

  const segments = rel.split(sep).filter(Boolean);
  let current = baseDir;
  for (const seg of segments) {
    current = join(current, seg);
    if (!existsSync(current)) {
      // Also catch broken symlinks (existsSync follows symlinks and returns false).
      try {
        const ls = lstatSync(current);
        if (ls.isSymbolicLink()) {
          return {
            ok: false,
            code: "symlink_escape",
            message: `${label} contains dangling symlink segment: ${toPosix(relative(baseDir, current))}`,
          };
        }
      } catch {
        // Path segment does not exist yet.
        return { ok: true };
      }
      return { ok: true };
    }
    const ls = lstatSync(current);
    if (ls.isSymbolicLink()) {
      return {
        ok: false,
        code: "symlink_escape",
        message: `${label} contains symlink segment: ${toPosix(relative(baseDir, current))}`,
      };
    }
  }
  return { ok: true };
}

function lstatSafe(filePath) {
  try {
    return lstatSync(filePath);
  } catch {
    return null;
  }
}

function snapshotPathState(targetPath) {
  const ls = lstatSafe(targetPath);
  if (!ls) return { exists: false };
  if (ls.isSymbolicLink()) {
    return { exists: true, type: "symlink", mtimeMs: ls.mtimeMs, target: readlinkSync(targetPath) };
  }
  if (ls.isFile()) {
    return { exists: true, type: "file", mtimeMs: ls.mtimeMs, size: ls.size };
  }
  if (ls.isDirectory()) {
    const entries = readdirSync(targetPath).sort();
    let maxMtimeMs = ls.mtimeMs;
    for (const name of entries) {
      const child = lstatSafe(join(targetPath, name));
      if (child && child.mtimeMs > maxMtimeMs) maxMtimeMs = child.mtimeMs;
    }
    return { exists: true, type: "dir", mtimeMs: ls.mtimeMs, maxChildMtimeMs: maxMtimeMs, entryCount: entries.length, entries };
  }
  return { exists: true, type: "other", mtimeMs: ls.mtimeMs };
}

function sameSnapshot(a, b) {
  return JSON.stringify(a) === JSON.stringify(b);
}

function makeTimestamp() {
  const d = new Date();
  const pad = (n) => String(n).padStart(2, "0");
  return `${d.getUTCFullYear()}${pad(d.getUTCMonth() + 1)}${pad(d.getUTCDate())}T${pad(d.getUTCHours())}${pad(d.getUTCMinutes())}${pad(d.getUTCSeconds())}Z`;
}

const REGEX_PREFIX_KEYWORDS = new Set([
  "return",
  "throw",
  "case",
  "default",
  "yield",
  "await",
  "typeof",
  "void",
  "delete",
  "in",
  "instanceof",
  "new",
  "of",
  "else",
  "do",
  "export",
]);

const CONTROL_PAREN_KEYWORDS = new Set(["if", "while", "for", "with"]);

const MULTI_CHAR_PUNCTS = [
  ">>>=",
  "===",
  "!==",
  ">>>",
  "<<=",
  ">>=",
  "**=",
  "&&=",
  "||=",
  "??=",
  "...",
  "=>",
  "?.",
  "==",
  "!=",
  "<=",
  ">=",
  "&&",
  "||",
  "??",
  "++",
  "--",
  "<<",
  ">>",
  "**",
  "+=",
  "-=",
  "*=",
  "/=",
  "%=",
  "&=",
  "|=",
  "^=",
];

const REGEX_AFTER_PUNCTS = new Set([
  "(",
  "[",
  "{",
  ",",
  ";",
  ":",
  "=",
  "?",
  "!",
  "&",
  "|",
  "^",
  "~",
  "+",
  "-",
  "*",
  "/",
  "%",
  "<",
  ">",
  "=>",
  "==",
  "!=",
  "===",
  "!==",
  "<=",
  ">=",
  "&&",
  "||",
  "??",
  "<<",
  ">>",
  ">>>",
  "**",
  "...",
  "+=",
  "-=",
  "*=",
  "/=",
  "%=",
  "&=",
  "|=",
  "^=",
  "<<=",
  ">>=",
  ">>>=",
  "**=",
  "&&=",
  "||=",
  "??=",
]);

function decodeJsEscape(source, index) {
  const ch = source[index];
  if (ch === "n") return { value: "\n", next: index + 1 };
  if (ch === "r") return { value: "\r", next: index + 1 };
  if (ch === "t") return { value: "\t", next: index + 1 };
  if (ch === "b") return { value: "\b", next: index + 1 };
  if (ch === "f") return { value: "\f", next: index + 1 };
  if (ch === "v") return { value: "\v", next: index + 1 };
  if (ch === "0" && !/[0-9]/.test(source[index + 1] ?? "")) return { value: "\0", next: index + 1 };
  if (ch === "\n") return { value: "", next: index + 1 };
  if (ch === "\r") return { value: "", next: source[index + 1] === "\n" ? index + 2 : index + 1 };
  if (ch === "x") {
    const hex = source.slice(index + 1, index + 3);
    if (/^[0-9a-fA-F]{2}$/.test(hex)) {
      return { value: String.fromCharCode(parseInt(hex, 16)), next: index + 3 };
    }
  }
  if (ch === "u") {
    if (source[index + 1] === "{") {
      const end = source.indexOf("}", index + 2);
      if (end !== -1) {
        const hex = source.slice(index + 2, end);
        if (/^[0-9a-fA-F]+$/.test(hex)) {
          const code = parseInt(hex, 16);
          if (code <= 0x10ffff) return { value: String.fromCodePoint(code), next: end + 1 };
        }
      }
    } else {
      const hex = source.slice(index + 1, index + 5);
      if (/^[0-9a-fA-F]{4}$/.test(hex)) {
        return { value: String.fromCharCode(parseInt(hex, 16)), next: index + 5 };
      }
    }
  }
  return { value: ch, next: index + 1 };
}

function isIdentStart(ch) {
  return /[A-Za-z_$]/.test(ch);
}

function isIdentPart(ch) {
  return /[A-Za-z0-9_$]/.test(ch);
}

/**
 * Regex- and template-aware JS/TS lexer.
 * Produces both a length-preserving comment-stripped string (so quotes inside
 * regex literals like `vite.next.config.ts`'s COMPUTED_IMPORT_RE never invert
 * subsequent string/comment states) and a structural token stream for exact
 * config-context inspection.
 */
function lexJs(source, isJsx = false) {
  const len = source.length;
  let i = 0;
  let line = 1;
  let stripped = "";
  const tokens = [];

  let canStartRegex = true;
  let braceDepth = 0;
  const templateBraceStack = [];
  const parenKindStack = [];
  let prevToken = null;
  let prevNonDotIdent = null;

  const pushToken = (type, raw, value, start, end, tokLine) => {
    const tok = { type, raw, value, start, end, line: tokLine };
    tokens.push(tok);
    prevToken = tok;
  };

  const scanTemplateSegment = (isHead) => {
    const start = i;
    const tokLine = line;
    let value = "";
    if (isHead) {
      stripped += source[i];
      i++;
    }
    while (i < len) {
      const c = source[i];
      if (c === "\\") {
        if (i + 1 < len) {
          const esc = source[i + 1];
          stripped += c + esc;
          if (esc === "\n") line++;
          const decoded = decodeJsEscape(source, i + 1);
          value += decoded.value;
          if (decoded.next > i + 2) {
            stripped += source.slice(i + 2, decoded.next);
          }
          i = decoded.next;
          continue;
        }
        stripped += c;
        value += c;
        i++;
        continue;
      }
      if (c === "`") {
        stripped += c;
        i++;
        pushToken(
          isHead ? "template" : "template_tail",
          source.slice(start, i),
          value,
          start,
          i,
          tokLine,
        );
        canStartRegex = false;
        prevNonDotIdent = null;
        return;
      }
      if (c === "$" && source[i + 1] === "{") {
        stripped += "${";
        i += 2;
        braceDepth++;
        templateBraceStack.push(braceDepth);
        pushToken(
          isHead ? "template_head" : "template_middle",
          source.slice(start, i),
          value,
          start,
          i,
          tokLine,
        );
        canStartRegex = true;
        prevNonDotIdent = null;
        return;
      }
      if (c === "\n") line++;
      stripped += c;
      value += c;
      i++;
    }
    pushToken(
      isHead ? "template" : "template_tail",
      source.slice(start, i),
      value,
      start,
      i,
      tokLine,
    );
    canStartRegex = false;
  };

  while (i < len) {
    const ch = source[i];
    const next = source[i + 1];

    // Whitespace
    if (ch === " " || ch === "\t" || ch === "\r" || ch === "\n" || ch === "\f" || ch === "\v") {
      if (ch === "\n") line++;
      stripped += ch;
      i++;
      continue;
    }

    // Comments (blanked to preserve exact offsets and line numbers)
    if (ch === "/" && next === "/") {
      stripped += "  ";
      i += 2;
      while (i < len && source[i] !== "\n") {
        stripped += " ";
        i++;
      }
      continue;
    }
    if (ch === "/" && next === "*") {
      stripped += "  ";
      i += 2;
      while (i < len) {
        if (source[i] === "*" && source[i + 1] === "/") {
          stripped += "  ";
          i += 2;
          break;
        }
        if (source[i] === "\n") {
          line++;
          stripped += "\n";
        } else {
          stripped += " ";
        }
        i++;
      }
      continue;
    }

    // String literals
    if (ch === "'" || ch === '"') {
      const quote = ch;
      const start = i;
      const tokLine = line;
      let value = "";
      stripped += ch;
      i++;
      while (i < len) {
        const c = source[i];
        if (c === "\\") {
          if (i + 1 < len) {
            const esc = source[i + 1];
            if (esc === "\n") line++;
            const decoded = decodeJsEscape(source, i + 1);
            stripped += source.slice(i, decoded.next);
            value += decoded.value;
            i = decoded.next;
            continue;
          }
          stripped += c;
          value += c;
          i++;
          continue;
        }
        if (c === "\n") line++;
        stripped += c;
        i++;
        if (c === quote) break;
        value += c;
      }
      pushToken("string", source.slice(start, i), value, start, i, tokLine);
      canStartRegex = false;
      prevNonDotIdent = null;
      continue;
    }

    // Template literals
    if (ch === "`") {
      scanTemplateSegment(true);
      continue;
    }

    // Template interpolation close brace
    if (
      ch === "}" &&
      templateBraceStack.length > 0 &&
      templateBraceStack[templateBraceStack.length - 1] === braceDepth
    ) {
      templateBraceStack.pop();
      braceDepth--;
      scanTemplateSegment(false);
      continue;
    }

    // Regex literals (must run before punctuator `/` handling).
    // JS regex literals cannot contain unescaped newlines; if we hit EOL/EOF
    // before a closing `/`, treat `/` as a division/JSX-tag punctuator instead.
    const isJsxClosingSlash = isJsx && prevToken?.type === "punct" && prevToken.value === "<";
    if (ch === "/" && canStartRegex && !isJsxClosingSlash) {
      const start = i;
      const tokLine = line;
      let j = i + 1;
      let inClass = false;
      let closed = false;
      while (j < len) {
        const c = source[j];
        if (c === "\n" || c === "\r") break;
        if (c === "\\") {
          if (j + 1 < len && source[j + 1] !== "\n" && source[j + 1] !== "\r") {
            j += 2;
            continue;
          }
          break;
        }
        if (c === "[") {
          inClass = true;
        } else if (c === "]") {
          inClass = false;
        } else if (c === "/" && !inClass) {
          j++;
          while (j < len && /[A-Za-z]/.test(source[j])) j++;
          closed = true;
          break;
        }
        j++;
      }
      if (closed) {
        const raw = source.slice(start, j);
        stripped += raw;
        i = j;
        pushToken("regex", raw, raw, start, i, tokLine);
        canStartRegex = false;
        prevNonDotIdent = null;
        continue;
      }
    }

    // Identifiers / keywords
    if (isIdentStart(ch)) {
      const start = i;
      const tokLine = line;
      while (i < len && isIdentPart(source[i])) i++;
      const raw = source.slice(start, i);
      stripped += raw;
      const afterDot = prevToken && prevToken.type === "punct" && (prevToken.value === "." || prevToken.value === "?.");
      pushToken("ident", raw, raw, start, i, tokLine);
      canStartRegex = !afterDot && REGEX_PREFIX_KEYWORDS.has(raw);
      prevNonDotIdent = !afterDot ? raw : null;
      continue;
    }

    // Numeric literals
    if (/[0-9]/.test(ch)) {
      const start = i;
      const tokLine = line;
      while (i < len && /[0-9A-Za-z_.]/.test(source[i])) i++;
      const raw = source.slice(start, i);
      stripped += raw;
      pushToken("number", raw, raw, start, i, tokLine);
      canStartRegex = false;
      prevNonDotIdent = null;
      continue;
    }

    // Punctuators
    let matched = ch;
    for (const p of MULTI_CHAR_PUNCTS) {
      if (source.startsWith(p, i)) {
        matched = p;
        break;
      }
    }
    const start = i;
    const tokLine = line;
    stripped += matched;
    i += matched.length;
    pushToken("punct", matched, matched, start, i, tokLine);

    if (matched === "{") {
      braceDepth++;
    } else if (matched === "}" && braceDepth > 0) {
      braceDepth--;
    } else if (matched === "(") {
      parenKindStack.push(CONTROL_PAREN_KEYWORDS.has(prevNonDotIdent));
    } else if (matched === ")") {
      const isControl = parenKindStack.pop() ?? false;
      canStartRegex = isControl;
      prevNonDotIdent = null;
      continue;
    }

    canStartRegex = REGEX_AFTER_PUNCTS.has(matched);
    prevNonDotIdent = null;
  }

  return { stripped, tokens };
}

function stripCommentsPreserveStrings(source, mode, isJsx = false) {
  if (mode === "html") {
    return source.replace(/<!--[\s\S]*?-->/g, (m) => m.replace(/[^\n]/g, " "));
  }
  if (mode === "js") {
    return lexJs(source, isJsx).stripped;
  }
  let out = "";
  let i = 0;
  const len = source.length;
  while (i < len) {
    const ch = source[i];
    const next = source[i + 1];

    if (ch === "'" || ch === '"') {
      const quote = ch;
      out += ch;
      i++;
      while (i < len) {
        const c = source[i];
        out += c;
        if (c === "\\" && i + 1 < len) {
          out += source[i + 1];
          i += 2;
          continue;
        }
        i++;
        if (c === quote) break;
      }
      continue;
    }

    if (ch === "/" && next === "*") {
      out += "  ";
      i += 2;
      while (i < len) {
        if (source[i] === "*" && source[i + 1] === "/") {
          out += "  ";
          i += 2;
          break;
        }
        out += source[i] === "\n" ? "\n" : " ";
        i++;
      }
      continue;
    }

    out += ch;
    i++;
  }
  return out;
}

function lineNumberAt(text, index) {
  let line = 1;
  for (let i = 0; i < index; i++) {
    if (text.charCodeAt(i) === 10) line++;
  }
  return line;
}

function stripQueryAndHash(spec) {
  const q = spec.indexOf("?");
  const h = spec.indexOf("#");
  let end = spec.length;
  if (q !== -1 && q < end) end = q;
  if (h !== -1 && h < end) end = h;
  return spec.slice(0, end);
}

function globStaticPrefix(spec) {
  const match = /[*?{\[]/.exec(spec);
  if (!match) return spec;
  const before = spec.slice(0, match.index);
  const slash = before.lastIndexOf("/");
  if (slash === -1) return ".";
  return before.slice(0, slash) || "/";
}

function extractReferencesFromFile(content, filePath, precomputedClean = null) {
  const ext = extname(filePath).toLowerCase();
  const refs = [];

  const pushRef = (kind, rawSpec, start, end, text) => {
    const spec = rawSpec.trim();
    if (!spec) return;
    refs.push({ kind, spec, line: lineNumberAt(text, start), start, end });
  };

  if (SCANNABLE_CODE_EXTS.has(ext)) {
    const isJsx = ext === ".tsx" || ext === ".jsx";
    const clean = precomputedClean ?? stripCommentsPreserveStrings(content, "js", isJsx);
    const patterns = [
      { kind: "import_from", re: /\b(?:import|export)\s+(?:type\s+)?[^;"']{0,800}?\bfrom\s+["']([^"']+)["']/g },
      { kind: "side_effect_import", re: /\bimport\s+["']([^"']+)["']/g },
      { kind: "dynamic_import", re: /\bimport\s*\(\s*["'`]([^"'`${}]+)["'`]\s*\)/g },
      { kind: "require", re: /\brequire\s*\(\s*["']([^"']+)["']\s*\)/g },
      { kind: "new_url", re: /\bnew\s+URL\s*\(\s*["'`]([^"'`${}]+)["'`]\s*,\s*import\.meta\.url\s*\)/g },
    ];
    for (const { kind, re } of patterns) {
      let m;
      while ((m = re.exec(clean)) !== null) {
        pushRef(kind, m[1], m.index, m.index + m[0].length, clean);
      }
    }
    // import.meta.glob(...) supporting single literal or array of literals
    const globRe = /\bimport\.meta\.glob(?:\s*<[^>]*>)?\s*\(\s*(\[[\s\S]*?\]|["'`](?:[^"'`\\]|\\.)+["'`])/g;
    let gm;
    while ((gm = globRe.exec(clean)) !== null) {
      const arg = gm[1];
      const strRe = /["'`]([^"'`${}]+)["'`]/g;
      let sm;
      while ((sm = strRe.exec(arg)) !== null) {
        const start = gm.index + sm.index;
        pushRef("import_meta_glob", sm[1], start, start + sm[0].length, clean);
      }
    }
  } else if (SCANNABLE_STYLE_EXTS.has(ext)) {
    const clean = precomputedClean ?? stripCommentsPreserveStrings(content, "css");
    const urlRe = /\burl\(\s*(?:"([^"]+)"|'([^']+)'|([^)\s"']+))\s*\)/gi;
    let m;
    while ((m = urlRe.exec(clean)) !== null) {
      pushRef("css_url", m[1] ?? m[2] ?? m[3] ?? "", m.index, m.index + m[0].length, clean);
    }
    const importRe = /@import\s+(?:"([^"]+)"|'([^']+)')/gi;
    while ((m = importRe.exec(clean)) !== null) {
      pushRef("css_import", m[1] ?? m[2] ?? "", m.index, m.index + m[0].length, clean);
    }
  } else if (SCANNABLE_HTML_EXTS.has(ext)) {
    const clean = precomputedClean ?? stripCommentsPreserveStrings(content, "html");
    const attrRe = /<(?:script|link|img|source)\b[^>]*?\b(?:src|href)\s*=\s*(?:"([^"]+)"|'([^']+)'|([^\s>]+))/gi;
    let m;
    while ((m = attrRe.exec(clean)) !== null) {
      pushRef("html_attr", m[1] ?? m[2] ?? m[3] ?? "", m.index, m.index + m[0].length, clean);
    }
    const urlRe = /\burl\(\s*(?:"([^"]+)"|'([^']+)'|([^)\s"']+))\s*\)/gi;
    while ((m = urlRe.exec(clean)) !== null) {
      pushRef("html_css_url", m[1] ?? m[2] ?? m[3] ?? "", m.index, m.index + m[0].length, clean);
    }
  }

  return refs;
}

function matchDelimiter(tokens, openIdx, openSym, closeSym) {
  let depth = 0;
  for (let i = openIdx; i < tokens.length; i++) {
    const tok = tokens[i];
    if (tok.type === "punct") {
      if (tok.value === openSym) depth++;
      else if (tok.value === closeSym) {
        depth--;
        if (depth === 0) return i;
      }
    }
  }
  return -1;
}

function findDirectObjectProperty(tokens, objOpenIdx, objCloseIdx, keyName) {
  const matches = [];
  let i = objOpenIdx + 1;
  while (i < objCloseIdx) {
    const tok = tokens[i];
    if (tok.type === "punct" && tok.value === ",") {
      i++;
      continue;
    }
    // Skip spread entries (`...other`) and computed keys (`[expr]: ...`).
    let propKey = null;
    if (
      (tok.type === "ident" || tok.type === "string") &&
      tokens[i + 1]?.type === "punct" &&
      tokens[i + 1].value === ":"
    ) {
      propKey = tok.value;
      i += 2;
    }
    const valStart = i;
    let depth = 0;
    while (i < objCloseIdx) {
      const t = tokens[i];
      if (t.type === "punct") {
        if (t.value === "{" || t.value === "[" || t.value === "(") depth++;
        else if (t.value === "}" || t.value === "]" || t.value === ")") depth--;
        else if (t.value === "," && depth === 0) break;
      }
      i++;
    }
    if (propKey === keyName) {
      matches.push({ valueStart: valStart, valueEnd: i });
    }
    if (i < objCloseIdx && tokens[i].type === "punct" && tokens[i].value === ",") {
      i++;
    }
  }
  return matches.length === 1 ? matches[0] : null;
}

function splitTopLevelElements(tokens, openIdx, closeIdx) {
  const elements = [];
  let start = openIdx + 1;
  let depth = 0;
  for (let i = openIdx + 1; i < closeIdx; i++) {
    const tok = tokens[i];
    if (tok.type === "punct") {
      if (tok.value === "{" || tok.value === "[" || tok.value === "(") depth++;
      else if (tok.value === "}" || tok.value === "]" || tok.value === ")") depth--;
      else if (tok.value === "," && depth === 0) {
        if (i > start) elements.push({ start, end: i });
        start = i + 1;
      }
    }
  }
  if (closeIdx > start) elements.push({ start, end: closeIdx });
  return elements;
}

function collectViteDefineConfigBindings(tokens) {
  const names = new Set();
  for (let i = 0; i < tokens.length; i++) {
    const tok = tokens[i];
    if (tok.type !== "ident" || tok.value !== "import") continue;
    if (tokens[i - 1]?.type === "punct" && (tokens[i - 1].value === "." || tokens[i - 1].value === "?.")) {
      continue;
    }
    // Match top-level `import { ..., defineConfig [as alias], ... } from "vite"`
    let j = i + 1;
    if (tokens[j]?.type === "ident" && tokens[j].value === "type") continue;
    if (tokens[j]?.type === "punct" && tokens[j].value === "{") {
      const closeBrace = matchDelimiter(tokens, j, "{", "}");
      if (closeBrace === -1) continue;
      const fromTok = tokens[closeBrace + 1];
      const modTok = tokens[closeBrace + 2];
      if (fromTok?.type === "ident" && fromTok.value === "from" && modTok?.type === "string" && modTok.value === "vite") {
        let k = j + 1;
        while (k < closeBrace) {
          if (tokens[k].type === "punct" && tokens[k].value === ",") {
            k++;
            continue;
          }
          if (tokens[k].type === "ident" && tokens[k].value === "type" && tokens[k + 1]?.type === "ident") {
            k++;
          }
          const imported = tokens[k];
          let local = imported;
          k++;
          if (tokens[k]?.type === "ident" && tokens[k].value === "as" && tokens[k + 1]?.type === "ident") {
            local = tokens[k + 1];
            k += 2;
          }
          if (imported?.type === "ident" && imported.value === "defineConfig" && local?.type === "ident") {
            names.add(local.value);
          }
          while (k < closeBrace && !(tokens[k].type === "punct" && tokens[k].value === ",")) k++;
        }
      }
      i = closeBrace;
    }
  }
  return names;
}

function hasShadowedGlobal(tokens, name) {
  for (let i = 0; i < tokens.length; i++) {
    const tok = tokens[i];
    if (tok.type !== "ident" || tok.value !== name) continue;
    const prev = tokens[i - 1];
    const next = tokens[i + 1];

    // Direct declaration, import, alias, catch binding, or assignment.
    if (prev?.type === "ident" && ["const", "let", "var", "function", "class", "import", "as", "catch"].includes(prev.value)) {
      return true;
    }
    if (next?.type === "punct" && (next.value === "=" || next.value === "+=" || next.value === "??=" || next.value === "||=" || next.value === "&&=")) {
      return true;
    }
    // Import specifier or destructured/parameter binding (`{ URL }`, `({ decodeURIComponent }) =>`, `(URL)`).
    if (
      prev?.type === "punct" &&
      (prev.value === "{" || prev.value === "," || prev.value === "(") &&
      next?.type === "punct" &&
      (next.value === "}" || next.value === "," || next.value === ")" || next.value === ":")
    ) {
      return true;
    }
    if (
      prev?.type === "punct" &&
      prev.value === ":" &&
      next?.type === "punct" &&
      (next.value === "}" || next.value === ",")
    ) {
      return true;
    }
    if (
      prev?.type === "punct" &&
      prev.value === "." &&
      tokens[i - 2]?.type === "ident" &&
      tokens[i - 2].value === "globalThis" &&
      next?.type === "punct" &&
      next.value === "="
    ) {
      return true;
    }
    // In `vite.next.config.ts`, `URL` must only appear as `new URL(...)` or member access.
    if (name === "URL") {
      const isNewUrl = prev?.type === "ident" && prev.value === "new";
      const isMember = prev?.type === "punct" && (prev.value === "." || prev.value === "?.");
      if (!isNewUrl && !isMember) return true;
    }
    // In `vite.next.config.ts`, `decodeURIComponent` must only appear as a direct call or member access.
    if (name === "decodeURIComponent") {
      const isCall = next?.type === "punct" && next.value === "(";
      const isMember = prev?.type === "punct" && (prev.value === "." || prev.value === "?.");
      if (!isCall && !isMember) return true;
    }
  }
  return false;
}

function extractReturnedObjectLiterals(tokens, bodyOpenIdx, bodyCloseIdx) {
  const objects = [];
  let depth = 0;
  for (let i = bodyOpenIdx + 1; i < bodyCloseIdx; i++) {
    const tok = tokens[i];
    if (tok.type === "punct") {
      if (tok.value === "{" || tok.value === "[" || tok.value === "(") depth++;
      else if (tok.value === "}" || tok.value === "]" || tok.value === ")") depth--;
      continue;
    }
    if (depth === 0 && tok.type === "ident" && tok.value === "return") {
      let j = i + 1;
      let wrapClose = -1;
      if (tokens[j]?.type === "punct" && tokens[j].value === "(") {
        wrapClose = matchDelimiter(tokens, j, "(", ")");
        if (wrapClose === -1) continue;
        j++;
      }
      if (tokens[j]?.type === "punct" && tokens[j].value === "{") {
        const objClose = matchDelimiter(tokens, j, "{", "}");
        if (objClose !== -1 && (wrapClose === -1 || objClose === wrapClose - 1)) {
          objects.push({ open: j, close: objClose });
        }
      }
    }
  }
  return objects;
}

function extractConfigObjectsFromExpr(tokens, startIdx, endIdx, viteDefineConfigNames) {
  let i = startIdx;
  if (i >= endIdx) return [];

  // Direct object literal: `{ ... }`
  if (tokens[i].type === "punct" && tokens[i].value === "{") {
    const close = matchDelimiter(tokens, i, "{", "}");
    if (close !== -1 && close < endIdx) {
      return [{ open: i, close }];
    }
    return [];
  }

  // `defineConfig(<arg>)` where `defineConfig` was imported from `"vite"`
  if (tokens[i].type === "ident" && viteDefineConfigNames.has(tokens[i].value)) {
    let callOpen = i + 1;
    // Allow optional TypeScript generic type arguments `defineConfig<...>(...)`.
    if (tokens[callOpen]?.type === "punct" && tokens[callOpen].value === "<") {
      let angleDepth = 0;
      while (callOpen < endIdx) {
        if (tokens[callOpen].type === "punct" && tokens[callOpen].value === "<") angleDepth++;
        else if (tokens[callOpen].type === "punct" && tokens[callOpen].value === ">") {
          angleDepth--;
          if (angleDepth === 0) {
            callOpen++;
            break;
          }
        }
        callOpen++;
      }
    }
    if (tokens[callOpen]?.type !== "punct" || tokens[callOpen].value !== "(") return [];
    const callClose = matchDelimiter(tokens, callOpen, "(", ")");
    if (callClose === -1 || callClose >= endIdx) return [];

    let argIdx = callOpen + 1;
    if (tokens[argIdx]?.type === "ident" && tokens[argIdx].value === "async") argIdx++;

    // `defineConfig({ ... })`
    if (tokens[argIdx]?.type === "punct" && tokens[argIdx].value === "{") {
      const objClose = matchDelimiter(tokens, argIdx, "{", "}");
      if (objClose !== -1 && objClose < callClose) return [{ open: argIdx, close: objClose }];
      return [];
    }

    // `defineConfig(function [name](...) { return { ... }; })`
    if (tokens[argIdx]?.type === "ident" && tokens[argIdx].value === "function") {
      let p = argIdx + 1;
      if (tokens[p]?.type === "ident") p++;
      if (tokens[p]?.type === "punct" && tokens[p].value === "(") {
        const pClose = matchDelimiter(tokens, p, "(", ")");
        if (pClose === -1) return [];
        p = pClose + 1;
        // Skip optional return type annotation before `{`.
        while (p < callClose && !(tokens[p].type === "punct" && tokens[p].value === "{")) p++;
        if (p < callClose && tokens[p].type === "punct" && tokens[p].value === "{") {
          const bodyClose = matchDelimiter(tokens, p, "{", "}");
          if (bodyClose !== -1 && bodyClose < callClose) {
            return extractReturnedObjectLiterals(tokens, p, bodyClose);
          }
        }
      }
      return [];
    }

    // `defineConfig((...) => ({ ... }) | { return { ... }; })`
    let arrowIdx = -1;
    let p = argIdx;
    if (tokens[p]?.type === "punct" && tokens[p].value === "(") {
      const pClose = matchDelimiter(tokens, p, "(", ")");
      if (pClose !== -1 && pClose < callClose) {
        let q = pClose + 1;
        // Skip optional TS return type annotation up to `=>`.
        while (q < callClose && !(tokens[q].type === "punct" && tokens[q].value === "=>")) q++;
        if (q < callClose) arrowIdx = q;
      }
    } else if (tokens[p]?.type === "ident" && tokens[p + 1]?.type === "punct" && tokens[p + 1].value === "=>") {
      arrowIdx = p + 1;
    }

    if (arrowIdx !== -1) {
      const bodyStart = arrowIdx + 1;
      if (tokens[bodyStart]?.type === "punct" && tokens[bodyStart].value === "(") {
        const wrapClose = matchDelimiter(tokens, bodyStart, "(", ")");
        if (
          wrapClose !== -1 &&
          wrapClose < callClose &&
          tokens[bodyStart + 1]?.type === "punct" &&
          tokens[bodyStart + 1].value === "{"
        ) {
          const objClose = matchDelimiter(tokens, bodyStart + 1, "{", "}");
          if (objClose === wrapClose - 1) return [{ open: bodyStart + 1, close: objClose }];
        }
      } else if (tokens[bodyStart]?.type === "punct" && tokens[bodyStart].value === "{") {
        const bodyClose = matchDelimiter(tokens, bodyStart, "{", "}");
        if (bodyClose !== -1 && bodyClose < callClose) {
          return extractReturnedObjectLiterals(tokens, bodyStart, bodyClose);
        }
      }
    }
  }

  return [];
}

function resolvesToControlledNodeModulesRoot(spec, filePath, stagedApp, stagedNodeModules, usesDecodeURIComponent) {
  if (typeof spec !== "string" || !spec || spec.includes("\0") || spec.includes("\\")) {
    return false;
  }
  let parsed;
  try {
    parsed = new URL(spec, pathToFileURL(filePath));
  } catch {
    return false;
  }
  if (parsed.protocol !== "file:" || parsed.search !== "" || parsed.hash !== "") {
    return false;
  }
  let decodedSpec;
  try {
    decodedSpec = decodeURIComponent(spec);
  } catch {
    return false;
  }
  if (decodedSpec.includes("\0") || decodedSpec.includes("\\") || decodedSpec.split("/").includes("..")) {
    return false;
  }
  let evaluatedPath;
  try {
    evaluatedPath = usesDecodeURIComponent
      ? decodeURIComponent(parsed.pathname)
      : fileURLToPath(parsed);
  } catch {
    return false;
  }
  // If `decodeURIComponent` is NOT called at runtime, verify the raw `.pathname` matches too.
  if (!usesDecodeURIComponent && resolve(parsed.pathname) !== stagedNodeModules) {
    return false;
  }
  if (evaluatedPath.includes("\0") || evaluatedPath.includes("\\")) {
    return false;
  }
  const resolvedPath = resolve(evaluatedPath);
  if (resolvedPath !== stagedNodeModules) return false;
  if (!isStrictlyInside(stagedApp, resolvedPath)) return false;
  const ls = lstatSafe(resolvedPath);
  if (!ls || ls.isSymbolicLink() || !ls.isDirectory()) return false;
  const realResolved = realpathSync(resolvedPath);
  const realExpected = realpathSync(stagedNodeModules);
  return realResolved === realExpected;
}

/**
 * Inspect `vite.next.config.ts` strictly inside the top-level exported Vite
 * config object's own `server.fs.allow` array literal.
 *
 * Returns:
 * - `allowedNodeModulesRanges`: exact `start:end` character spans of `new URL(...)`
 *   expressions that constitute a valid, unconcatenated, non-traversing
 *   declaration of the controlled local `product/app/node_modules` root.
 * - `allowViolations`: extra violations for dynamic/concatenated/unsafe elements
 *   inside `server.fs.allow` that regex-based scanning cannot see.
 */
function analyzeViteServerFsAllow(tokens, source, filePath, relFile, stagedWorkspace, stagedApp, realRepoRoot) {
  const allowedNodeModulesRanges = new Set();
  const allowViolations = [];
  const stagedNodeModules = resolve(stagedApp, "node_modules");
  const viteDefineConfigNames = collectViteDefineConfigBindings(tokens);
  const urlShadowed = hasShadowedGlobal(tokens, "URL");
  const decodeShadowed = hasShadowedGlobal(tokens, "decodeURIComponent");

  // Locate top-level `export default` statements; refuse exemption if ambiguous.
  const exportDefaults = [];
  let depth = 0;
  for (let i = 0; i < tokens.length; i++) {
    const tok = tokens[i];
    if (tok.type === "punct") {
      if (tok.value === "{" || tok.value === "[" || tok.value === "(") depth++;
      else if (tok.value === "}" || tok.value === "]" || tok.value === ")") depth--;
      continue;
    }
    if (
      depth === 0 &&
      tok.type === "ident" &&
      tok.value === "export" &&
      tokens[i + 1]?.type === "ident" &&
      tokens[i + 1].value === "default"
    ) {
      exportDefaults.push(i + 2);
    }
  }
  if (exportDefaults.length !== 1) {
    return { allowedNodeModulesRanges, allowViolations };
  }

  const configObjects = extractConfigObjectsFromExpr(
    tokens,
    exportDefaults[0],
    tokens.length,
    viteDefineConfigNames,
  );

  for (const cfgObj of configObjects) {
    const serverProp = findDirectObjectProperty(tokens, cfgObj.open, cfgObj.close, "server");
    if (!serverProp) continue;
    const serverTok = tokens[serverProp.valueStart];
    if (!serverTok || serverTok.type !== "punct" || serverTok.value !== "{") continue;
    const serverClose = matchDelimiter(tokens, serverProp.valueStart, "{", "}");
    if (serverClose === -1 || serverClose >= serverProp.valueEnd) continue;

    const fsProp = findDirectObjectProperty(tokens, serverProp.valueStart, serverClose, "fs");
    if (!fsProp) continue;
    const fsTok = tokens[fsProp.valueStart];
    if (!fsTok || fsTok.type !== "punct" || fsTok.value !== "{") continue;
    const fsClose = matchDelimiter(tokens, fsProp.valueStart, "{", "}");
    if (fsClose === -1 || fsClose >= fsProp.valueEnd) continue;

    const allowProp = findDirectObjectProperty(tokens, fsProp.valueStart, fsClose, "allow");
    if (!allowProp) continue;
    const allowTok = tokens[allowProp.valueStart];
    if (!allowTok || allowTok.type !== "punct" || allowTok.value !== "[") continue;
    const allowClose = matchDelimiter(tokens, allowProp.valueStart, "[", "]");
    if (allowClose === -1 || allowClose >= allowProp.valueEnd) continue;

    const elements = splitTopLevelElements(tokens, allowProp.valueStart, allowClose);
    for (const elem of elements) {
      const elemTokens = tokens.slice(elem.start, elem.end);
      if (elemTokens.length === 0) continue;
      const elemRaw = source.slice(elemTokens[0].start, elemTokens[elemTokens.length - 1].end);
      const elemLine = elemTokens[0].line;

      // Case 1: plain identifier (e.g. `srcNextRoot`) — checked separately at its definition.
      if (elemTokens.length === 1 && elemTokens[0].type === "ident") {
        continue;
      }

      // Case 2: exact `decodeURIComponent(new URL(<lit>, import.meta.url).pathname)`
      //      or `new URL(<lit>, import.meta.url).pathname`.
      let usesDecodeURIComponent = false;
      let inner = elemTokens;
      if (
        elemTokens.length === 16 &&
        elemTokens[0].type === "ident" &&
        elemTokens[0].value === "decodeURIComponent" &&
        elemTokens[1].type === "punct" &&
        elemTokens[1].value === "(" &&
        elemTokens[15].type === "punct" &&
        elemTokens[15].value === ")"
      ) {
        usesDecodeURIComponent = true;
        inner = elemTokens.slice(2, 15);
      }

      const isExactUrlPathname =
        inner.length === 13 &&
        inner[0].type === "ident" && inner[0].value === "new" &&
        inner[1].type === "ident" && inner[1].value === "URL" &&
        inner[2].type === "punct" && inner[2].value === "(" &&
        (inner[3].type === "string" || inner[3].type === "template") &&
        inner[4].type === "punct" && inner[4].value === "," &&
        inner[5].type === "ident" && inner[5].value === "import" &&
        inner[6].type === "punct" && inner[6].value === "." &&
        inner[7].type === "ident" && inner[7].value === "meta" &&
        inner[8].type === "punct" && inner[8].value === "." &&
        inner[9].type === "ident" && inner[9].value === "url" &&
        inner[10].type === "punct" && inner[10].value === ")" &&
        inner[11].type === "punct" && inner[11].value === "." &&
        inner[12].type === "ident" && inner[12].value === "pathname";

      if (isExactUrlPathname) {
        if (!urlShadowed && (!usesDecodeURIComponent || !decodeShadowed)) {
          const spec = inner[3].value;
          if (resolvesToControlledNodeModulesRoot(spec, filePath, stagedApp, stagedNodeModules, usesDecodeURIComponent)) {
            allowedNodeModulesRanges.add(`${inner[0].start}:${inner[10].end}`);
          }
        }
        continue;
      }

      // Case 3: direct static string/template literal inside server.fs.allow.
      if (elemTokens.length === 1 && (elemTokens[0].type === "string" || elemTokens[0].type === "template")) {
        const val = elemTokens[0].value;
        const resolved = isAbsolute(val) ? resolve(val) : resolve(dirname(filePath), val);
        const escapesWorkspace = !isInsideOrEqual(stagedWorkspace, resolved);
        const escapesApp = !isInsideOrEqual(stagedApp, resolved);
        const relInsideApp = toPosix(relative(stagedApp, resolved));
        const topSeg = relInsideApp.split("/")[0];
        if (escapesWorkspace) {
          allowViolations.push({
            kind: "source_repo_readback",
            file: relFile,
            line: elemLine,
            spec: elemRaw,
            target: toPosix(relative(realRepoRoot, resolved)),
            existsInStaged: existsSync(resolved),
          });
        } else if (escapesApp) {
          allowViolations.push({
            kind: "outside_app_root",
            file: relFile,
            line: elemLine,
            spec: elemRaw,
            target: toPosix(relative(stagedWorkspace, resolved)),
            existsInStaged: existsSync(resolved),
          });
        } else if (relInsideApp === "" || (topSeg && (FORBIDDEN_SOURCE_DIR_NAMES.has(topSeg) || topSeg === "src"))) {
          allowViolations.push({
            kind: "legacy_dir_reference",
            file: relFile,
            line: elemLine,
            spec: elemRaw,
            target: relInsideApp ? `product/app/${relInsideApp}` : "product/app",
            existsInStaged: existsSync(resolved),
          });
        }
        continue;
      }

      // Case 4: any other expression (string concatenation, template interpolation,
      // path.join/resolve, computed call, etc.) is rejected in server.fs.allow.
      allowViolations.push({
        kind: "legacy_dir_reference",
        file: relFile,
        line: elemLine,
        spec: elemRaw,
        target: "server.fs.allow (disallowed dynamic/compound expression)",
        existsInStaged: false,
      });
    }
  }

  return { allowedNodeModulesRanges, allowViolations };
}

function collectFilesRecursively(dirPath, acc = []) {
  const entries = readdirSync(dirPath, { withFileTypes: true }).sort((a, b) => a.name.localeCompare(b.name));
  for (const entry of entries) {
    const full = join(dirPath, entry.name);
    if (entry.isDirectory()) {
      collectFilesRecursively(full, acc);
    } else if (entry.isFile()) {
      acc.push(full);
    }
  }
  return acc;
}

function checkDepsDirectory(realDepsDir, realRepoRoot, failures) {
  const visitedDirs = new Set();
  const maxSymlinkChecks = 200_000;
  let checkedSymlinks = 0;

  function walk(dirPath, isTopLevel) {
    const realDir = realpathSync(dirPath);
    if (visitedDirs.has(realDir)) return;
    visitedDirs.add(realDir);

    const entries = readdirSync(dirPath, { withFileTypes: true });
    for (const entry of entries) {
      if (isTopLevel && DEPS_SKIP_TOP_LEVEL.has(entry.name)) {
        continue;
      }
      const fullPath = join(dirPath, entry.name);
      if (entry.isSymbolicLink()) {
        checkedSymlinks++;
        if (checkedSymlinks > maxSymlinkChecks) {
          failures.push({
            code: "deps_scan_limit",
            message: `Exceeded symlink safety scan limit (${maxSymlinkChecks}) in deps dir`,
          });
          return;
        }
        const rawTarget = readlinkSync(fullPath);
        const resolvedTarget = resolve(dirname(fullPath), rawTarget);
        if (!isInsideOrEqual(realDepsDir, resolvedTarget)) {
          failures.push({
            code: "deps_symlink_escape",
            message: `Dependency symlink escapes deps dir: ${toPosix(relative(realDepsDir, fullPath))} -> ${rawTarget}`,
            detail: { entry: toPosix(relative(realDepsDir, fullPath)), target: resolvedTarget },
          });
          continue;
        }
        // If target exists, verify realpath also stays inside realDepsDir (guards chained symlinks).
        if (existsSync(fullPath)) {
          const finalReal = realpathSync(fullPath);
          if (!isInsideOrEqual(realDepsDir, finalReal)) {
            failures.push({
              code: "deps_symlink_escape",
              message: `Dependency symlink resolves outside deps dir: ${toPosix(relative(realDepsDir, fullPath))} -> ${finalReal}`,
              detail: { entry: toPosix(relative(realDepsDir, fullPath)), target: finalReal },
            });
          }
        }
      } else if (entry.isDirectory()) {
        walk(fullPath, false);
        if (failures.some((f) => f.code === "deps_scan_limit")) return;
      }
    }
  }

  // Reject depsDir if it itself resides inside a forbidden legacy directory.
  for (const prefix of FORBIDDEN_LEGACY_REPO_PREFIXES) {
    const forbiddenPath = join(realRepoRoot, prefix);
    if (isInsideOrEqual(forbiddenPath, realDepsDir)) {
      failures.push({
        code: "deps_inside_legacy_dir",
        message: `Offline deps dir cannot be inside legacy path ${prefix}: ${realDepsDir}`,
      });
      return { checkedSymlinks };
    }
  }

  walk(realDepsDir, true);
  return { checkedSymlinks };
}

function stageAllowlistedFile(realRepoRoot, stagedWorkspace, relPath, required, failures, copiedFiles) {
  const srcPath = join(realRepoRoot, relPath);
  const ls = lstatSafe(srcPath);
  if (!ls) {
    if (required) {
      failures.push({
        code: "missing_required_input",
        message: `Missing required allowlisted file: ${relPath}`,
        detail: { path: relPath },
      });
    }
    return;
  }

  const segCheck = assertNoSymlinkSegments(realRepoRoot, srcPath, `allowlisted file ${relPath}`);
  if (!segCheck.ok) {
    failures.push({ code: segCheck.code, message: segCheck.message, detail: { path: relPath } });
    return;
  }

  if (!ls.isFile()) {
    failures.push({
      code: "invalid_required_input",
      message: `Allowlisted file is not a regular file: ${relPath}`,
      detail: { path: relPath },
    });
    return;
  }

  const dstPath = join(stagedWorkspace, relPath);
  mkdirSync(dirname(dstPath), { recursive: true });
  copyFileSync(srcPath, dstPath);
  copiedFiles.push(relPath);
}

function stageAllowlistedDir(realRepoRoot, stagedWorkspace, relDir, failures, copiedFiles, copiedDirs) {
  const srcDir = join(realRepoRoot, relDir);
  const ls = lstatSafe(srcDir);
  if (!ls) {
    failures.push({
      code: "missing_required_input",
      message: `Missing required allowlisted directory: ${relDir}`,
      detail: { path: relDir },
    });
    return;
  }

  const segCheck = assertNoSymlinkSegments(realRepoRoot, srcDir, `allowlisted dir ${relDir}`);
  if (!segCheck.ok) {
    failures.push({ code: segCheck.code, message: segCheck.message, detail: { path: relDir } });
    return;
  }

  if (!ls.isDirectory()) {
    failures.push({
      code: "invalid_required_input",
      message: `Allowlisted directory is not a real directory: ${relDir}`,
      detail: { path: relDir },
    });
    return;
  }

  copiedDirs.push(relDir);

  function walk(currRel) {
    const absSrc = join(realRepoRoot, currRel);
    const absDst = join(stagedWorkspace, currRel);
    mkdirSync(absDst, { recursive: true });

    const entries = readdirSync(absSrc, { withFileTypes: true }).sort((a, b) => a.name.localeCompare(b.name));
    for (const entry of entries) {
      const childRel = `${currRel}/${entry.name}`;
      if (entry.isSymbolicLink()) {
        failures.push({
          code: "symlink_in_source",
          message: `Symlink rejected inside allowlisted source tree: ${childRel}`,
          detail: { path: childRel },
        });
        continue;
      }
      if (entry.isDirectory()) {
        if (FORBIDDEN_SOURCE_DIR_NAMES.has(entry.name)) {
          failures.push({
            code: "unexpected_dir_in_source",
            message: `Forbidden build/dependency directory inside allowlisted source tree: ${childRel}`,
            detail: { path: childRel },
          });
          continue;
        }
        walk(childRel);
      } else if (entry.isFile()) {
        if (ENV_OR_SECRET_FILE_RE.test(entry.name)) {
          failures.push({
            code: "forbidden_env_or_secret",
            message: `Developer .env or key/cert file rejected inside allowlisted source tree: ${childRel}`,
            detail: { path: childRel },
          });
          continue;
        }
        copyFileSync(join(realRepoRoot, childRel), join(stagedWorkspace, childRel));
        copiedFiles.push(childRel);
      }
    }
  }

  walk(relDir);
}

function scanStagedSourceReferences(stagedWorkspace, stagedApp, realRepoRoot) {
  const stagedSrcNext = join(stagedApp, "src-next");
  const filesToScan = [];
  if (existsSync(stagedSrcNext)) {
    collectFilesRecursively(stagedSrcNext, filesToScan);
  }
  for (const extra of ["vite.next.config.ts", "tsconfig.next.json"]) {
    const p = join(stagedApp, extra);
    if (existsSync(p)) filesToScan.push(p);
  }

  const violations = [];
  const escapedRepoRootRe = realRepoRoot.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  const absSourceRepoRe = new RegExp(escapedRepoRootRe);

  for (const filePath of filesToScan) {
    const ext = extname(filePath).toLowerCase();
    if (!SCANNABLE_CODE_EXTS.has(ext) && !SCANNABLE_STYLE_EXTS.has(ext) && !SCANNABLE_HTML_EXTS.has(ext)) {
      continue;
    }
    const relFile = toPosix(relative(stagedWorkspace, filePath));
    const content = readFileSync(filePath, "utf8");

    // Catch hard-coded absolute references pointing back into the source worktree.
    const isJsx = ext === ".tsx" || ext === ".jsx";
    const jsLex = SCANNABLE_CODE_EXTS.has(ext) ? lexJs(content, isJsx) : null;
    const strippedForAbs = jsLex
      ? jsLex.stripped
      : stripCommentsPreserveStrings(content, SCANNABLE_STYLE_EXTS.has(ext) ? "css" : "html");
    const absMatch = absSourceRepoRe.exec(strippedForAbs);
    if (absMatch) {
      violations.push({
        kind: "source_repo_readback",
        file: relFile,
        line: lineNumberAt(strippedForAbs, absMatch.index),
        spec: realRepoRoot,
        target: realRepoRoot,
        existsInStaged: false,
      });
    }

    const viteFsAllow =
      relFile === "product/app/vite.next.config.ts" && jsLex
        ? analyzeViteServerFsAllow(jsLex.tokens, content, filePath, relFile, stagedWorkspace, stagedApp, realRepoRoot)
        : { allowedNodeModulesRanges: new Set(), allowViolations: [] };
    for (const v of viteFsAllow.allowViolations) {
      violations.push(v);
    }

    const refs = extractReferencesFromFile(content, filePath, strippedForAbs);
    for (const ref of refs) {
      const cleaned = stripQueryAndHash(ref.spec);
      if (!cleaned || NON_LOCAL_SCHEME_RE.test(cleaned)) continue;

      if (cleaned.startsWith("file://")) {
        violations.push({
          kind: "workspace_escape",
          file: relFile,
          line: ref.line,
          spec: ref.spec,
          target: cleaned,
          existsInStaged: false,
        });
        continue;
      }

      let baseResolved = null;
      if (cleaned.startsWith("@/")) {
        baseResolved = resolve(stagedSrcNext, cleaned.slice(2));
      } else if (cleaned.startsWith("./") || cleaned.startsWith("../")) {
        let decodedSpec = cleaned;
        if (ref.kind === "new_url") {
          try {
            decodedSpec = decodeURIComponent(cleaned);
          } catch {
            // Keep raw cleaned specifier if percent-decoding fails.
          }
        }
        baseResolved = resolve(dirname(filePath), decodedSpec);
      } else if (isAbsolute(cleaned)) {
        // Ignore HTML root-relative URLs like /assets/... only if checked later;
        // treat absolute OS paths referencing existing files outside stagedApp as escapes.
        if (cleaned.startsWith("/Users/") || cleaned.startsWith("/home/") || cleaned.startsWith("/opt/") || cleaned.startsWith("/tmp/") || cleaned.startsWith("/var/") || cleaned.startsWith("/private/")) {
          violations.push({
            kind: "workspace_escape",
            file: relFile,
            line: ref.line,
            spec: ref.spec,
            target: cleaned,
            existsInStaged: false,
          });
        }
        continue;
      } else {
        // Bare package specifier (handled by module resolution inside node_modules).
        continue;
      }

      const probePath = ref.kind === "import_meta_glob" ? globStaticPrefix(baseResolved) : baseResolved;

      if (!isInsideOrEqual(stagedWorkspace, probePath)) {
        violations.push({
          kind: "source_repo_readback",
          file: relFile,
          line: ref.line,
          spec: ref.spec,
          target: toPosix(relative(realRepoRoot, probePath)),
          existsInStaged: existsSync(probePath),
        });
      } else if (!isInsideOrEqual(stagedApp, probePath)) {
        violations.push({
          kind: "outside_app_root",
          file: relFile,
          line: ref.line,
          spec: ref.spec,
          target: toPosix(relative(stagedWorkspace, probePath)),
          existsInStaged: existsSync(probePath),
        });
      } else {
        const relInsideApp = toPosix(relative(stagedApp, probePath));
        const topSeg = relInsideApp.split("/")[0];
        const isViteOutDir =
          relFile === "product/app/vite.next.config.ts" &&
          ref.kind === "new_url" &&
          relInsideApp === "dist-next";
        const isAllowedServerFsDepsRoot =
          relFile === "product/app/vite.next.config.ts" &&
          ref.kind === "new_url" &&
          viteFsAllow.allowedNodeModulesRanges.has(`${ref.start}:${ref.end}`);
        const isAppRootWidening =
          relFile === "product/app/vite.next.config.ts" &&
          relInsideApp === "";
        if (
          isAppRootWidening ||
          (!isViteOutDir && !isAllowedServerFsDepsRoot && topSeg && (FORBIDDEN_SOURCE_DIR_NAMES.has(topSeg) || topSeg === "src"))
        ) {
          violations.push({
            kind: "legacy_dir_reference",
            file: relFile,
            line: ref.line,
            spec: ref.spec,
            target: relInsideApp ? `product/app/${relInsideApp}` : "product/app",
            existsInStaged: existsSync(probePath),
          });
        }
      }
    }
  }

  return violations;
}

function verifyDistNextOutput(stagedApp, realRepoRoot, runDir, buildStartMs, failures) {
  const distDir = join(stagedApp, "dist-next");
  const distLs = lstatSafe(distDir);
  const summary = {
    verified: false,
    fileCount: 0,
    totalBytes: 0,
    jsCount: 0,
    cssCount: 0,
    entryScripts: [],
    referencedAssets: [],
  };

  if (!distLs) {
    failures.push({ code: "missing_dist_next", message: "Fresh dist-next directory was not created by build:next" });
    return summary;
  }
  if (distLs.isSymbolicLink() || !distLs.isDirectory()) {
    failures.push({ code: "invalid_dist_next", message: "dist-next must be a real directory (not a symlink or file)" });
    return summary;
  }

  // Walk entire dist-next: reject symlinks and collect counts.
  const allFiles = [];
  function walk(dir) {
    const entries = readdirSync(dir, { withFileTypes: true }).sort((a, b) => a.name.localeCompare(b.name));
    for (const entry of entries) {
      const full = join(dir, entry.name);
      if (entry.isSymbolicLink()) {
        failures.push({
          code: "symlink_in_output",
          message: `Symlink rejected inside dist-next: ${toPosix(relative(distDir, full))}`,
        });
        continue;
      }
      if (entry.isDirectory()) {
        walk(full);
      } else if (entry.isFile()) {
        const st = statSync(full);
        allFiles.push({ path: full, rel: toPosix(relative(distDir, full)), size: st.size, mtimeMs: st.mtimeMs });
        summary.fileCount++;
        summary.totalBytes += st.size;
        if (entry.name.endsWith(".js") || entry.name.endsWith(".mjs")) summary.jsCount++;
        if (entry.name.endsWith(".css")) summary.cssCount++;
      }
    }
  }
  walk(distDir);

  const indexPath = join(distDir, "index.html");
  const indexLs = lstatSafe(indexPath);
  if (!indexLs || indexLs.isSymbolicLink() || !indexLs.isFile()) {
    failures.push({ code: "missing_entry_html", message: "dist-next/index.html is missing or not a regular file" });
    return summary;
  }
  if (indexLs.size === 0) {
    failures.push({ code: "empty_entry_html", message: "dist-next/index.html is empty" });
    return summary;
  }
  if (indexLs.mtimeMs < buildStartMs - FRESHNESS_SKEW_MS) {
    failures.push({
      code: "stale_output",
      message: `dist-next/index.html is stale (mtime ${new Date(indexLs.mtimeMs).toISOString()} < build start ${new Date(buildStartMs).toISOString()})`,
    });
    return summary;
  }

  const indexHtml = readFileSync(indexPath, "utf8");
  if (!/<title>\s*OpenLumind\s*<\/title>/i.test(indexHtml)) {
    failures.push({ code: "invalid_entry_title", message: "dist-next/index.html missing <title>OpenLumind</title>" });
  }
  if (LEGACY_HTML_RESIDUE_RE.test(indexHtml)) {
    failures.push({ code: "legacy_output_residue", message: "dist-next/index.html contains legacy patch/stylesheet residue" });
  }

  const assetsDir = join(distDir, "assets");
  const assetsLs = lstatSafe(assetsDir);
  if (!assetsLs || assetsLs.isSymbolicLink() || !assetsLs.isDirectory()) {
    failures.push({ code: "missing_assets_dir", message: "dist-next/assets directory is missing" });
  } else {
    const assetJsFiles = readdirSync(assetsDir).filter((name) => name.endsWith(".js") && !lstatSafe(join(assetsDir, name))?.isSymbolicLink());
    if (assetJsFiles.length === 0) {
      failures.push({ code: "missing_js_assets", message: "dist-next/assets contains no emitted .js files" });
    }
  }

  const checkedAssets = new Set();
  const verifyAssetRef = (rawRef, ownerRel, isEntryModule = false) => {
    const cleaned = stripQueryAndHash(rawRef.trim());
    if (!cleaned || NON_LOCAL_SCHEME_RE.test(cleaned)) return;

    if (cleaned.startsWith("file://") || isAbsolute(cleaned)) {
      // Allow root-relative only if it maps inside distDir; OS paths outside fail.
      const candidate = cleaned.startsWith("/") ? join(distDir, cleaned.slice(1)) : "";
      if (cleaned.startsWith("file://") || !candidate || !isStrictlyInside(distDir, candidate) || !existsSync(candidate)) {
        failures.push({
          code: "invalid_output_asset_ref",
          message: `Output file ${ownerRel} references external/missing path: ${rawRef}`,
        });
        return;
      }
    }

    const resolved = cleaned.startsWith("/")
      ? join(distDir, cleaned.slice(1))
      : resolve(dirname(join(distDir, ownerRel)), cleaned);

    if (!isStrictlyInside(distDir, resolved)) {
      failures.push({
        code: "output_asset_escape",
        message: `Output file ${ownerRel} references path escaping dist-next: ${rawRef}`,
      });
      return;
    }

    const st = lstatSafe(resolved);
    if (!st || st.isSymbolicLink() || !st.isFile()) {
      failures.push({
        code: "missing_output_asset",
        message: `Output file ${ownerRel} references missing asset: ${rawRef}`,
      });
      return;
    }
    if (st.size === 0) {
      failures.push({
        code: "empty_output_asset",
        message: `Output asset referenced by ${ownerRel} is empty: ${rawRef}`,
      });
      return;
    }
    if (st.mtimeMs < buildStartMs - FRESHNESS_SKEW_MS) {
      failures.push({
        code: "stale_output",
        message: `Output asset referenced by ${ownerRel} is stale: ${toPosix(relative(distDir, resolved))}`,
      });
      return;
    }

    const assetRel = toPosix(relative(distDir, resolved));
    if (isEntryModule) summary.entryScripts.push(assetRel);
    if (!checkedAssets.has(assetRel)) {
      checkedAssets.add(assetRel);
      summary.referencedAssets.push(assetRel);
      if (extname(assetRel).toLowerCase() === ".css") {
        const cssText = stripCommentsPreserveStrings(readFileSync(resolved, "utf8"), "css");
        const cssUrlRe = /\burl\(\s*(?:"([^"]+)"|'([^']+)'|([^)\s"']+))\s*\)/gi;
        let cm;
        while ((cm = cssUrlRe.exec(cssText)) !== null) {
          verifyAssetRef(cm[1] ?? cm[2] ?? cm[3] ?? "", assetRel, false);
        }
      }
    }
  };

  const cleanHtml = stripCommentsPreserveStrings(indexHtml, "html");
  const scriptRe = /<script\b([^>]*)>/gi;
  let sm;
  while ((sm = scriptRe.exec(cleanHtml)) !== null) {
    const attrs = sm[1];
    const srcMatch = /\bsrc\s*=\s*(?:"([^"]+)"|'([^']+)'|([^\s>]+))/i.exec(attrs);
    if (!srcMatch) continue;
    const isModule = /(?:^|\s)type\s*=\s*(?:"module"|'module'|module)(?=[\s/>]|$)/i.test(attrs);
    verifyAssetRef(srcMatch[1] ?? srcMatch[2] ?? srcMatch[3] ?? "", "index.html", isModule);
  }
  const linkRe = /<link\b([^>]*)>/gi;
  let lm;
  while ((lm = linkRe.exec(cleanHtml)) !== null) {
    const attrs = lm[1];
    const relMatch = /\brel\s*=\s*(?:"([^"]+)"|'([^']+)'|([^\s>]+))/i.exec(attrs);
    const relVal = (relMatch?.[1] ?? relMatch?.[2] ?? relMatch?.[3] ?? "").toLowerCase();
    if (!relVal.includes("stylesheet") && !relVal.includes("preload") && !relVal.includes("icon")) continue;
    const hrefMatch = /\bhref\s*=\s*(?:"([^"]+)"|'([^']+)'|([^\s>]+))/i.exec(attrs);
    if (!hrefMatch) continue;
    verifyAssetRef(hrefMatch[1] ?? hrefMatch[2] ?? hrefMatch[3] ?? "", "index.html", false);
  }

  if (summary.entryScripts.length === 0) {
    failures.push({
      code: "missing_entry_script",
      message: "dist-next/index.html has no valid fresh <script type=\"module\" src=\"...\"> entry script",
    });
  }

  // Ensure emitted text files do not leak absolute source/staging paths or legacy release refs.
  for (const file of allFiles) {
    if (!OUTPUT_TEXT_EXTS.has(extname(file.rel).toLowerCase())) continue;
    const text = readFileSync(file.path, "utf8");
    if (text.includes(realRepoRoot)) {
      failures.push({
        code: "output_leaks_source_path",
        message: `Emitted file leaks source worktree path: ${file.rel}`,
      });
    } else if (text.includes(runDir)) {
      failures.push({
        code: "output_leaks_staging_path",
        message: `Emitted file leaks staging path: ${file.rel}`,
      });
    }
    if (/release\/frontend\//.test(text)) {
      failures.push({
        code: "output_references_legacy_release",
        message: `Emitted file references legacy release frontend path: ${file.rel}`,
      });
    }
  }

  const outputFailureCodes = new Set([
    "missing_dist_next",
    "invalid_dist_next",
    "symlink_in_output",
    "missing_entry_html",
    "empty_entry_html",
    "stale_output",
    "invalid_entry_title",
    "legacy_output_residue",
    "missing_assets_dir",
    "missing_js_assets",
    "invalid_output_asset_ref",
    "output_asset_escape",
    "missing_output_asset",
    "empty_output_asset",
    "missing_entry_script",
    "output_leaks_source_path",
    "output_leaks_staging_path",
    "output_references_legacy_release",
  ]);
  summary.verified = !failures.some((f) => outputFailureCodes.has(f.code));
  return summary;
}

function writeReport(runDir, report) {
  if (!runDir || !existsSync(runDir)) return;
  try {
    writeFileSync(join(runDir, "report.json"), `${JSON.stringify(report, null, 2)}\n`, "utf8");
  } catch {
    // Best-effort diagnostic report.
  }
}

function runCleanBuild(opts) {
  const report = {
    ok: false,
    stage: "validate_args",
    repoRoot: resolve(opts.repoRoot),
    workRoot: null,
    runDir: null,
    stagedApp: null,
    depsDir: null,
    copiedFiles: [],
    copiedDirs: [],
    stagedDepEntries: 0,
    depsSymlinksChecked: 0,
    sourceReferenceViolations: [],
    build: {
      attempted: false,
      exitCode: null,
      signal: null,
      durationMs: 0,
      stdoutLog: null,
      stderrLog: null,
      error: null,
      ineffectiveDynamicImport: false,
    },
    output: null,
    sourceArtifactsUntouched: { distNext: null, dist: null, depsDir: null },
    failures: [],
  };

  const fail = (stage, code, message, detail) => {
    report.stage = stage;
    report.failures.push(detail === undefined ? { code, message } : { code, message, detail });
  };

  // 1. Validate source repo root is a real git worktree.
  if (!existsSync(report.repoRoot) || !statSync(report.repoRoot).isDirectory()) {
    fail("validate_args", "missing_repo_root", `Source repo root does not exist or is not a directory: ${report.repoRoot}`);
    return report;
  }
  const realRepoRoot = realpathSync(report.repoRoot);
  report.repoRoot = realRepoRoot;

  const gitTop = spawnSync("git", ["-C", realRepoRoot, "rev-parse", "--show-toplevel"], {
    encoding: "utf8",
  });
  if (gitTop.status !== 0) {
    fail("validate_work_root", "repo_not_git_worktree", `Source root is not a git worktree: ${realRepoRoot}`);
    return report;
  }
  const realGitTop = realpathSync(gitTop.stdout.trim());
  if (realGitTop !== realRepoRoot) {
    fail(
      "validate_work_root",
      "repo_root_mismatch",
      `--repo-root must be the git worktree top-level directory (${realGitTop}), got ${realRepoRoot}`,
    );
    return report;
  }

  // 2. Validate work root is strictly inside current worktree, symlink-free, and git-ignored.
  report.stage = "validate_work_root";
  const absWorkRoot = opts.workRoot
    ? resolve(opts.workRoot)
    : join(realRepoRoot, "product/app/target/next-clean-build");
  report.workRoot = absWorkRoot;

  if (!isStrictlyInside(realRepoRoot, absWorkRoot)) {
    fail(
      "validate_work_root",
      "work_root_outside_repo",
      `Work root must be strictly inside the current worktree (${realRepoRoot}): ${absWorkRoot}`,
    );
    return report;
  }

  const workSegCheck = assertNoSymlinkSegments(realRepoRoot, absWorkRoot, "work root");
  if (!workSegCheck.ok) {
    fail("validate_work_root", workSegCheck.code, workSegCheck.message);
    return report;
  }

  const relWorkRoot = toPosix(relative(realRepoRoot, absWorkRoot));
  const ignoreCheck = spawnSync("git", ["-C", realRepoRoot, "check-ignore", "-q", "--", `${relWorkRoot}/.probe`], {
    encoding: "utf8",
  });
  if (ignoreCheck.status !== 0) {
    fail(
      "validate_work_root",
      "work_root_not_ignored",
      `Work root must be inside a git-ignored directory in this worktree: ${relWorkRoot}`,
    );
    return report;
  }

  // Create brand-new unique run directory without deleting or overwriting anything.
  mkdirSync(absWorkRoot, { recursive: true });
  const realWorkRoot = realpathSync(absWorkRoot);
  if (!isStrictlyInside(realRepoRoot, realWorkRoot)) {
    fail("validate_work_root", "work_root_symlink_escape", `Work root realpath escaped worktree: ${realWorkRoot}`);
    return report;
  }

  const runName = `run-${makeTimestamp()}-${process.pid}-${randomBytes(4).toString("hex")}`;
  const runDir = join(realWorkRoot, runName);
  mkdirSync(runDir, { recursive: false });
  report.runDir = runDir;

  const stagedWorkspace = join(runDir, "workspace");
  const stagedApp = join(stagedWorkspace, "product/app");
  const isolatedHome = join(runDir, "home");
  const isolatedTmp = join(runDir, "tmp");
  const isolatedXdgCache = join(runDir, "xdg-cache");
  const isolatedXdgConfig = join(runDir, "xdg-config");
  const isolatedXdgData = join(runDir, "xdg-data");
  const isolatedNpmCache = join(runDir, "npm-cache");
  for (const dir of [
    stagedApp,
    isolatedHome,
    isolatedTmp,
    isolatedXdgCache,
    isolatedXdgConfig,
    isolatedXdgData,
    isolatedNpmCache,
  ]) {
    mkdirSync(dir, { recursive: true });
  }
  report.stagedApp = stagedApp;

  // Snapshot original dist / dist-next to assert they remain untouched.
  const srcDistNextPath = join(realRepoRoot, "product/app/dist-next");
  const srcDistPath = join(realRepoRoot, "product/app/dist");
  const beforeDistNext = snapshotPathState(srcDistNextPath);
  const beforeDist = snapshotPathState(srcDistPath);

  // 3. Stage positive allowlist of Next inputs only.
  report.stage = "stage_sources";
  for (const relPath of ALLOWLIST_REQUIRED_FILES) {
    stageAllowlistedFile(realRepoRoot, stagedWorkspace, relPath, true, report.failures, report.copiedFiles);
  }
  for (const relPath of ALLOWLIST_OPTIONAL_FILES) {
    stageAllowlistedFile(realRepoRoot, stagedWorkspace, relPath, false, report.failures, report.copiedFiles);
  }
  for (const relDir of ALLOWLIST_REQUIRED_DIRS) {
    stageAllowlistedDir(realRepoRoot, stagedWorkspace, relDir, report.failures, report.copiedFiles, report.copiedDirs);
  }

  if (report.failures.length > 0) {
    writeReport(runDir, report);
    return report;
  }

  // Validate package.json contains build:next script.
  const stagedPkgPath = join(stagedApp, "package.json");
  let buildNextCmd = "";
  try {
    const pkg = JSON.parse(readFileSync(stagedPkgPath, "utf8"));
    buildNextCmd = typeof pkg?.scripts?.["build:next"] === "string" ? pkg.scripts["build:next"].trim() : "";
  } catch (err) {
    fail("stage_sources", "invalid_package_json", `Failed to parse staged package.json: ${err.message}`);
    writeReport(runDir, report);
    return report;
  }
  if (!buildNextCmd) {
    fail("stage_sources", "missing_build_script", "Staged package.json is missing scripts[\"build:next\"]");
    writeReport(runDir, report);
    return report;
  }

  // 4. Validate and link existing offline third-party dependencies (no install, no network, no caches).
  report.stage = "validate_deps";
  const requestedDepsDir = opts.depsDir
    ? resolve(opts.depsDir)
    : join(realRepoRoot, "product/app/node_modules");
  report.depsDir = requestedDepsDir;

  if (!existsSync(requestedDepsDir) || !statSync(requestedDepsDir).isDirectory()) {
    fail(
      "validate_deps",
      "missing_deps_dir",
      `Offline dependency directory not found: ${requestedDepsDir} (pass --deps-dir to reuse existing offline node_modules; network install is disabled)`,
    );
    writeReport(runDir, report);
    return report;
  }
  const realDepsDir = realpathSync(requestedDepsDir);
  report.depsDir = realDepsDir;
  const beforeDeps = snapshotPathState(realDepsDir);

  const depsCheck = checkDepsDirectory(realDepsDir, realRepoRoot, report.failures);
  report.depsSymlinksChecked = depsCheck.checkedSymlinks;
  if (report.failures.length > 0) {
    writeReport(runDir, report);
    return report;
  }

  const stagedNodeModules = join(stagedApp, "node_modules");
  mkdirSync(stagedNodeModules, { recursive: false });
  const depEntries = readdirSync(realDepsDir).sort();
  for (const name of depEntries) {
    if (DEPS_SKIP_TOP_LEVEL.has(name)) continue;
    symlinkSync(join(realDepsDir, name), join(stagedNodeModules, name));
    report.stagedDepEntries++;
  }
  if (report.stagedDepEntries === 0) {
    fail("validate_deps", "empty_deps_dir", `Offline dependency directory has no reusable entries: ${realDepsDir}`);
    writeReport(runDir, report);
    return report;
  }

  // 5. Scan staged sources for workspace escapes (source-dir readback) and cross-dir refs outside product/app.
  report.stage = "scan_references";
  report.sourceReferenceViolations = scanStagedSourceReferences(stagedWorkspace, stagedApp, realRepoRoot);
  const criticalEscapes = report.sourceReferenceViolations.filter(
    (v) => v.kind === "source_repo_readback" || v.kind === "workspace_escape",
  );
  if (criticalEscapes.length > 0) {
    for (const v of criticalEscapes) {
      fail(
        "scan_references",
        v.kind,
        `Refusing to build: ${v.file}:${v.line} escapes isolated workspace (${v.spec})`,
        v,
      );
    }
    writeReport(runDir, report);
    return report;
  }

  // Pre-build guard: staged dist-next must not exist before running build:next.
  const stagedDistNext = join(stagedApp, "dist-next");
  if (existsSync(stagedDistNext)) {
    fail("build", "unexpected_preexisting_output", "Staged dist-next unexpectedly exists before build");
    writeReport(runDir, report);
    return report;
  }

  // 6. Execute actual `npm run build:next` with isolated HOME/TMPDIR and minimal env.
  report.stage = "build";
  const nodeBinDir = dirname(process.execPath);
  const minimalPath = [
    join(stagedApp, "node_modules", ".bin"),
    nodeBinDir,
    "/usr/bin",
    "/bin",
    "/usr/sbin",
    "/sbin",
  ].join(delimiter);

  const sanitizedEnv = {
    PATH: minimalPath,
    HOME: isolatedHome,
    TMPDIR: isolatedTmp,
    TEMP: isolatedTmp,
    TMP: isolatedTmp,
    XDG_CACHE_HOME: isolatedXdgCache,
    XDG_CONFIG_HOME: isolatedXdgConfig,
    XDG_DATA_HOME: isolatedXdgData,
    LANG: process.env.LANG || "en_US.UTF-8",
    LC_ALL: process.env.LC_ALL || "en_US.UTF-8",
    NO_COLOR: "1",
    OPENLUMIND_FRONTEND_TRACK: "next",
    npm_config_cache: isolatedNpmCache,
    npm_config_offline: "true",
    npm_config_audit: "false",
    npm_config_fund: "false",
    npm_config_update_notifier: "false",
    npm_config_prefer_offline: "true",
    npm_config_ignore_scripts: "true",
  };

  const npmBin = existsSync(join(nodeBinDir, "npm")) ? join(nodeBinDir, "npm") : "npm";
  const stdoutLog = join(runDir, "build.stdout.log");
  const stderrLog = join(runDir, "build.stderr.log");
  const buildStartMs = Date.now();
  const buildRes = spawnSync(npmBin, ["run", "build:next"], {
    cwd: stagedApp,
    env: sanitizedEnv,
    encoding: "utf8",
    maxBuffer: 64 * 1024 * 1024,
    timeout: opts.timeoutMs,
  });
  const buildDurationMs = Date.now() - buildStartMs;

  writeFileSync(stdoutLog, buildRes.stdout ?? "", "utf8");
  writeFileSync(stderrLog, buildRes.stderr ?? "", "utf8");

  report.build = {
    attempted: true,
    exitCode: buildRes.status,
    signal: buildRes.signal,
    durationMs: buildDurationMs,
    stdoutLog,
    stderrLog,
    error: buildRes.error ? buildRes.error.message : null,
    ineffectiveDynamicImport: `${buildRes.stdout ?? ""}\n${buildRes.stderr ?? ""}`.includes("INEFFECTIVE_DYNAMIC_IMPORT"),
  };

  // Record cross-directory / legacy-dir references even if Vite ran (catches silent import.meta.glob misses).
  const refViolations = report.sourceReferenceViolations.filter(
    (v) => v.kind === "outside_app_root" || v.kind === "legacy_dir_reference",
  );
  for (const v of refViolations) {
    fail(
      "scan_references",
      v.kind === "legacy_dir_reference" ? "legacy_dir_reference" : "outside_app_root_reference",
      v.kind === "legacy_dir_reference"
        ? `Legacy directory reference inside product/app: ${v.file}:${v.line} -> ${v.spec} (resolved: ${v.target})`
        : `Cross-directory reference outside product/app: ${v.file}:${v.line} -> ${v.spec} (resolved: ${v.target}, exists in staging: ${v.existsInStaged})`,
      v,
    );
  }

  if (buildRes.error) {
    fail("build", "build_spawn_error", `Failed to execute build:next: ${buildRes.error.message}`);
  } else if (buildRes.status !== 0) {
    const firstErrorLine = extractFirstActionableError(`${buildRes.stderr ?? ""}\n${buildRes.stdout ?? ""}`);
    fail(
      "build",
      "build_failed",
      `build:next exited with status ${buildRes.status}${buildRes.signal ? ` (signal ${buildRes.signal})` : ""}${firstErrorLine ? `: ${firstErrorLine}` : ""}`,
    );
  }
  if (report.build.ineffectiveDynamicImport) {
    fail(
      "build",
      "ineffective_dynamic_import",
      "build:next emitted INEFFECTIVE_DYNAMIC_IMPORT warning",
    );
  }

  // 7. Verify fresh dist-next output (only if build exited 0) and confirm source artifacts untouched.
  report.stage = "verify_output";
  if (buildRes.status === 0 && !buildRes.error) {
    report.output = verifyDistNextOutput(stagedApp, realRepoRoot, runDir, buildStartMs, report.failures);
  }

  const afterDistNext = snapshotPathState(srcDistNextPath);
  const afterDist = snapshotPathState(srcDistPath);
  const afterDeps = snapshotPathState(realDepsDir);
  report.sourceArtifactsUntouched = {
    distNext: sameSnapshot(beforeDistNext, afterDistNext),
    dist: sameSnapshot(beforeDist, afterDist),
    depsDir: sameSnapshot(beforeDeps, afterDeps),
  };

  if (!report.sourceArtifactsUntouched.distNext) {
    fail("verify_output", "source_dist_next_modified", "Source worktree product/app/dist-next was modified during clean build");
  }
  if (!report.sourceArtifactsUntouched.dist) {
    fail("verify_output", "source_dist_modified", "Source worktree product/app/dist was modified during clean build");
  }
  if (!report.sourceArtifactsUntouched.depsDir) {
    fail("verify_output", "source_deps_modified", "Offline deps directory top-level state was modified during clean build");
  }

  if (report.failures.length === 0) {
    report.ok = true;
    report.stage = "done";
  }
  writeReport(runDir, report);
  return report;
}

function extractFirstActionableError(output) {
  const lines = output
    .replace(/\u001b\[[0-9;]*[A-Za-z]/g, "")
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter(Boolean);
  const concrete = lines.find((l) =>
    /^\[UNRESOLVED_IMPORT\]/i.test(l) ||
    /^(?:Could not resolve|Cannot find module|ENOENT|Failed to resolve|TypeError:|ReferenceError:|SyntaxError:)/i.test(l) ||
    /Cannot find module|ENOENT|Failed to resolve/i.test(l),
  );
  if (concrete) return concrete;
  const fallback = lines.find((l) =>
    /^(?:error\b|Build failed)/i.test(l) &&
    !/^(?:error during build:|Build failed with \d+ errors?:?)$/i.test(l),
  );
  return fallback ?? lines.find((l) => !l.startsWith(">")) ?? null;
}

function printHumanReport(report) {
  const statusLabel = report.ok ? "PASS" : "FAIL";
  const lines = [
    `[verify-next-clean-build] ${statusLabel} (stage: ${report.stage})`,
    `  repo-root: ${report.repoRoot}`,
  ];
  if (report.runDir) lines.push(`  run-dir:   ${report.runDir}`);
  if (report.depsDir) lines.push(`  deps-dir:  ${report.depsDir} (entries: ${report.stagedDepEntries}, symlinks checked: ${report.depsSymlinksChecked})`);
  if (report.copiedFiles.length > 0) {
    lines.push(`  staged:    ${report.copiedFiles.length} allowlisted files (${report.copiedDirs.join(", ")})`);
  }
  if (report.build.attempted) {
    lines.push(
      `  build:     exit=${report.build.exitCode ?? "null"}${report.build.signal ? ` signal=${report.build.signal}` : ""} duration=${report.build.durationMs}ms`,
    );
  }
  if (report.output) {
    lines.push(
      `  output:    verified=${report.output.verified} files=${report.output.fileCount} js=${report.output.jsCount} css=${report.output.cssCount} bytes=${report.output.totalBytes} entries=[${report.output.entryScripts.join(", ")}]`,
    );
  }
  if (report.failures.length > 0) {
    lines.push("  failures:");
    for (const f of report.failures) {
      lines.push(`    - [${f.code}] ${f.message}`);
    }
  }
  if (report.runDir) {
    lines.push(`  report:    ${join(report.runDir, "report.json")}`);
  }
  if (report.ok) {
    process.stdout.write(`${lines.join("\n")}\n`);
  } else {
    process.stderr.write(`${lines.join("\n")}\n`);
  }
}

const isDirectExecution =
  process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url);

if (isDirectExecution) {
  let opts;
  try {
    opts = parseArgs(process.argv.slice(2));
  } catch (err) {
    console.error(`[verify-next-clean-build] ERROR: ${err.message}`);
    process.exit(2);
  }

  if (opts.help) {
    printHelp();
    process.exit(0);
  }

  const report = runCleanBuild(opts);
  if (opts.json) {
    process.stdout.write(`${JSON.stringify(report, null, 2)}\n`);
  } else {
    printHumanReport(report);
  }
  process.exit(report.ok ? 0 : 1);
}

export { runCleanBuild, ALLOWLIST_REQUIRED_FILES, ALLOWLIST_OPTIONAL_FILES, ALLOWLIST_REQUIRED_DIRS };

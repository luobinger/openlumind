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
import { fileURLToPath } from "node:url";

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

function stripCommentsPreserveStrings(source, mode) {
  if (mode === "html") {
    return source.replace(/<!--[\s\S]*?-->/g, (m) => m.replace(/[^\n]/g, " "));
  }
  let out = "";
  let i = 0;
  const len = source.length;
  while (i < len) {
    const ch = source[i];
    const next = source[i + 1];

    if (ch === "'" || ch === '"' || (mode === "js" && ch === "`")) {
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

    if (mode === "js" && ch === "/" && next === "/") {
      out += "  ";
      i += 2;
      while (i < len && source[i] !== "\n") {
        out += " ";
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

function extractReferencesFromFile(content, filePath) {
  const ext = extname(filePath).toLowerCase();
  const refs = [];

  const pushRef = (kind, rawSpec, index, text) => {
    const spec = rawSpec.trim();
    if (!spec) return;
    refs.push({ kind, spec, line: lineNumberAt(text, index) });
  };

  if (SCANNABLE_CODE_EXTS.has(ext)) {
    const clean = stripCommentsPreserveStrings(content, "js");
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
        pushRef(kind, m[1], m.index, clean);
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
        pushRef("import_meta_glob", sm[1], gm.index + sm.index, clean);
      }
    }
  } else if (SCANNABLE_STYLE_EXTS.has(ext)) {
    const clean = stripCommentsPreserveStrings(content, "css");
    const urlRe = /\burl\(\s*(?:"([^"]+)"|'([^']+)'|([^)\s"']+))\s*\)/gi;
    let m;
    while ((m = urlRe.exec(clean)) !== null) {
      pushRef("css_url", m[1] ?? m[2] ?? m[3] ?? "", m.index, clean);
    }
    const importRe = /@import\s+(?:"([^"]+)"|'([^']+)')/gi;
    while ((m = importRe.exec(clean)) !== null) {
      pushRef("css_import", m[1] ?? m[2] ?? "", m.index, clean);
    }
  } else if (SCANNABLE_HTML_EXTS.has(ext)) {
    const clean = stripCommentsPreserveStrings(content, "html");
    const attrRe = /<(?:script|link|img|source)\b[^>]*?\b(?:src|href)\s*=\s*(?:"([^"]+)"|'([^']+)'|([^\s>]+))/gi;
    let m;
    while ((m = attrRe.exec(clean)) !== null) {
      pushRef("html_attr", m[1] ?? m[2] ?? m[3] ?? "", m.index, clean);
    }
    const urlRe = /\burl\(\s*(?:"([^"]+)"|'([^']+)'|([^)\s"']+))\s*\)/gi;
    while ((m = urlRe.exec(clean)) !== null) {
      pushRef("html_css_url", m[1] ?? m[2] ?? m[3] ?? "", m.index, clean);
    }
  }

  return refs;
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
    const strippedForAbs = ext === ".html"
      ? stripCommentsPreserveStrings(content, "html")
      : stripCommentsPreserveStrings(content, SCANNABLE_STYLE_EXTS.has(ext) ? "css" : "js");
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

    const refs = extractReferencesFromFile(content, filePath);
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
        baseResolved = resolve(dirname(filePath), cleaned);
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
        if (!isViteOutDir && topSeg && (FORBIDDEN_SOURCE_DIR_NAMES.has(topSeg) || topSeg === "src")) {
          violations.push({
            kind: "legacy_dir_reference",
            file: relFile,
            line: ref.line,
            spec: ref.spec,
            target: `product/app/${relInsideApp}`,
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

#!/usr/bin/env node
/**
 * Offline independence verifier for the Next track.
 *
 * The verifier reads every category of residue from an external, non-shipped
 * rule file. It never embeds product-specific prohibited words in source code:
 * that keeps the scanner itself from becoming a copy of the residue it is
 * meant to block, and lets an audit environment update rules without changing
 * release code.
 *
 * Security and reporting invariants:
 * - Default output contains category counts and redacted locations only. The
 *   raw matching text, rule values and secret file contents are never printed.
 * - Token matching is word/camelCase/separator aware instead of raw substring
 *   matching, so short legacy names do not fire inside ordinary English words.
 * - Frozen legacy trees, pure history documents and third-party attribution
 *   files are counted separately from actionable residue. Production
 *   dependencies are never exempted by directory name alone.
 * - Symlinks are inspected without following them; broken or cyclic links
 *   cannot crash the run. Binary strings, UTF-16LE strings, ZIP, gzip and tar
 *   payloads are covered within explicit memory bounds.
 * - Missing required release coverage, unreadable inputs, blocking findings
 *   and partial archive/read coverage all produce a non-zero exit.
 *
 * Usage:
 *   node scripts/verify-next-independence.mjs --rules <rules.json>
 *     [--root <repo-root>] [--json]
 *
 * External rules schema (version 1):
 *   {
 *     "version": 1,
 *     "patterns": [
 *       { "id": "opaque-id", "category": "brand", "match": "token|domain|email|path", "values": ["..."] }
 *     ],
 *     "legacyDirectories": ["repo/relative/dir-or-file"],
 *     "legacyDirectoryFragments": ["relative/fragment"],
 *     "requiredCoverage": [{ "path": "repo/relative/output", "kind": "build-output" }]
 *   }
 *
 * Exit codes: 0 = clean and fully covered, 1 = blocking findings or missing
 * coverage, 2 = invalid usage or rules.
 */

import {
  closeSync,
  existsSync,
  lstatSync,
  openSync,
  readFileSync,
  readdirSync,
  readSync,
  readlinkSync,
  realpathSync,
  statSync,
} from "node:fs";
import { createHash, timingSafeEqual } from "node:crypto";
import { spawnSync } from "node:child_process";
import { basename, dirname, extname, isAbsolute, join, posix, relative, resolve, sep } from "node:path";
import { fileURLToPath } from "node:url";
import { brotliDecompressSync, gunzipSync, inflateRawSync, inflateSync } from "node:zlib";

export const RFC7932_BROTLI_DICT_BYTES = 122784;
export const RFC7932_BROTLI_DICT_SHA256 = "20e42eb1b511c21806d4d227d07e5dd06877d8ce7b3a817f378f313653f35c70";
const RFC7932_BROTLI_DICT_PREFIX = Buffer.from("74696d65646f776e6c6966656c656674", "hex");
const VALID_TRUSTED_RUNTIME_KINDS = new Set(["third-party-runtime", "guard-denylist"]);
const MAX_CODEGEN_BROTLI_ASSET_BYTES = 32 * 1024 * 1024;
const MAX_CODEGEN_BROTLI_TOTAL_BYTES = 128 * 1024 * 1024;
const MIN_CODEGEN_BROTLI_MATCH_BYTES = 64;

const SCRIPT_DIR = dirname(fileURLToPath(import.meta.url));
const DEFAULT_REPO_ROOT = resolve(SCRIPT_DIR, "../../..");

export const DEFAULT_REQUIRED_COVERAGE = Object.freeze([
  Object.freeze({ path: "product/app/dist-next", kind: "next-build-output" }),
  Object.freeze({ path: "product/app/src-tauri/binaries", kind: "sidecar-binaries" }),
  Object.freeze({ path: "product/app/src-tauri/target", kind: "rust-build-output" }),
  Object.freeze({ path: "product/app/target/release", kind: "next-bundle-output" }),
  Object.freeze({ path: "product/openlumind_browser/extension-next", kind: "browser-extension-output" }),
  Object.freeze({ path: "product/app/node_modules", kind: "production-dependencies" }),
]);

export const SOURCE_REQUIRED_COVERAGE = Object.freeze([
  Object.freeze({ path: "product/app/src-next", kind: "next-source" }),
  Object.freeze({ path: "product/app/src-next/public", kind: "shipped-resources" }),
  Object.freeze({ path: "product/app/vite.next.config.ts", kind: "config-file" }),
  Object.freeze({ path: "product/app/tsconfig.next.json", kind: "config-file" }),
  Object.freeze({ path: "product/app/package.json", kind: "config-file" }),
  Object.freeze({ path: "product/app/src-tauri/tauri.conf.json", kind: "config-file" }),
  Object.freeze({ path: "product/app/src-tauri/tauri.next.conf.json", kind: "config-file" }),
  Object.freeze({ path: "product/app/src-tauri/icons", kind: "shipped-resources" }),
  Object.freeze({ path: "product/local_brain_gateway/bundled_skills", kind: "shipped-resources" }),
  Object.freeze({ path: "product/openlumind_browser/extension", kind: "browser-extension-source" }),
  Object.freeze({ path: "product/app/dist-next", kind: "next-build-output" }),
  Object.freeze({ path: "product/app/node_modules", kind: "production-dependencies" }),
]);

export const BUNDLE_REQUIRED_COVERAGE = Object.freeze([
  Object.freeze({ path: "product/app/src-tauri/binaries", kind: "sidecar-binaries" }),
  Object.freeze({ path: "product/openlumind_browser/extension-next", kind: "browser-extension-output" }),
]);

const VALID_PHASES = new Set(["source", "bundle", "repo"]);
const VALID_BUILD_MODES = new Set(["release", "debug"]);
const DEFAULT_TARGET_TRIPLE = "aarch64-apple-darwin";
const NEXT_SIDECAR_NAMES = Object.freeze([
  "automation-server",
  "openlumind-brain",
  "openlumind-browser-host",
]);
const NEXT_BUNDLE_EXECUTABLES = Object.freeze([
  "lumind-ide",
  ...NEXT_SIDECAR_NAMES,
]);
const NEXT_BUNDLE_IDENTIFIER = "ai.openlumind.next";
const NEXT_EXTENSION_HOST = "ai.openlumind.next.browser";
const RELEASE_EXTENSION_HOST = "ai.openlumind.browser";
const SHA256_HEX_RE = /^[0-9a-f]{64}$/i;

const VALID_MATCH_MODES = new Set(["token", "domain", "email", "path"]);
const MAX_FILE_BYTES = 32 * 1024 * 1024;
const MAX_HEAD_BYTES = 16 * 1024 * 1024;
const MAX_TAIL_BYTES = 4 * 1024 * 1024;
const MAX_ARCHIVE_MEMBERS = 2000;
const MAX_ARCHIVE_MEMBER_BYTES = 8 * 1024 * 1024;
const MAX_ARCHIVE_TOTAL_BYTES = 32 * 1024 * 1024;
const MAX_ARCHIVE_DEPTH = 2;
const MAX_STRING_BYTES = 4 * 1024 * 1024;
const MAX_FINDINGS_IN_TEXT = 50;
const MAX_STORED_FINDINGS = 50000;
const MAX_FULLTEXT_VARIANT_BYTES = 2 * 1024 * 1024;
const MAX_JSON_CONFIG_BYTES = 1024 * 1024;
const MIN_BINARY_STRING_LENGTH = 3;
const STREAM_CHUNK_BYTES = 4 * 1024 * 1024;
const STREAM_OVERLAP_BYTES = 4 * 1024;
const MAX_STREAM_CHUNKS = 256;
const MAX_STREAM_STRING_BYTES = 16 * 1024 * 1024;
const MAX_MACHO_HEADER_BYTES = 4 * 1024 * 1024;
const MAX_MACHO_LOAD_COMMANDS = 4096;
const MAX_FAT_ARCHES = 16;
const PYINSTALLER_MAGIC = Buffer.from([0x4d, 0x45, 0x49, 0x0c, 0x0b, 0x0a, 0x0b, 0x0e]);
const PYINSTALLER_COOKIE_BYTES = 88;
const MAX_PYINSTALLER_COOKIE_SEARCH_BYTES = 4 * 1024 * 1024;
const MAX_PYINSTALLER_TOC_BYTES = 4 * 1024 * 1024;
const MAX_PYINSTALLER_MEMBERS = 4096;
const MAX_PYINSTALLER_MEMBER_BYTES = 32 * 1024 * 1024;
const MAX_PYINSTALLER_TOTAL_BYTES = 128 * 1024 * 1024;
const MAX_PYZ_TOC_BYTES = 4 * 1024 * 1024;
const MAX_MARSHAL_DEPTH = 16;
const MAX_MARSHAL_OBJECTS = 20000;
const MH_EXECUTE = 2;
const MH_MAGIC_32 = 0xfeedface;
const MH_CIGAM_32 = 0xcefaedfe;
const MH_CIGAM_64 = 0xcffaedfe;
const FAT_MAGIC = 0xcafebabe;
const FAT_MAGIC_64 = 0xcafebabf;

const SKIP_DIR_NAMES = new Set([
  ".git",
  "__pycache__",
  ".pytest_cache",
  ".mypy_cache",
  ".venv",
  ".cache",
  ".vite",
  ".vite-temp",
]);

const SKIP_REL_PREFIXES = [
  "product/app/target/test-independence-verifier",
  "product/app/target/test-clean-build-verifier",
  "product/app/target/next-clean-build",
  "product/app/target/independence-audit",
];

// Next track npm scripts treated as build/verify entry roots in phase=source|bundle.
// Non-Next scripts are recorded separately unless invoked by one of these scripts.
const NEXT_NPM_SCRIPTS = new Set([
  "dev:next",
  "build:next",
  "preview:next",
  "typecheck:next",
  "verify:ipc",
  "verify:arch",
  "verify:independence",
  "verify:independence:bundle",
  "verify:next",
  "build:desktop:next",
]);

// Verifiable Next entry roots used to seed reachable-input graph traversal in
// phase=source|bundle. These are traversal roots, never allowlist exemptions:
// any file referenced from them (anywhere in the repo) is pulled in and scanned.
const NEXT_ENTRY_ROOT_FILES = Object.freeze([
  "product/app/vite.next.config.ts",
  "product/app/tsconfig.next.json",
  "product/app/package.json",
  "product/app/package-lock.json",
  "product/app/public/logo.png",
  "product/app/Cargo.toml",
  "product/app/src-tauri/Cargo.toml",
  "product/app/src-tauri/tauri.conf.json",
  "product/app/src-tauri/tauri.next.conf.json",
  "product/app/src-tauri/Info.plist",
  "product/app/src-tauri/build.rs",
  "product/local_brain_gateway/frozen_entry_next.py",
  "product/local_brain_gateway/zh_terms.json",
  "product/openlumind_browser/bridge_registration.py",
  "product/openlumind_browser/native_host.py",
  "product/scripts/build_next_app.sh",
  "product/scripts/build_brain_next.py",
  "product/scripts/brain_next.spec",
  "product/app/scripts/verify-next-build.mjs",
  "product/app/scripts/verify-ipc-contracts.mjs",
  "product/app/scripts/verify-arch-boundaries.mjs",
  "product/app/scripts/verify-next-independence.mjs",
  "product/app/scripts/verify-next-clean-build.mjs",
]);

const NEXT_ENTRY_ROOT_DIRS = Object.freeze([
  "product/app/src-next",
  "product/app/src-tauri/src",
  "product/app/src-tauri/icons",
  "product/app/src-tauri/templates",
  "product/app/src-tauri/extensions",
  "product/app/automation-framework",
  "product/local_brain_gateway/next_resources",
  "product/local_brain_gateway/bundled_skills",
  "product/openlumind_browser/extension",
]);

// Variable/list identifiers used strictly as negative-match / denylist tables
// inside verifier and build-guard modules. Only path literals inside these
// declarations (never IO/import/copy/load calls or whole files) are separated
// as guard-denylist diagnostics in phase=source|bundle.
const GUARD_DENYLIST_DECL_RE = /\b(?:FORBIDDEN_PREFIXES|FORBIDDEN_EXACT|FORBIDDEN_LEGACY_REPO_PREFIXES|FORBIDDEN_SOURCE_DIR_NAMES|LEGACY_SHARED_RESOURCE_PREFIXES|NEXT_SHIPPED_RESOURCE_PREFIXES|SHIPPED_RESOURCE_PREFIXES|BUILD_ARTIFACT_PREFIXES|SKIP_REL_PREFIXES|ALLOWLIST_REQUIRED_FILES|ALLOWLIST_OPTIONAL_FILES|ALLOWLIST_REQUIRED_DIRS|NEXT_ENTRY_ROOT_FILES|NEXT_ENTRY_ROOT_DIRS|BROAD_NON_ASSET_DIRS)\b/;
const IO_LOAD_CALL_RE = /\b(?:import|export|require|include_str!|include_bytes!|readFile|readFileSync|createReadStream|open\s*\(|read_text|read_bytes|shutil\.|copyFile|copyFileSync|subprocess\.|spawn|spawnSync|exec|execSync|fetch\s*\(|Path\s*\(|path\.join|path\.resolve|os\.path\.join|readlink|symlink|unlink|rmSync|mkdirSync|cp\s+|mv\s+|ln\s+|cat\s+|tar\s+|unzip\s+|zip\s+|datas\s*=|externalBin)\b/;
const RUST_INCLUDE_RE = /\b(include_str|include_bytes)\s*!\s*\(\s*"([^"\n]+)"\s*\)/g;
// Use [ \t] instead of \s so `import gateway\n\n    gateway.serve()` never
// greedily consumes across lines and drops the module name.
const PY_IMPORT_RE = /^[ \t]*(?:from[ \t]+([A-Za-z_][A-Za-z0-9_.]*)[ \t]+import\b|import[ \t]+([A-Za-z_][A-Za-z0-9_., \t]+))/gm;
const NPM_SCRIPT_CALL_RE = /\b(?:npm|pnpm)\s+(?:run\s+)?([A-Za-z0-9:._-]+)/g;

const BINARY_EXTENSIONS = new Set([
  ".png", ".jpg", ".jpeg", ".gif", ".webp", ".ico", ".icns", ".bmp", ".tif", ".tiff",
  ".woff", ".woff2", ".ttf", ".otf", ".eot", ".pdf", ".wasm", ".node", ".dll", ".dylib",
  ".so", ".exe", ".bin", ".dat", ".dmg", ".app", ".class", ".jar", ".zip", ".gz", ".tgz",
  ".tar", ".bz2", ".xz", ".7z", ".rar", ".sqlite", ".db", ".pdb", ".rlib", ".rmeta",
  ".a", ".o", ".obj", ".lib", ".mp3", ".mp4", ".mov", ".wav", ".ogg", ".webm", ".flac",
]);

const SECRET_BASENAME_RE = /^(?:\.env(?:\..+)?|secrets?(?:\..+)?|credentials?(?:\..+)?|id_rsa(?:\..+)?|id_ed25519(?:\..+)?|\.npmrc|\.netrc)$/i;
const SECRET_EXTENSIONS = new Set([".key", ".pem", ".p12", ".pfx", ".jks", ".keystore", ".der"]);

const NEXT_SHIPPED_RESOURCE_PREFIXES = [
  "product/app/src-next/public/",
  "product/app/src-tauri/templates/",
  "product/app/src-tauri/extensions/",
  "product/local_brain_gateway/bundled_skills/",
  "product/local_brain_gateway/next_resources/",
  "product/scripts/prompt_v3_oracle/",
  "product/tools/doc_agent/prompts/",
  "product/tools/doc_agent/templates/",
  "product/openlumind_browser/extension/",
  "product/openlumind_browser/extension-next/",
];

const LEGACY_SHARED_RESOURCE_PREFIXES = [
  "product/app/public/",
  "product/local_brain_gateway/legacy_resources/",
  "product/server/knowledge/",
  "product/server/prompts/",
];

const SHIPPED_RESOURCE_PREFIXES = [
  ...NEXT_SHIPPED_RESOURCE_PREFIXES,
  ...LEGACY_SHARED_RESOURCE_PREFIXES,
];

const PATH_CONFIG_KEYS = new Set([
  "frontenddist", "beforebuildcommand", "beforedevcommand", "externalbin", "resources",
  "icon", "icons", "include", "includes", "exclude", "excludes", "paths", "path", "root",
  "outdir", "publicdir", "input", "inputs", "alias", "aliases", "files", "file", "baseurl",
  "main", "module", "browser", "types", "typings", "bin", "workspaces", "exports", "scripts",
  "entry", "entries", "source", "sources", "dest", "destination", "copy", "from", "to",
  "config", "configfile", "assets", "asset", "static", "dist", "build", "bundle", "webroot",
  "devurl", "url", "target", "targets", "preset", "public", "staticdir", "assetsdir",
]);

const DIRECTORY_CONFIG_KEYS = new Set([
  "frontenddist", "publicdir", "outdir", "assetsdir", "staticdir", "root", "dist",
  "build", "source", "sources", "assets", "input", "public", "static", "target",
  "paths", "alias", "aliases", "workspaces", "resources", "externalbin",
]);

const COMMAND_CONFIG_KEYS = new Set([
  "scripts", "beforebuildcommand", "beforedevcommand", "command", "cmd", "exec",
]);

const JS_IMPORT_PATTERNS = [
  { re: /\b(?:import|export)\b[\s\S]{0,2000}?\bfrom\s*(["'`])([^"'`\n]+)\1/g, kind: "import", group: 2 },
  { re: /\bimport\s*(["'`])([^"'`\n]+)\1/g, kind: "import", group: 2 },
  { re: /\bimport\s*\(\s*(["'`])([^"'`\n]+)\1/g, kind: "dynamic-import", group: 2 },
  { re: /\brequire(?:\.resolve)?\s*\(\s*(["'`])([^"'`\n]+)\1/g, kind: "require", group: 2 },
  { re: /\bnew\s+URL\s*\(\s*(["'`])([^"'`\n]+)\1/g, kind: "asset-url", group: 2 },
  { re: /\bimport\.meta\.(?:glob|globEager|resolve)\s*\(\s*(["'`])([^"'`\n]+)\1/g, kind: "glob", group: 2 },
  { re: /\b(?:fetch|axios\.get)\s*\(\s*(["'`])([^"'`\n]+)\1/g, kind: "asset-url", group: 2 },
];

const JS_TEMPLATE_IMPORT_RE = /\bimport\s*\(\s*`([^`]*)`/g;
const JS_GLOB_ARRAY_RE = /\bimport\.meta\.(?:glob|globEager)\s*\(\s*\[([\s\S]*?)\]\s*[,)]/g;
const QUOTED_STRING_RE = /(["'`])([^"'`\n]+)\1/g;
const CSS_URL_RE = /\burl\(\s*(["']?)([^"')]+)\1\s*\)/gi;
const CSS_IMPORT_RE = /@import\s+(?:url\(\s*)?(["']?)([^"')\s;]+)\1/gi;
const HTML_ATTR_RE = /\b(?:src|href|poster|data-src|srcset|action)\s*=\s*(?:"([^"]+)"|'([^']+)'|([^\s>]+))/gi;
const BARE_PATH_TOKEN_RE = /(?:^|[\s=(,:])((?:\.{1,2}\/|~\/|\/)?(?:[A-Za-z0-9_.@${}-]+\/)+[A-Za-z0-9_.@${}*-]*|(?:\.{1,2}\/|\/)?[A-Za-z0-9_.@${}-]+\.(?:json|js|mjs|cjs|ts|tsx|jsx|css|html|rs|py|sh|toml|yaml|yml|spec|conf|patch|lock|md|sql|txt))/g;
const PATH_JOIN_RE = /\b(?:path\.(?:join|resolve)|os\.path\.join|join)\s*\(([^)\n]{1,500})\)|\bPath(?:::new)?\s*\(([^)\n]{1,500})\)/g;

export class UsageError extends Error {
  constructor(message) {
    super(message);
    this.name = "UsageError";
  }
}

export class RulesError extends Error {
  constructor(message) {
    super(message);
    this.name = "RulesError";
  }
}

function toPosix(value) {
  return String(value).split(sep).join("/").replace(/\\/g, "/");
}

function normalizeRelPath(value) {
  let normalized = toPosix(value).trim();
  while (normalized.startsWith("./")) normalized = normalized.slice(2);
  normalized = normalized.replace(/\/+/g, "/");
  if (normalized.length > 1 && normalized.endsWith("/")) normalized = normalized.slice(0, -1);
  return normalized;
}

function normalizeRulePath(value, field) {
  if (typeof value !== "string" || value.trim() === "") {
    throw new RulesError(`${field} entries must be non-empty strings`);
  }
  const normalized = normalizeRelPath(value);
  if (isAbsolute(normalized) || /^[A-Za-z]:\//.test(normalized)) {
    throw new RulesError(`${field} entries must be repo-relative paths`);
  }
  if (normalized === ".." || normalized.startsWith("../") || normalized.includes("/../")) {
    throw new RulesError(`${field} entries must stay inside the repository`);
  }
  return normalized;
}

function isStrictlyInside(parentDir, childPath) {
  const rel = relative(parentDir, childPath);
  return rel !== "" && !rel.startsWith("..") && !isAbsolute(rel);
}

function isInsideOrEqual(parentDir, childPath) {
  const rel = relative(parentDir, childPath);
  return rel === "" || (!rel.startsWith("..") && !isAbsolute(rel));
}

function compareText(a, b) {
  return a < b ? -1 : a > b ? 1 : 0;
}

function splitLinesWithStarts(text) {
  const starts = [0];
  for (let index = 0; index < text.length; index += 1) {
    if (text.charCodeAt(index) === 10) starts.push(index + 1);
  }
  return starts;
}

function lineNumberAt(starts, offset) {
  let low = 0;
  let high = starts.length - 1;
  while (low <= high) {
    const mid = (low + high) >> 1;
    if (starts[mid] <= offset) low = mid + 1;
    else high = mid - 1;
  }
  return Math.max(1, high + 1);
}

function columnAt(starts, offset) {
  const line = lineNumberAt(starts, offset);
  return offset - starts[line - 1] + 1;
}

function decodePercentOnce(text) {
  let out = text.replace(/%([0-9a-fA-F]{2})/g, (_, hex) => String.fromCharCode(parseInt(hex, 16)));
  try {
    const decoded = decodeURIComponent(text);
    if (decoded && decoded !== text) out = decoded;
  } catch {
    // Malformed percent escapes are common in minified bundles; the byte-level
    // replacement above still recovers ASCII residues without throwing.
  }
  return out;
}

function decodeEscapes(text) {
  return text
    .replace(/\\+u\{([0-9a-fA-F]+)\}/g, (_, hex) => {
      const cp = Number.parseInt(hex, 16);
      return Number.isFinite(cp) && cp <= 0x10ffff ? String.fromCodePoint(cp) : "";
    })
    .replace(/\\+u([0-9a-fA-F]{4})/g, (_, hex) => String.fromCharCode(Number.parseInt(hex, 16)))
    .replace(/\\+x([0-9a-fA-F]{2})/g, (_, hex) => String.fromCharCode(Number.parseInt(hex, 16)));
}

function decodeHtmlEntities(text) {
  const named = {
    period: ".", lowbar: "_", hyphen: "-", dash: "-", commat: "@", colon: ":", sol: "/",
    bsol: "\\", quest: "?", equals: "=", amp: "&", quot: '"', apos: "'",
  };
  return text
    .replace(/&#x([0-9a-fA-F]+);?/g, (_, hex) => {
      const cp = Number.parseInt(hex, 16);
      return Number.isFinite(cp) && cp <= 0x10ffff ? String.fromCodePoint(cp) : "";
    })
    .replace(/&#([0-9]+);?/g, (_, dec) => {
      const cp = Number.parseInt(dec, 10);
      return Number.isFinite(cp) && cp <= 0x10ffff ? String.fromCodePoint(cp) : "";
    })
    .replace(/&([a-zA-Z]+);/g, (match, name) => named[name.toLowerCase()] ?? match);
}

function joinStringLiterals(text) {
  return text.replace(/(["'`])\s*\+\s*(["'`])/g, "");
}

function stripTemplateExpressions(text) {
  return text.replace(/\$\{[^}]*\}/g, "");
}

function buildMatchVariants(text) {
  if (text.length > MAX_FULLTEXT_VARIANT_BYTES) return [text];
  const hasTransformers = /%(?:[0-9a-fA-F]{2})|\\u|\\x|&#|&[a-zA-Z]+;|["'`]\s*\+\s*["'`]|\$\{/.test(text);
  if (!hasTransformers) return [text];
  const variants = new Set([text]);
  let current = text;
  for (let round = 0; round < 2; round += 1) {
    const next = decodeHtmlEntities(decodeEscapes(decodePercentOnce(current)));
    variants.add(next);
    current = next;
  }
  const joined = joinStringLiterals(stripTemplateExpressions(text));
  variants.add(joined);
  let decoded = joined;
  for (let round = 0; round < 2; round += 1) {
    decoded = decodeHtmlEntities(decodeEscapes(decodePercentOnce(decoded)));
    variants.add(decoded);
  }
  return [...variants];
}

function buildPathVariants(text) {
  const variants = new Set(buildMatchVariants(text));
  for (const value of [...variants]) {
    variants.add(value.replace(/\\/g, "/"));
  }
  // "a" / "b" and path.join("a", "b") forms are common in native and Python
  // code; checking the joined variant catches legacy paths split over lines.
  const slashJoined = text.replace(/(["'`])\s*\/\s*(["'`])/g, "");
  variants.add(slashJoined.replace(/\\/g, "/"));
  const pythonSlashJoined = text.replace(/(["'`])\s*\)?\s*\/\s*\(?\s*(["'`])/g, "/");
  variants.add(pythonSlashJoined.replace(/\\/g, "/"));
  for (const variant of [...variants]) {
    variants.add(joinStringLiterals(stripTemplateExpressions(variant)));
    variants.add(variant.replace(/\/+/g, "/"));
  }
  return [...variants];
}

function normalizeToken(value) {
  return String(value)
    .normalize("NFKC")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "");
}

function escapeRegex(value) {
  return value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

function compilePattern(pattern, index) {
  const values = pattern.values
    .map((value) => String(value).normalize("NFKC").trim())
    .filter((value) => value.length > 0);
  if (values.length === 0) {
    throw new RulesError(`pattern[${index}] values must contain at least one non-empty string`);
  }
  if (pattern.match === "token") {
    const tokens = [];
    const seen = new Set();
    for (const value of values) {
      const normalized = normalizeToken(value);
      if (!normalized || seen.has(normalized)) continue;
      seen.add(normalized);
      tokens.push(normalized);
    }
    if (tokens.length === 0) {
      throw new RulesError(`pattern[${index}] token values contain no alphanumeric characters`);
    }
    return {
      id: pattern.id,
      category: pattern.category,
      match: "token",
      tokens,
      maxTokenLength: Math.max(...tokens.map((token) => token.length)),
      regex: null,
    };
  }

  const unique = [...new Set(values.map((value) => value.toLowerCase()))].sort((a, b) => b.length - a.length);
  const alternation = unique.map((value) => escapeRegex(value)).join("|");
  let regex;
  if (pattern.match === "domain") {
    regex = new RegExp(`(?<![a-z0-9-])(?:${alternation})(?![a-z0-9-])`, "giu");
  } else if (pattern.match === "email") {
    regex = new RegExp(`(?<![a-z0-9._%+-])(?:${alternation})(?![a-z0-9-])`, "giu");
  } else {
    // Keep path patterns on full path-segment boundaries (matching
    // compileLegacyFragmentRegex / PATH_SEGMENT_CONTINUATION_RE) so short
    // paths and dot-prefixed paths never false-match extension suffixes
    // (e.g. `.bak`, `.config.ts`) or percent-encoded hyphenated siblings
    // (`%2Dnext`). Percent-encoded separators are still caught via decoded
    // variants in buildMatchVariants.
    regex = new RegExp(`(?<![a-z0-9_.%-])(?:${alternation})(?![a-z0-9_.%-])`, "giu");
  }
  return { id: pattern.id, category: pattern.category, match: pattern.match, tokens: [], maxTokenLength: 0, regex };
}

export function validateRules(rules, options = {}) {
  const { requireSufficient = false, requireExplicitCoverage = false } = options;
  if (!rules || typeof rules !== "object" || Array.isArray(rules)) {
    throw new RulesError("rules root must be a JSON object");
  }
  if (rules.version !== 1) {
    throw new RulesError("rules.version must be 1");
  }
  if (!Array.isArray(rules.patterns)) {
    throw new RulesError("rules.patterns must be an array");
  }
  if (rules.patterns.length === 0) {
    throw new RulesError("rules.patterns must not be empty");
  }
  const seenIds = new Set();
  const patterns = rules.patterns.map((pattern, index) => {
    if (!pattern || typeof pattern !== "object" || Array.isArray(pattern)) {
      throw new RulesError(`pattern[${index}] must be an object`);
    }
    if (typeof pattern.id !== "string" || pattern.id.trim() === "") {
      throw new RulesError(`pattern[${index}].id must be a non-empty string`);
    }
    if (seenIds.has(pattern.id)) {
      throw new RulesError(`pattern[${index}].id must be unique`);
    }
    seenIds.add(pattern.id);
    if (typeof pattern.category !== "string" || pattern.category.trim() === "") {
      throw new RulesError(`pattern[${index}].category must be a non-empty string`);
    }
    if (!VALID_MATCH_MODES.has(pattern.match)) {
      throw new RulesError(`pattern[${index}].match must be token, domain, email or path`);
    }
    if (!Array.isArray(pattern.values) || pattern.values.length === 0) {
      throw new RulesError(`pattern[${index}].values must be a non-empty array`);
    }
    for (const value of pattern.values) {
      if (typeof value !== "string" || value.trim() === "") {
        throw new RulesError(`pattern[${index}].values must contain non-empty strings`);
      }
    }
    return {
      id: pattern.id,
      category: pattern.category,
      match: pattern.match,
      values: [...pattern.values],
    };
  });

  const readStringArray = (field, required = false) => {
    const value = rules[field];
    if (value === undefined) {
      if (required) throw new RulesError(`rules.${field} must be an array`);
      return [];
    }
    if (!Array.isArray(value)) throw new RulesError(`rules.${field} must be an array`);
    for (const entry of value) {
      if (typeof entry !== "string" || entry.trim() === "") {
        throw new RulesError(`rules.${field} must contain non-empty strings`);
      }
    }
    return [...value];
  };

  const legacyDirectories = readStringArray("legacyDirectories").map((entry) =>
    normalizeRulePath(entry, "rules.legacyDirectories"),
  );
  const legacyDirectoryFragments = readStringArray("legacyDirectoryFragments").map((entry) =>
    normalizeRulePath(entry, "rules.legacyDirectoryFragments"),
  );

  const EXEMPTION_ALLOWED_KEYS = new Set([
    "path",
    "line",
    "category",
    "lineSha256",
    "fileSha256",
    "reason",
  ]);
  let exactExemptions = [];
  if (rules.exactExemptions !== undefined) {
    if (!Array.isArray(rules.exactExemptions)) {
      throw new RulesError("rules.exactExemptions must be an array");
    }
    const seenExemptions = new Set();
    exactExemptions = rules.exactExemptions.map((entry, index) => {
      if (!entry || typeof entry !== "object" || Array.isArray(entry)) {
        throw new RulesError(`rules.exactExemptions[${index}] must be an object`);
      }
      for (const key of Object.keys(entry)) {
        if (!EXEMPTION_ALLOWED_KEYS.has(key)) {
          throw new RulesError(`rules.exactExemptions[${index}] contains unknown field`);
        }
      }
      const normalizedPath = normalizeRulePath(entry.path, `rules.exactExemptions[${index}].path`);
      if (/[*?[\]]/.test(entry.path) || /[*?[\]]/.test(normalizedPath)) {
        throw new RulesError(`rules.exactExemptions[${index}].path must be an exact path without wildcards`);
      }
      if (!Number.isInteger(entry.line) || entry.line < 1) {
        throw new RulesError(`rules.exactExemptions[${index}].line must be a positive integer`);
      }
      if (typeof entry.category !== "string" || entry.category.trim() === "") {
        throw new RulesError(`rules.exactExemptions[${index}].category must be a non-empty string`);
      }
      const category = entry.category.trim();
      if (typeof entry.lineSha256 !== "string" || !SHA256_HEX_RE.test(entry.lineSha256)) {
        throw new RulesError(`rules.exactExemptions[${index}].lineSha256 must be a 64-character hex sha256 digest`);
      }
      if (typeof entry.fileSha256 !== "string" || !SHA256_HEX_RE.test(entry.fileSha256)) {
        throw new RulesError(`rules.exactExemptions[${index}].fileSha256 must be a 64-character hex sha256 digest`);
      }
      if (typeof entry.reason !== "string" || entry.reason.trim() === "") {
        throw new RulesError(`rules.exactExemptions[${index}].reason must be a non-empty string`);
      }
      const key = `${normalizedPath}\u0000${entry.line}\u0000${category}`;
      if (seenExemptions.has(key)) {
        throw new RulesError(`rules.exactExemptions[${index}] duplicates an existing exemption`);
      }
      seenExemptions.add(key);
      return {
        path: normalizedPath,
        line: entry.line,
        category,
        lineSha256: entry.lineSha256.toLowerCase(),
        fileSha256: entry.fileSha256.toLowerCase(),
        reason: entry.reason.trim(),
      };
    });
  }

  let requiredCoverage = [];
  if (rules.requiredCoverage !== undefined) {
    if (!Array.isArray(rules.requiredCoverage)) {
      throw new RulesError("rules.requiredCoverage must be an array");
    }
    requiredCoverage = rules.requiredCoverage.map((entry, index) => {
      if (!entry || typeof entry !== "object" || Array.isArray(entry)) {
        throw new RulesError(`rules.requiredCoverage[${index}] must be an object`);
      }
      const normalizedPath = normalizeRulePath(entry.path, `rules.requiredCoverage[${index}].path`);
      if (entry.kind !== undefined && (typeof entry.kind !== "string" || entry.kind.trim() === "")) {
        throw new RulesError(`rules.requiredCoverage[${index}].kind must be a non-empty string`);
      }
      return { path: normalizedPath, kind: entry.kind ?? "build-output" };
    });
  }

  let trustedRuntimeMembers = [];
  if (rules.trustedRuntimeMembers !== undefined) {
    trustedRuntimeMembers = validateTrustedRuntimeMembers(rules.trustedRuntimeMembers, "rules.trustedRuntimeMembers");
  }

  if (requireSufficient) {
    const matchModes = new Set(patterns.map((pattern) => pattern.match));
    for (const mode of ["token", "domain", "email"]) {
      if (!matchModes.has(mode)) {
        throw new RulesError(`insufficient rules: at least one '${mode}' pattern is required`);
      }
    }
    if (legacyDirectories.length === 0 && legacyDirectoryFragments.length === 0) {
      throw new RulesError("insufficient rules: at least one legacyDirectories or legacyDirectoryFragments entry is required");
    }
  }

  if (requireExplicitCoverage && requiredCoverage.length === 0) {
    throw new RulesError("rules.requiredCoverage must not be empty; pass --phase source|bundle or declare requiredCoverage entries");
  }

  return {
    version: 1,
    patterns,
    legacyDirectories: [...new Set(legacyDirectories)],
    legacyDirectoryFragments: [...new Set(legacyDirectoryFragments)],
    requiredCoverage,
    exactExemptions,
    trustedRuntimeMembers,
  };
}

export function validateTrustedRuntimeMembers(entries, fieldLabel = "trustedRuntimeMembers") {
  if (!Array.isArray(entries)) {
    throw new RulesError(`${fieldLabel} must be an array`);
  }
  const allowedKeys = new Set(["member", "size", "sha256", "kind", "reason"]);
  const seen = new Set();
  return entries.map((entry, index) => {
    if (!entry || typeof entry !== "object" || Array.isArray(entry)) {
      throw new RulesError(`${fieldLabel}[${index}] must be an object`);
    }
    for (const key of Object.keys(entry)) {
      if (!allowedKeys.has(key)) {
        throw new RulesError(`${fieldLabel}[${index}] contains unknown field`);
      }
    }
    if (typeof entry.member !== "string" || !entry.member.trim() || /[*?]/.test(entry.member) || entry.member.includes("\\")) {
      throw new RulesError(`${fieldLabel}[${index}].member must be an exact member name without wildcards`);
    }
    const member = entry.member.trim();
    if (!Number.isInteger(entry.size) || entry.size <= 0) {
      throw new RulesError(`${fieldLabel}[${index}].size must be a positive integer`);
    }
    if (typeof entry.sha256 !== "string" || !SHA256_HEX_RE.test(entry.sha256)) {
      throw new RulesError(`${fieldLabel}[${index}].sha256 must be a 64-character hex sha256 digest`);
    }
    if (typeof entry.kind !== "string" || !VALID_TRUSTED_RUNTIME_KINDS.has(entry.kind)) {
      throw new RulesError(`${fieldLabel}[${index}].kind must be third-party-runtime or guard-denylist`);
    }
    if (typeof entry.reason !== "string" || entry.reason.trim() === "") {
      throw new RulesError(`${fieldLabel}[${index}].reason must be a non-empty string`);
    }
    const sha256 = entry.sha256.toLowerCase();
    const key = `${member}\u0000${entry.size}\u0000${sha256}`;
    if (seen.has(key)) {
      throw new RulesError(`${fieldLabel}[${index}] duplicates an existing entry`);
    }
    seen.add(key);
    return {
      member,
      size: entry.size,
      sha256,
      kind: entry.kind,
      reason: entry.reason.trim(),
    };
  });
}

export function loadTrustedRuntimeManifest(manifestPath, options = {}) {
  const resolved = resolveRulesPath(manifestPath, options);
  let rawBytes;
  try {
    rawBytes = readFileSync(resolved);
  } catch {
    throw new RulesError("trusted runtime manifest cannot be read");
  }
  const actualSha = createHash("sha256").update(rawBytes).digest("hex");
  let expectedSha = null;
  if (options.expectedSha256 !== undefined && options.expectedSha256 !== null && String(options.expectedSha256).trim() !== "") {
    const token = String(options.expectedSha256).trim().split(/\s+/)[0];
    if (!SHA256_HEX_RE.test(token)) {
      throw new RulesError("trusted runtime manifest sha256 must be a 64-character hex digest");
    }
    expectedSha = token.toLowerCase();
  } else {
    const sidecarPath = `${resolved}.sha256`;
    if (existsSync(sidecarPath)) {
      const sidecarRaw = readFileSync(sidecarPath, "utf8").trim().split(/\s+/)[0];
      if (!SHA256_HEX_RE.test(sidecarRaw)) {
        throw new RulesError("trusted runtime manifest sha256 sidecar is invalid");
      }
      expectedSha = sidecarRaw.toLowerCase();
    }
  }
  if (options.requireIntegrity && !expectedSha) {
    throw new RulesError("trusted runtime manifest integrity digest required: pass --trusted-runtime-manifest-sha256 <64-hex> or provide a <manifest>.sha256 sidecar file");
  }
  if (expectedSha) {
    const actualBuf = Buffer.from(actualSha, "hex");
    const expectedBuf = Buffer.from(expectedSha, "hex");
    if (actualBuf.length !== expectedBuf.length || !timingSafeEqual(actualBuf, expectedBuf)) {
      throw new RulesError("trusted runtime manifest integrity check failed (sha256 mismatch)");
    }
  }
  let parsed;
  try {
    parsed = JSON.parse(rawBytes.toString("utf8"));
  } catch {
    throw new RulesError("trusted runtime manifest is not valid JSON");
  }
  if (!parsed || typeof parsed !== "object" || Array.isArray(parsed) || parsed.version !== 1) {
    throw new RulesError("trusted runtime manifest must be a JSON object with version=1");
  }
  const members = validateTrustedRuntimeMembers(parsed.members, "manifest.members");
  return {
    path: resolved,
    sha256: actualSha,
    integrityVerified: Boolean(expectedSha),
    members,
  };
}

export function resolveRulesPath(rawPath, options = {}) {
  const cwd = resolve(String(options.cwd ?? process.cwd()));
  const initCwdRaw = options.initCwd !== undefined ? options.initCwd : process.env.INIT_CWD;
  const initCwd = typeof initCwdRaw === "string" && initCwdRaw.trim() !== "" ? resolve(initCwdRaw) : null;
  if (typeof rawPath !== "string" || rawPath.trim() === "") {
    throw new UsageError("rules path must be non-empty");
  }
  const value = rawPath.trim();
  if (isAbsolute(value)) return resolve(value);
  const fromCwd = resolve(cwd, value);
  if (initCwd && initCwd !== cwd) {
    const fromInit = resolve(initCwd, value);
    let cwdExists = false;
    let initExists = false;
    try { lstatSync(fromCwd); cwdExists = true; } catch { cwdExists = false; }
    try { lstatSync(fromInit); initExists = true; } catch { initExists = false; }
    if (cwdExists && initExists) {
      let sameFile = false;
      try { sameFile = realpathSync(fromCwd) === realpathSync(fromInit); } catch { sameFile = false; }
      if (!sameFile) {
        throw new UsageError("ambiguous relative rules path differs between cwd and INIT_CWD; pass an absolute path");
      }
    }
    return fromInit;
  }
  return fromCwd;
}

function parseSha256Hex(raw, label) {
  if (typeof raw !== "string") {
    throw new RulesError(`${label} must be a 64-character hex sha256 digest`);
  }
  const token = raw.trim().split(/\s+/)[0] ?? "";
  if (!SHA256_HEX_RE.test(token)) {
    throw new RulesError(`${label} must be a 64-character hex sha256 digest`);
  }
  return token.toLowerCase();
}

function digestsEqual(aHex, bHex) {
  const a = Buffer.from(aHex, "hex");
  const b = Buffer.from(bHex, "hex");
  return a.length === b.length && timingSafeEqual(a, b);
}

function verifyRulesIntegrity(rawBytes, resolvedPath, options = {}) {
  const actual = createHash("sha256").update(rawBytes).digest("hex");
  let expected = null;
  let source = null;
  if (options.expectedSha256 !== undefined && options.expectedSha256 !== null && String(options.expectedSha256).trim() !== "") {
    expected = parseSha256Hex(String(options.expectedSha256), "rules sha256");
    source = "explicit";
  } else {
    const sidecarPath = `${resolvedPath}.sha256`;
    let hasSidecar = false;
    try {
      hasSidecar = statSync(sidecarPath).isFile();
    } catch {
      hasSidecar = false;
    }
    if (hasSidecar) {
      let sidecarText;
      try {
        sidecarText = readFileSync(sidecarPath, "utf8");
      } catch {
        throw new RulesError("unable to read external rules sha256 sidecar");
      }
      expected = parseSha256Hex(sidecarText, "rules sha256 sidecar");
      source = "sidecar";
    }
  }
  if (expected !== null) {
    if (!digestsEqual(actual, expected)) {
      throw new RulesError("external rules file integrity check failed (sha256 mismatch)");
    }
  } else if (options.requireIntegrity) {
    throw new RulesError(
      "rules integrity digest required: pass --rules-sha256 <64-hex>, set OPENLUMIND_INDEPENDENCE_RULES_SHA256, or provide a <rules>.sha256 sidecar file",
    );
  }
  return {
    sha256: actual,
    bytes: rawBytes.length,
    integrityVerified: expected !== null,
    integritySource: source,
  };
}

export function loadRulesWithMeta(rulesPath, options = {}) {
  const resolvedPath = resolveRulesPath(rulesPath, options);
  let stat;
  try {
    stat = statSync(resolvedPath);
  } catch {
    throw new RulesError("unable to read external rules file");
  }
  if (!stat.isFile()) {
    throw new RulesError("external rules path must be a regular file");
  }
  let rawBytes;
  try {
    rawBytes = readFileSync(resolvedPath);
  } catch {
    throw new RulesError("unable to read external rules file");
  }
  const integrity = verifyRulesIntegrity(rawBytes, resolvedPath, options);
  let parsed;
  try {
    parsed = JSON.parse(rawBytes.toString("utf8"));
  } catch {
    throw new RulesError("external rules file is not valid JSON");
  }
  const rules = validateRules(parsed, options);
  const matchModes = {};
  for (const pattern of rules.patterns) {
    matchModes[pattern.match] = (matchModes[pattern.match] ?? 0) + 1;
  }
  return {
    rules,
    meta: {
      ...integrity,
      patterns: rules.patterns.length,
      matchModes,
      legacyDirectories: rules.legacyDirectories.length,
      legacyDirectoryFragments: rules.legacyDirectoryFragments.length,
      exactExemptions: rules.exactExemptions.length,
    },
  };
}

export function loadRulesFile(rulesPath, options = {}) {
  return loadRulesWithMeta(rulesPath, options).rules;
}

function boundaryFragmentMatch(haystackLower, fragmentLower) {
  if (!fragmentLower) return false;
  // Path fragments containing "/" (e.g. "product/app/src") and short fragments
  // must stay on full path-segment boundaries so "product/app/src" never
  // false-positives on "product/app/src-next" or "product/app/src-tauri".
  // Longer single-segment identifiers may still match across separators to
  // cover compound directory and file names.
  const isPathFragment = fragmentLower.includes("/");
  const allowSeparators = !isPathFragment && fragmentLower.length >= 6;
  let index = haystackLower.indexOf(fragmentLower);
  while (index >= 0) {
    const before = index === 0 ? "" : haystackLower[index - 1];
    const after = haystackLower[index + fragmentLower.length] ?? "";
    const boundaryRe = allowSeparators ? /[a-z0-9]/ : PATH_SEGMENT_CONTINUATION_RE;
    const beforeOk = before === "" || !boundaryRe.test(before);
    const afterOk = after === "" || !boundaryRe.test(after);
    if (beforeOk && afterOk) return true;
    index = haystackLower.indexOf(fragmentLower, index + 1);
  }
  return false;
}

function splitCamelParts(segment) {
  const marked = segment
    .replace(/([a-z0-9])([A-Z])/g, "$1\u0000$2")
    // Single-char prefix avoids O(n^2) backtracking on long uppercase runs
    // (common in binaries and base64 payloads) while matching the exact same
    // split boundary before `[A-Z][a-z]`.
    .replace(/([A-Z])([A-Z][a-z])/g, "$1\u0000$2")
    .replace(/([A-Za-z])([0-9])/g, "$1\u0000$2")
    .replace(/([0-9])([A-Za-z])/g, "$1\u0000$2");
  return marked.split("\u0000").filter(Boolean).map((part) => part.toLowerCase());
}

export function compileRules(rulesInput) {
  const rules = validateRules(rulesInput);
  const patterns = rules.patterns.map((pattern, index) => compilePattern(pattern, index));
  const tokenMap = new Map();
  let maxTokenLength = 0;
  for (const pattern of patterns) {
    if (pattern.match !== "token") continue;
    maxTokenLength = Math.max(maxTokenLength, pattern.maxTokenLength);
    for (const token of pattern.tokens) {
      const hits = tokenMap.get(token) ?? [];
      hits.push({ ruleId: pattern.id, category: pattern.category });
      tokenMap.set(token, hits);
    }
  }
  const legacyDirectories = rules.legacyDirectories.map((entry) => ({ raw: entry, lower: entry.toLowerCase() }));
  const legacyFragments = rules.legacyDirectoryFragments.map((entry) => ({ raw: entry, lower: entry.toLowerCase() }));
  const rulesPathPatterns = patterns.filter((pattern) => pattern.match === "path");
  const multiPartTokens = new Set();
  for (const raw of rules.patterns) {
    if (raw.match !== "token") continue;
    for (const value of raw.values) {
      const normalized = normalizeToken(value);
      const segments = String(value)
        .normalize("NFKC")
        .split(/[^A-Za-z0-9]+/)
        .filter(Boolean);
      if (segments.length >= 2 && normalized) multiPartTokens.add(normalized);
    }
  }
  const exactExemptionsByPath = new Map();
  for (const exemption of rules.exactExemptions ?? []) {
    const list = exactExemptionsByPath.get(exemption.path) ?? [];
    list.push(exemption);
    exactExemptionsByPath.set(exemption.path, list);
  }
  const trustedRuntimeByMember = new Map();
  for (const entry of rules.trustedRuntimeMembers ?? []) {
    const list = trustedRuntimeByMember.get(entry.member) ?? [];
    list.push(entry);
    trustedRuntimeByMember.set(entry.member, list);
  }
  return {
    version: rules.version,
    patterns,
    tokenMap,
    maxTokenLength,
    multiPartTokens,
    regexPatterns: patterns.filter((pattern) => pattern.match !== "token"),
    pathPatterns: rulesPathPatterns,
    legacyDirectories,
    legacyFragments,
    legacyFragmentRegexes: legacyFragments.map((entry) => compileLegacyFragmentRegex(entry.lower)),
    requiredCoverage: rules.requiredCoverage,
    exactExemptions: rules.exactExemptions ?? [],
    exactExemptionsByPath,
    trustedRuntimeMembers: rules.trustedRuntimeMembers ?? [],
    trustedRuntimeByMember,
  };
}

function compileLegacyFragmentRegex(fragmentLower) {
  // Multi-segment path fragments (containing "/") and short fragments stay on
  // path-segment boundaries so "product/app/src" does not match
  // "product/app/src-next" or "product/app/src-tauri". Longer single-segment
  // identifiers may match across separator characters in compound names.
  const escaped = escapeRegex(fragmentLower);
  if (!fragmentLower.includes("/") && fragmentLower.length >= 6) {
    return new RegExp(`(?<![a-z0-9])${escaped}(?![a-z0-9])`, "gi");
  }
  return new RegExp(`(?<![a-z0-9_.%-])${escaped}(?![a-z0-9_.%-])`, "gi");
}

function findPathSegmentSequenceIndex(normalizedPath, sequenceLower, fromIndex = 0) {
  if (!normalizedPath || !sequenceLower) return -1;
  let index = normalizedPath.indexOf(sequenceLower, fromIndex);
  while (index >= 0) {
    const before = index === 0 ? "" : normalizedPath[index - 1];
    const after = normalizedPath[index + sequenceLower.length] ?? "";
    if ((before === "" || before === "/") && (after === "" || after === "/")) return index;
    index = normalizedPath.indexOf(sequenceLower, index + 1);
  }
  return -1;
}

const PATH_SEGMENT_CONTINUATION_RE = /[a-z0-9_.%-]/;

function findDirectoryTextIndex(textLower, sequenceLower, fromIndex = 0) {
  if (!textLower || !sequenceLower) return -1;
  // Single-segment directory names (e.g. "website") are common English words;
  // in free text they only count when used in explicit path syntax (adjacent to
  // a slash/backslash, or matching the whole trimmed string), never as prose.
  const isSingleSegment = !sequenceLower.includes("/");
  let index = textLower.indexOf(sequenceLower, fromIndex);
  while (index >= 0) {
    const before = index === 0 ? "" : textLower[index - 1];
    const after = textLower[index + sequenceLower.length] ?? "";
    const beforeOk = before === "" || !PATH_SEGMENT_CONTINUATION_RE.test(before);
    const afterOk = after === "" || !PATH_SEGMENT_CONTINUATION_RE.test(after);
    if (beforeOk && afterOk) {
      if (!isSingleSegment) return index;
      const isPathAdjacent = before === "/" || before === "\\" || after === "/" || after === "\\";
      const isWholeTrimmed = textLower.trim() === sequenceLower;
      if (isPathAdjacent || isWholeTrimmed) return index;
    }
    index = textLower.indexOf(sequenceLower, index + 1);
  }
  return -1;
}

function pathContainsSegmentSequence(normalizedPath, sequenceLower) {
  return findPathSegmentSequenceIndex(normalizedPath, sequenceLower) >= 0;
}

function countDirectoryTextMatches(textLower, sequenceLower) {
  let count = 0;
  let index = findDirectoryTextIndex(textLower, sequenceLower);
  while (index >= 0) {
    count += 1;
    index = findDirectoryTextIndex(textLower, sequenceLower, index + sequenceLower.length);
  }
  return count;
}

function markPathSegmentSequenceSpans(normalizedPath, sequenceLower, mark) {
  let index = findPathSegmentSequenceIndex(normalizedPath, sequenceLower);
  while (index >= 0) {
    mark(index, index + sequenceLower.length);
    index = findPathSegmentSequenceIndex(normalizedPath, sequenceLower, index + sequenceLower.length);
  }
}

export function isUnderLegacyDirectory(relPath, compiled) {
  const normalized = normalizeRelPath(relPath).toLowerCase();
  if (!normalized || normalized === ".") return false;
  for (const entry of compiled.legacyDirectories) {
    if (normalized === entry.lower || normalized.startsWith(`${entry.lower}/`)) return true;
  }
  return false;
}

export function isLegacyPath(relPath, compiled) {
  const normalized = normalizeRelPath(relPath).toLowerCase();
  if (!normalized || normalized === ".") return false;
  for (const entry of compiled.legacyDirectories) {
    if (pathContainsSegmentSequence(normalized, entry.lower)) return true;
  }
  for (const entry of compiled.legacyFragments) {
    if (boundaryFragmentMatch(normalized, entry.lower)) return true;
  }
  return false;
}

function findTokenHits(text, compiled) {
  if (compiled.tokenMap.size === 0 || !text) return [];
  const normalizedText = text.normalize("NFKC");
  const hits = [];
  const wordRe = /[A-Za-z0-9]+(?:[._-][A-Za-z0-9]+)*/g;
  let wordMatch;
  while ((wordMatch = wordRe.exec(normalizedText)) !== null) {
    const unit = wordMatch[0];
    if (!unit) continue;
    const segments = unit.split(/[._-]+/).filter(Boolean);
    const parts = [];
    for (const segment of segments) parts.push(...splitCamelParts(segment));
    if (parts.length === 0) continue;
    const unitHits = new Map();
    for (const part of parts) {
      const exact = compiled.tokenMap.get(part);
      if (exact) {
        for (const hit of exact) unitHits.set(`${hit.category}\u0000${hit.ruleId}`, hit);
      }
    }
    const maxParts = Math.min(parts.length, 48);
    for (let start = 0; start < maxParts; start += 1) {
      let combined = "";
      for (let end = start; end < maxParts; end += 1) {
        combined += parts[end];
        if (combined.length > compiled.maxTokenLength) break;
        const found = compiled.tokenMap.get(combined);
        if (found) {
          for (const hit of found) unitHits.set(`${hit.category}\u0000${hit.ruleId}`, hit);
        }
      }
    }
    if (unitHits.size > 0) {
      hits.push({
        start: wordMatch.index,
        end: wordMatch.index + unit.length,
        hits: [...unitHits.values()],
      });
    }
  }
  // Space-separated spellings only bridge short windows of whole words, with
  // a minimum joined length unless the rules explicitly declare a separated
  // variant. This keeps short tokens from matching ordinary sentences while
  // still covering space variants.
  const words = [];
  const wordOnlyRe = /[A-Za-z0-9]+/g;
  let wordOnly;
  while ((wordOnly = wordOnlyRe.exec(normalizedText)) !== null) {
    words.push({ start: wordOnly.index, end: wordOnly.index + wordOnly[0].length, text: wordOnly[0].toLowerCase() });
  }
  for (let startIndex = 0; startIndex < words.length; startIndex += 1) {
    let combined = words[startIndex].text;
    for (let endIndex = startIndex + 1; endIndex < words.length && endIndex <= startIndex + 3; endIndex += 1) {
      const gap = normalizedText.slice(words[endIndex - 1].end, words[endIndex].start);
      if (!/^ +$/.test(gap)) break;
      combined += words[endIndex].text;
      if (combined.length > compiled.maxTokenLength) break;
      if (combined.length < 6 && !compiled.multiPartTokens.has(combined)) continue;
      const found = compiled.tokenMap.get(combined);
      if (!found) continue;
      const start = words[startIndex].start;
      const end = words[endIndex].end;
      const existing = hits.find((hit) => hit.start === start && hit.end === end);
      if (existing) {
        const seen = new Set(existing.hits.map((hit) => `${hit.category}\u0000${hit.ruleId}`));
        for (const hit of found) {
          const key = `${hit.category}\u0000${hit.ruleId}`;
          if (!seen.has(key)) {
            seen.add(key);
            existing.hits.push(hit);
          }
        }
      } else {
        hits.push({ start, end, hits: [...found] });
      }
    }
  }
  return hits;
}

function findRegexHits(text, compiled) {
  const hits = [];
  for (const pattern of compiled.regexPatterns) {
    pattern.regex.lastIndex = 0;
    let match;
    while ((match = pattern.regex.exec(text)) !== null) {
      if (!match[0]) {
        pattern.regex.lastIndex += 1;
        continue;
      }
      hits.push({
        start: match.index,
        end: match.index + match[0].length,
        hits: [{ category: pattern.category, ruleId: pattern.id }],
      });
    }
  }
  return hits;
}

function summarizeHits(spanHits) {
  const byKey = new Map();
  const spans = [];
  for (const span of spanHits) {
    spans.push({ start: span.start, end: span.end });
    for (const hit of span.hits) {
      const key = `${hit.category}\u0000${hit.ruleId}`;
      const existing = byKey.get(key);
      if (existing) existing.occurrences += 1;
      else byKey.set(key, { category: hit.category, ruleId: hit.ruleId, occurrences: 1 });
    }
  }
  return {
    hits: [...byKey.values()],
    spans,
    occurrences: byKey.size === 0 ? 0 : [...byKey.values()].reduce((sum, item) => sum + item.occurrences, 0),
  };
}

function findRawMatches(text, compiled, includeVariants = true) {
  if (!text) return { hits: [], spans: [], occurrences: 0 };
  // Variant decoding multiplies memory; long minified lines are scanned in
  // bounded chunks by the caller instead of building whole-line variants.
  const variants = includeVariants && text.length <= MAX_FULLTEXT_VARIANT_BYTES ? buildMatchVariants(text) : [text];
  const allSpans = [];
  const byKey = new Map();
  for (const variant of variants) {
    const variantCounts = new Map();
    const tokenHits = findTokenHits(variant, compiled);
    const regexHits = findRegexHits(variant, compiled);
    for (const span of [...tokenHits, ...regexHits]) {
      allSpans.push(span);
      for (const hit of span.hits) {
        const key = `${hit.category}\u0000${hit.ruleId}`;
        variantCounts.set(key, (variantCounts.get(key) ?? 0) + 1);
        let existing = byKey.get(key);
        if (!existing) {
          existing = { category: hit.category, ruleId: hit.ruleId, occurrences: 0 };
          byKey.set(key, existing);
        }
      }
    }
    for (const [key, count] of variantCounts) {
      const existing = byKey.get(key);
      existing.occurrences = Math.max(existing.occurrences, count);
    }
  }
  return {
    hits: [...byKey.values()],
    spans: allSpans,
    occurrences: byKey.size === 0 ? 0 : [...byKey.values()].reduce((sum, item) => sum + item.occurrences, 0),
  };
}

function redactMatchedSpans(text, spans) {
  if (spans.length === 0) return text;
  const merged = spans
    .filter((span) => Number.isInteger(span.start) && span.end > span.start)
    .sort((a, b) => a.start - b.start || b.end - a.end);
  if (merged.length === 0) return text;
  let out = "";
  let cursor = 0;
  let lastWasRedacted = false;
  for (const span of merged) {
    const start = Math.max(cursor, Math.min(text.length, span.start));
    const end = Math.max(start, Math.min(text.length, span.end));
    if (start > cursor) {
      out += text.slice(cursor, start);
      lastWasRedacted = false;
    }
    if (lastWasRedacted) {
      cursor = Math.max(cursor, end);
      continue;
    }
    out += "<redacted>";
    lastWasRedacted = true;
    cursor = Math.max(cursor, end);
  }
  if (cursor < text.length) out += text.slice(cursor);
  return out;
}

export function createMatcher(rulesInput) {
  const compiled = compileRules(rulesInput);
  return {
    compiled,
    matches(text) {
      return findRawMatches(String(text ?? ""), compiled, true).hits;
    },
    hasMatch(text) {
      return findRawMatches(String(text ?? ""), compiled, true).hits.length > 0;
    },
    redact(text) {
      const value = String(text ?? "");
      const any = findRawMatches(value, compiled, true);
      if (any.hits.length === 0) return value;
      const raw = findRawMatches(value, compiled, false);
      if (raw.spans.length === 0) return "<redacted>";
      if (value.normalize("NFKC") !== value) return "<redacted>";
      return redactMatchedSpans(value, raw.spans);
    },
    redactPath(relPath) {
      const normalized = normalizeRelPath(relPath);
      if (!normalized) return normalized;
      const lower = normalized.toLowerCase();
      const segments = normalized.split("/");
      const ranges = [];
      let offset = 0;
      for (const segment of segments) {
        ranges.push({ start: offset, end: offset + segment.length });
        offset += segment.length + 1;
      }
      const marked = new Array(segments.length).fill(false);
      const markSpan = (start, end) => {
        if (!Number.isInteger(start) || !Number.isInteger(end) || end <= start) return;
        for (let index = 0; index < ranges.length; index += 1) {
          const range = ranges[index];
          if (range.end > range.start && range.start < end && range.end > start) marked[index] = true;
        }
      };
      for (const entry of compiled.legacyDirectories) {
        markPathSegmentSequenceSpans(lower, entry.lower, markSpan);
      }
      for (const regex of compiled.legacyFragmentRegexes) {
        regex.lastIndex = 0;
        let match;
        while ((match = regex.exec(lower)) !== null) {
          if (!match[0]) {
            regex.lastIndex += 1;
            continue;
          }
          markSpan(match.index, match.index + match[0].length);
        }
      }
      const raw = findRawMatches(normalized, compiled, false);
      for (const span of raw.spans) markSpan(span.start, span.end);
      const decodedSegments = segments.map((segment) => {
        let decoded = decodeHtmlEntities(decodeEscapes(decodePercentOnce(segment)));
        for (let round = 0; round < 2 && /%[0-9a-fA-F]{2}/.test(decoded); round += 1) {
          decoded = decodePercentOnce(decoded);
        }
        return decoded;
      });
      const decodedLowerJoined = decodedSegments.join("/").toLowerCase();
      if (decodedLowerJoined !== lower) {
        const decodedRanges = [];
        let decodedOffset = 0;
        for (const segment of decodedSegments) {
          decodedRanges.push({ start: decodedOffset, end: decodedOffset + segment.length });
          decodedOffset += segment.length + 1;
        }
        const markDecodedSpan = (start, end) => {
          if (!Number.isInteger(start) || !Number.isInteger(end) || end <= start) return;
          for (let index = 0; index < decodedRanges.length; index += 1) {
            const range = decodedRanges[index];
            if (range.end > range.start && range.start < end && range.end > start) marked[index] = true;
          }
        };
        for (const entry of compiled.legacyDirectories) {
          markPathSegmentSequenceSpans(decodedLowerJoined, entry.lower, markDecodedSpan);
        }
        for (const regex of compiled.legacyFragmentRegexes) {
          regex.lastIndex = 0;
          let match;
          while ((match = regex.exec(decodedLowerJoined)) !== null) {
            if (!match[0]) {
              regex.lastIndex += 1;
              continue;
            }
            markDecodedSpan(match.index, match.index + match[0].length);
          }
        }
        const decodedRaw = findRawMatches(decodedLowerJoined, compiled, false);
        for (const span of decodedRaw.spans) markDecodedSpan(span.start, span.end);
      }
      const anyVariantHit = findRawMatches(normalized, compiled, true).hits.length > 0;
      if (anyVariantHit && !marked.some(Boolean)) {
        for (let index = 0; index < segments.length; index += 1) {
          const segment = segments[index];
          if (!segment) continue;
          const decoded = decodeHtmlEntities(decodeEscapes(decodePercentOnce(segment)));
          if (findRawMatches(decoded, compiled, true).hits.length > 0) marked[index] = true;
        }
        if (!marked.some(Boolean)) return "<redacted>";
      }
      const output = [];
      for (let index = 0; index < segments.length; index += 1) {
        const segment = segments[index];
        let redact = marked[index];
        if (!redact && segment) {
          const decoded = decodeHtmlEntities(decodeEscapes(decodePercentOnce(segment)));
          redact = findRawMatches(decoded, compiled, true).hits.length > 0
            || findRawMatches(segment, compiled, true).hits.length > 0;
        }
        if (redact) {
          if (output.length === 0 || output[output.length - 1] !== "<redacted>") output.push("<redacted>");
        } else {
          output.push(segment);
        }
      }
      return output.join("/");
    },
    legacyPath(relPath) {
      return isLegacyPath(relPath, compiled);
    },
    legacyFragmentMatches(text) {
      const normalized = toPosix(text).toLowerCase();
      const variants = new Set([normalized]);
      let decoded = normalized;
      for (let round = 0; round < 2 && /%[0-9a-f]{2}/.test(decoded); round += 1) {
        decoded = decodePercentOnce(decoded);
        variants.add(decoded);
      }
      const matched = [];
      const addMatch = (raw) => {
        if (!matched.includes(raw)) matched.push(raw);
      };
      for (const variant of variants) {
        for (const entry of compiled.legacyDirectories) {
          if (findDirectoryTextIndex(variant, entry.lower) >= 0) addMatch(entry.raw);
        }
        for (let index = 0; index < compiled.legacyFragments.length; index += 1) {
          const regex = compiled.legacyFragmentRegexes[index];
          regex.lastIndex = 0;
          if (regex.test(variant)) addMatch(compiled.legacyFragments[index].raw);
        }
      }
      return matched;
    },
  };
}

const TEST_PATH_RE = /(?:^|\/)(?:test|tests|testdata|__tests__|__fixtures__)\/|(?:^|\/)\.playwright-cli\/|(?:^|\/)test_[^/]+\.(?:py|mjs|js|ts)$|\.(?:test|spec)\.[A-Za-z0-9]+$/i;
const ATTRIBUTION_BASENAME_RE = /^(?:licen[cs]e|copying|notice|authors?|contributors?|patents?|third[-_ ]?party)(?:[-_.].*)?$/i;
const BUILD_ARTIFACT_PREFIXES = [
  "product/app/dist-next/",
  "product/app/src-tauri/target/",
  "product/app/src-tauri/binaries/",
  "product/app/target/",
  "product/openlumind_browser/extension-next/",
  "product/app/automation-framework/target/",
  "product/scripts/prompt_v3_oracle/target/",
];

function isNextShippedResource(rel) {
  return NEXT_SHIPPED_RESOURCE_PREFIXES.some((prefix) => rel === prefix.slice(0, -1) || rel.startsWith(prefix));
}

function isShippedResource(rel) {
  return SHIPPED_RESOURCE_PREFIXES.some((prefix) => rel === prefix.slice(0, -1) || rel.startsWith(prefix));
}

function isThirdPartyAttribution(rel) {
  const name = basename(rel);
  const isLicenseLike = ATTRIBUTION_BASENAME_RE.test(name) || /(?:^|\/)licen[cs]es\//i.test(rel);
  if (!isLicenseLike) return false;
  if (/(^|\/)node_modules\//.test(rel)) return true;
  if (/^third[-_ ]?party(?:[-_.]|$)/i.test(name)) return true;
  return /(?:^|\/)(?:bundled_skills|extensions|templates|vendor|third[-_]?party|licen[cs]es)\//i.test(rel);
}

function isBuildArtifact(rel) {
  if (BUILD_ARTIFACT_PREFIXES.some((prefix) => rel === prefix.slice(0, -1) || rel.startsWith(prefix))) return true;
  if (/(?:^|\/)(?:dist-next|extension-next)\//.test(rel)) return true;
  if (/^product\/(?:app|server)\/[^/]+\/dist\//.test(rel)) return true;
  if (/^product\/recon\/frontend_extract\/out[^/]*\//.test(rel)) return true;
  return false;
}

function isHistoryDoc(rel) {
  if (isShippedResource(rel)) return false;
  // Only genuinely historical trees are exempt from blocking. Active design
  // documents and product docs are still product-owned content: exempting all
  // Markdown let stale branding survive in shipped/legal/current docs.
  if (rel.startsWith("design/archive/")) return true;
  if (rel.startsWith("product/recon/")) {
    if (rel.startsWith("product/recon/mse/") || rel.startsWith("product/recon/protocol/")) return false;
    return true;
  }
  if (/^session_log_.*\.(?:md|mdx|txt)$/i.test(rel)) return true;
  if (/(?:^|\/)(?:history|historical)\/[^/]+\.(?:md|mdx|markdown|rst|adoc|txt)$/i.test(rel)) return true;
  return false;
}

function isTestTooling(rel) {
  if (isShippedResource(rel)) return false;
  return TEST_PATH_RE.test(rel);
}

function inferArea(rel) {
  if (rel.includes("/node_modules/") || rel.startsWith("node_modules/")) return "dependencies";
  if (rel.startsWith("product/app/src-next/") || rel.startsWith("product/app/public/") || /^product\/app\/(?:vite\.next|tsconfig\.next|index\.html)/.test(rel)) return "next-frontend";
  if (rel.startsWith("product/app/scripts/") || rel.startsWith("product/scripts/") || rel.startsWith("product/app/test/") || rel.startsWith("product/app/build/")) return "build-scripts";
  if (rel.startsWith("product/app/src-tauri/") || rel.startsWith("product/app/automation-framework/") || rel.startsWith("product/app/gate/")) return "native";
  if (rel.startsWith("product/local_brain_gateway/") || rel.startsWith("product/server/")) return "gateway-and-server";
  if (rel.startsWith("product/openlumind_browser/")) return "browser-extension";
  if (isShippedResource(rel)) return "builtin-resources";
  if (isBuildArtifact(rel)) return "build-output";
  if (rel.startsWith("design/") || rel.startsWith("product/app/docs/")) return "docs-history";
  if (rel.startsWith("product/recon/")) return "recon-history";
  if (rel.startsWith("website/") || rel.startsWith("product/ide/")) return "web-properties";
  if (rel.startsWith("product/app/")) return "app-other";
  return "repo-other";
}

function readJsonSafe(filePath) {
  try {
    return JSON.parse(readFileSync(filePath, "utf8"));
  } catch {
    return null;
  }
}

function parsePackageNameFromNodeModules(rel) {
  const marker = "/node_modules/";
  const index = rel.lastIndexOf(marker);
  if (index < 0) return null;
  const rest = rel.slice(index + marker.length).split("/").filter(Boolean);
  if (rest.length === 0) return null;
  if (rest[0].startsWith(".")) return null;
  if (rest[0].startsWith("@")) return rest.length >= 2 ? `${rest[0]}/${rest[1]}` : null;
  return rest[0];
}

function parsePnpmStorePackage(rel) {
  const marker = "/node_modules/.pnpm/";
  const index = rel.indexOf(marker);
  if (index < 0) return null;
  const encoded = rel.slice(index + marker.length).split("/")[0];
  if (!encoded) return null;
  const withoutPeer = encoded.split("_")[0];
  const at = withoutPeer.lastIndexOf("@");
  if (at <= 0) return null;
  const namePart = withoutPeer.slice(0, at);
  const versionPart = withoutPeer.slice(at + 1);
  if (!namePart || !versionPart) return null;
  if (namePart.startsWith("@")) return namePart.replace("+", "/");
  return namePart;
}

function loadProjectDependencyInfo(root, projectRel) {
  const packagePath = join(root, projectRel, "package.json");
  const lockPath = join(root, projectRel, "package-lock.json");
  const pkg = readJsonSafe(packagePath);
  const lock = readJsonSafe(lockPath);
  const prod = new Set();
  const dev = new Set();
  if (pkg && typeof pkg === "object") {
    for (const field of ["dependencies", "optionalDependencies", "peerDependencies"]) {
      if (pkg[field] && typeof pkg[field] === "object") {
        for (const name of Object.keys(pkg[field])) prod.add(name);
      }
    }
    if (pkg.devDependencies && typeof pkg.devDependencies === "object") {
      for (const name of Object.keys(pkg.devDependencies)) dev.add(name);
    }
  }
  const lockDev = new Map();
  if (lock && typeof lock === "object" && lock.packages && typeof lock.packages === "object") {
    for (const [entryPath, entry] of Object.entries(lock.packages)) {
      if (!entry || typeof entry !== "object") continue;
      const normalized = normalizeRelPath(entryPath);
      if (!normalized.startsWith("node_modules/")) continue;
      const rest = normalized.slice("node_modules/".length);
      if (!rest || rest.includes("/node_modules/")) continue;
      if (rest.startsWith(".")) continue;
      const name = rest.startsWith("@") ? rest.split("/").slice(0, 2).join("/") : rest.split("/")[0];
      if (!name) continue;
      if (entry.dev === true && entry.devOptional !== true) lockDev.set(name, true);
      else lockDev.set(name, false);
    }
  }
  return { prod, dev, lockDev };
}

function resolveDepsProjectRoot(depsAbs, resolvedRoot) {
  const siblingDir = dirname(depsAbs);
  if (existsSync(join(siblingDir, "package.json"))) return siblingDir;
  return join(resolvedRoot, "product/app");
}

function classifyDependency(rel, dependencyCache) {
  if (!/(^|\/)node_modules\//.test(rel)) return null;
  const marker = rel.indexOf("node_modules/");
  const projectRel = marker === 0 ? "" : rel.slice(0, marker - 1);
  let info = dependencyCache.get(projectRel);
  if (!info) {
    if (projectRel === "@deps" && dependencyCache.externalDepsRoot) {
      info = loadProjectDependencyInfo(dependencyCache.externalDepsRoot, "");
    } else {
      info = loadProjectDependencyInfo(dependencyCache.root, projectRel);
    }
    dependencyCache.set(projectRel, info);
  }
  const packageName = parsePackageNameFromNodeModules(rel) ?? parsePnpmStorePackage(rel);
  const firstMarker = rel.indexOf("node_modules/");
  const firstRest = firstMarker >= 0 ? rel.slice(firstMarker + "node_modules/".length).split("/")[0] : "";
  let topPackage = null;
  if (firstRest && !firstRest.startsWith(".")) {
    const after = rel.slice(firstMarker + "node_modules/".length).split("/");
    topPackage = after[0].startsWith("@") ? after.slice(0, 2).join("/") : after[0];
  } else if (firstRest === ".pnpm") {
    topPackage = parsePnpmStorePackage(rel);
  }
  let kind = "production-dependency";
  if (packageName && info.prod.has(packageName)) kind = "production-dependency";
  else if (packageName && info.lockDev.get(packageName) === true) kind = "dev-dependency";
  else if (packageName && info.dev.has(packageName) && info.lockDev.get(packageName) !== false) kind = "dev-dependency";
  else if (topPackage && info.lockDev.get(topPackage) === true && !(packageName && info.prod.has(packageName))) kind = "dev-dependency";
  else if (topPackage && info.dev.has(topPackage) && !(packageName && info.prod.has(packageName)) && packageName !== topPackage) kind = "dev-dependency";
  return {
    classification: kind,
    area: "dependencies",
    blocking: kind === "production-dependency",
  };
}

export function classifyPath(relPath, rulesOrContext = {}) {
  const rel = normalizeRelPath(relPath);
  let context = rulesOrContext;
  let compiled;
  if (context && context.compiled) compiled = context.compiled;
  else if (context && context.tokenMap instanceof Map && Array.isArray(context.patterns)) compiled = context;
  else compiled = compileRules(rulesOrContext);
  // classifyDependency caches per-project package metadata with Map#get/set;
  // a plain object here crashed every node_modules classification.
  let dependencyCache = context && context.dependencyCache instanceof Map ? context.dependencyCache : null;
  if (!dependencyCache) {
    dependencyCache = new Map();
    dependencyCache.root = context?.root ?? DEFAULT_REPO_ROOT;
  } else if (!dependencyCache.root) {
    dependencyCache.root = context?.root ?? DEFAULT_REPO_ROOT;
  }
  context = { ...context, compiled, dependencyCache };
  const area = inferArea(rel);
  if (isThirdPartyAttribution(rel)) {
    return { classification: "third-party-attribution", area, blocking: false };
  }
  if (/(^|\/)node_modules\//.test(rel)) {
    const dependency = classifyDependency(rel, context.dependencyCache);
    if (dependency) return dependency;
  }
  if (isHistoryDoc(rel)) {
    return { classification: "history-docs", area, blocking: false };
  }
  if (isBuildArtifact(rel)) {
    return { classification: "build-artifact", area: "build-output", blocking: true };
  }
  const phase = context?.phase ?? "repo";
  if (phase === "source" || phase === "bundle") {
    if (isNextShippedResource(rel)) {
      return { classification: "active", area: "builtin-resources", blocking: true };
    }
    if (isUnderLegacyDirectory(rel, context.compiled)) {
      return { classification: "frozen-legacy", area, blocking: false };
    }
    if (isShippedResource(rel)) {
      return { classification: "active", area: "builtin-resources", blocking: true };
    }
  } else {
    if (isShippedResource(rel)) {
      return { classification: "active", area: "builtin-resources", blocking: true };
    }
    if (isUnderLegacyDirectory(rel, context.compiled)) {
      return { classification: "frozen-legacy", area, blocking: false };
    }
  }
  if (isTestTooling(rel)) {
    return { classification: "test-tooling", area, blocking: false };
  }
  return { classification: "active", area, blocking: true };
}

const ARCHIVE_PARTIAL_REASONS = new Set([
  "decompressed-size-limit",
  "total-size-limit",
  "member-size-limit",
  "member-limit",
  "archive-depth-limit",
  "archive-corrupt",
  "archive-limit",
  "unsupported-compression",
  "encrypted-member",
  "gunzip-error-or-limit",
  "archive-parse-error",
  "invalid-zip64-directory",
  "invalid-central-directory",
  "corrupt-central-entry",
  "truncated-central-entry",
  "central-directory-incomplete",
  "missing-local-header",
  "truncated-member-data",
  "inflate-error",
  "invalid-tar-size",
  "truncated-tar-member",
]);

const SCRIPT_RUNNERS = new Set([
  "node", "nodejs", "bash", "sh", "zsh", "dash", "python", "python3", "tsx", "ts-node", "deno", "bun",
]);

function isArchivePartialReason(reason, member) {
  return ARCHIVE_PARTIAL_REASONS.has(reason) || (reason === "binary-string-limit" && Boolean(member));
}

function findOwningPackageRoot(fileRel) {
  if (!fileRel) return null;
  const normalized = normalizeRelPath(fileRel);
  const segments = normalized.split("/");
  const nmIndex = segments.lastIndexOf("node_modules");
  if (nmIndex < 0 || nmIndex + 1 >= segments.length) return null;
  const first = segments[nmIndex + 1];
  if (!first || first.startsWith(".")) return null;
  if (first.startsWith("@")) {
    if (nmIndex + 2 >= segments.length) return null;
    return segments.slice(0, nmIndex + 3).join("/");
  }
  return segments.slice(0, nmIndex + 2).join("/");
}

function findRustCrateRoot(fileRel, root) {
  if (!fileRel || extname(fileRel).toLowerCase() !== ".rs") return null;
  const dir = posix.dirname(normalizeRelPath(fileRel));
  if (!dir || dir === ".") return null;
  let current = dir;
  while (current && current !== ".") {
    if (root && existsSync(join(root, current, "Cargo.toml"))) return current;
    const base = posix.basename(current);
    const parent = posix.dirname(current);
    if (base === "src" && parent && parent !== ".") {
      const parentName = posix.basename(parent);
      if (parentName === "src-tauri" || parentName === "automation-framework" || parentName === "server") {
        return parent;
      }
    }
    if (parent === current || parent === ".") break;
    current = parent;
  }
  return null;
}

function readJsoncSafe(filePath) {
  try {
    const raw = readFileSync(filePath, "utf8");
    const stripped = stripCodeComments(raw, { lineComments: true, hashComments: false, htmlComments: false });
    return JSON.parse(stripped.replace(/,\s*([}\]])/g, "$1"));
  } catch {
    return null;
  }
}

function readProjectAliasBases(fileDir, root, cache) {
  const cacheKey = fileDir || ".";
  if (cache && cache.has(cacheKey)) return cache.get(cacheKey);
  const fallback = [fileDir];
  if (!root) {
    if (cache) cache.set(cacheKey, fallback);
    return fallback;
  }
  const preferNext = /(?:^|\/)(?:src-next|dist-next)(?:\/|$)/.test(fileDir);
  const candidates = preferNext
    ? ["tsconfig.next.json", "tsconfig.json", "jsconfig.json"]
    : ["tsconfig.json", "tsconfig.next.json", "jsconfig.json"];
  let current = fileDir;
  const resolvedBases = [];
  let foundConfig = false;
  while (true) {
    for (const name of candidates) {
      const cfgAbs = current ? join(root, current, name) : join(root, name);
      if (!existsSync(cfgAbs)) continue;
      const cfg = readJsoncSafe(cfgAbs);
      if (!cfg || typeof cfg !== "object") continue;
      const compilerOptions = cfg.compilerOptions;
      if (!compilerOptions || typeof compilerOptions !== "object") continue;
      const paths = compilerOptions.paths;
      if (paths && typeof paths === "object") {
        const targets = paths["@/*"] ?? paths["@"];
        if (Array.isArray(targets) && targets.length > 0) {
          const baseUrl = typeof compilerOptions.baseUrl === "string" && compilerOptions.baseUrl.trim() !== ""
            ? compilerOptions.baseUrl.trim()
            : ".";
          const configBase = posix.normalize(current ? posix.join(current, baseUrl) : baseUrl);
          for (const target of targets) {
            if (typeof target !== "string" || !target.trim()) continue;
            const cleaned = target.trim().replace(/\/\*$/, "").replace(/\*$/, "");
            const joined = posix.normalize(configBase && configBase !== "." ? posix.join(configBase, cleaned) : cleaned);
            if (!joined || joined === ".." || joined.startsWith("../") || joined.startsWith("/")) continue;
            resolvedBases.push(joined === "." ? "" : joined);
          }
          foundConfig = resolvedBases.length > 0;
          break;
        }
      }
    }
    if (foundConfig) break;
    if (!current || current === ".") break;
    const parent = posix.dirname(current);
    if (parent === current) break;
    current = parent === "." ? "" : parent;
  }
  const result = foundConfig ? [...new Set(resolvedBases)] : fallback;
  if (cache) cache.set(cacheKey, result);
  return result;
}

function resolvePathCandidates(value, fileRel, context, options = {}) {
  const allowBare = Boolean(options.allowBareDirectory);
  let decoded = decodeHtmlEntities(decodeEscapes(decodePercentOnce(String(value)))).trim();
  for (let round = 0; round < 2 && /%[0-9a-fA-F]{2}/.test(decoded); round += 1) {
    decoded = decodePercentOnce(decoded);
  }
  if (!decoded) return { matched: false, resolvedPaths: [] };
  if (/^(?:[a-z][a-z0-9+.-]*:)?\/\//i.test(decoded) && !decoded.startsWith("file://")) {
    return { matched: false, resolvedPaths: [] };
  }
  if (/^(?:data|blob|about|mailto|tel|javascript|chrome|tauri|asset|node):/i.test(decoded)) {
    return { matched: false, resolvedPaths: [] };
  }
  let pathValue = decoded;
  if (pathValue.startsWith("file://")) {
    try {
      pathValue = decodeURIComponent(new URL(pathValue).pathname);
    } catch {
      pathValue = pathValue.slice("file://".length);
    }
  } else if (/^file:/i.test(pathValue)) {
    // npm/pnpm lockfiles and package manifests reference local directories with
    // `file:./path` or `file:../path` (without `//`).
    pathValue = pathValue.slice("file:".length);
  }
  pathValue = pathValue.replace(/\\/g, "/");
  const explicitlyRelative = pathValue.startsWith("./") || pathValue.startsWith("../");
  const wildcardIndex = pathValue.search(/[*?[]|\$\{/);
  if (wildcardIndex >= 0) {
    const prefix = pathValue.slice(0, wildcardIndex);
    if (!prefix.includes("/")) return { matched: false, resolvedPaths: [] };
    pathValue = prefix.slice(0, prefix.lastIndexOf("/") + 1);
  }
  pathValue = pathValue.replace(/[?#].*$/, "");
  pathValue = posix.normalize(pathValue);
  if (!pathValue || pathValue === ".") return { matched: false, resolvedPaths: [] };

  let aliasRelative = false;
  if (pathValue.startsWith("~/")) return { matched: false, resolvedPaths: [] };
  if (pathValue.startsWith("@/")) {
    aliasRelative = true;
    pathValue = pathValue.slice(2).replace(/^\/+/, "");
    if (!pathValue || pathValue === ".") return { matched: false, resolvedPaths: [] };
  }

  const rootPosix = toPosix(context.root);
  const resolvedPaths = [];
  const checkAbsolute = (absolutePath) => {
    const normalizedAbs = posix.normalize(absolutePath.replace(/\\/g, "/"));
    if (normalizedAbs === rootPosix || normalizedAbs.startsWith(`${rootPosix}/`)) {
      const inner = normalizedAbs === rootPosix ? "" : normalizedAbs.slice(rootPosix.length + 1);
      if (inner) {
        resolvedPaths.push(inner);
        if (isLegacyPath(inner, context.compiled)) return true;
      }
    }
    const lower = normalizedAbs.toLowerCase();
    for (const entry of context.compiled.legacyDirectories) {
      if (pathContainsSegmentSequence(lower, entry.lower)) return true;
    }
    for (const entry of context.compiled.legacyFragments) {
      if (boundaryFragmentMatch(lower, entry.lower)) return true;
    }
    return false;
  };

  if (pathValue.startsWith("/") || /^[a-z]:\//i.test(pathValue)) {
    return { matched: checkAbsolute(pathValue), resolvedPaths };
  }
  if (!allowBare && !explicitlyRelative && !pathValue.includes("/") && !pathValue.startsWith(".") && !/\.[a-z0-9]{1,8}$/i.test(pathValue)) {
    return { matched: false, resolvedPaths };
  }

  // Resolve against the reference's actual owning base rather than spraying
  // app/repo roots onto every file (which misattributed dependency-internal
  // paths, lockfile package entries, template configs and example literals to
  // product/app).
  const fileDir = fileRel ? (posix.dirname(fileRel) === "." ? "" : posix.dirname(fileRel)) : "";
  const pkgRoot = findOwningPackageRoot(fileRel);
  const bases = [];
  if (Array.isArray(options.baseDirs) && options.baseDirs.length > 0) {
    for (const rawBase of options.baseDirs) {
      const normalizedBase = !rawBase || rawBase === "." ? "" : normalizeRelPath(rawBase);
      bases.push(normalizedBase);
    }
  } else if (aliasRelative) {
    if (pkgRoot) {
      bases.push(pkgRoot, fileDir);
    } else {
      bases.push(...readProjectAliasBases(fileDir, context.root, context.aliasBaseCache));
    }
  } else if (explicitlyRelative) {
    bases.push(fileDir);
    if (options.kind === "path-join" && extname(fileRel).toLowerCase() === ".rs") {
      const crateRoot = findRustCrateRoot(fileRel, context.root);
      if (crateRoot) bases.push(crateRoot);
    }
  } else {
    bases.push(fileDir);
    if (pkgRoot) bases.push(pkgRoot);
    bases.push("");
  }

  const uniqueBases = [...new Set(bases)];
  let matched = false;
  for (const base of uniqueBases) {
    const candidate = posix.normalize(base ? posix.join(base, pathValue) : pathValue);
    if (!candidate || candidate === ".." || candidate.startsWith("../") || candidate.startsWith("/")) continue;
    resolvedPaths.push(candidate);
    if (isLegacyPath(candidate, context.compiled)) matched = true;
  }
  return { matched, resolvedPaths: [...new Set(resolvedPaths)] };
}

function stripCodeComments(text, options = {}) {
  const lineComments = options.lineComments ?? true;
  const hashComments = options.hashComments ?? false;
  const htmlComments = options.htmlComments ?? false;
  const chars = text.split("");
  const length = text.length;
  if (htmlComments) {
    let index = 0;
    while ((index = text.indexOf("<!--", index)) >= 0) {
      const end = text.indexOf("-->", index + 4);
      const stop = end < 0 ? length : end + 3;
      for (let i = index; i < stop; i += 1) {
        if (chars[i] !== "\n" && chars[i] !== "\r") chars[i] = " ";
      }
      index = stop;
    }
  }
  let state = "code";
  let quote = "";
  for (let i = 0; i < length; i += 1) {
    const ch = chars[i];
    const next = chars[i + 1];
    if (state === "code") {
      if (lineComments && ch === "/" && next === "/") {
        chars[i] = " ";
        chars[i + 1] = " ";
        i += 2;
        while (i < length && chars[i] !== "\n") {
          if (chars[i] !== "\r") chars[i] = " ";
          i += 1;
        }
        i -= 1;
        continue;
      }
      if (ch === "/" && next === "*") {
        chars[i] = " ";
        chars[i + 1] = " ";
        i += 2;
        while (i < length && !(chars[i] === "*" && chars[i + 1] === "/")) {
          if (chars[i] !== "\n" && chars[i] !== "\r") chars[i] = " ";
          i += 1;
        }
        if (i < length) {
          chars[i] = " ";
          if (i + 1 < length) chars[i + 1] = " ";
          i += 1;
        }
        continue;
      }
      if (hashComments && ch === "#" && (i === 0 || /\s/.test(chars[i - 1]))) {
        while (i < length && chars[i] !== "\n") {
          if (chars[i] !== "\r") chars[i] = " ";
          i += 1;
        }
        i -= 1;
        continue;
      }
      if (ch === '"' || ch === "'" || ch === "`") {
        state = "string";
        quote = ch;
      }
    } else {
      if (ch === "\\") {
        i += 1;
        continue;
      }
      if (ch === quote) state = "code";
    }
  }
  return chars.join("");
}

function looksLikePathValue(value) {
  if (!value || typeof value !== "string") return false;
  const trimmed = value.trim();
  if (!trimmed || /^(?:https?|data|blob|mailto|tel|javascript):/i.test(trimmed)) return false;
  return trimmed.includes("/") || trimmed.includes("\\") || trimmed.startsWith(".") || /\.[A-Za-z0-9]{1,10}$/.test(trimmed);
}

function tokenizeCommand(command) {
  const tokens = [];
  const tokenRe = /"([^"]*)"|'([^']*)'|([^\s]+)/g;
  let match;
  while ((match = tokenRe.exec(command)) !== null) {
    let token = match[1] ?? match[2] ?? match[3] ?? "";
    if (!token || token.startsWith("#")) continue;
    if (token.includes("=") && (token.startsWith("-") || /^[A-Za-z_][A-Za-z0-9_]*=/.test(token))) {
      const equals = token.indexOf("=");
      if (equals >= 0) token = token.slice(equals + 1);
    }
    token = token.replace(/[;&|),]+$/g, "").replace(/^[(]+/, "");
    if (!token || token.startsWith("-")) continue;
    if (!looksLikePathValue(token)) continue;
    tokens.push(token);
  }
  return tokens;
}

function locateValueInText(text, value, cursor) {
  const quoted = JSON.stringify(value);
  let index = text.indexOf(quoted, cursor.pos);
  if (index < 0) index = text.indexOf(quoted);
  if (index < 0) index = text.indexOf(value, cursor.pos);
  if (index < 0) index = text.indexOf(value);
  if (index < 0) return 0;
  cursor.pos = index + Math.max(1, quoted === undefined ? value.length : quoted.length);
  return index;
}

function walkJsonConfig(node, context, output, text, cursor, state = {}) {
  const {
    key = "",
    inPath = false,
    inCommand = false,
    inDirectory = false,
    inAlias = false,
    parentKey = "",
    baseDirs = null,
    fileDir = "",
    inLockPackages = false,
    inLockLinkEntry = false,
  } = state;
  const lowerKey = key.toLowerCase();
  if (typeof node === "string") {
    if (inCommand) {
      pushCommandTokens(node, text, cursor, output, undefined, fileDir);
      return;
    }
    if (inAlias) {
      const entry = { value: node, index: locateValueInText(text, node, cursor), kind: "config-path", length: node.length };
      if (baseDirs) entry.baseDirs = baseDirs;
      output.push(entry);
      return;
    }
    const isLockLinkTarget = inLockPackages && lowerKey === "resolved" && inLockLinkEntry;
    const directoryContext = inDirectory || DIRECTORY_CONFIG_KEYS.has(lowerKey) || isLockLinkTarget;
    if (inPath || directoryContext || looksLikePathValue(node)) {
      const entry = {
        value: node,
        index: locateValueInText(text, node, cursor),
        kind: directoryContext && !looksLikePathValue(node) ? "config-dir" : (lowerKey === "scripts" ? "script-path" : "config-path"),
        length: node.length,
      };
      // In npm lockfile entries, `resolved` (used with `link: true` or
      // `file:...`) is relative to the lockfile directory, while manifest fields
      // (`bin`, `main`, `exports`, etc.) are relative to the package directory.
      if (lowerKey === "resolved" && inLockPackages) {
        entry.baseDirs = [fileDir];
      } else if (baseDirs) {
        entry.baseDirs = baseDirs;
      }
      output.push(entry);
    }
    return;
  }
  if (Array.isArray(node)) {
    for (const item of node) {
      walkJsonConfig(item, context, output, text, cursor, {
        key, inPath, inCommand, inDirectory, inAlias, parentKey, baseDirs, fileDir, inLockPackages, inLockLinkEntry,
      });
    }
    return;
  }
  if (node && typeof node === "object") {
    if (context.isLockfile && parentKey === "" && lowerKey === "packages") {
      for (const [entryPath, entryValue] of Object.entries(node)) {
        const cleanEntry = normalizeRelPath(entryPath);
        const entryBase = !cleanEntry || cleanEntry === "."
          ? fileDir
          : posix.normalize(fileDir ? posix.join(fileDir, cleanEntry) : cleanEntry);
        const isLink = Boolean(entryValue && typeof entryValue === "object" && entryValue.link === true);
        walkJsonConfig(entryValue, context, output, text, cursor, {
          key: entryPath,
          inPath: false,
          inCommand: false,
          inDirectory: false,
          inAlias: false,
          parentKey: "packages",
          baseDirs: [entryBase],
          fileDir,
          inLockPackages: true,
          inLockLinkEntry: isLink,
        });
      }
      return;
    }
    for (const [childKey, childValue] of Object.entries(node)) {
      const lower = childKey.toLowerCase();
      const isScripts = lower === "scripts" && childValue && typeof childValue === "object" && !Array.isArray(childValue);
      if (isScripts) {
        for (const [scriptName, scriptValue] of Object.entries(childValue)) {
          if (typeof scriptValue === "string") {
            pushCommandTokens(scriptValue, text, cursor, output, scriptName, baseDirs ? baseDirs[0] : fileDir);
          } else {
            walkJsonConfig(scriptValue, context, output, text, cursor, {
              key: scriptName, inPath: true, inCommand: false, inDirectory: false, inAlias: false, parentKey: "scripts", baseDirs, fileDir, inLockPackages, inLockLinkEntry,
            });
          }
        }
        continue;
      }
      if (inAlias) {
        if (childKey && childKey.length <= 500) {
          const entry = { value: childKey, index: locateValueInText(text, childKey, cursor), kind: "config-alias", length: childKey.length };
          if (baseDirs) entry.baseDirs = baseDirs;
          output.push(entry);
        }
        walkJsonConfig(childValue, context, output, text, cursor, {
          key: childKey,
          inPath: true,
          inCommand: false,
          inDirectory: false,
          inAlias: true,
          parentKey: key,
          baseDirs,
          fileDir,
          inLockPackages,
          inLockLinkEntry,
        });
        continue;
      }
      const commandValue = inCommand || COMMAND_CONFIG_KEYS.has(lower) || lower.endsWith("command");
      const pathValue = inPath || PATH_CONFIG_KEYS.has(lower) || lower === "alias" || lower === "aliases" || lower === "paths" || lower === "exports" || lower === "workspaces";
      const directoryValue = inDirectory || DIRECTORY_CONFIG_KEYS.has(lower);
      const aliasValue = lower === "alias" || lower === "aliases" || lower === "paths";
      if (pathValue && childKey && childKey.length <= 500 && (looksLikePathValue(childKey) || /[*@~]/.test(childKey))) {
        const entry = { value: childKey, index: locateValueInText(text, childKey, cursor), kind: "config-alias", length: childKey.length };
        if (baseDirs) entry.baseDirs = baseDirs;
        output.push(entry);
      }
      walkJsonConfig(childValue, context, output, text, cursor, {
        key: childKey,
        inPath: pathValue,
        inCommand: commandValue,
        inDirectory: directoryValue,
        inAlias: aliasValue,
        parentKey: key,
        baseDirs,
        fileDir,
        inLockPackages,
        inLockLinkEntry,
      });
    }
  }
}

function pushCommandTokens(command, text, cursor, output, scriptName, fileDir = "") {
  const commandIndex = locateValueInText(text, command, cursor);
  const rawTokens = command.match(/"[^"]*"|'[^']*'|[^\s]+/g) ?? [];
  let scriptDir = null;
  let expectingScript = false;
  let searchFrom = 0;
  for (const rawToken of rawTokens) {
    const clean = rawToken.replace(/^["']|["']$/g, "");
    const bare = clean.replace(/[;&|),]+$/g, "").replace(/^[(]+/, "");
    if (bare === "&&" || bare === "||" || bare === ";" || bare === "|") {
      scriptDir = null;
      expectingScript = false;
      continue;
    }
    if (expectingScript && bare && !bare.startsWith("-")) {
      if (looksLikePathValue(bare) && /\.(?:[cm]?js|[cm]?ts|sh|bash|zsh|py)$/i.test(bare)) {
        const normalizedScript = posix.normalize(fileDir ? posix.join(fileDir, bare) : bare);
        if (normalizedScript && !normalizedScript.startsWith("../") && !normalizedScript.startsWith("/")) {
          const dir = posix.dirname(normalizedScript);
          scriptDir = dir === "." ? "" : dir;
        }
      }
      expectingScript = false;
    } else if (SCRIPT_RUNNERS.has(posix.basename(bare).toLowerCase())) {
      expectingScript = true;
    }
  }
  for (const token of tokenizeCommand(command)) {
    let localIndex = command.indexOf(token, searchFrom);
    if (localIndex < 0) localIndex = command.indexOf(token);
    if (localIndex >= 0) searchFrom = localIndex + token.length;
    const entry = {
      value: token,
      index: commandIndex + Math.max(0, localIndex),
      kind: "script-path",
      length: token.length,
    };
    if (scriptDir !== null) {
      entry.baseDirs = [fileDir, scriptDir];
    }
    if (scriptName) entry.script = scriptName;
    output.push(entry);
  }
}

function extractQuotedCandidates(text, output, kind = "path-string") {
  const re = new RegExp(QUOTED_STRING_RE.source, "g");
  let match;
  while ((match = re.exec(text)) !== null) {
    const value = match[2];
    let candidateKind = kind;
    if (!looksLikePathValue(value) && !value.includes("..")) {
      if (kind !== "config-path") continue;
      const before = text.slice(Math.max(0, match.index - 80), match.index);
      if (!/(?:^|[,{]\s*)(?:outDir|publicDir|assetsDir|staticDir|root|dist|build|source|sources|assets|input|public|static|target|paths|alias|aliases)\s*:\s*$/i.test(before)) continue;
      candidateKind = "config-dir";
    }
    const valueOffset = match.index + match[0].indexOf(value);
    output.push({ value, index: valueOffset, kind: candidateKind, length: match[0].length });
  }
}

function extractBarePathCandidates(text, output, kind = "path-reference") {
  const re = new RegExp(BARE_PATH_TOKEN_RE.source, "g");
  let match;
  while ((match = re.exec(text)) !== null) {
    const token = match[1];
    if (!token || token.startsWith("//") || /^[a-z][a-z0-9+.-]*:\/\//i.test(token)) continue;
    const offset = match.index + match[0].lastIndexOf(token);
    output.push({ value: token, index: offset, kind, length: token.length });
  }
}

function extractJoinCandidates(text, output) {
  let match;
  const joinRe = new RegExp(PATH_JOIN_RE.source, "g");
  while ((match = joinRe.exec(text)) !== null) {
    const args = match[1] ?? match[2] ?? "";
    const parts = [];
    const quoted = new RegExp(QUOTED_STRING_RE.source, "g");
    let item;
    while ((item = quoted.exec(args)) !== null) parts.push(item[2]);
    if (parts.length >= 2) {
      output.push({ value: parts.join("/"), index: match.index, kind: "path-join", length: match[0].length });
    }
  }
  // Rust chains: Path::new("a").join("b")
  const rustChainRe = /\bPath(?:::new)?\s*\(([^)\n]{1,500})\)(?:\s*\.join\s*\(([^)\n]{1,500})\))+/g;
  while ((match = rustChainRe.exec(text)) !== null) {
    const parts = [];
    const quoted = new RegExp(QUOTED_STRING_RE.source, "g");
    let item;
    while ((item = quoted.exec(match[0])) !== null) parts.push(item[2]);
    if (parts.length >= 2) {
      output.push({ value: parts.join("/"), index: match.index, kind: "path-join", length: match[0].length });
    }
  }
  // Python literal division chains: Path("a") / "b"
  const pyChainRe = /\bPath\s*\(([^)\n]{1,500})\)\s*\/\s*(["'])([^"'\n]+)\2(?:\s*\/\s*(["'])([^"'\n]+)\4)*/g;
  while ((match = pyChainRe.exec(text)) !== null) {
    const parts = [];
    let item;
    const quoted = new RegExp(QUOTED_STRING_RE.source, "g");
    while ((item = quoted.exec(match[0])) !== null) parts.push(item[2]);
    if (parts.length >= 2) {
      output.push({ value: parts.join("/"), index: match.index, kind: "path-join", length: match[0].length });
    }
  }
}

function extractJsCandidates(text, fileRel, output) {
  for (const pattern of JS_IMPORT_PATTERNS) {
    const re = new RegExp(pattern.re.source, pattern.re.flags);
    let match;
    while ((match = re.exec(text)) !== null) {
      const value = match[pattern.group];
      if (!value) continue;
      const offset = match.index + Math.max(0, match[0].lastIndexOf(value));
      output.push({ value, index: offset, kind: pattern.kind, length: match[0].length });
    }
  }
  let match;
  const templateRe = new RegExp(JS_TEMPLATE_IMPORT_RE.source, "g");
  while ((match = templateRe.exec(text)) !== null) {
    const prefix = stripTemplateExpressions(match[1]);
    if (!prefix) continue;
    output.push({ value: prefix, index: match.index, kind: "dynamic-import", length: match[0].length });
  }
  const globRe = new RegExp(JS_GLOB_ARRAY_RE.source, "g");
  while ((match = globRe.exec(text)) !== null) {
    const arrayText = match[1];
    const arrayOffset = match.index + match[0].indexOf(arrayText);
    const quoted = new RegExp(QUOTED_STRING_RE.source, "g");
    let item;
    while ((item = quoted.exec(arrayText)) !== null) {
      output.push({
        value: item[2],
        index: arrayOffset + item.index + item[0].indexOf(item[2]),
        kind: "glob",
        length: item[0].length,
      });
    }
  }
  extractJoinCandidates(text, output);
  const isConfigFile = /(?:^|\/)(?:vite|webpack|rollup|esbuild|tailwind|postcss)[^/]*\.config\.[cm]?[jt]s$|(?:^|\/)(?:tsconfig|jsconfig)[^/]*\.json$/i.test(fileRel);
  extractQuotedCandidates(text, output, isConfigFile ? "config-path" : "path-string");
  if (isConfigFile) extractJsAliasKeys(text, output);
}

function findMatchingBrace(text, openIndex) {
  let depth = 0;
  let quote = "";
  for (let index = openIndex; index < text.length; index += 1) {
    const char = text[index];
    if (quote) {
      if (char === "\\") index += 1;
      else if (char === quote) quote = "";
      continue;
    }
    if (char === '"' || char === "'" || char === "`") {
      quote = char;
      continue;
    }
    if (char === "{") depth += 1;
    else if (char === "}") {
      depth -= 1;
      if (depth === 0) return index;
    }
  }
  return -1;
}

function skipJsExpression(text, start, closeIndex) {
  let index = start;
  let depth = 0;
  let quote = "";
  while (index < closeIndex) {
    const char = text[index];
    if (quote) {
      if (char === "\\") index += 2;
      else {
        index += 1;
        if (char === quote) quote = "";
      }
      continue;
    }
    if (char === '"' || char === "'" || char === "`") {
      quote = char;
      index += 1;
      continue;
    }
    if (char === "{" || char === "[" || char === "(") depth += 1;
    else if (char === "}" || char === "]" || char === ")") {
      if (depth === 0) return index;
      depth -= 1;
    } else if (char === "," && depth === 0) {
      return index;
    }
    index += 1;
  }
  return closeIndex;
}

function readJsObjectKey(text, index, closeIndex) {
  const char = text[index];
  if (char === '"' || char === "'") {
    let end = index + 1;
    let value = "";
    while (end < closeIndex) {
      const next = text[end];
      if (next === "\\") {
        if (end + 1 < closeIndex) {
          value += text[end + 1];
          end += 2;
          continue;
        }
        break;
      }
      if (next === char) return { key: value, start: index + 1, end: end + 1 };
      value += next;
      end += 1;
    }
    return null;
  }
  const keyMatch = /^[A-Za-z0-9_$@~*./-]+/.exec(text.slice(index, closeIndex));
  if (!keyMatch) return null;
  return { key: keyMatch[0], start: index, end: index + keyMatch[0].length };
}

function extractJsAliasKeys(text, output) {
  const aliasRe = /\b(?:alias|aliases|paths)\s*:\s*\{/g;
  let match;
  while ((match = aliasRe.exec(text)) !== null) {
    const openIndex = match.index + match[0].lastIndexOf("{");
    const closeIndex = findMatchingBrace(text, openIndex);
    if (closeIndex < 0) continue;
    let index = openIndex + 1;
    while (index < closeIndex) {
      while (index < closeIndex && /[\s,]/.test(text[index])) index += 1;
      if (index >= closeIndex) break;
      if (text.startsWith("...", index)) {
        index = skipJsExpression(text, index, closeIndex);
        continue;
      }
      const parsedKey = readJsObjectKey(text, index, closeIndex);
      if (!parsedKey) {
        index = skipJsExpression(text, index, closeIndex) + 1;
        continue;
      }
      let afterKey = parsedKey.end;
      while (afterKey < closeIndex && /\s/.test(text[afterKey])) afterKey += 1;
      if (text[afterKey] === ":") {
        if (parsedKey.key) {
          output.push({
            value: parsedKey.key,
            index: parsedKey.start,
            kind: "config-alias",
            length: parsedKey.key.length,
          });
        }
        index = skipJsExpression(text, afterKey + 1, closeIndex);
        if (text[index] === ",") index += 1;
        continue;
      }
      index = parsedKey.end;
    }
  }
}

function extractCssCandidates(text, output) {
  let match;
  const urlRe = new RegExp(CSS_URL_RE.source, CSS_URL_RE.flags);
  while ((match = urlRe.exec(text)) !== null) {
    const value = match[2].trim();
    if (!value || value.startsWith("#") || value.startsWith("data:")) continue;
    output.push({ value, index: match.index + match[0].indexOf(match[2]), kind: "css-url", length: match[0].length });
  }
  const importRe = new RegExp(CSS_IMPORT_RE.source, CSS_IMPORT_RE.flags);
  while ((match = importRe.exec(text)) !== null) {
    const value = match[2].trim();
    if (!value) continue;
    output.push({ value, index: match.index + match[0].indexOf(match[2]), kind: "css-import", length: match[0].length });
  }
}

function extractHtmlCandidates(text, output) {
  const attrRe = new RegExp(HTML_ATTR_RE.source, HTML_ATTR_RE.flags);
  let match;
  while ((match = attrRe.exec(text)) !== null) {
    const attrName = match[0].slice(0, match[0].indexOf("=")).trim().toLowerCase();
    // HTML_ATTR_RE has three value capture groups: double-quoted, single-quoted
    // and unquoted. Reading match[2] alone dropped double-quoted src/href.
    const raw = match[1] ?? match[2] ?? match[3];
    if (!raw) continue;
    const afterEquals = match[0].indexOf("=") + 1;
    const baseOffset = match.index + Math.max(0, match[0].indexOf(raw, afterEquals));
    if (attrName === "srcset") {
      let searchFrom = 0;
      for (const part of raw.split(",")) {
        const candidate = part.trim().split(/\s+/)[0];
        if (!candidate) continue;
        const localIndex = raw.indexOf(candidate, searchFrom);
        const candidateIndex = localIndex >= 0 ? localIndex : 0;
        if (localIndex >= 0) searchFrom = localIndex + candidate.length;
        output.push({
          value: candidate,
          index: baseOffset + candidateIndex,
          kind: "html-attr",
          length: candidate.length,
        });
      }
    } else {
      output.push({ value: raw, index: baseOffset, kind: "html-attr", length: raw.length });
    }
  }
}

function extractJsonCandidates(text, output, rel = "") {
  let parsed = null;
  try {
    parsed = JSON.parse(text);
  } catch {
    parsed = null;
  }
  if (parsed !== null) {
    const fileDir = rel ? (posix.dirname(rel) === "." ? "" : posix.dirname(rel)) : "";
    const isLockfile = (basename(rel).toLowerCase() === "package-lock.json" || basename(rel).toLowerCase() === "npm-shrinkwrap.json")
      || (parsed && typeof parsed === "object" && !Array.isArray(parsed) && parsed.packages && typeof parsed.packages === "object" && !Array.isArray(parsed.packages) && Number.isInteger(parsed.lockfileVersion));
    const cursor = { pos: 0 };
    walkJsonConfig(parsed, { isLockfile }, output, text, cursor, { fileDir });
    return;
  }
  extractQuotedCandidates(text, output, "config-path");
  extractBarePathCandidates(text, output, "config-path");
}

function collectShellCdBaseDirs(text, fileDir) {
  const transitions = [{ offset: 0, dir: fileDir }];
  const lines = text.split("\n");
  let offset = 0;
  let currentDir = fileDir;
  for (const rawLine of lines) {
    const trimmed = rawLine.trim();
    // Skip subshell commands like `( cd app && ... )` that do not change the
    // outer script's working directory.
    if (!trimmed.startsWith("(") && !trimmed.includes("&&") && !trimmed.startsWith("#")) {
      const m = /^cd\s+(?:--\s+)?(.+?)(?:\s*;.*)?$/.exec(trimmed);
      if (m) {
        let rawTarget = (m[1] ?? "").trim();
        if ((rawTarget.startsWith('"') && rawTarget.endsWith('"')) || (rawTarget.startsWith("'") && rawTarget.endsWith("'"))) {
          rawTarget = rawTarget.slice(1, -1).trim();
        }
        let nextDir = null;
        const scriptRel = /^\$\(\s*dirname\s+(?:--\s+)?(?:"?(?:\$0|\$\{BASH_SOURCE\[0\]\})"?)\s*\)(?:\/(.*))?$/.exec(rawTarget);
        if (scriptRel) {
          const tail = scriptRel[1] ?? ".";
          const joined = posix.normalize(fileDir ? posix.join(fileDir, tail) : tail);
          if (joined && joined !== ".." && !joined.startsWith("../") && !joined.startsWith("/")) {
            nextDir = joined === "." ? "" : joined;
          }
        } else if (rawTarget && !rawTarget.includes("$") && !rawTarget.startsWith("/")) {
          const joined = posix.normalize(currentDir ? posix.join(currentDir, rawTarget) : rawTarget);
          if (joined && joined !== ".." && !joined.startsWith("../") && !joined.startsWith("/")) {
            nextDir = joined === "." ? "" : joined;
          }
        }
        if (nextDir !== null && nextDir !== currentDir) {
          currentDir = nextDir;
          transitions.push({ offset, dir: currentDir });
        }
      }
    }
    offset += rawLine.length + 1;
  }
  return transitions;
}

function shellDirAt(transitions, offset) {
  let active = transitions[0]?.dir ?? "";
  for (const entry of transitions) {
    if (entry.offset <= offset) active = entry.dir;
    else break;
  }
  return active;
}

function collectBuildCandidates(strippedText, rel, output) {
  const ext = extname(rel).toLowerCase();
  if ([".js", ".jsx", ".mjs", ".cjs", ".ts", ".tsx", ".mts", ".cts", ".html", ".htm", ".vue", ".svelte"].includes(ext)) {
    extractJsCandidates(strippedText, rel, output);
  }
  if ([".css", ".scss", ".sass", ".less"].includes(ext)) extractCssCandidates(strippedText, output);
  if ([".html", ".htm", ".vue", ".svelte", ".svg"].includes(ext)) extractHtmlCandidates(strippedText, output);
  if (ext === ".json" || ext === ".jsonc") {
    extractJsonCandidates(strippedText, output, rel);
  }
  if ([".sh", ".bash", ".zsh", ".py", ".spec", ".rs", ".toml", ".yaml", ".yml", ".cfg", ".ini", ".conf", ".ps1", ".bat", ".cmd"].includes(ext)) {
    const startLen = output.length;
    if (ext === ".rs") {
      const incRe = new RegExp(RUST_INCLUDE_RE.source, RUST_INCLUDE_RE.flags);
      let incMatch;
      while ((incMatch = incRe.exec(strippedText)) !== null) {
        const value = incMatch[2];
        if (!value) continue;
        const offset = incMatch.index + incMatch[0].indexOf(value);
        output.push({ value, index: offset, kind: "rust-include", length: incMatch[0].length });
      }
    }
    extractQuotedCandidates(strippedText, output, isBuildConfigLike(rel) ? "config-path" : "path-string");
    extractBarePathCandidates(strippedText, output, isBuildConfigLike(rel) ? "script-path" : "path-reference");
    extractJoinCandidates(strippedText, output);
    if (ext === ".sh" || ext === ".bash" || ext === ".zsh") {
      const fileDir = rel ? (posix.dirname(rel) === "." ? "" : posix.dirname(rel)) : "";
      const transitions = collectShellCdBaseDirs(strippedText, fileDir);
      if (transitions.length > 1) {
        for (let i = startLen; i < output.length; i += 1) {
          const entry = output[i];
          const cwd = shellDirAt(transitions, entry.index ?? 0);
          if (cwd !== fileDir) {
            const isExplicit = entry.value.startsWith("./") || entry.value.startsWith("../");
            entry.baseDirs = isExplicit ? [cwd] : [cwd, ""];
          }
        }
      }
    }
  }
}

function isBuildConfigLike(rel) {
  return /(?:^|\/)(?:scripts?|build|config|specs?|setup|install|package|vite|tauri|tsconfig)[^/]*\//i.test(rel)
    || /(?:^|\/)(?:build|setup|install|afterPack|beforeBuild|package)[^/]*\.(?:sh|[cm]?[jt]s|py|rs|toml|json)$/i.test(rel)
    || /\.(?:spec|toml|yaml|yml|json)$/i.test(rel);
}

function normalizeBuildKindToCategory(kind) {
  return new Set([
    "import", "dynamic-import", "require", "glob", "asset-url", "css-url", "css-import",
    "html-attr", "config-path", "config-dir", "config-alias", "script-path", "path-join", "script-command",
    "rust-include",
  ]).has(kind)
    ? "build-input"
    : "legacy-path";
}

function countRegexMatches(regex, text) {
  let count = 0;
  regex.lastIndex = 0;
  let match;
  while ((match = regex.exec(text)) !== null) {
    if (!match[0]) {
      regex.lastIndex += 1;
      continue;
    }
    count += 1;
  }
  return count;
}

function countLegacyMatches(text, compiled) {
  const lower = toPosix(String(text ?? "")).toLowerCase();
  const counts = new Map();
  for (const entry of compiled.legacyDirectories) {
    const count = countDirectoryTextMatches(lower, entry.lower);
    if (count > 0) counts.set(entry.raw, Math.max(counts.get(entry.raw) ?? 0, count));
  }
  for (let index = 0; index < compiled.legacyFragments.length; index += 1) {
    const entry = compiled.legacyFragments[index];
    const count = countRegexMatches(compiled.legacyFragmentRegexes[index], lower);
    if (count > 0) counts.set(entry.raw, Math.max(counts.get(entry.raw) ?? 0, count));
  }
  return counts;
}

function countLegacyMatchesAcrossVariants(text, compiled) {
  const combined = new Map();
  for (const variant of buildPathVariants(String(text ?? ""))) {
    for (const [raw, count] of countLegacyMatches(variant, compiled)) {
      combined.set(raw, Math.max(combined.get(raw) ?? 0, count));
    }
  }
  return combined;
}

function recordCoveredFragments(map, rel, startLine, endLine, counts) {
  if (counts.size === 0) return;
  const singleLine = startLine === endLine;
  for (let line = startLine; line <= endLine; line += 1) {
    const mapKey = `${rel}\u0000${line}`;
    let lineMap = map.get(mapKey);
    if (!lineMap) {
      lineMap = new Map();
      map.set(mapKey, lineMap);
    }
    for (const [raw, count] of counts) {
      const existing = lineMap.get(raw) ?? 0;
      lineMap.set(raw, singleLine ? existing + count : Math.max(existing, count));
    }
  }
}

const GENERIC_BUILD_CANDIDATE_KINDS = new Set(["path-string", "path-reference"]);

function candidateSpan(candidate) {
  if (!Number.isInteger(candidate.index) || candidate.index < 0) return null;
  const rawLength = Number.isInteger(candidate.length) && candidate.length > 0
    ? candidate.length
    : candidate.value.length;
  return { start: candidate.index, end: candidate.index + Math.max(1, rawLength) };
}

function spansOverlap(a, b) {
  return a.start < b.end && b.start < a.end;
}

function scanBuildInputs(strippedText, rel, classification, context, coveredFragments, lineMeta = null) {
  if (classification.classification === "history-docs" || classification.classification === "third-party-attribution") return;
  const candidates = [];
  collectBuildCandidates(strippedText, rel, candidates);
  const validCandidates = candidates.filter((candidate) => candidate && typeof candidate.value === "string");
  const specificSpans = validCandidates
    .filter((candidate) => !GENERIC_BUILD_CANDIDATE_KINDS.has(candidate.kind))
    .map((candidate) => ({ kind: candidate.kind, span: candidateSpan(candidate) }))
    .filter((entry) => entry.span !== null);
  const lineStarts = splitLinesWithStarts(strippedText);
  const seen = new Set();
  const acceptedSpecificSpans = [];
  for (const candidate of validCandidates) {
    // The same literal is often found twice (a dedicated import matcher and
    // the generic quoted-string matcher). Dedupe by position and value so one
    // import edge is not counted once as build-input and again as path-string.
    const span = candidateSpan(candidate);
    const isGeneric = GENERIC_BUILD_CANDIDATE_KINDS.has(candidate.kind);
    if (isGeneric && span && specificSpans.some((entry) => spansOverlap(span, entry.span))) continue;
    const key = `${candidate.index}|${candidate.value}`;
    if (seen.has(key)) continue;
    seen.add(key);
    const line = lineNumberAt(lineStarts, candidate.index);
    const column = columnAt(lineStarts, candidate.index);
    const lineStatus = lineMeta ? lineMeta.get(line) : null;
    if (lineStatus && lineStatus.kind === "excluded-script") continue;
    if (lineStatus && lineStatus.kind === "optional-disabled-dep") continue;
    const isGuardLiteral = lineStatus && lineStatus.kind === "guard-denylist" && candidate.kind !== "rust-include";
    const resolved = resolvePathCandidates(candidate.value, rel, context, {
      allowBareDirectory: candidate.kind === "config-dir" || candidate.kind === "config-alias",
      baseDirs: candidate.baseDirs,
      kind: candidate.kind,
    });
    if (!isGuardLiteral && classification.blocking && classification.area !== "docs-history") {
      for (const resolvedPath of resolved.resolvedPaths) {
        if (context.referencedHistoryPaths && isHistoryDoc(resolvedPath)) {
          context.referencedHistoryPaths.add(resolvedPath);
        }
        if (context.referencedFrozenPaths && isUnderLegacyDirectory(resolvedPath, context.compiled)) {
          context.referencedFrozenPaths.add(resolvedPath);
        }
      }
    }
    if (!resolved.matched) continue;
    if (!isGeneric && span) {
      const duplicate = acceptedSpecificSpans.some((entry) => entry.kind === candidate.kind && spansOverlap(span, entry.span));
      if (duplicate) continue;
      acceptedSpecificSpans.push({ kind: candidate.kind, span });
    }
    const candidateLength = Number.isInteger(candidate.length) && candidate.length > 0
      ? candidate.length
      : candidate.value.length;
    const endLine = lineNumberAt(lineStarts, Math.min(strippedText.length, Math.max(candidate.index, candidate.index + candidateLength - 1)));
    const category = normalizeBuildKindToCategory(candidate.kind);
    recordCoveredFragments(
      coveredFragments,
      rel,
      line,
      Math.max(line, endLine),
      countLegacyMatchesAcrossVariants(candidate.value, context.compiled),
    );
    const entryCls = isGuardLiteral ? "guard-denylist" : classification.classification;
    const entryBlocking = isGuardLiteral ? false : classification.blocking;
    context.store.add({
      category,
      kind: candidate.kind,
      rule: isGuardLiteral ? "guard-denylist" : "legacy-path",
      file: rel,
      line,
      column,
      classification: entryCls,
      area: classification.area,
      blocking: entryBlocking,
      occurrences: 1,
    });
    if (isGuardLiteral && context.guardDenylistRecords) {
      context.guardDenylistRecords.push({
        file: rel,
        line,
        category,
        reason: lineStatus.reason,
      });
    }
  }
}

function scanLegacyTextReferences(lineVariants, rel, line, classification, ctx, coveredFragments, lineStatus = null, member = null) {
  const covered = coveredFragments.get(`${rel}\u0000${line}`) ?? new Map();
  const lineCounts = new Map();
  for (const variant of lineVariants) {
    const counts = countLegacyMatches(variant, ctx.compiled);
    for (const [raw, count] of counts) {
      lineCounts.set(raw, Math.max(lineCounts.get(raw) ?? 0, count));
    }
  }
  let uncovered = 0;
  for (const [raw, count] of lineCounts) {
    const already = covered.get(raw) ?? 0;
    if (count > already) uncovered += count - already;
  }
  if (uncovered === 0) return;
  const isGuardLiteral = lineStatus && lineStatus.kind === "guard-denylist";
  ctx.store.add({
    category: "legacy-path",
    kind: "text-reference",
    rule: isGuardLiteral ? "guard-denylist" : "legacy-path",
    file: rel,
    ...(member ? { member } : {}),
    line,
    column: 1,
    classification: isGuardLiteral ? "guard-denylist" : classification.classification,
    area: classification.area,
    blocking: isGuardLiteral ? false : classification.blocking,
    occurrences: uncovered,
  });
  if (isGuardLiteral && ctx.guardDenylistRecords) {
    ctx.guardDenylistRecords.push({
      file: rel,
      line,
      category: "legacy-path",
      reason: lineStatus.reason,
    });
  }
}

function isZipBuffer(buffer) {
  return buffer.length >= 4 && buffer[0] === 0x50 && buffer[1] === 0x4b && (buffer[2] === 0x03 || buffer[2] === 0x05 || buffer[2] === 0x07) && (buffer[3] === 0x04 || buffer[3] === 0x06 || buffer[3] === 0x08);
}

function isGzipBuffer(buffer) {
  return buffer.length >= 2 && buffer[0] === 0x1f && buffer[1] === 0x8b;
}

function isTarBuffer(buffer) {
  if (buffer.length < 512) return false;
  const magic = buffer.subarray(257, 262).toString("ascii");
  return magic === "ustar";
}

function findZipEocd(buffer) {
  const min = Math.max(0, buffer.length - 65557);
  for (let index = buffer.length - 22; index >= min; index -= 1) {
    if (buffer.readUInt32LE(index) === 0x06054b50) return index;
  }
  return -1;
}

function parseZip64Extra(extra, needs, initial) {
  let offset = 0;
  while (offset + 4 <= extra.length) {
    const id = extra.readUInt16LE(offset);
    const size = extra.readUInt16LE(offset + 2);
    offset += 4;
    if (offset + size > extra.length) break;
    if (id === 0x0001) {
      let cursor = offset;
      const result = { ...initial };
      if (needs.uncompressed && cursor + 8 <= offset + size) {
        result.uncompressedSize = Number(extra.readBigUInt64LE(cursor));
        cursor += 8;
      }
      if (needs.compressed && cursor + 8 <= offset + size) {
        result.compressedSize = Number(extra.readBigUInt64LE(cursor));
        cursor += 8;
      }
      if (needs.localOffset && cursor + 8 <= offset + size) {
        result.localOffset = Number(extra.readBigUInt64LE(cursor));
      }
      return result;
    }
    offset += size;
  }
  return initial;
}

function decodeZipName(buffer, flags) {
  let decoded = buffer.toString("utf8");
  // Without the UTF-8 flag, legacy ZIP tools write latin1 names. The decoded
  // string offset is not the byte offset once multi-byte sequences appear, so
  // fall back on the whole name instead of patching replacement characters.
  if (!(flags & 0x0800) && decoded.includes("\uFFFD")) decoded = buffer.toString("latin1");
  return decoded.replace(/\0.*$/, "");
}

function createArchiveBudget(limits = null) {
  return {
    members: 0,
    totalBytes: 0,
    partial: false,
    maxMembers: limits?.maxMembers ?? MAX_ARCHIVE_MEMBERS,
    maxMemberBytes: limits?.maxMemberBytes ?? MAX_ARCHIVE_MEMBER_BYTES,
    maxTotalBytes: limits?.maxTotalBytes ?? MAX_ARCHIVE_TOTAL_BYTES,
  };
}

function recordArchivePartial(ctx, rel, member, reason, classification = null) {
  if (ctx.counters.archivePartials >= 500) return;
  ctx.counters.archivePartials += 1;
  recordPartial(ctx, rel, member ?? null, reason, classification);
}

function scanArchiveMemberName(memberName, archiveRel, classification, ctx, kind = "archive-member") {
  if (!memberName) return;
  const decoded = decodeHtmlEntities(decodeEscapes(decodePercentOnce(memberName)));
  const matches = findRawMatches(decoded, ctx.compiled, true).hits;
  for (const hit of matches) {
    ctx.store.add({
      category: hit.category,
      kind,
      rule: hit.ruleId,
      file: archiveRel,
      member: memberName,
      line: null,
      column: null,
      classification: classification.classification,
      area: classification.area,
      blocking: classification.blocking,
      occurrences: hit.occurrences,
    });
  }
  const legacy = ctx.matcher.legacyFragmentMatches(decoded);
  if (legacy.length > 0) {
    ctx.store.add({
      category: "legacy-path",
      kind,
      rule: "legacy-path",
      file: archiveRel,
      member: memberName,
      line: null,
      column: null,
      classification: classification.classification,
      area: classification.area,
      blocking: classification.blocking,
      occurrences: legacy.length,
    });
  }
}

function parseZipArchive(buffer, archiveRel, parentMember, classification, ctx, depth, budget) {
  const eocd = findZipEocd(buffer);
  if (eocd < 0) return false;
  let entries = buffer.readUInt16LE(eocd + 10);
  let centralSize = buffer.readUInt32LE(eocd + 12);
  let centralOffset = buffer.readUInt32LE(eocd + 16);
  if (entries === 0xffff || centralSize === 0xffffffff || centralOffset === 0xffffffff) {
    const locator = eocd - 20;
    if (locator >= 0 && buffer.readUInt32LE(locator) === 0x07064b50) {
      const zip64Offset = Number(buffer.readBigUInt64LE(locator + 8));
      if (zip64Offset >= 0 && zip64Offset + 56 <= buffer.length && buffer.readUInt32LE(zip64Offset) === 0x06064b50) {
        entries = Number(buffer.readBigUInt64LE(zip64Offset + 32));
        centralSize = Number(buffer.readBigUInt64LE(zip64Offset + 40));
        centralOffset = Number(buffer.readBigUInt64LE(zip64Offset + 48));
      } else {
        recordArchivePartial(ctx, archiveRel, parentMember, "invalid-zip64-directory");
        return false;
      }
    }
  }
  if (centralOffset < 0 || centralOffset + centralSize > buffer.length || entries > MAX_ARCHIVE_MEMBERS) {
    recordArchivePartial(ctx, archiveRel, parentMember, entries > MAX_ARCHIVE_MEMBERS ? "member-limit" : "invalid-central-directory");
    return false;
  }
  ctx.counters.archivesScanned += 1;
  let offset = centralOffset;
  let processed = 0;
  while (offset + 46 <= buffer.length && processed < Math.min(entries, MAX_ARCHIVE_MEMBERS)) {
    if (buffer.readUInt32LE(offset) !== 0x02014b50) {
      recordArchivePartial(ctx, archiveRel, parentMember, "corrupt-central-entry");
      break;
    }
    const flags = buffer.readUInt16LE(offset + 8);
    const method = buffer.readUInt16LE(offset + 10);
    let compressedSize = buffer.readUInt32LE(offset + 20);
    let uncompressedSize = buffer.readUInt32LE(offset + 24);
    const nameLen = buffer.readUInt16LE(offset + 28);
    const extraLen = buffer.readUInt16LE(offset + 30);
    const commentLen = buffer.readUInt16LE(offset + 32);
    let localOffset = buffer.readUInt32LE(offset + 42);
    const needs = {
      uncompressed: uncompressedSize === 0xffffffff,
      compressed: compressedSize === 0xffffffff,
      localOffset: localOffset === 0xffffffff,
    };
    if (needs.uncompressed || needs.compressed || needs.localOffset) {
      const extraStart = offset + 46 + nameLen;
      const extraEnd = extraStart + extraLen;
      if (extraEnd <= buffer.length) {
        const values = parseZip64Extra(buffer.subarray(extraStart, extraEnd), needs, { compressedSize, uncompressedSize, localOffset });
        compressedSize = values.compressedSize;
        uncompressedSize = values.uncompressedSize;
        localOffset = values.localOffset;
      }
    }
    if (offset + 46 + nameLen > buffer.length) {
      recordArchivePartial(ctx, archiveRel, parentMember, "truncated-central-entry");
      break;
    }
    const memberName = parentMember ? `${parentMember}!${decodeZipName(buffer.subarray(offset + 46, offset + 46 + nameLen), flags)}` : decodeZipName(buffer.subarray(offset + 46, offset + 46 + nameLen), flags);
    offset += 46 + nameLen + extraLen + commentLen;
    processed += 1;
    budget.members += 1;
    if (budget.members > MAX_ARCHIVE_MEMBERS) {
      recordArchivePartial(ctx, archiveRel, parentMember, "member-limit");
      budget.partial = true;
      break;
    }
    scanArchiveMemberName(memberName, archiveRel, classification, ctx);
    if ((flags & 0x0001) !== 0) {
      recordArchivePartial(ctx, archiveRel, memberName, "encrypted-member");
      continue;
    }
    if (method !== 0 && method !== 8) {
      recordArchivePartial(ctx, archiveRel, memberName, "unsupported-compression");
      continue;
    }
    if (uncompressedSize > MAX_ARCHIVE_MEMBER_BYTES || budget.totalBytes + uncompressedSize > MAX_ARCHIVE_TOTAL_BYTES) {
      recordArchivePartial(ctx, archiveRel, memberName, "decompressed-size-limit");
      continue;
    }
    if (localOffset < 0 || localOffset + 30 > buffer.length || buffer.readUInt32LE(localOffset) !== 0x04034b50) {
      recordArchivePartial(ctx, archiveRel, memberName, "missing-local-header");
      continue;
    }
    const localNameLen = buffer.readUInt16LE(localOffset + 26);
    const localExtraLen = buffer.readUInt16LE(localOffset + 28);
    const dataStart = localOffset + 30 + localNameLen + localExtraLen;
    const dataEnd = dataStart + compressedSize;
    if (dataStart < 0 || dataEnd > buffer.length) {
      recordArchivePartial(ctx, archiveRel, memberName, "truncated-member-data");
      continue;
    }
    const compressed = buffer.subarray(dataStart, dataEnd);
    let memberData;
    try {
      memberData = method === 0 ? compressed : inflateRawSync(compressed, { maxOutputLength: MAX_ARCHIVE_MEMBER_BYTES });
    } catch {
      recordArchivePartial(ctx, archiveRel, memberName, "inflate-error");
      continue;
    }
    budget.totalBytes += memberData.length;
    if (budget.totalBytes > MAX_ARCHIVE_TOTAL_BYTES) {
      recordArchivePartial(ctx, archiveRel, memberName, "total-size-limit");
      budget.partial = true;
      break;
    }
    scanBufferContent(memberData, archiveRel, memberName, classification, ctx, depth + 1, budget);
  }
  if (processed < entries) recordArchivePartial(ctx, archiveRel, parentMember, "central-directory-incomplete");
  return true;
}

function extractTarString(header, start, length) {
  const slice = header.subarray(start, start + length);
  const nullAt = slice.indexOf(0);
  return (nullAt >= 0 ? slice.subarray(0, nullAt) : slice).toString("utf8");
}

function parseTarSize(field) {
  const text = field.toString("ascii").replace(/\0.*$/, "").trim();
  if (!text) return 0;
  if (field[0] & 0x80) return null;
  if (!/^[0-7]+$/.test(text)) return null;
  const value = Number.parseInt(text, 8);
  return Number.isFinite(value) ? value : null;
}

function parsePaxPath(data) {
  const text = data.toString("utf8");
  for (const line of text.split("\n")) {
    const space = line.indexOf(" ");
    if (space < 0) continue;
    const lengthText = line.slice(0, space);
    if (!/^\d+$/.test(lengthText)) continue;
    const record = line.slice(space + 1);
    if (record.startsWith("path=")) return record.slice(5);
  }
  return null;
}

function parseTarArchive(buffer, archiveRel, parentMember, classification, ctx, depth, budget) {
  if (!isTarBuffer(buffer)) return false;
  ctx.counters.archivesScanned += 1;
  let offset = 0;
  let pendingLongName = null;
  let pendingPaxName = null;
  let zeroBlocks = 0;
  while (offset + 512 <= buffer.length) {
    const header = buffer.subarray(offset, offset + 512);
    if (header.every((byte) => byte === 0)) {
      zeroBlocks += 1;
      offset += 512;
      if (zeroBlocks >= 2) break;
      continue;
    }
    zeroBlocks = 0;
    const name = extractTarString(header, 0, 100);
    const prefix = extractTarString(header, 345, 155);
    const size = parseTarSize(header.subarray(124, 136));
    const type = String.fromCharCode(header[156] || 48);
    if (size === null || size < 0) {
      recordArchivePartial(ctx, archiveRel, parentMember, "invalid-tar-size");
      break;
    }
    const dataStart = offset + 512;
    const dataEnd = dataStart + size;
    if (dataEnd > buffer.length) {
      recordArchivePartial(ctx, archiveRel, parentMember, "truncated-tar-member");
      break;
    }
    const data = buffer.subarray(dataStart, dataEnd);
    offset = dataStart + Math.ceil(size / 512) * 512;
    if (type === "L") {
      pendingLongName = data.toString("utf8").replace(/\0.*$/, "");
      continue;
    }
    if (type === "x" || type === "g") {
      const paxName = parsePaxPath(data);
      if (paxName) pendingPaxName = paxName;
      continue;
    }
    const fullName = pendingPaxName ?? pendingLongName ?? (prefix ? `${prefix}/${name}` : name);
    pendingPaxName = null;
    pendingLongName = null;
    if (!fullName) continue;
    budget.members += 1;
    if (budget.members > MAX_ARCHIVE_MEMBERS) {
      recordArchivePartial(ctx, archiveRel, parentMember, "member-limit");
      break;
    }
    const memberName = parentMember ? `${parentMember}!${fullName}` : fullName;
    scanArchiveMemberName(memberName, archiveRel, classification, ctx);
    if (type === "5") continue;
    if (size > MAX_ARCHIVE_MEMBER_BYTES || budget.totalBytes + size > MAX_ARCHIVE_TOTAL_BYTES) {
      recordArchivePartial(ctx, archiveRel, memberName, "member-size-limit");
      continue;
    }
    budget.totalBytes += data.length;
    scanBufferContent(data, archiveRel, memberName, classification, ctx, depth + 1, budget);
  }
  return true;
}

function parseGzipArchive(buffer, archiveRel, parentMember, classification, ctx, depth, budget) {
  if (!isGzipBuffer(buffer)) return false;
  ctx.counters.archivesScanned += 1;
  let data;
  try {
    data = gunzipSync(buffer, { maxOutputLength: MAX_ARCHIVE_TOTAL_BYTES });
  } catch {
    recordArchivePartial(ctx, archiveRel, parentMember, "gunzip-error-or-limit");
    return true;
  }
  if (budget.totalBytes + data.length > MAX_ARCHIVE_TOTAL_BYTES) {
    recordArchivePartial(ctx, archiveRel, parentMember, "total-size-limit");
    return true;
  }
  budget.totalBytes += data.length;
  const childName = parentMember ? `${parentMember}!gunzip` : "gunzip";
  scanBufferContent(data, archiveRel, childName, classification, ctx, depth + 1, budget);
  return true;
}

function extractStringRuns(buffer) {
  const runs = [];
  const maxChars = MAX_STRING_BYTES;
  const maxRunChars = 65536;
  const overlapChars = 128;
  let extracted = 0;
  let truncated = false;
  const addRun = (text, offset, encoding) => {
    if (text.length < MIN_BINARY_STRING_LENGTH) return true;
    if (extracted >= maxChars) {
      truncated = true;
      return false;
    }
    const remaining = maxChars - extracted;
    const clipped = text.length > remaining ? text.slice(0, remaining) : text;
    if (clipped.length < text.length) truncated = true;
    runs.push({ text: clipped, offset, encoding });
    extracted += clipped.length;
    if (extracted >= maxChars) {
      truncated = true;
      return false;
    }
    return true;
  };
  let start = -1;
  for (let index = 0; index <= buffer.length; index += 1) {
    if (extracted >= maxChars) {
      truncated = true;
      break;
    }
    const byte = index < buffer.length ? buffer[index] : 0;
    const printable = byte >= 0x20 && byte <= 0x7e;
    if (printable) {
      if (start < 0) start = index;
      if (index - start + 1 >= maxRunChars) {
        if (!addRun(buffer.subarray(start, index + 1).toString("latin1"), start, "ascii")) break;
        start = Math.max(start, index + 1 - overlapChars);
      }
    } else if (start >= 0) {
      if (!addRun(buffer.subarray(start, index).toString("latin1"), start, "ascii")) break;
      start = -1;
    }
  }
  for (const startParity of [0, 1]) {
    for (const endian of ["le", "be"]) {
      if (extracted >= maxChars) {
        truncated = true;
        break;
      }
      const encoding = `utf16${endian}-${startParity}`;
      let runStart = -1;
      let chars = [];
      for (let index = startParity; index + 1 < buffer.length; index += 2) {
        if (extracted >= maxChars) {
          truncated = true;
          break;
        }
        const low = buffer[index];
        const high = buffer[index + 1];
        const printable = endian === "le" ? high === 0 && low >= 0x20 && low <= 0x7e : low === 0 && high >= 0x20 && high <= 0x7e;
        const charByte = endian === "le" ? low : high;
        if (printable) {
          if (runStart < 0) runStart = index;
          chars.push(String.fromCharCode(charByte));
          if (chars.length >= maxRunChars) {
            if (!addRun(chars.join(""), runStart, encoding)) break;
            chars = chars.slice(-overlapChars);
            runStart = index + 2 - chars.length * 2;
          }
        } else if (runStart >= 0) {
          if (!addRun(chars.join(""), runStart, encoding)) break;
          runStart = -1;
          chars = [];
        }
      }
      if (runStart >= 0 && chars.length > 0) addRun(chars.join(""), runStart, encoding);
    }
  }
  runs.sort((a, b) => a.offset - b.offset);
  return { runs, truncated };
}

function isProbablyBinary(buffer, rel) {
  const ext = extname(rel).toLowerCase();
  if (BINARY_EXTENSIONS.has(ext)) return true;
  if (buffer.length >= 2 && ((buffer[0] === 0xff && buffer[1] === 0xfe) || (buffer[0] === 0xfe && buffer[1] === 0xff))) return false;
  const limit = Math.min(buffer.length, 8192);
  for (let index = 0; index < limit; index += 1) {
    if (buffer[index] === 0) return true;
  }
  return false;
}

function findCoveringVerifiedRange(byteStart, byteEnd, verifiedRanges) {
  if (!verifiedRanges || verifiedRanges.length === 0) return null;
  if (!Number.isInteger(byteStart) || !Number.isInteger(byteEnd) || byteEnd <= byteStart) return null;
  for (const range of verifiedRanges) {
    if (byteStart >= range.start && byteEnd <= range.end) return range;
  }
  return null;
}

function findPatternRangesInFile(abs, size, anchorList) {
  if (!anchorList || anchorList.length === 0 || size <= 0) return [];
  const maxLen = anchorList.reduce((max, item) => Math.max(max, item.length), 0);
  if (size < anchorList.reduce((min, item) => Math.min(min, item.length), maxLen)) return [];
  const found = [];
  let fd;
  try {
    fd = openSync(abs, "r");
  } catch {
    return [];
  }
  const chunkBytes = 2 * 1024 * 1024;
  const overlap = Math.min(size, maxLen - 1);
  const buf = Buffer.allocUnsafe(chunkBytes + overlap);
  let filePos = 0;
  let carry = 0;
  try {
    while (filePos < size) {
      const toRead = Math.min(chunkBytes, size - filePos);
      const n = readSync(fd, buf, carry, toRead, filePos);
      if (n <= 0) break;
      const total = carry + n;
      const view = buf.subarray(0, total);
      const basePos = filePos - carry;
      for (const item of anchorList) {
        if (total < item.length) continue;
        let searchFrom = 0;
        while (searchFrom + item.length <= total) {
          const idx = view.indexOf(item.prefix, searchFrom);
          if (idx < 0 || idx + item.length > total) break;
          const start = basePos + idx;
          const candidate = view.subarray(idx, idx + item.length);
          const actualSha = createHash("sha256").update(candidate).digest("hex");
          if (digestsEqual(actualSha, item.sha256)) {
            found.push({
              start,
              end: start + item.length,
              classification: item.classification,
              label: item.label,
              sha256: item.sha256,
            });
          }
          searchFrom = idx + 1;
        }
      }
      filePos += n;
      if (filePos < size && overlap > 0) {
        const keep = Math.min(overlap, total);
        buf.copy(buf, 0, total - keep, total);
        carry = keep;
      } else {
        carry = 0;
      }
    }
  } finally {
    closeSync(fd);
  }
  found.sort((a, b) => a.start - b.start || b.end - a.end);
  return found;
}

function collectPlaintextHashes(dirAbs) {
  const map = new Map();
  if (!dirAbs || !existsSync(dirAbs)) return map;
  const walk = (cur) => {
    let entries;
    try { entries = readdirSync(cur, { withFileTypes: true }); } catch { return; }
    for (const entry of entries) {
      const full = join(cur, entry.name);
      if (entry.isDirectory()) walk(full);
      else if (entry.isFile()) {
        try {
          const raw = readFileSync(full);
          const digest = createHash("sha256").update(raw).digest("hex");
          if (!map.has(digest)) map.set(digest, full);
        } catch {
          // Ignore unreadable dist entry; mismatch keeps fail-closed.
        }
      }
    }
  };
  walk(dirAbs);
  return map;
}

function loadVerifiedCodegenBrotliAssets(assetsDir, distDir, classification, ctx) {
  if (!assetsDir || !distDir || !existsSync(assetsDir) || !existsSync(distDir)) return [];
  const distHashes = collectPlaintextHashes(distDir);
  if (distHashes.size === 0) return [];
  let names;
  try {
    names = readdirSync(assetsDir).sort(compareText);
  } catch {
    return [];
  }
  const verified = [];
  let totalDecompressed = 0;
  for (const name of names) {
    const full = join(assetsDir, name);
    let st;
    try { st = lstatSync(full); } catch { continue; }
    if (!st.isFile() || st.size < MIN_CODEGEN_BROTLI_MATCH_BYTES || st.size > MAX_CODEGEN_BROTLI_ASSET_BYTES) {
      continue;
    }
    let compressed;
    try { compressed = readFileSync(full); } catch { continue; }
    const remaining = MAX_CODEGEN_BROTLI_TOTAL_BYTES - totalDecompressed;
    if (remaining <= 0) break;
    let decompressed;
    try {
      decompressed = brotliDecompressSync(compressed, { maxOutputLength: Math.min(MAX_CODEGEN_BROTLI_ASSET_BYTES, remaining) });
    } catch {
      continue;
    }
    totalDecompressed += decompressed.length;
    const plainSha = createHash("sha256").update(decompressed).digest("hex");
    if (!distHashes.has(plainSha)) {
      // Fail-closed: cannot prove compressed stream came from dist-next plaintext.
      continue;
    }
    const distFile = distHashes.get(plainSha);
    const assetLabel = normalizeRelPath(relative(distDir, distFile)) || name;
    // Re-scan decompressed plaintext so any prohibited word injected before compression still blocks!
    if (isProbablyBinary(decompressed, assetLabel)) {
      scanBinaryContent(decompressed, assetLabel, `codegen-brotli:${name}`, classification, ctx);
    } else {
      scanTextContent(decompressed.toString("utf8"), assetLabel, classification, ctx, plainSha);
    }
    verified.push({
      prefix: compressed.subarray(0, 16),
      length: compressed.length,
      sha256: createHash("sha256").update(compressed).digest("hex"),
      classification: "compressed-verified-asset",
      label: `tauri-codegen:${assetLabel}`,
    });
  }
  return verified;
}

function getVerifiedAnchorsForMachO(ctx) {
  const anchors = [
    {
      prefix: RFC7932_BROTLI_DICT_PREFIX,
      length: RFC7932_BROTLI_DICT_BYTES,
      sha256: RFC7932_BROTLI_DICT_SHA256,
      classification: "third-party-static-dict",
      label: "RFC7932-kBrotliDictionary",
    },
  ];
  if (ctx.verifiedCodegenAssets && ctx.verifiedCodegenAssets.length > 0) {
    anchors.push(...ctx.verifiedCodegenAssets);
  }
  return anchors;
}

function matchCoveringRangeForRule(spans, ruleCategory, ruleId, runOffset, byteWidth, verifiedRanges) {
  if (!verifiedRanges || verifiedRanges.length === 0) return null;
  const matching = [];
  for (const span of spans) {
    if (!span.hits.some((h) => h.category === ruleCategory && h.ruleId === ruleId)) continue;
    if (!Number.isInteger(span.start) || !Number.isInteger(span.end) || span.end <= span.start) return null;
    matching.push(span);
  }
  if (matching.length === 0) return null;
  let chosen = null;
  for (const span of matching) {
    const cov = findCoveringVerifiedRange(
      runOffset + span.start * byteWidth,
      runOffset + span.end * byteWidth,
      verifiedRanges,
    );
    if (!cov) return null;
    chosen = chosen ?? cov;
  }
  return chosen;
}

function matchCoveringRangeForLegacyFragments(text, matchedFragments, compiled, runOffset, byteWidth, verifiedRanges) {
  if (!verifiedRanges || verifiedRanges.length === 0 || matchedFragments.length === 0) return null;
  const lower = text.toLowerCase();
  let chosen = null;
  for (let i = 0; i < compiled.legacyFragments.length; i += 1) {
    const entry = compiled.legacyFragments[i];
    if (!matchedFragments.includes(entry.value) && !matchedFragments.includes(entry.lower)) continue;
    const regex = compiled.legacyFragmentRegexes[i];
    regex.lastIndex = 0;
    let m;
    let sawAny = false;
    while ((m = regex.exec(lower)) !== null) {
      if (!m[0]) { regex.lastIndex += 1; continue; }
      sawAny = true;
      const cov = findCoveringVerifiedRange(
        runOffset + m.index * byteWidth,
        runOffset + (m.index + m[0].length) * byteWidth,
        verifiedRanges,
      );
      if (!cov) return null;
      chosen = chosen ?? cov;
    }
    if (!sawAny) return null;
  }
  return chosen;
}

function resolveTrustedRuntimeClassification(memberName, memberData, baseCls, ctx, archiveRel) {
  const byMember = ctx.compiled?.trustedRuntimeByMember;
  if (!byMember || byMember.size === 0 || !memberName || !Buffer.isBuffer(memberData)) {
    return { classification: baseCls, guardDenylistCategories: null, entry: null };
  }
  const candidates = byMember.get(memberName);
  if (!candidates || candidates.length === 0) {
    return { classification: baseCls, guardDenylistCategories: null, entry: null };
  }
  const actualSha = createHash("sha256").update(memberData).digest("hex");
  for (const entry of candidates) {
    if (memberData.length === entry.size && digestsEqual(actualSha, entry.sha256)) {
      if (entry.kind === "third-party-runtime") {
        return {
          classification: {
            classification: "third-party-runtime",
            area: baseCls.area,
            blocking: false,
          },
          guardDenylistCategories: null,
          entry,
        };
      }
      if (entry.kind === "guard-denylist") {
        // Compiled guard denylist module (e.g. frozen_entry_next): only legacy-path literals may downgrade.
        return {
          classification: baseCls,
          guardDenylistCategories: new Set(["legacy-path"]),
          entry,
        };
      }
    }
  }
  return { classification: baseCls, guardDenylistCategories: null, entry: null };
}

function scanBinaryStringRun(text, offset, encoding, rel, member, classification, ctx, verifiedRanges = null, guardMeta = null) {
  if (!text || text.length < MIN_BINARY_STRING_LENGTH) return;
  const byteWidth = encoding.startsWith("utf16") ? 2 : 1;
  const rawMatch = findRawMatches(text, ctx.compiled, true);
  const matches = rawMatch.hits;
  for (const hit of matches) {
    const covRange = matchCoveringRangeForRule(rawMatch.spans, hit.category, hit.ruleId, offset, byteWidth, verifiedRanges);
    const guardAllowed = !covRange && guardMeta?.guardDenylistCategories?.has(hit.category);
    const clsName = covRange ? covRange.classification : (guardAllowed ? "guard-denylist" : classification.classification);
    const blocking = (covRange || guardAllowed) ? false : classification.blocking;
    const rule = covRange ? covRange.classification : (guardAllowed ? "guard-denylist" : hit.ruleId);
    ctx.store.add({
      category: hit.category,
      kind: "binary-string",
      rule,
      file: rel,
      member,
      line: null,
      column: null,
      offset,
      classification: clsName,
      area: classification.area,
      blocking,
      occurrences: hit.occurrences,
    });
    if (covRange && ctx.verifiedRangeRecords) {
      ctx.verifiedRangeRecords.push({
        file: rel,
        offset,
        category: hit.category,
        classification: covRange.classification,
        label: covRange.label,
        occurrences: hit.occurrences,
      });
    } else if (guardAllowed && ctx.guardDenylistRecords) {
      ctx.guardDenylistRecords.push({
        file: `${rel}!${member}`,
        line: null,
        category: hit.category,
        reason: guardMeta.entry?.reason ?? "trusted-guard-denylist-member",
      });
    } else if (clsName === "third-party-runtime" && ctx.thirdPartyRuntimeRecords) {
      ctx.thirdPartyRuntimeRecords.push({
        file: member ? `${rel}!${member}` : rel,
        category: hit.category,
        occurrences: hit.occurrences,
      });
    }
  }
  const legacy = ctx.matcher.legacyFragmentMatches(text);
  if (legacy.length > 0) {
    const covRange = matchCoveringRangeForLegacyFragments(text, legacy, ctx.compiled, offset, byteWidth, verifiedRanges);
    const guardAllowed = !covRange && guardMeta?.guardDenylistCategories?.has("legacy-path");
    const clsName = covRange ? covRange.classification : (guardAllowed ? "guard-denylist" : classification.classification);
    const blocking = (covRange || guardAllowed) ? false : classification.blocking;
    const rule = covRange ? covRange.classification : (guardAllowed ? "guard-denylist" : "legacy-path");
    ctx.store.add({
      category: "legacy-path",
      kind: "binary-string",
      rule,
      file: rel,
      member,
      line: null,
      column: null,
      offset,
      classification: clsName,
      area: classification.area,
      blocking,
      occurrences: 1,
    });
    if (covRange && ctx.verifiedRangeRecords) {
      ctx.verifiedRangeRecords.push({
        file: rel,
        offset,
        category: "legacy-path",
        classification: covRange.classification,
        label: covRange.label,
        occurrences: 1,
      });
    } else if (guardAllowed && ctx.guardDenylistRecords) {
      ctx.guardDenylistRecords.push({
        file: `${rel}!${member}`,
        line: null,
        category: "legacy-path",
        reason: guardMeta.entry?.reason ?? "trusted-guard-denylist-member",
      });
    } else if (clsName === "third-party-runtime" && ctx.thirdPartyRuntimeRecords) {
      ctx.thirdPartyRuntimeRecords.push({
        file: member ? `${rel}!${member}` : rel,
        category: "legacy-path",
        occurrences: 1,
      });
    }
  }
}

function scanBinaryContent(buffer, rel, member, classification, ctx, guardMeta = null) {
  const { runs, truncated } = extractStringRuns(buffer);
  if (truncated) {
    recordPartial(ctx, rel, member, "binary-string-limit", classification);
  }
  const seen = new Set();
  for (const run of runs) {
    const offsetKey = `${run.encoding}:${run.offset}`;
    if (seen.has(offsetKey)) continue;
    seen.add(offsetKey);
    scanBinaryStringRun(run.text, run.offset, run.encoding, rel, member, classification, ctx, null, guardMeta);
  }
}

function hasAnyMachOMagic(buffer) {
  if (!Buffer.isBuffer(buffer) || buffer.length < 4) return false;
  const magicLE = buffer.readUInt32LE(0);
  const magicBE = buffer.readUInt32BE(0);
  return magicLE === MH_MAGIC_64
    || magicLE === MH_CIGAM_64
    || magicLE === MH_MAGIC_32
    || magicLE === MH_CIGAM_32
    || magicBE === FAT_MAGIC
    || magicBE === FAT_MAGIC_64;
}

function validateThinMachOHeaderFromFd(fd, sliceOffset, sliceSize) {
  if (sliceSize < 28) return false;
  const head = Buffer.alloc(Math.min(32, sliceSize));
  if (readSync(fd, head, 0, head.length, sliceOffset) !== head.length) return false;
  const magicLE = head.readUInt32LE(0);
  let is64 = false;
  let bigEndian = false;
  if (magicLE === MH_MAGIC_64) {
    is64 = true;
    bigEndian = false;
  } else if (magicLE === MH_CIGAM_64) {
    is64 = true;
    bigEndian = true;
  } else if (magicLE === MH_MAGIC_32) {
    is64 = false;
    bigEndian = false;
  } else if (magicLE === MH_CIGAM_32) {
    is64 = false;
    bigEndian = true;
  } else {
    return false;
  }
  const headerSize = is64 ? 32 : 28;
  if (sliceSize < headerSize || head.length < headerSize) return false;
  const readU32 = bigEndian ? (buf, off) => buf.readUInt32BE(off) : (buf, off) => buf.readUInt32LE(off);
  const filetype = readU32(head, 12);
  const ncmds = readU32(head, 16);
  const sizeofcmds = readU32(head, 20);
  if (filetype !== MH_EXECUTE) return false;
  if (ncmds === 0 || ncmds > MAX_MACHO_LOAD_COMMANDS) return false;
  if (sizeofcmds < 8 || sizeofcmds > MAX_MACHO_HEADER_BYTES) return false;
  if (headerSize + sizeofcmds > sliceSize) return false;

  const cmds = Buffer.alloc(sizeofcmds);
  if (readSync(fd, cmds, 0, sizeofcmds, sliceOffset + headerSize) !== sizeofcmds) return false;
  let offset = 0;
  for (let index = 0; index < ncmds; index += 1) {
    if (offset + 8 > sizeofcmds) return false;
    const cmdsize = readU32(cmds, offset + 4);
    if (cmdsize < 8 || cmdsize % 4 !== 0 || offset + cmdsize > sizeofcmds) return false;
    offset += cmdsize;
  }
  return offset === sizeofcmds;
}

function isExecutableMachOFile(abs, size) {
  if (!Number.isFinite(size) || size < 28) return false;
  let fd;
  try {
    fd = openSync(abs, "r");
  } catch {
    return false;
  }
  try {
    const head = Buffer.alloc(8);
    if (readSync(fd, head, 0, 8, 0) !== 8) return false;
    const magicBE = head.readUInt32BE(0);
    if (magicBE === FAT_MAGIC || magicBE === FAT_MAGIC_64) {
      const isFat64 = magicBE === FAT_MAGIC_64;
      const nfat = head.readUInt32BE(4);
      if (nfat === 0 || nfat > MAX_FAT_ARCHES) return false;
      const entrySize = isFat64 ? 32 : 20;
      const tableEnd = 8 + nfat * entrySize;
      if (tableEnd > size) return false;
      const table = Buffer.alloc(nfat * entrySize);
      if (readSync(fd, table, 0, table.length, 8) !== table.length) return false;
      for (let index = 0; index < nfat; index += 1) {
        const off = index * entrySize;
        const sliceOffset = isFat64 ? Number(table.readBigUInt64BE(off + 8)) : table.readUInt32BE(off + 8);
        const sliceSize = isFat64 ? Number(table.readBigUInt64BE(off + 16)) : table.readUInt32BE(off + 12);
        if (!Number.isSafeInteger(sliceOffset) || !Number.isSafeInteger(sliceSize)) return false;
        if (sliceOffset < tableEnd || sliceSize < 28 || sliceOffset + sliceSize > size) return false;
        if (!validateThinMachOHeaderFromFd(fd, sliceOffset, sliceSize)) return false;
      }
      return true;
    }
    return validateThinMachOHeaderFromFd(fd, 0, size);
  } catch {
    return false;
  } finally {
    closeSync(fd);
  }
}

function scanMachOFileStreaming(abs, rel, size, classification, ctx) {
  const maxRunChars = 65536;
  const overlapChars = 128;
  let extracted = 0;
  let truncated = false;
  const verifiedRanges = findPatternRangesInFile(abs, size, getVerifiedAnchorsForMachO(ctx));

  const makeState = (encoding, byteWidth) => ({ encoding, byteWidth, startOffset: -1, text: "" });
  const asciiState = makeState("ascii", 1);
  const le0 = makeState("utf16le-0", 2);
  const be0 = makeState("utf16be-0", 2);
  const le1 = makeState("utf16le-1", 2);
  const be1 = makeState("utf16be-1", 2);

  const emitText = (text, offset, encoding) => {
    if (text.length < MIN_BINARY_STRING_LENGTH) return true;
    if (extracted >= MAX_STREAM_STRING_BYTES) {
      truncated = true;
      return false;
    }
    const remaining = MAX_STREAM_STRING_BYTES - extracted;
    const clipped = text.length > remaining ? text.slice(0, remaining) : text;
    if (clipped.length < text.length) truncated = true;
    scanBinaryStringRun(clipped, offset, encoding, rel, null, classification, ctx, verifiedRanges);
    extracted += clipped.length;
    if (extracted >= MAX_STREAM_STRING_BYTES) {
      truncated = true;
      return false;
    }
    return true;
  };

  const flushState = (state) => {
    if (state.startOffset >= 0 && state.text.length > 0) {
      const ok = emitText(state.text, state.startOffset, state.encoding);
      state.startOffset = -1;
      state.text = "";
      return ok;
    }
    state.startOffset = -1;
    state.text = "";
    return !truncated;
  };

  const appendSpan = (state, span, absStart) => {
    if (!span) return !truncated;
    if (state.startOffset < 0) state.startOffset = absStart;
    state.text += span;
    while (state.text.length >= maxRunChars) {
      if (!emitText(state.text.slice(0, maxRunChars), state.startOffset, state.encoding)) {
        state.startOffset = -1;
        state.text = "";
        return false;
      }
      const keepFrom = maxRunChars - overlapChars;
      state.startOffset += keepFrom * state.byteWidth;
      state.text = state.text.slice(keepFrom);
    }
    return !truncated;
  };

  const stepUtf16Pair = (low, high, pairOffset, leState, beState) => {
    const isLe = high === 0 && low >= 0x20 && low <= 0x7e;
    const isBe = low === 0 && high >= 0x20 && high <= 0x7e;
    if (isLe) {
      if (!appendSpan(leState, String.fromCharCode(low), pairOffset)) return false;
    } else if (leState.startOffset >= 0) {
      if (!flushState(leState)) return false;
    }
    if (isBe) {
      if (!appendSpan(beState, String.fromCharCode(high), pairOffset)) return false;
    } else if (beState.startOffset >= 0) {
      if (!flushState(beState)) return false;
    }
    return true;
  };

  let fd;
  try {
    fd = openSync(abs, "r");
  } catch {
    ctx.counters.unreadableFiles += 1;
    recordPartial(ctx, rel, null, "read-error", classification);
    return;
  }

  ctx.counters.binaryFiles += 1;
  const chunkBuf = Buffer.allocUnsafe(Math.min(STREAM_CHUNK_BYTES, Math.max(1, size)));
  let filePos = 0;
  let totalRead = 0;
  let chunks = 0;
  let p0Pending = null;
  let p1Pending = null;
  let p1Started = false;

  try {
    while (filePos < size && !truncated) {
      chunks += 1;
      if (chunks > MAX_STREAM_CHUNKS) {
        truncated = true;
        break;
      }
      const toRead = Math.min(chunkBuf.length, size - filePos);
      let bytesRead;
      try {
        bytesRead = readSync(fd, chunkBuf, 0, toRead, filePos);
      } catch {
        ctx.counters.unreadableFiles += 1;
        recordPartial(ctx, rel, null, "read-error", classification);
        return;
      }
      if (bytesRead <= 0) {
        if (filePos < size) {
          ctx.counters.unreadableFiles += 1;
          recordPartial(ctx, rel, null, "read-error", classification);
          return;
        }
        break;
      }
      const slice = chunkBuf.subarray(0, bytesRead);
      const baseOffset = filePos;

      // ASCII pass with contiguous span slicing for speed.
      let runStart = -1;
      for (let i = 0; i < bytesRead; i += 1) {
        const b = slice[i];
        if (b >= 0x20 && b <= 0x7e) {
          if (runStart < 0) runStart = i;
        } else if (runStart >= 0) {
          if (!appendSpan(asciiState, slice.subarray(runStart, i).toString("latin1"), baseOffset + runStart)) break;
          if (!flushState(asciiState)) break;
          runStart = -1;
        }
      }
      if (!truncated && runStart >= 0) {
        appendSpan(asciiState, slice.subarray(runStart, bytesRead).toString("latin1"), baseOffset + runStart);
      }

      // UTF-16 parity 0 pass (both LE and BE).
      if (!truncated) {
        let p0Idx = 0;
        if (p0Pending !== null && bytesRead > 0) {
          if (!stepUtf16Pair(p0Pending, slice[0], baseOffset - 1, le0, be0)) {
            truncated = true;
          }
          p0Pending = null;
          p0Idx = 1;
        }
        for (; !truncated && p0Idx + 1 < bytesRead; p0Idx += 2) {
          if (!stepUtf16Pair(slice[p0Idx], slice[p0Idx + 1], baseOffset + p0Idx, le0, be0)) break;
        }
        if (!truncated && p0Idx < bytesRead) p0Pending = slice[p0Idx];
      }

      // UTF-16 parity 1 pass (both LE and BE).
      if (!truncated) {
        let p1Idx = 0;
        if (!p1Started) {
          p1Idx = 1;
          p1Started = true;
        } else if (p1Pending !== null && bytesRead > 0) {
          if (!stepUtf16Pair(p1Pending, slice[0], baseOffset - 1, le1, be1)) {
            truncated = true;
          }
          p1Pending = null;
          p1Idx = 1;
        }
        for (; !truncated && p1Idx + 1 < bytesRead; p1Idx += 2) {
          if (!stepUtf16Pair(slice[p1Idx], slice[p1Idx + 1], baseOffset + p1Idx, le1, be1)) break;
        }
        if (!truncated && p1Idx < bytesRead) p1Pending = slice[p1Idx];
      }

      filePos += bytesRead;
      totalRead += bytesRead;
    }

    if (!truncated) {
      for (const state of [asciiState, le0, be0, le1, be1]) {
        if (!flushState(state)) break;
      }
    }
  } finally {
    closeSync(fd);
  }

  ctx.counters.bytesScanned += totalRead;
  if (truncated) {
    recordPartial(ctx, rel, null, "binary-string-limit", classification);
  }
}

function locatePyInstallerArchive(buffer) {
  if (!Buffer.isBuffer(buffer) || buffer.length < PYINSTALLER_MAGIC.length) {
    return { kind: "none" };
  }
  const searchStart = Math.max(0, buffer.length - MAX_PYINSTALLER_COOKIE_SEARCH_BYTES);
  const relIdx = buffer.subarray(searchStart).lastIndexOf(PYINSTALLER_MAGIC);
  if (relIdx < 0) return { kind: "none" };
  const cookieStart = searchStart + relIdx;
  const cookieEnd = cookieStart + PYINSTALLER_COOKIE_BYTES;
  const isMachO = hasAnyMachOMagic(buffer);
  if (!isMachO && cookieEnd !== buffer.length) {
    return { kind: "none" };
  }
  if (cookieEnd > buffer.length) {
    return { kind: "corrupt", reason: "archive-corrupt" };
  }

  let sigOff = buffer.length;
  let cmdsEnd = 0;
  if (cookieEnd < buffer.length) {
    const layout = parseMachOSigningLayout(buffer);
    if (!layout) return { kind: "corrupt", reason: "archive-corrupt" };
    if (cookieEnd > layout.codeSig.dataoff || layout.codeSig.dataoff - cookieEnd > 16) {
      return { kind: "corrupt", reason: "archive-corrupt" };
    }
    sigOff = layout.codeSig.dataoff;
  }
  if (buffer.length >= 32 && buffer.readUInt32LE(0) === MH_MAGIC_64) {
    cmdsEnd = 32 + buffer.readUInt32LE(20);
  }

  const pkgLen = buffer.readUInt32BE(cookieStart + 8);
  const tocPos = buffer.readUInt32BE(cookieStart + 12);
  const tocLen = buffer.readUInt32BE(cookieStart + 16);
  const pyvers = buffer.readUInt32BE(cookieStart + 20);

  if (tocLen > MAX_PYINSTALLER_TOC_BYTES) {
    return { kind: "corrupt", reason: "archive-limit" };
  }
  if (pkgLen < PYINSTALLER_COOKIE_BYTES || pkgLen > cookieEnd) {
    return { kind: "corrupt", reason: "archive-corrupt" };
  }
  if (tocPos + tocLen + PYINSTALLER_COOKIE_BYTES !== pkgLen) {
    return { kind: "corrupt", reason: "archive-corrupt" };
  }
  const archiveStart = cookieEnd - pkgLen;
  if (archiveStart < 0 || archiveStart < cmdsEnd || archiveStart + tocPos + tocLen !== cookieStart) {
    return { kind: "corrupt", reason: "archive-corrupt" };
  }
  if (pyvers < 20 || pyvers >= 1000) {
    return { kind: "corrupt", reason: "archive-corrupt" };
  }
  return {
    kind: "valid",
    archiveStart,
    cookieStart,
    cookieEnd,
    pkgLen,
    tocPos,
    tocLen,
    pyvers,
    sigOff,
  };
}

function readPythonMarshal(buffer) {
  let cursor = 0;
  let objects = 0;
  const refs = [];

  const readByte = () => {
    if (cursor + 1 > buffer.length) throw new Error("marshal-eof");
    return buffer[cursor++];
  };
  const readU32 = () => {
    if (cursor + 4 > buffer.length) throw new Error("marshal-eof");
    const v = buffer.readUInt32LE(cursor);
    cursor += 4;
    return v;
  };
  const readI32 = () => {
    if (cursor + 4 > buffer.length) throw new Error("marshal-eof");
    const v = buffer.readInt32LE(cursor);
    cursor += 4;
    return v;
  };
  const readSlice = (len) => {
    if (len < 0 || cursor + len > buffer.length) throw new Error("marshal-eof");
    const s = buffer.subarray(cursor, cursor + len);
    cursor += len;
    return s;
  };

  const readObject = (depth) => {
    if (depth > MAX_MARSHAL_DEPTH) throw new Error("marshal-depth");
    objects += 1;
    if (objects > MAX_MARSHAL_OBJECTS) throw new Error("marshal-limit");
    const rawCode = readByte();
    const flagRef = (rawCode & 0x80) !== 0;
    const code = rawCode & 0x7f;
    let refIndex = -1;
    const reserveRef = (placeholder) => {
      if (flagRef) {
        refIndex = refs.length;
        refs.push(placeholder);
      }
    };
    const setRef = (val) => {
      if (refIndex >= 0) refs[refIndex] = val;
      return val;
    };

    switch (code) {
      case 0x4e: return null; // 'N' None
      case 0x46: return false; // 'F' False
      case 0x54: return true; // 'T' True
      case 0x69: { // 'i' int32
        reserveRef(0);
        return setRef(readI32());
      }
      case 0x6c: { // 'l' long
        reserveRef(0);
        const ndigits = readI32();
        const absDigits = Math.abs(ndigits);
        if (absDigits > 4) throw new Error("marshal-long-limit");
        let acc = 0n;
        for (let i = 0; i < absDigits; i += 1) {
          if (cursor + 2 > buffer.length) throw new Error("marshal-eof");
          const digit = BigInt(buffer.readUInt16LE(cursor));
          cursor += 2;
          acc += digit << BigInt(15 * i);
        }
        if (ndigits < 0) acc = -acc;
        const asNum = Number(acc);
        if (!Number.isSafeInteger(asNum)) throw new Error("marshal-long-range");
        return setRef(asNum);
      }
      case 0x7a: // 'z' short_ascii
      case 0x5a: { // 'Z' short_ascii_interned
        reserveRef("");
        const len = readByte();
        return setRef(readSlice(len).toString("latin1"));
      }
      case 0x61: // 'a' ascii
      case 0x41: { // 'A' ascii_interned
        reserveRef("");
        const len = readU32();
        return setRef(readSlice(len).toString("latin1"));
      }
      case 0x75: // 'u' unicode
      case 0x74: { // 't' interned
        reserveRef("");
        const len = readU32();
        return setRef(readSlice(len).toString("utf8"));
      }
      case 0x73: { // 's' bytes
        reserveRef(Buffer.alloc(0));
        const len = readU32();
        return setRef(readSlice(len));
      }
      case 0x29: { // ')' small_tuple
        const count = readByte();
        const arr = new Array(count);
        reserveRef(arr);
        for (let i = 0; i < count; i += 1) arr[i] = readObject(depth + 1);
        return arr;
      }
      case 0x28: // '(' tuple
      case 0x5b: { // '[' list
        const count = readU32();
        if (count > MAX_MARSHAL_OBJECTS) throw new Error("marshal-limit");
        const arr = new Array(count);
        reserveRef(arr);
        for (let i = 0; i < count; i += 1) arr[i] = readObject(depth + 1);
        return arr;
      }
      case 0x7b: { // '{' dict
        const map = new Map();
        reserveRef(map);
        while (true) {
          if (cursor >= buffer.length) throw new Error("marshal-eof");
          if (buffer[cursor] === 0x30) { // '0' TYPE_NULL
            cursor += 1;
            break;
          }
          const key = readObject(depth + 1);
          const val = readObject(depth + 1);
          map.set(key, val);
        }
        return map;
      }
      case 0x72: { // 'r' ref
        const idx = readU32();
        if (idx >= refs.length) throw new Error("marshal-bad-ref");
        return refs[idx];
      }
      default:
        throw new Error(`marshal-unsupported:${code}`);
    }
  };

  const result = readObject(0);
  if (cursor !== buffer.length) throw new Error("marshal-trailing");
  return result;
}

function findArchiveMemberExemptionPath(compiled, entryName) {
  const list = compiled?.exactExemptions;
  if (!Array.isArray(list) || list.length === 0) return null;
  if (typeof entryName !== "string") return null;
  if (!entryName || entryName.includes("\\") || entryName.includes("!") || entryName.includes("\0")) return null;
  if (entryName.startsWith("/")) return null;
  const normalized = normalizeRelPath(entryName);
  if (!normalized || !normalized.includes("/")) return null;
  const parts = normalized.split("/");
  if (parts.some((p) => !p || p === "." || p === "..")) return null;
  const suffix = `/${normalized}`;
  const matches = new Set();
  for (const entry of list) {
    if (entry.path === normalized || entry.path.endsWith(suffix)) {
      matches.add(entry.path);
    }
  }
  if (matches.size !== 1) return null;
  return [...matches][0];
}

function scanArchiveTextContent(text, archiveRel, memberName, classification, ctx, exemptionRel, fileSha256) {
  if (!text) return;
  const coveredFragments = new Map();
  const lineStarts = splitLinesWithStarts(text);
  const opts = { member: memberName, exemptionRel };
  for (let index = 0; index < lineStarts.length; index += 1) {
    const start = lineStarts[index];
    const rawEnd = index + 1 < lineStarts.length ? lineStarts[index + 1] - 1 : text.length;
    let line = text.slice(start, rawEnd);
    if (line.endsWith("\r")) line = line.slice(0, -1);
    if (!line) continue;
    scanTextLine(line, index + 1, archiveRel, classification, ctx, coveredFragments, null, fileSha256, opts);
  }
}

function parsePyInstallerPyz(pyzBuf, archiveRel, parentMember, classification, ctx, depth, budget) {
  if (depth > MAX_ARCHIVE_DEPTH) {
    recordArchivePartial(ctx, archiveRel, parentMember, "archive-depth-limit", classification);
    budget.partial = true;
    return true;
  }
  if (!Buffer.isBuffer(pyzBuf) || pyzBuf.length < 16) {
    recordArchivePartial(ctx, archiveRel, parentMember, "archive-corrupt", classification);
    budget.partial = true;
    return true;
  }
  if (pyzBuf.subarray(0, 4).toString("latin1") !== "PYZ\0") {
    recordArchivePartial(ctx, archiveRel, parentMember, "archive-corrupt", classification);
    budget.partial = true;
    return true;
  }
  const tocPos = pyzBuf.readInt32BE(8);
  if (tocPos < 12 || tocPos >= pyzBuf.length) {
    recordArchivePartial(ctx, archiveRel, parentMember, "archive-corrupt", classification);
    budget.partial = true;
    return true;
  }
  const tocBytes = pyzBuf.subarray(tocPos);
  if (tocBytes.length > MAX_PYZ_TOC_BYTES) {
    recordArchivePartial(ctx, archiveRel, parentMember, "archive-limit", classification);
    budget.partial = true;
    return true;
  }
  let toc;
  try {
    toc = readPythonMarshal(tocBytes);
  } catch {
    recordArchivePartial(ctx, archiveRel, parentMember, "archive-corrupt", classification);
    budget.partial = true;
    return true;
  }
  let rawEntries;
  if (Array.isArray(toc)) {
    rawEntries = toc;
  } else if (toc instanceof Map) {
    rawEntries = [...toc.entries()];
  } else {
    recordArchivePartial(ctx, archiveRel, parentMember, "archive-corrupt", classification);
    budget.partial = true;
    return true;
  }

  ctx.counters.archivesScanned += 1;
  for (const item of rawEntries) {
    if (!Array.isArray(item) || item.length !== 2 || typeof item[0] !== "string" || !Array.isArray(item[1]) || item[1].length !== 3) {
      recordArchivePartial(ctx, archiveRel, parentMember, "archive-corrupt", classification);
      budget.partial = true;
      continue;
    }
    const modName = item[0];
    const [ispkg, pos, len] = item[1];
    if (!Number.isInteger(ispkg) || !Number.isInteger(pos) || !Number.isInteger(len)) {
      recordArchivePartial(ctx, archiveRel, parentMember, "archive-corrupt", classification);
      budget.partial = true;
      continue;
    }
    const modMember = `${parentMember}!${modName}`;
    budget.members += 1;
    if (budget.members > budget.maxMembers) {
      recordArchivePartial(ctx, archiveRel, parentMember, "member-limit", classification);
      budget.partial = true;
      break;
    }
    scanArchiveMemberName(modMember, archiveRel, classification, ctx);
    if (pos < 0 || len < 0 || pos + len > tocPos) {
      recordArchivePartial(ctx, archiveRel, modMember, "archive-corrupt", classification);
      budget.partial = true;
      continue;
    }
    // PEP 420 namespace packages (ispkg === 3) and zero-length stubs carry no bytecode.
    if (len === 0) continue;
    const remaining = budget.maxTotalBytes - budget.totalBytes;
    if (remaining <= 0) {
      recordArchivePartial(ctx, archiveRel, modMember, "total-size-limit", classification);
      budget.partial = true;
      break;
    }
    const maxOut = Math.min(budget.maxMemberBytes, remaining);
    let modData;
    try {
      modData = inflateSync(pyzBuf.subarray(pos, pos + len), { maxOutputLength: maxOut });
    } catch (err) {
      const reason = err?.code === "ERR_BUFFER_TOO_LARGE"
        ? (maxOut < budget.maxMemberBytes ? "total-size-limit" : "decompressed-size-limit")
        : "inflate-error";
      recordArchivePartial(ctx, archiveRel, modMember, reason, classification);
      budget.partial = true;
      continue;
    }
    budget.totalBytes += modData.length;
    if (budget.totalBytes > budget.maxTotalBytes) {
      recordArchivePartial(ctx, archiveRel, modMember, "total-size-limit", classification);
      budget.partial = true;
      break;
    }
    const resolvedMod = resolveTrustedRuntimeClassification(modMember, modData, classification, ctx, archiveRel);
    scanBinaryContent(modData, archiveRel, modMember, resolvedMod.classification, ctx, resolvedMod);
  }
  return true;
}

function parsePyInstallerArchive(buffer, info, archiveRel, parentMember, classification, ctx, depth) {
  if (depth >= MAX_ARCHIVE_DEPTH) {
    recordArchivePartial(ctx, archiveRel, parentMember, "archive-depth-limit", classification);
    return false;
  }
  // Always scan the external Mach-O bootloader payload [0, archiveStart).
  if (info.archiveStart > 0) {
    scanBinaryContent(buffer.subarray(0, info.archiveStart), archiveRel, parentMember, classification, ctx);
  }
  // Scan any trailing bytes after the cookie (alignment padding or signature).
  if (info.cookieEnd < buffer.length) {
    scanBinaryContent(buffer.subarray(info.cookieEnd), archiveRel, parentMember, classification, ctx);
  }

  const tocStart = info.archiveStart + info.tocPos;
  const tocEnd = tocStart + info.tocLen;
  if (tocStart < info.archiveStart || tocEnd > info.cookieStart) {
    recordArchivePartial(ctx, archiveRel, parentMember, "archive-corrupt", classification);
    return false;
  }

  const budget = createArchiveBudget({
    maxMembers: MAX_PYINSTALLER_MEMBERS,
    maxMemberBytes: MAX_PYINSTALLER_MEMBER_BYTES,
    maxTotalBytes: MAX_PYINSTALLER_TOTAL_BYTES,
  });

  ctx.counters.archivesScanned += 1;
  let offset = tocStart;
  while (offset < tocEnd) {
    if (offset + 18 > tocEnd) {
      recordArchivePartial(ctx, archiveRel, parentMember, "archive-corrupt", classification);
      budget.partial = true;
      break;
    }
    const entryLen = buffer.readUInt32BE(offset);
    const entryPos = buffer.readUInt32BE(offset + 4);
    const cmprLen = buffer.readUInt32BE(offset + 8);
    const uncmprLen = buffer.readUInt32BE(offset + 12);
    const cflag = buffer[offset + 16];
    const typecode = String.fromCharCode(buffer[offset + 17]);
    if (entryLen < 19 || offset + entryLen > tocEnd) {
      recordArchivePartial(ctx, archiveRel, parentMember, "archive-corrupt", classification);
      budget.partial = true;
      break;
    }
    const nameRaw = buffer.subarray(offset + 18, offset + entryLen);
    const nullAt = nameRaw.indexOf(0);
    const entryName = (nullAt >= 0 ? nameRaw.subarray(0, nullAt) : nameRaw).toString("utf8");
    offset += entryLen;

    budget.members += 1;
    if (budget.members > budget.maxMembers) {
      recordArchivePartial(ctx, archiveRel, parentMember, "member-limit", classification);
      budget.partial = true;
      break;
    }
    const memberName = parentMember ? `${parentMember}!${entryName}` : entryName;
    scanArchiveMemberName(memberName, archiveRel, classification, ctx);

    const dataStart = info.archiveStart + entryPos;
    const dataEnd = dataStart + cmprLen;
    if (dataStart < info.archiveStart || dataEnd > tocStart) {
      recordArchivePartial(ctx, archiveRel, memberName, "archive-corrupt", classification);
      budget.partial = true;
      continue;
    }
    if (cflag !== 0 && cflag !== 1) {
      recordArchivePartial(ctx, archiveRel, memberName, "archive-corrupt", classification);
      budget.partial = true;
      continue;
    }
    // Runtime options ('o') carry their option text in the TOC entry name.
    if (typecode === "o" && cmprLen === 0) continue;

    let memberData;
    if (cflag === 0) {
      if (cmprLen > budget.maxMemberBytes || budget.totalBytes + cmprLen > budget.maxTotalBytes) {
        recordArchivePartial(ctx, archiveRel, memberName, cmprLen > budget.maxMemberBytes ? "member-size-limit" : "total-size-limit", classification);
        budget.partial = true;
        continue;
      }
      memberData = buffer.subarray(dataStart, dataEnd);
    } else {
      if (uncmprLen > budget.maxMemberBytes) {
        recordArchivePartial(ctx, archiveRel, memberName, "decompressed-size-limit", classification);
        budget.partial = true;
        continue;
      }
      const remaining = budget.maxTotalBytes - budget.totalBytes;
      if (uncmprLen > remaining || remaining <= 0) {
        recordArchivePartial(ctx, archiveRel, memberName, "total-size-limit", classification);
        budget.partial = true;
        continue;
      }
      const maxOut = Math.min(budget.maxMemberBytes, remaining);
      try {
        memberData = inflateSync(buffer.subarray(dataStart, dataEnd), { maxOutputLength: maxOut });
      } catch (err) {
        const reason = err?.code === "ERR_BUFFER_TOO_LARGE"
          ? (maxOut < budget.maxMemberBytes ? "total-size-limit" : "decompressed-size-limit")
          : "inflate-error";
        recordArchivePartial(ctx, archiveRel, memberName, reason, classification);
        budget.partial = true;
        continue;
      }
      if (memberData.length !== uncmprLen) {
        recordArchivePartial(ctx, archiveRel, memberName, "archive-corrupt", classification);
        budget.partial = true;
      }
    }

    budget.totalBytes += memberData.length;
    if (budget.totalBytes > budget.maxTotalBytes) {
      recordArchivePartial(ctx, archiveRel, memberName, "total-size-limit", classification);
      budget.partial = true;
      break;
    }

    if (typecode === "z" || typecode === "Z") {
      parsePyInstallerPyz(memberData, archiveRel, memberName, classification, ctx, depth + 1, budget);
    } else if (isZipBuffer(memberData) || isGzipBuffer(memberData) || isTarBuffer(memberData)) {
      const innerBudget = createArchiveBudget();
      scanBufferContent(memberData, archiveRel, memberName, classification, ctx, depth + 1, innerBudget);
      budget.totalBytes += innerBudget.totalBytes;
      if (innerBudget.partial) budget.partial = true;
      if (budget.totalBytes > budget.maxTotalBytes) {
        recordArchivePartial(ctx, archiveRel, memberName, "total-size-limit", classification);
        budget.partial = true;
        break;
      }
    } else if (typecode === "x" && !parentMember && !isProbablyBinary(memberData, entryName)) {
      let text = null;
      if (memberData.length >= 2 && memberData[0] === 0xff && memberData[1] === 0xfe) {
        const decoded = memberData.subarray(2).toString("utf16le");
        if (!decoded.includes("\u0000")) text = decoded;
      } else if (memberData.length >= 2 && memberData[0] === 0xfe && memberData[1] === 0xff) {
        const copy = Buffer.from(memberData.subarray(2));
        for (let i = 0; i + 1 < copy.length; i += 2) {
          const swap = copy[i];
          copy[i] = copy[i + 1];
          copy[i + 1] = swap;
        }
        const decoded = copy.toString("utf16le");
        if (!decoded.includes("\u0000")) text = decoded;
      } else {
        text = memberData.toString("utf8");
      }
      if (text !== null) {
        const resolvedMember = resolveTrustedRuntimeClassification(memberName, memberData, classification, ctx, archiveRel);
        const exemptionRel = findArchiveMemberExemptionPath(ctx.compiled, entryName);
        const memberSha = exemptionRel ? createHash("sha256").update(memberData).digest("hex") : null;
        scanArchiveTextContent(text, archiveRel, memberName, resolvedMember.classification, ctx, exemptionRel, memberSha);
      } else {
        const resolvedMember = resolveTrustedRuntimeClassification(memberName, memberData, classification, ctx, archiveRel);
        scanBinaryContent(memberData, archiveRel, memberName, resolvedMember.classification, ctx, resolvedMember);
      }
    } else {
      const resolvedMember = resolveTrustedRuntimeClassification(memberName, memberData, classification, ctx, archiveRel);
      scanBinaryContent(memberData, archiveRel, memberName, resolvedMember.classification, ctx, resolvedMember);
    }
  }

  if (offset !== tocEnd) {
    recordArchivePartial(ctx, archiveRel, parentMember, "archive-corrupt", classification);
  }
  return true;
}

function createFindingStore(matcher) {
  const findings = [];
  let truncated = 0;
  return {
    findings,
    get truncated() {
      return truncated;
    },
    add(input) {
      if (findings.length >= MAX_STORED_FINDINGS) {
        truncated += 1;
        return false;
      }
      // Redact at insertion time so no report path can accidentally expose a
      // matched value, regardless of which CLI mode formats the result.
      const file = matcher.redactPath(String(input.file ?? ""));
      const member = input.member ? matcher.redactPath(String(input.member)) : null;
      const rule = matcher.redact(String(input.rule ?? "unknown"));
      const category = matcher.redact(String(input.category ?? "unknown"));
      const line = Number.isInteger(input.line) ? input.line : null;
      const column = Number.isInteger(input.column) ? input.column : null;
      const offset = Number.isInteger(input.offset) ? input.offset : null;
      const location = `${file}${member ? `!${member}` : ""}${line !== null ? `:${line}` : ""}`;
      findings.push({
        category,
        kind: String(input.kind ?? "text"),
        rule,
        file,
        member,
        line,
        column,
        offset,
        location,
        classification: String(input.classification ?? "active"),
        area: String(input.area ?? "unknown"),
        blocking: Boolean(input.blocking),
        occurrences: Math.max(1, Number(input.occurrences ?? 1)),
      });
      return true;
    },
  };
}

function recordPartial(ctx, rel, member, reason, classification = null) {
  const rawRel = normalizeRelPath(String(rel ?? ""));
  const resolvedClassification = classification?.classification ?? (rawRel ? (isHistoryDoc(rawRel) ? "history-docs" : "active") : "active");
  ctx.counters.partials += 1;
  if (ctx.partialRecords) {
    ctx.partialRecords.push({
      rawPath: rawRel,
      rawMember: member ? String(member) : null,
      reason: String(reason),
      classification: resolvedClassification,
      isShipped: rawRel ? isShippedResource(rawRel) : false,
      isArtifact: rawRel ? isBuildArtifact(rawRel) : false,
    });
  }
  if (ctx.partials.length >= 500) return;
  ctx.partials.push({
    path: ctx.matcher.redactPath(String(rel ?? "")),
    member: member ? ctx.matcher.redactPath(String(member)) : null,
    reason: String(reason),
  });
}

function stripCommentsForFile(text, rel) {
  const ext = extname(rel).toLowerCase();
  if ([".js", ".jsx", ".mjs", ".cjs", ".ts", ".tsx", ".mts", ".cts", ".rs", ".vue", ".svelte"].includes(ext)) {
    return stripCodeComments(text, {
      lineComments: true,
      htmlComments: ext === ".vue" || ext === ".svelte",
      hashComments: false,
    });
  }
  if ([".css", ".scss", ".sass", ".less"].includes(ext)) {
    return stripCodeComments(text, { lineComments: false, htmlComments: false, hashComments: false });
  }
  if ([".html", ".htm", ".svg"].includes(ext)) {
    return stripCodeComments(text, { lineComments: false, htmlComments: true, hashComments: false });
  }
  if ([".py", ".sh", ".bash", ".zsh", ".toml", ".yaml", ".yml", ".cfg", ".ini", ".conf", ".spec", ".ps1"].includes(ext)) {
    return stripCodeComments(text, { lineComments: false, htmlComments: false, hashComments: true });
  }
  return text;
}

function aggregateLineMatches(line, compiled) {
  const chunkSize = 256 * 1024;
  const overlap = 1024;
  if (line.length <= chunkSize) return findRawMatches(line, compiled, true);
  const byKey = new Map();
  const spans = [];
  for (let start = 0; start < line.length; start += chunkSize - overlap) {
    const end = Math.min(line.length, start + chunkSize);
    const chunkResult = findRawMatches(line.slice(start, end), compiled, true);
    for (const span of chunkResult.spans) spans.push({ start: span.start + start, end: span.end + start });
    for (const hit of chunkResult.hits) {
      const key = `${hit.category}\u0000${hit.ruleId}`;
      const existing = byKey.get(key);
      if (!existing || hit.occurrences > existing.occurrences) byKey.set(key, { ...hit });
    }
    if (end >= line.length) break;
  }
  const hits = [...byKey.values()];
  return { hits, spans, occurrences: hits.reduce((sum, hit) => sum + hit.occurrences, 0) };
}

function collectGuardDenylistLines(rel, text, phase) {
  const map = new Map();
  if (phase === "repo") return map;
  const isGuardFile = rel === "product/app/scripts/verify-next-independence.mjs"
    || rel === "product/app/scripts/verify-next-clean-build.mjs"
    || rel === "product/local_brain_gateway/frozen_entry_next.py"
    || rel === "product/scripts/build_brain_next.py";
  if (!isGuardFile) return map;
  const lines = text.split(/\r?\n/);
  let inDenylistBlock = false;
  let blockDepth = 0;
  let blockReason = "guard-denylist-declaration";
  let inPurePredicateFn = false;
  let fnDepth = 0;
  for (let idx = 0; idx < lines.length; idx += 1) {
    const lineNo = idx + 1;
    const raw = lines[idx];
    const trimmed = raw.trim();
    const hasIo = IO_LOAD_CALL_RE.test(raw);
    if (hasIo && !GUARD_DENYLIST_DECL_RE.test(raw) && !(trimmed.startsWith("//") || trimmed.startsWith("#"))) {
      continue;
    }
    if (rel === "product/app/scripts/verify-next-independence.mjs" || rel === "product/app/scripts/verify-next-clean-build.mjs") {
      if (/^function\s+(?:isBuildArtifact|isHistoryDoc|inferArea|collectGuardDenylistLines|collectPythonModuleTargets)\s*\(/.test(trimmed)) {
        inPurePredicateFn = true;
        fnDepth = (raw.match(/\{/g) ?? []).length - (raw.match(/\}/g) ?? []).length;
        continue;
      }
      if (inPurePredicateFn) {
        if (!hasIo && trimmed && !trimmed.startsWith("}")) {
          map.set(lineNo, { kind: "guard-denylist", reason: "verifier-path-classifier" });
        }
        fnDepth += (raw.match(/\{/g) ?? []).length - (raw.match(/\}/g) ?? []).length;
        if (fnDepth <= 0) inPurePredicateFn = false;
        continue;
      }
      if (rel === "product/app/scripts/verify-next-clean-build.mjs") {
        if (/^\s*if\s*\(\s*\/release\\\/frontend\\\/\//.test(raw)
          || /^\s*const\s+srcDistPath\s*=\s*join\(realRepoRoot,\s*"/.test(raw)
          || /^\s*fail\("verify_output",\s*"source_dist_modified",/.test(raw)) {
          map.set(lineNo, { kind: "guard-denylist", reason: "clean-build-guard-check" });
          continue;
        }
      }
      if ((trimmed.startsWith("//") || trimmed.startsWith("*")) && rel === "product/app/scripts/verify-next-independence.mjs") {
        map.set(lineNo, { kind: "guard-denylist", reason: "verifier-boundary-comment" });
        continue;
      }
    }
    if (rel === "product/scripts/build_brain_next.py" && /\bd\s+in\s+\([^)]*\)/.test(raw) && trimmed.includes("and not (")) {
      map.set(lineNo, { kind: "guard-denylist", reason: "build-cache-walk-exclusion" });
      continue;
    }
    if (GUARD_DENYLIST_DECL_RE.test(raw) && /[=:]/.test(raw)) {
      const opens = (raw.match(/[\[(]/g) ?? []).length;
      const closes = (raw.match(/[\])]/g) ?? []).length;
      if (!hasIo) {
        map.set(lineNo, { kind: "guard-denylist", reason: blockReason });
      }
      if (opens > closes) {
        inDenylistBlock = true;
        blockDepth = opens - closes;
      }
      continue;
    }
    if (inDenylistBlock) {
      if (!hasIo && trimmed !== "" && !/^[\])},;]+$/.test(trimmed)) {
        map.set(lineNo, { kind: "guard-denylist", reason: blockReason });
      }
      blockDepth += (raw.match(/[\[(]/g) ?? []).length - (raw.match(/[\])]/g) ?? []).length;
      if (blockDepth <= 0) {
        inDenylistBlock = false;
        blockDepth = 0;
      }
    }
  }
  return map;
}

function parsePackageJsonNextScripts(pkgText, activeScripts) {
  let pkg;
  try { pkg = JSON.parse(pkgText); } catch { return { active: new Map(), excluded: [] }; }
  const scripts = pkg && typeof pkg.scripts === "object" && !Array.isArray(pkg.scripts) ? pkg.scripts : {};
  const active = new Map();
  const excluded = [];
  const queue = [];
  for (const name of Object.keys(scripts)) {
    if (NEXT_NPM_SCRIPTS.has(name) || (activeScripts && activeScripts.has(name))) {
      active.set(name, String(scripts[name] ?? ""));
      queue.push(name);
    }
  }
  while (queue.length > 0) {
    const cur = queue.shift();
    const cmd = active.get(cur) ?? "";
    const callRe = new RegExp(NPM_SCRIPT_CALL_RE.source, NPM_SCRIPT_CALL_RE.flags);
    let m;
    while ((m = callRe.exec(cmd)) !== null) {
      const called = m[1];
      if (!called || called === "install" || called === "ci" || called === "exec" || called === "test") continue;
      if (Object.prototype.hasOwnProperty.call(scripts, called) && !active.has(called)) {
        active.set(called, String(scripts[called] ?? ""));
        queue.push(called);
      }
    }
  }
  for (const name of Object.keys(scripts)) {
    if (!active.has(name)) {
      excluded.push({ name, reason: "non-next-npm-script" });
    }
  }
  return { active, excluded };
}

function collectExcludedPackageScriptLines(text, excludedNames) {
  const map = new Map();
  if (!excludedNames || excludedNames.size === 0) return map;
  const lines = text.split(/\r?\n/);
  let inScripts = false;
  for (let i = 0; i < lines.length; i += 1) {
    const raw = lines[i];
    if (/^\s*"scripts"\s*:\s*\{/.test(raw)) { inScripts = true; continue; }
    if (inScripts && /^\s*\}/.test(raw)) { inScripts = false; continue; }
    if (!inScripts) continue;
    const m = /^\s*"([^"]+)"\s*:/.exec(raw);
    if (m && excludedNames.has(m[1])) {
      map.set(i + 1, { kind: "excluded-script", reason: `non-next-npm-script:${m[1]}` });
    }
  }
  return map;
}

function parseCargoOptionalPathDeps(cargoText, buildScriptText) {
  const lines = cargoText.split(/\r?\n/);
  const optionalDeps = [];
  const featureDefs = new Map();
  let defaultFeatures = [];
  let section = "";
  for (let i = 0; i < lines.length; i += 1) {
    const raw = lines[i];
    const trimmed = raw.trim();
    if (!trimmed || trimmed.startsWith("#")) continue;
    const secMatch = /^\[([^\]]+)\]/.exec(trimmed);
    if (secMatch) { section = secMatch[1].trim(); continue; }
    if (section === "dependencies" || section.endsWith(".dependencies")) {
      const depMatch = /^([A-Za-z0-9_-]+)\s*=\s*\{([^}]*)\}/.exec(trimmed);
      if (depMatch) {
        const pkgName = depMatch[1];
        const body = depMatch[2];
        const pathMatch = /\bpath\s*=\s*"([^"]+)"/.exec(body);
        const isOptional = /\boptional\s*=\s*true\b/.test(body);
        if (pathMatch && isOptional) {
          optionalDeps.push({ name: pkgName, path: pathMatch[1], line: i + 1 });
        }
      }
    } else if (section === "features") {
      const featMatch = /^([A-Za-z0-9_-]+)\s*=\s*\[([^\]]*)\]/.exec(trimmed);
      if (featMatch) {
        const fname = featMatch[1];
        const vals = [...featMatch[2].matchAll(/"([^"]+)"/g)].map((m) => m[1]);
        featureDefs.set(fname, vals);
        if (fname === "default") defaultFeatures = vals;
      }
    }
  }
  const enabledFeatures = new Set(defaultFeatures);
  const enabledDeps = new Set();
  const buildText = buildScriptText ?? "";
  for (const m of buildText.matchAll(/--features\s+(?:"([^"]+)"|'([^']+)'|([^\s]+))/g)) {
    const list = (m[1] ?? m[2] ?? m[3] ?? "").split(/[\s,]+/).filter(Boolean);
    for (const f of list) enabledFeatures.add(f);
  }
  const queue = [...enabledFeatures];
  const seen = new Set(queue);
  while (queue.length > 0) {
    const feat = queue.shift();
    if (feat.startsWith("dep:")) enabledDeps.add(feat.slice(4));
    for (const next of featureDefs.get(feat) ?? []) {
      if (next.startsWith("dep:")) enabledDeps.add(next.slice(4));
      if (!seen.has(next)) {
        seen.add(next);
        queue.push(next);
      }
    }
  }
  const disabled = [];
  const enabled = [];
  for (const dep of optionalDeps) {
    if (enabledDeps.has(dep.name) || enabledFeatures.has(dep.name)) enabled.push(dep);
    else disabled.push({ ...dep, reason: "optional-feature-disabled" });
  }
  return { enabled, disabled };
}

function buildLineMeta(rel, text, ctx) {
  if (ctx.phase === "repo") return null;
  const meta = collectGuardDenylistLines(rel, text, ctx.phase);
  if (rel === "product/app/package.json" && ctx.excludedNonNextScriptNames?.size > 0) {
    for (const [ln, info] of collectExcludedPackageScriptLines(text, ctx.excludedNonNextScriptNames)) {
      meta.set(ln, info);
    }
  }
  if (rel === "product/app/src-tauri/Cargo.toml" && ctx.disabledCargoDepLines?.size > 0) {
    for (const [ln, info] of ctx.disabledCargoDepLines) {
      meta.set(ln, info);
    }
  }
  return meta.size > 0 ? meta : null;
}

function findExactExemption(compiled, rel, lineNo, category, line, fileSha256) {
  const entries = compiled.exactExemptionsByPath?.get(rel);
  if (!entries || entries.length === 0) return null;
  if (typeof fileSha256 !== "string" || !SHA256_HEX_RE.test(fileSha256)) return null;
  const candidate = entries.find((entry) => entry.line === lineNo && entry.category === category);
  if (!candidate) return null;
  if (!digestsEqual(fileSha256.toLowerCase(), candidate.fileSha256)) return null;
  const actualLineSha = createHash("sha256").update(Buffer.from(line, "utf8")).digest("hex");
  if (!digestsEqual(actualLineSha, candidate.lineSha256)) return null;
  return candidate;
}

function scanTextLine(line, lineNo, rel, classification, ctx, coveredFragments, lineStatus = null, fileSha256 = null, options = null) {
  if (lineStatus && (lineStatus.kind === "excluded-script" || lineStatus.kind === "optional-disabled-dep")) {
    return;
  }
  const member = options?.member ?? null;
  const exemptionRel = options?.exemptionRel ?? rel;
  const isGuardLiteral = lineStatus && lineStatus.kind === "guard-denylist";
  const result = aggregateLineMatches(line, ctx.compiled);
  for (const hit of result.hits) {
    const keepBlocking = !(isGuardLiteral && hit.category === "legacy-path");
    const exemption = keepBlocking
      ? findExactExemption(ctx.compiled, exemptionRel, lineNo, hit.category, line, fileSha256)
      : null;
    if (exemption) {
      ctx.store.add({
        category: hit.category,
        kind: "text",
        rule: "exact-exemption",
        file: rel,
        ...(member ? { member } : {}),
        line: lineNo,
        column: 1,
        classification: "exact-exemption",
        area: classification.area,
        blocking: false,
        occurrences: hit.occurrences,
      });
      if (ctx.exemptedRecords) {
        const loc = member
          ? `${ctx.matcher.redactPath(rel)}!${ctx.matcher.redactPath(member)}:${lineNo}`
          : `${ctx.matcher.redactPath(rel)}:${lineNo}`;
        ctx.exemptedRecords.push({
          category: hit.category,
          kind: "text",
          rule: "exact-exemption",
          location: loc,
          area: classification.area,
          occurrences: hit.occurrences,
          reason: ctx.matcher.redact(exemption.reason),
        });
      }
      continue;
    }
    ctx.store.add({
      category: hit.category,
      kind: "text",
      rule: keepBlocking ? hit.ruleId : "guard-denylist",
      file: rel,
      ...(member ? { member } : {}),
      line: lineNo,
      column: 1,
      classification: keepBlocking ? classification.classification : "guard-denylist",
      area: classification.area,
      blocking: keepBlocking ? classification.blocking : false,
      occurrences: hit.occurrences,
    });
    if (!keepBlocking && ctx.guardDenylistRecords) {
      ctx.guardDenylistRecords.push({
        file: rel,
        line: lineNo,
        category: hit.category,
        reason: lineStatus.reason,
      });
    }
  }
  const pathVariants = line.length <= 512 * 1024 && /["'`\/\\]|\b(?:join|resolve|Path|path)\b/i.test(line)
    ? buildPathVariants(line)
    : [line];
  scanLegacyTextReferences(pathVariants, rel, lineNo, classification, ctx, coveredFragments, lineStatus, member);
}

function scanTextContent(text, rel, classification, ctx, fileSha256 = null) {
  if (!text) return;
  const stripped = stripCommentsForFile(text, rel);
  const lineMeta = buildLineMeta(rel, text, ctx);
  const coveredFragments = new Map();
  // Comments stay in the raw text scan (they count as product-owned content),
  // while build input extraction runs on comment-stripped text so a commented
  // out import does not look like a live dependency edge.
  scanBuildInputs(stripped, rel, classification, ctx, coveredFragments, lineMeta);
  const lineStarts = splitLinesWithStarts(text);
  for (let index = 0; index < lineStarts.length; index += 1) {
    const start = lineStarts[index];
    const rawEnd = index + 1 < lineStarts.length ? lineStarts[index + 1] - 1 : text.length;
    let line = text.slice(start, rawEnd);
    if (line.endsWith("\r")) line = line.slice(0, -1);
    if (!line) continue;
    const lineStatus = lineMeta ? lineMeta.get(index + 1) : null;
    scanTextLine(line, index + 1, rel, classification, ctx, coveredFragments, lineStatus, fileSha256);
  }
}

function scanPathName(rel, classification, ctx) {
  const direct = findRawMatches(rel, ctx.compiled, true).hits;
  const seen = new Set();
  for (const hit of direct) {
    const key = `${hit.category}\u0000${hit.ruleId}`;
    if (seen.has(key)) continue;
    seen.add(key);
    ctx.store.add({
      category: hit.category,
      kind: "path-name",
      rule: hit.ruleId,
      file: rel,
      line: null,
      column: null,
      classification: classification.classification,
      area: classification.area,
      blocking: classification.blocking,
      occurrences: hit.occurrences,
    });
  }
  if (classification.classification !== "frozen-legacy" && classification.classification !== "history-docs") {
    const legacy = countLegacyMatches(rel, ctx.compiled);
    const legacyCount = [...legacy.values()].reduce((sum, count) => sum + count, 0);
    if (legacyCount > 0) {
      ctx.store.add({
        category: "legacy-path",
        kind: "path-name",
        rule: "legacy-path",
        file: rel,
        line: null,
        column: null,
        classification: classification.classification,
        area: classification.area,
        blocking: classification.blocking,
        occurrences: legacyCount,
      });
    }
  }
}

function scanBufferContent(buffer, rel, member, classification, ctx, depth, budget) {
  if (!buffer || buffer.length === 0) return;
  if (!member) {
    const pyi = locatePyInstallerArchive(buffer);
    if (pyi.kind === "valid") {
      ctx.counters.binaryFiles += 1;
      let handled = false;
      try {
        handled = parsePyInstallerArchive(buffer, pyi, rel, null, classification, ctx, depth);
      } catch {
        recordArchivePartial(ctx, rel, null, "archive-corrupt", classification);
        handled = false;
      }
      if (handled) return;
    } else if (pyi.kind === "corrupt") {
      recordArchivePartial(ctx, rel, null, pyi.reason, classification);
    }
  }
  if (isZipBuffer(buffer) || isGzipBuffer(buffer) || isTarBuffer(buffer)) {
    if (depth >= MAX_ARCHIVE_DEPTH) {
      recordArchivePartial(ctx, rel, member, "archive-depth-limit");
      budget.partial = true;
    } else {
      let handled = false;
      try {
        if (isZipBuffer(buffer)) handled = parseZipArchive(buffer, rel, member, classification, ctx, depth, budget);
        else if (isGzipBuffer(buffer)) handled = parseGzipArchive(buffer, rel, member, classification, ctx, depth, budget);
        else if (isTarBuffer(buffer)) handled = parseTarArchive(buffer, rel, member, classification, ctx, depth, budget);
      } catch {
        // Malformed archives must not abort the whole audit; record the gap
        // and still scan the raw bytes for extractable strings.
        recordArchivePartial(ctx, rel, member, "archive-parse-error");
        handled = false;
      }
      if (handled) return;
    }
  }
  if (!member) ctx.counters.binaryFiles += 1;
  scanBinaryContent(buffer, rel, member, classification, ctx);
}

function isSecretFile(rel) {
  const name = basename(rel);
  if (SECRET_BASENAME_RE.test(name)) return true;
  if (SECRET_EXTENSIONS.has(extname(name).toLowerCase())) return true;
  if (/(?:^|\/)\.aws\/credentials$/i.test(rel) || name.toLowerCase() === ".git-credentials") return true;
  return false;
}

function readFileBounded(abs, size) {
  const fd = openSync(abs, "r");
  try {
    const head = Buffer.alloc(Math.min(MAX_HEAD_BYTES, size));
    readSync(fd, head, 0, head.length, 0);
    const tailLength = Math.min(MAX_TAIL_BYTES, size - head.length);
    const tail = Buffer.alloc(Math.max(0, tailLength));
    if (tail.length > 0) readSync(fd, tail, 0, tail.length, size - tail.length);
    return Buffer.concat([head, tail]);
  } finally {
    closeSync(fd);
  }
}

function scanSingleFileBuffer(buffer, rel, classification, ctx) {
  if (buffer.length === 0) return;
  let text = null;
  if (buffer.length >= 2 && buffer[0] === 0xff && buffer[1] === 0xfe) {
    text = buffer.subarray(2).toString("utf16le");
  } else if (buffer.length >= 2 && buffer[0] === 0xfe && buffer[1] === 0xff) {
    const body = Buffer.from(buffer.subarray(2));
    for (let index = 0; index + 1 < body.length; index += 2) {
      const swap = body[index];
      body[index] = body[index + 1];
      body[index + 1] = swap;
    }
    text = body.toString("utf16le");
  }
  const fileSha256 = ctx.compiled.exactExemptionsByPath?.has(rel)
    ? createHash("sha256").update(buffer).digest("hex")
    : null;
  if (text !== null && !text.includes("\u0000")) {
    scanTextContent(text, rel, classification, ctx, fileSha256);
    return;
  }
  if (isProbablyBinary(buffer, rel)) {
    scanBufferContent(buffer, rel, null, classification, ctx, 0, createArchiveBudget());
    return;
  }
  scanTextContent(buffer.toString("utf8"), rel, classification, ctx, fileSha256);
}

function recordCoverageFileHit(ctx, rel, extraKey = null) {
  if (!ctx.coverageHits) return;
  const hitSet = new Set();
  if (extraKey) hitSet.add(extraKey);
  if (rel) {
    for (const key of ctx.coverageRepoKeys ?? []) {
      if (rel === key || rel.startsWith(`${key}/`)) hitSet.add(key);
    }
  }
  for (const key of hitSet) {
    ctx.coverageHits.set(key, (ctx.coverageHits.get(key) ?? 0) + 1);
  }
}

function recordScopeCount(ctx, classification) {
  if (!ctx.scopeCounts) return;
  const cls = classification?.classification ?? "active";
  if (cls === "production-dependency" || cls === "dev-dependency") {
    ctx.scopeCounts.actualDependencies += 1;
  } else if (cls === "build-artifact") {
    ctx.scopeCounts.packagedArtifacts += 1;
  } else if (cls === "frozen-legacy" || cls === "history-docs" || cls === "test-tooling" || cls === "third-party-attribution") {
    ctx.scopeCounts.historicalOrLegacy += 1;
  } else {
    ctx.scopeCounts.nextInputs += 1;
  }
}

function scanFile(abs, rel, size, ctx, options = {}) {
  const classification = options.classification
    ?? classifyPath(rel, { compiled: ctx.compiled, dependencyCache: ctx.dependencyCache, phase: ctx.phase });
  ctx.counters.filesScanned += 1;
  recordScopeCount(ctx, classification);
  recordCoverageFileHit(ctx, rel, options.coverageKey ?? null);
  scanPathName(rel, classification, ctx);
  if (isSecretFile(rel)) {
    ctx.counters.skippedSecrets += 1;
    return;
  }
  if (size > MAX_FILE_BYTES) {
    if (isExecutableMachOFile(abs, size)) {
      scanMachOFileStreaming(abs, rel, size, classification, ctx);
      return;
    }
    let bounded;
    try {
      bounded = readFileBounded(abs, size);
    } catch {
      ctx.counters.unreadableFiles += 1;
      recordPartial(ctx, rel, null, "read-error");
      return;
    }
    recordPartial(ctx, rel, null, "file-size-limit");
    ctx.counters.bytesScanned += bounded.length;
    if (isProbablyBinary(bounded, rel)) {
      ctx.counters.binaryFiles += 1;
      scanBinaryContent(bounded, rel, null, classification, ctx);
    } else {
      scanTextContent(bounded.toString("utf8"), rel, classification, ctx);
    }
    return;
  }
  let buffer;
  try {
    buffer = readFileSync(abs);
  } catch {
    ctx.counters.unreadableFiles += 1;
    recordPartial(ctx, rel, null, "read-error");
    return;
  }
  ctx.counters.bytesScanned += buffer.length;
  scanSingleFileBuffer(buffer, rel, classification, ctx);
}

function checkTargetPath(targetAbs, ctx) {
  const rootPosix = toPosix(ctx.root);
  const targetPosix = toPosix(targetAbs);
  let subject = targetPosix;
  if (targetPosix === rootPosix || targetPosix.startsWith(`${rootPosix}/`)) {
    subject = targetPosix.slice(rootPosix.length + 1);
  }
  if (!subject) return false;
  if (ctx.matcher.legacyPath(subject)) return true;
  if (ctx.matcher.legacyFragmentMatches(subject).length > 0) return true;
  if (ctx.matcher.hasMatch(subject)) return true;
  return false;
}

function isSidecarBinaryLink(rel, targetTriple) {
  const suffix = `-${targetTriple || DEFAULT_TARGET_TRIPLE}`;
  const repoPrefix = "product/app/src-tauri/binaries/";
  if (rel.startsWith(repoPrefix)) {
    const name = rel.slice(repoPrefix.length);
    if (name.includes("/")) return false;
    return NEXT_SIDECAR_NAMES.some((sidecar) => name === `${sidecar}${suffix}`);
  }
  if (rel.startsWith("@binaries/")) {
    const rest = rel.slice("@binaries/".length);
    const slash = rest.indexOf("/");
    if (slash < 0) return false;
    const name = rest.slice(slash + 1);
    if (name.includes("/")) return false;
    return NEXT_SIDECAR_NAMES.some((sidecar) => name === `${sidecar}${suffix}`);
  }
  return false;
}

function scanSymlink(abs, rel, ctx, options = {}) {
  ctx.counters.symlinksScanned += 1;
  const classification = options.classification
    ?? classifyPath(rel, { compiled: ctx.compiled, dependencyCache: ctx.dependencyCache, phase: ctx.phase });
  scanPathName(rel, classification, ctx);
  let rawTarget = "";
  try {
    rawTarget = readlinkSync(abs);
  } catch {
    ctx.counters.unreadableFiles += 1;
    recordPartial(ctx, rel, null, "readlink-error");
    return;
  }
  let targetHasFinding = false;
  if (rawTarget && (ctx.matcher.hasMatch(rawTarget) || ctx.matcher.legacyFragmentMatches(rawTarget).length > 0)) {
    targetHasFinding = true;
  }
  const lexicalTarget = resolve(dirname(abs), rawTarget);
  if (!targetHasFinding && checkTargetPath(lexicalTarget, ctx)) targetHasFinding = true;
  const recordHistoryTarget = (targetAbs) => {
    if (!classification.blocking) return;
    const rootPosix = toPosix(ctx.root);
    const targetPosix = toPosix(targetAbs);
    if (targetPosix === rootPosix || targetPosix.startsWith(`${rootPosix}/`)) {
      const inner = normalizeRelPath(targetPosix.slice(rootPosix.length + 1));
      if (!inner) return;
      if (ctx.referencedHistoryPaths && isHistoryDoc(inner)) ctx.referencedHistoryPaths.add(inner);
      if (ctx.referencedFrozenPaths && isUnderLegacyDirectory(inner, ctx.compiled)) ctx.referencedFrozenPaths.add(inner);
    }
  };
  recordHistoryTarget(lexicalTarget);
  let canonical = null;
  try {
    canonical = realpathSync(abs);
    recordHistoryTarget(canonical);
    if (!targetHasFinding && checkTargetPath(canonical, ctx)) targetHasFinding = true;
  } catch (error) {
    if (error?.code === "ELOOP") {
      ctx.counters.cyclicSymlinks += 1;
      recordPartial(ctx, rel, null, "cyclic-symlink");
    } else {
      ctx.counters.brokenSymlinks += 1;
      recordPartial(ctx, rel, null, "broken-symlink");
    }
  }
  if (targetHasFinding) {
    ctx.store.add({
      category: "symlink",
      kind: "symlink",
      rule: "legacy-path",
      file: rel,
      line: null,
      column: null,
      classification: classification.classification,
      area: classification.area,
      blocking: classification.blocking,
      occurrences: 1,
    });
  }
  // Prebuilt sidecars in src-tauri/binaries/ may be symlinked into place;
  // scan the real executable payload so residues inside the sidecar cannot
  // slip past symlink-only inspection.
  if (canonical && isSidecarBinaryLink(rel, ctx.targetTriple)) {
    try {
      const targetStat = statSync(canonical);
      if (targetStat.isFile()) {
        scanFile(canonical, rel, targetStat.size, ctx, {
          classification: { classification: "build-artifact", area: "build-output", blocking: true },
          coverageKey: options.coverageKey ?? null,
        });
      }
    } catch {
      ctx.counters.unreadableFiles += 1;
      recordPartial(ctx, rel, null, "sidecar-target-unreadable");
    }
  }
}

function isUnderSkipPrefix(rel, skipPrefixes) {
  return skipPrefixes.some((prefix) => rel === prefix || rel.startsWith(`${prefix}/`));
}

function shouldSkipRel(rel, protectedPrefixes = [], skipPrefixes = SKIP_REL_PREFIXES, directScanPrefixes = []) {
  const skipped = isUnderSkipPrefix(rel, skipPrefixes);
  if (!skipped) return false;
  // Direct coverage scans (e.g. --dist-dir inside a clean-build run dir) are
  // scanned separately so sibling scratch/log/run dirs stay skipped.
  if (directScanPrefixes.some((prefix) => rel === prefix || rel.startsWith(`${prefix}/`))) {
    return true;
  }
  // Never let a test/scratch skip prefix hide a required coverage entry or
  // explicitly targeted build output (e.g. a dynamic CARGO_TARGET_DIR).
  for (const prefix of protectedPrefixes) {
    if (directScanPrefixes.includes(prefix)) continue;
    if (rel === prefix || rel.startsWith(`${prefix}/`) || prefix.startsWith(`${rel}/`)) return false;
  }
  return true;
}

function shouldSkipDirName(name, insideNodeModules) {
  if (name === ".git") return true;
  if (!insideNodeModules) return SKIP_DIR_NAMES.has(name);
  // Inside node_modules only cache/tooling directories are skipped. Package
  // payloads (including dot-prefixed .pnpm stores and .bin links) stay covered.
  return [".cache", ".vite", ".vite-temp", "__pycache__", ".pytest_cache", ".mypy_cache"].includes(name);
}

function walkDirectory(dirAbs, relDir, ctx, options = {}) {
  let names;
  try {
    names = readdirSync(dirAbs);
  } catch {
    ctx.counters.unreadableFiles += 1;
    recordPartial(ctx, relDir || ".", null, "readdir-error");
    return;
  }
  names.sort(compareText);
  const insideNodeModules = /(?:^|\/)node_modules(?:\/|$)/.test(relDir);
  for (const name of names) {
    const rel = relDir ? `${relDir}/${name}` : name;
    if (!options.disableSkip && shouldSkipRel(rel, ctx.protectedPrefixes, ctx.skipPrefixes, ctx.directScanPrefixes)) {
      ctx.counters.skippedToolEntries += 1;
      continue;
    }
    if (shouldSkipDirName(name, insideNodeModules)) continue;
    const abs = join(dirAbs, name);
    let stat;
    try {
      stat = lstatSync(abs);
    } catch {
      ctx.counters.unreadableFiles += 1;
      recordPartial(ctx, rel, null, "lstat-error");
      continue;
    }
    if (stat.isSymbolicLink()) scanSymlink(abs, rel, ctx, options);
    else if (stat.isDirectory()) walkDirectory(abs, rel, ctx, options);
    else if (stat.isFile()) scanFile(abs, rel, stat.size, ctx, options);
    else ctx.counters.skippedSpecialFiles += 1;
  }
}

function isExecutableMode(mode) {
  if (process.platform === "win32") return true;
  return (mode & 0o111) !== 0;
}

function hasRegularNonEmptyFile(dirAbs) {
  const stack = [dirAbs];
  while (stack.length > 0) {
    const current = stack.pop();
    let entries;
    try {
      entries = readdirSync(current);
    } catch {
      continue;
    }
    for (const name of entries) {
      const abs = join(current, name);
      let stat;
      try {
        stat = lstatSync(abs);
      } catch {
        continue;
      }
      if (stat.isFile() && stat.size > 0) return true;
      if (stat.isDirectory()) stack.push(abs);
    }
  }
  return false;
}

function readBundleIdentifier(infoPlistPath) {
  let raw;
  try {
    raw = readFileSync(infoPlistPath);
  } catch {
    return { ok: false, id: null, reason: "missing-info-plist" };
  }
  if (raw.length === 0) return { ok: false, id: null, reason: "empty-info-plist" };
  const text = raw.toString("utf8");
  const xmlMatch = /<key>\s*CFBundleIdentifier\s*<\/key>\s*<string>\s*([^<]+?)\s*<\/string>/.exec(text);
  if (xmlMatch) return { ok: true, id: xmlMatch[1].trim(), reason: null };
  if (process.platform === "darwin" && existsSync("/usr/libexec/PlistBuddy")) {
    const result = spawnSync("/usr/libexec/PlistBuddy", ["-c", "Print :CFBundleIdentifier", infoPlistPath], {
      encoding: "utf8",
      timeout: 5000,
    });
    if (result.status === 0) {
      const id = (result.stdout ?? "").trim();
      if (id) return { ok: true, id, reason: null };
    }
  }
  return { ok: false, id: null, reason: "invalid-info-plist" };
}

function checkExtensionDirectory(dirAbs, expectedHost, forbiddenHost, minMtimeMs) {
  const manifestPath = join(dirAbs, "manifest.json");
  const bgPath = join(dirAbs, "background.js");
  for (const [name, full] of [["manifest.json", manifestPath], ["background.js", bgPath]]) {
    let st;
    try {
      st = lstatSync(full);
    } catch {
      return { ok: false, reason: "missing-required-entry", detail: `missing ${name}` };
    }
    if (!st.isFile() || st.size === 0) {
      return { ok: false, reason: st.isFile() ? "empty-file" : "wrong-type", detail: name };
    }
    // bridge_registration.py copies manifest.json with shutil.copytree (copy2
    // preserves source mtime) while regenerating background.js each run. Only
    // background.js reflects current-run staging freshness.
    if (name === "background.js" && minMtimeMs !== null && Math.floor(st.mtimeMs) < Math.floor(minMtimeMs)) {
      return { ok: false, reason: "stale-artifact", detail: `${name} predates current build` };
    }
  }
  try {
    const manifest = JSON.parse(readFileSync(manifestPath, "utf8"));
    if (!manifest || typeof manifest !== "object" || !manifest.name) {
      return { ok: false, reason: "invalid-manifest", detail: "manifest.json invalid" };
    }
  } catch {
    return { ok: false, reason: "invalid-manifest", detail: "manifest.json not valid JSON" };
  }
  const bgText = readFileSync(bgPath, "utf8");
  if (expectedHost && !bgText.includes(expectedHost)) {
    return { ok: false, reason: "wrong-extension-host", detail: `missing expected host ${expectedHost}` };
  }
  if (forbiddenHost && new RegExp(`["'\`]${escapeRegex(forbiddenHost)}["'\`]`).test(bgText)) {
    return { ok: false, reason: "wrong-extension-host", detail: `contains forbidden host ${forbiddenHost}` };
  }
  return { ok: true, reason: null, detail: null };
}

function snapshotDirHashes(dirAbs) {
  const map = new Map();
  const walk = (current, prefix) => {
    const names = readdirSync(current).sort(compareText);
    for (const name of names) {
      const abs = join(current, name);
      const rel = prefix ? `${prefix}/${name}` : name;
      const st = lstatSync(abs);
      if (st.isSymbolicLink()) return null;
      if (st.isDirectory()) {
        if (walk(abs, rel) === null) return null;
      } else if (st.isFile()) {
        const digest = createHash("sha256").update(readFileSync(abs)).digest("hex");
        map.set(rel, digest);
      } else {
        return null;
      }
    }
    return map;
  };
  try {
    return walk(dirAbs, "");
  } catch {
    return null;
  }
}

function dirsMatchByteForByte(dirA, dirB) {
  const a = snapshotDirHashes(dirA);
  const b = snapshotDirHashes(dirB);
  if (!a || !b || a.size !== b.size) return false;
  for (const [key, digest] of a) {
    if (b.get(key) !== digest) return false;
  }
  return true;
}

function checkFreshness(absPath, minMtimeMs, label) {
  if (minMtimeMs === null) return null;
  let st;
  try {
    st = statSync(absPath);
  } catch {
    return { ok: false, reason: "missing-required-entry", detail: label };
  }
  if (Math.floor(st.mtimeMs) < Math.floor(minMtimeMs)) {
    return { ok: false, reason: "stale-artifact", detail: `${label} predates current build` };
  }
  return null;
}

const MH_MAGIC_64 = 0xfeedfacf;
const LC_SEGMENT_64 = 0x19;
const LC_CODE_SIGNATURE = 0x1d;
const MACHO_HEADER_64_BYTES = 32;
const MACHO_LINKEDIT_MAX_PAGE_PAD = 0x4000n;

function fileSha256(absPath) {
  return createHash("sha256").update(readFileSync(absPath)).digest("hex");
}

export function parseMachOSigningLayout(buffer) {
  if (!Buffer.isBuffer(buffer) || buffer.length < MACHO_HEADER_64_BYTES) return null;
  if (buffer.readUInt32LE(0) !== MH_MAGIC_64) return null;
  const ncmds = buffer.readUInt32LE(16);
  const sizeofcmds = buffer.readUInt32LE(20);
  const commandsEnd = MACHO_HEADER_64_BYTES + sizeofcmds;
  if (commandsEnd > buffer.length || ncmds === 0) return null;

  let offset = MACHO_HEADER_64_BYTES;
  let linkedit = null;
  let codeSig = null;
  for (let index = 0; index < ncmds; index += 1) {
    if (offset + 8 > commandsEnd) return null;
    const cmd = buffer.readUInt32LE(offset);
    const cmdsize = buffer.readUInt32LE(offset + 4);
    if (cmdsize < 8 || offset + cmdsize > commandsEnd) return null;

    if (cmd === LC_SEGMENT_64) {
      if (cmdsize < 72) return null;
      const segname = buffer.subarray(offset + 8, offset + 24).toString("latin1").replace(/\0+$/, "");
      if (segname === "__LINKEDIT") {
        if (linkedit !== null) return null;
        const vmsize = buffer.readBigUInt64LE(offset + 32);
        const fileoff = buffer.readBigUInt64LE(offset + 40);
        const filesize = buffer.readBigUInt64LE(offset + 48);
        linkedit = {
          vmsizeOffset: offset + 32,
          filesizeOffset: offset + 48,
          vmsize,
          fileoff,
          filesize,
        };
      }
    } else if (cmd === LC_CODE_SIGNATURE) {
      if (codeSig !== null || cmdsize !== 16) return null;
      const dataoff = buffer.readUInt32LE(offset + 8);
      const datasize = buffer.readUInt32LE(offset + 12);
      codeSig = {
        datasizeOffset: offset + 12,
        dataoff,
        datasize,
      };
    }
    offset += cmdsize;
  }
  if (offset !== commandsEnd || !linkedit || !codeSig) return null;

  const fileSizeBig = BigInt(buffer.length);
  const dataOffBig = BigInt(codeSig.dataoff);
  const dataSizeBig = BigInt(codeSig.datasize);
  if (dataOffBig < BigInt(commandsEnd) || dataOffBig > fileSizeBig) return null;
  if (dataOffBig + dataSizeBig !== fileSizeBig) return null;
  if (linkedit.fileoff > dataOffBig || linkedit.fileoff + linkedit.filesize !== fileSizeBig) return null;
  if (linkedit.vmsize < linkedit.filesize) return null;
  if (linkedit.vmsize % 0x1000n !== 0n || (linkedit.vmsize - linkedit.filesize) >= MACHO_LINKEDIT_MAX_PAGE_PAD) {
    return null;
  }
  return { linkedit, codeSig };
}

function machOUnsignedPayloadSha256(buffer, layout) {
  const payload = Buffer.from(buffer.subarray(0, layout.codeSig.dataoff));
  payload.fill(0, layout.linkedit.vmsizeOffset, layout.linkedit.vmsizeOffset + 8);
  payload.fill(0, layout.linkedit.filesizeOffset, layout.linkedit.filesizeOffset + 8);
  payload.fill(0, layout.codeSig.datasizeOffset, layout.codeSig.datasizeOffset + 4);
  return createHash("sha256").update(payload).digest("hex");
}

function verifyMachOCodeSignature(absPath) {
  if (process.platform !== "darwin") return false;
  const result = spawnSync("/usr/bin/codesign", ["--verify", "--strict", absPath], {
    encoding: "utf8",
    timeout: 30000,
  });
  return result.status === 0;
}

export function compareSidecarBinaries(exePath, stagedPath, options = {}) {
  const exeBuf = readFileSync(exePath);
  const stagedBuf = readFileSync(stagedPath);
  const exeHash = createHash("sha256").update(exeBuf).digest("hex");
  const stagedHash = createHash("sha256").update(stagedBuf).digest("hex");
  if (exeHash === stagedHash) {
    return { ok: true, mode: "exact-byte-match", reason: null };
  }
  const exeLayout = parseMachOSigningLayout(exeBuf);
  const stagedLayout = parseMachOSigningLayout(stagedBuf);
  if (!exeLayout || !stagedLayout) {
    return { ok: false, mode: "raw-mismatch", reason: "sidecar-mismatch" };
  }
  if (exeLayout.codeSig.dataoff !== stagedLayout.codeSig.dataoff) {
    return { ok: false, mode: "macho-payload-offset-mismatch", reason: "sidecar-mismatch" };
  }
  const exePayloadHash = machOUnsignedPayloadSha256(exeBuf, exeLayout);
  const stagedPayloadHash = machOUnsignedPayloadSha256(stagedBuf, stagedLayout);
  if (exePayloadHash !== stagedPayloadHash) {
    return { ok: false, mode: "macho-payload-mismatch", reason: "sidecar-mismatch" };
  }
  const verifySig = options.verifySignature ?? verifyMachOCodeSignature;
  if (!verifySig(exePath)) {
    return { ok: false, mode: "macho-signature-invalid", reason: "sidecar-signature-invalid" };
  }
  return { ok: true, mode: "macho-resigned-verified", reason: null };
}

function inspectCoverageEntry(entry, ctx) {
  const absPath = entry.absPath ?? join(ctx.root, entry.path);
  const displayPath = entry.displayPath ?? entry.path;
  const kind = entry.kind ?? "build-output";
  const minMtimeMs = entry.enforceFreshness ? ctx.minMtimeMs : null;
  let lstat;
  try {
    lstat = lstatSync(absPath);
  } catch {
    return { ok: false, path: displayPath, kind, reason: "missing", detail: null };
  }
  if (lstat.isSymbolicLink()) {
    try {
      realpathSync(absPath);
    } catch (error) {
      return {
        ok: false,
        path: displayPath,
        kind,
        reason: error?.code === "ELOOP" ? "cyclic-symlink" : "broken-symlink",
        detail: null,
      };
    }
    return { ok: false, path: displayPath, kind, reason: "wrong-type", detail: "coverage root must not be a symlink" };
  }

  if (kind === "config-file") {
    if (!lstat.isFile()) return { ok: false, path: displayPath, kind, reason: "wrong-type", detail: "expected regular file" };
    if (lstat.size === 0) return { ok: false, path: displayPath, kind, reason: "empty-file", detail: null };
    return { ok: true, path: displayPath, kind, reason: null, detail: null };
  }

  if (!lstat.isDirectory()) {
    return { ok: false, path: displayPath, kind, reason: "wrong-type", detail: "expected directory" };
  }
  if (!hasRegularNonEmptyFile(absPath)) {
    return { ok: false, path: displayPath, kind, reason: "empty-dir", detail: "no non-empty regular files" };
  }

  if (kind === "next-source") {
    for (const required of ["main.tsx", "index.html"]) {
      let st;
      try { st = lstatSync(join(absPath, required)); } catch { return { ok: false, path: displayPath, kind, reason: "missing-required-entry", detail: required }; }
      if (!st.isFile() || st.size === 0) return { ok: false, path: displayPath, kind, reason: st.isFile() ? "empty-file" : "wrong-type", detail: required };
    }
    return { ok: true, path: displayPath, kind, reason: null, detail: null };
  }

  if (kind === "next-build-output") {
    const indexPath = join(absPath, "index.html");
    let indexStat;
    try { indexStat = lstatSync(indexPath); } catch { return { ok: false, path: displayPath, kind, reason: "missing-required-entry", detail: "index.html" }; }
    if (!indexStat.isFile() || indexStat.size === 0) {
      return { ok: false, path: displayPath, kind, reason: indexStat.isFile() ? "empty-file" : "wrong-type", detail: "index.html" };
    }
    const assetsPath = join(absPath, "assets");
    let assetsStat;
    try { assetsStat = lstatSync(assetsPath); } catch { return { ok: false, path: displayPath, kind, reason: "missing-required-entry", detail: "assets/" }; }
    if (!assetsStat.isDirectory()) return { ok: false, path: displayPath, kind, reason: "wrong-type", detail: "assets/" };
    let mainAsset = null;
    try {
      for (const name of readdirSync(assetsPath)) {
        if (/^main-.*\.js$/.test(name)) {
          const st = lstatSync(join(assetsPath, name));
          if (st.isFile() && st.size > 0) { mainAsset = join(assetsPath, name); break; }
        }
      }
    } catch {
      return { ok: false, path: displayPath, kind, reason: "unreadable", detail: "assets/" };
    }
    if (!mainAsset) return { ok: false, path: displayPath, kind, reason: "missing-required-entry", detail: "assets/main-*.js" };
    const staleIndex = checkFreshness(indexPath, minMtimeMs, "index.html");
    if (staleIndex) return { ...staleIndex, path: displayPath, kind };
    const staleMain = checkFreshness(mainAsset, minMtimeMs, "assets/main-*.js");
    if (staleMain) return { ...staleMain, path: displayPath, kind };
    return { ok: true, path: displayPath, kind, reason: null, detail: null };
  }

  if (kind === "production-dependencies") {
    let pkgPath = join(dirname(absPath), "package.json");
    if (entry.external && !existsSync(pkgPath)) {
      pkgPath = join(ctx.root, "product/app/package.json");
    }
    const pkg = readJsonSafe(pkgPath);
    if (pkg && pkg.dependencies && typeof pkg.dependencies === "object") {
      for (const depName of Object.keys(pkg.dependencies)) {
        const depDir = join(absPath, ...depName.split("/"));
        let depExists = false;
        try {
          depExists = statSync(depDir).isDirectory();
        } catch {
          depExists = false;
        }
        if (!depExists) {
          return { ok: false, path: displayPath, kind, reason: "missing-required-entry", detail: "declared production dependency missing" };
        }
      }
    }
    return { ok: true, path: displayPath, kind, reason: null, detail: null };
  }

  if (kind === "browser-extension-source") {
    const res = checkExtensionDirectory(absPath, RELEASE_EXTENSION_HOST, NEXT_EXTENSION_HOST, null);
    if (!res.ok) return { ...res, path: displayPath, kind };
    return { ok: true, path: displayPath, kind, reason: null, detail: null };
  }

  if (kind === "browser-extension-output") {
    const res = checkExtensionDirectory(absPath, NEXT_EXTENSION_HOST, RELEASE_EXTENSION_HOST, minMtimeMs);
    if (!res.ok) return { ...res, path: displayPath, kind };
    return { ok: true, path: displayPath, kind, reason: null, detail: null };
  }

  if (kind === "sidecar-binaries") {
    const triple = ctx.targetTriple || DEFAULT_TARGET_TRIPLE;
    for (const sidecar of NEXT_SIDECAR_NAMES) {
      const binName = `${sidecar}-${triple}`;
      const binPath = join(absPath, binName);
      let st;
      try {
        st = statSync(binPath);
      } catch {
        return { ok: false, path: displayPath, kind, reason: "missing-required-entry", detail: binName };
      }
      if (!st.isFile()) return { ok: false, path: displayPath, kind, reason: "wrong-type", detail: binName };
      if (st.size === 0) return { ok: false, path: displayPath, kind, reason: "empty-file", detail: binName };
      if (!isExecutableMode(st.mode)) return { ok: false, path: displayPath, kind, reason: "not-executable", detail: binName };
    }
    return { ok: true, path: displayPath, kind, reason: null, detail: null };
  }

  if (kind === "next-bundle-output") {
    const infoPlist = join(absPath, "Contents", "Info.plist");
    let infoStat;
    try { infoStat = lstatSync(infoPlist); } catch { return { ok: false, path: displayPath, kind, reason: "missing-required-entry", detail: "Contents/Info.plist" }; }
    if (!infoStat.isFile() || infoStat.size === 0) {
      return { ok: false, path: displayPath, kind, reason: infoStat.isFile() ? "empty-file" : "wrong-type", detail: "Contents/Info.plist" };
    }
    const idCheck = readBundleIdentifier(infoPlist);
    if (!idCheck.ok) return { ok: false, path: displayPath, kind, reason: idCheck.reason, detail: "Contents/Info.plist" };
    if (idCheck.id !== NEXT_BUNDLE_IDENTIFIER) {
      return { ok: false, path: displayPath, kind, reason: "invalid-bundle-id", detail: `expected ${NEXT_BUNDLE_IDENTIFIER}` };
    }
    const stalePlist = checkFreshness(infoPlist, minMtimeMs, "Contents/Info.plist");
    if (stalePlist) return { ...stalePlist, path: displayPath, kind };

    const triple = ctx.targetTriple || DEFAULT_TARGET_TRIPLE;
    const binariesDir = ctx.binariesDirAbs ?? join(ctx.root, "product/app/src-tauri/binaries");
    for (const exe of NEXT_BUNDLE_EXECUTABLES) {
      const exePath = join(absPath, "Contents", "MacOS", exe);
      let exeStat;
      try { exeStat = lstatSync(exePath); } catch { return { ok: false, path: displayPath, kind, reason: "missing-required-entry", detail: `Contents/MacOS/${exe}` }; }
      if (!exeStat.isFile()) return { ok: false, path: displayPath, kind, reason: "wrong-type", detail: `Contents/MacOS/${exe}` };
      if (exeStat.size === 0) return { ok: false, path: displayPath, kind, reason: "empty-file", detail: `Contents/MacOS/${exe}` };
      if (!isExecutableMode(exeStat.mode)) return { ok: false, path: displayPath, kind, reason: "not-executable", detail: `Contents/MacOS/${exe}` };
      if (exe === "lumind-ide") {
        const staleExe = checkFreshness(exePath, minMtimeMs, `Contents/MacOS/${exe}`);
        if (staleExe) return { ...staleExe, path: displayPath, kind };
      } else {
        // Prebuilt sidecars may keep source mtimes across Tauri bundle copy, and
        // Tauri bundle signing replaces ad-hoc Mach-O LC_CODE_SIGNATURE blobs.
        // Require exact bytes, or identical Mach-O unsigned payload plus valid
        // strict code signature; fail closed on any other difference.
        const stagedSidecar = join(binariesDir, `${exe}-${triple}`);
        let matchedStaged = false;
        try {
          if (statSync(stagedSidecar).isFile()) {
            matchedStaged = true;
            const cmp = compareSidecarBinaries(exePath, stagedSidecar);
            if (!cmp.ok) {
              const detail = cmp.reason === "sidecar-signature-invalid"
                ? `Contents/MacOS/${exe} failed strict code signature verification`
                : `Contents/MacOS/${exe} differs from staged sidecar`;
              return { ok: false, path: displayPath, kind, reason: cmp.reason, detail };
            }
          }
        } catch {
          matchedStaged = false;
        }
        if (!matchedStaged) {
          const staleExe = checkFreshness(exePath, minMtimeMs, `Contents/MacOS/${exe}`);
          if (staleExe) return { ...staleExe, path: displayPath, kind };
        }
      }
    }

    const bundledExt = join(absPath, "Contents", "Resources", "browser-extension");
    let extStat;
    try { extStat = lstatSync(bundledExt); } catch { return { ok: false, path: displayPath, kind, reason: "missing-required-entry", detail: "Contents/Resources/browser-extension" }; }
    if (!extStat.isDirectory()) return { ok: false, path: displayPath, kind, reason: "wrong-type", detail: "Contents/Resources/browser-extension" };
    const extCheck = checkExtensionDirectory(bundledExt, NEXT_EXTENSION_HOST, RELEASE_EXTENSION_HOST, minMtimeMs);
    if (!extCheck.ok) return { ...extCheck, path: displayPath, kind, detail: `bundled extension: ${extCheck.detail ?? extCheck.reason}` };

    if (ctx.extensionDirAbs) {
      let stagedExists = false;
      try { stagedExists = lstatSync(ctx.extensionDirAbs).isDirectory(); } catch { stagedExists = false; }
      if (stagedExists && !dirsMatchByteForByte(ctx.extensionDirAbs, bundledExt)) {
        return { ok: false, path: displayPath, kind, reason: "extension-mismatch", detail: "bundled extension differs from staged extension-next" };
      }
    }
    return { ok: true, path: displayPath, kind, reason: null, detail: null };
  }

  // Generic shipped-resources / build-output / rust-build-output already passed
  // real-directory and non-empty checks above.
  return { ok: true, path: displayPath, kind, reason: null, detail: null };
}

function buildEffectiveCoverage(resolvedRoot, compiled, options = {}) {
  const phase = options.phase ?? "repo";
  const buildMode = options.buildMode ?? "release";
  if (!VALID_PHASES.has(phase)) {
    throw new UsageError("phase must be source, bundle or repo");
  }
  if (!VALID_BUILD_MODES.has(buildMode)) {
    throw new UsageError("build-mode must be release or debug");
  }
  const entries = [];
  const seenKey = new Set();
  const addEntry = (entry) => {
    const absPath = entry.absPath ? resolve(entry.absPath) : join(resolvedRoot, entry.path);
    const relCheck = relative(resolvedRoot, absPath);
    const insideRepo = relCheck === "" || (!relCheck.startsWith("..") && !isAbsolute(relCheck));
    const displayPath = entry.path ?? (insideRepo ? normalizeRelPath(relCheck) : absPath);
    const key = `${absPath}\u0000${entry.kind ?? "build-output"}`;
    if (seenKey.has(key)) return;
    seenKey.add(key);
    entries.push({
      path: displayPath,
      displayPath,
      repoRel: insideRepo && relCheck !== "" ? normalizeRelPath(relCheck) : null,
      absPath,
      kind: entry.kind ?? "build-output",
      enforceFreshness: Boolean(entry.enforceFreshness),
      external: !insideRepo,
    });
  };

  if (phase === "source" || phase === "bundle") {
    for (const base of SOURCE_REQUIRED_COVERAGE) {
      if (base.kind === "next-build-output" && options.distDir) {
        addEntry({
          absPath: resolve(String(options.distDir)),
          kind: base.kind,
          enforceFreshness: true,
        });
      } else if (base.kind === "production-dependencies" && options.depsDir) {
        addEntry({
          absPath: resolve(String(options.depsDir)),
          kind: base.kind,
          enforceFreshness: false,
        });
      } else {
        addEntry({
          ...base,
          enforceFreshness: base.kind === "next-build-output",
        });
      }
    }
  }
  if (phase === "bundle") {
    for (const base of BUNDLE_REQUIRED_COVERAGE) {
      if (base.kind === "browser-extension-output" && options.extensionDir) {
        addEntry({
          absPath: resolve(String(options.extensionDir)),
          kind: base.kind,
          enforceFreshness: true,
        });
      } else if (base.kind === "sidecar-binaries" && options.binariesDir) {
        addEntry({
          absPath: resolve(String(options.binariesDir)),
          kind: base.kind,
          enforceFreshness: false,
        });
      } else {
        addEntry({
          ...base,
          enforceFreshness: base.kind === "browser-extension-output",
        });
      }
    }
    const bundlePath = options.bundle
      ? resolve(String(options.bundle))
      : options.targetDir
        ? join(resolve(String(options.targetDir)), buildMode, "bundle", "macos", "OpenLumind Next.app")
        : join(resolvedRoot, "product/app/target", buildMode, "bundle", "macos", "OpenLumind Next.app");
    addEntry({
      absPath: bundlePath,
      kind: "next-bundle-output",
      enforceFreshness: true,
    });
  }
  for (const custom of compiled.requiredCoverage) {
    addEntry({ path: custom.path, kind: custom.kind ?? "build-output", enforceFreshness: false });
  }
  if (phase === "repo") {
    if (options.distDir) {
      addEntry({
        absPath: resolve(String(options.distDir)),
        kind: "next-build-output",
        enforceFreshness: false,
      });
    }
    if (options.depsDir) {
      addEntry({
        absPath: resolve(String(options.depsDir)),
        kind: "production-dependencies",
        enforceFreshness: false,
      });
    }
  }
  return entries;
}

const JS_RESOLVE_EXTS = [".ts", ".tsx", ".mts", ".cts", ".js", ".jsx", ".mjs", ".cjs", ".json"];

function probeRepoFile(root, relCandidate) {
  const clean = normalizeRelPath(relCandidate);
  if (!clean || clean === ".." || clean.startsWith("../") || clean.startsWith("/")) return null;
  const tries = [clean];
  if (!extname(clean)) {
    for (const ext of JS_RESOLVE_EXTS) tries.push(`${clean}${ext}`);
    for (const ext of JS_RESOLVE_EXTS) tries.push(`${clean}/index${ext}`);
  } else if (/\.(?:[cm]?js)$/i.test(clean)) {
    const stem = clean.slice(0, clean.lastIndexOf("."));
    for (const tsExt of [".ts", ".tsx", ".mts", ".cts"]) tries.push(`${stem}${tsExt}`);
  }
  for (const candidate of tries) {
    const abs = join(root, candidate);
    try {
      const st = lstatSync(abs);
      if (st.isFile() || st.isSymbolicLink() || st.isDirectory()) return candidate;
    } catch {
      // continue
    }
  }
  return null;
}

function resolvePackageEntry(depsAbs, pkgSpecifier) {
  const parts = pkgSpecifier.split("/");
  const pkgName = pkgSpecifier.startsWith("@") ? parts.slice(0, 2).join("/") : parts[0];
  if (!pkgName) return null;
  const subPath = pkgSpecifier.slice(pkgName.length).replace(/^\/+/, "");
  const pkgDir = join(depsAbs, ...pkgName.split("/"));
  let pkgStat;
  try {
    pkgStat = statSync(pkgDir);
    if (!pkgStat.isDirectory()) return null;
  } catch {
    return null;
  }
  const realPkgDir = (() => {
    try { return realpathSync(pkgDir); } catch { return pkgDir; }
  })();
  const pickExport = (exp) => {
    if (typeof exp === "string") return exp;
    if (exp && typeof exp === "object") {
      for (const key of ["import", "module", "browser", "default", "require", "types"]) {
        if (exp[key]) {
          const picked = pickExport(exp[key]);
          if (picked) return picked;
        }
      }
    }
    return null;
  };
  const candidates = [];
  if (subPath) {
    candidates.push(subPath);
    for (const ext of JS_RESOLVE_EXTS) candidates.push(`${subPath}${ext}`);
    for (const ext of JS_RESOLVE_EXTS) candidates.push(`${subPath}/index${ext}`);
  } else {
    const pkgJson = readJsonSafe(join(realPkgDir, "package.json"));
    if (pkgJson && typeof pkgJson === "object") {
      if (pkgJson.exports) {
        const expTarget = typeof pkgJson.exports === "string"
          ? pkgJson.exports
          : pickExport(pkgJson.exports["."] ?? pkgJson.exports);
        if (expTarget) candidates.push(expTarget);
      }
      for (const field of ["module", "browser", "main"]) {
        if (typeof pkgJson[field] === "string") candidates.push(pkgJson[field]);
      }
    }
    candidates.push("index.js", "index.mjs", "index.ts", "index.tsx");
  }
  for (const relTarget of candidates) {
    if (!relTarget || typeof relTarget !== "string") continue;
    const cleaned = relTarget.replace(/^\.\//, "");
    const abs = resolve(realPkgDir, cleaned);
    if (!isInsideOrEqual(realPkgDir, abs)) continue;
    try {
      const st = statSync(abs);
      if (st.isFile()) return abs;
    } catch {
      // continue
    }
  }
  return null;
}

function collectPythonModuleTargets(strippedText, rel, root, includeHiddenImports = false) {
  const targets = [];
  const searchDirs = new Set([
    posix.dirname(rel) === "." ? "" : posix.dirname(rel),
    "product/local_brain_gateway",
    "product/recon/mse",
    "product/recon/protocol",
    "product/openlumind_browser",
    "product/scripts",
  ]);
  const modNamesToResolve = [];
  const re = new RegExp(PY_IMPORT_RE.source, PY_IMPORT_RE.flags);
  let m;
  while ((m = re.exec(strippedText)) !== null) {
    if (m[1]) modNamesToResolve.push(m[1]);
    if (m[2]) {
      for (const part of m[2].split(",")) {
        const name = part.trim().split(/\s+as\s+/)[0]?.trim();
        if (name) modNamesToResolve.push(name);
      }
    }
  }
  if (includeHiddenImports) {
    const hiddenBlock = /\bhiddenimports\s*=[\s\S]*?\]/.exec(strippedText);
    if (hiddenBlock) {
      for (const hm of hiddenBlock[0].matchAll(/"([A-Za-z_][A-Za-z0-9_]*)"/g)) {
        if (hm[1]) modNamesToResolve.push(hm[1]);
      }
    }
  }
  for (const modName of modNamesToResolve) {
    const top = modName.split(".")[0];
    const modPath = modName.split(".").join("/");
    for (const dir of searchDirs) {
      const fileRel = normalizeRelPath(dir ? `${dir}/${modPath}.py` : `${modPath}.py`);
      const pkgRel = normalizeRelPath(dir ? `${dir}/${modPath}/__init__.py` : `${modPath}/__init__.py`);
      const topRel = normalizeRelPath(dir ? `${dir}/${top}.py` : `${top}.py`);
      for (const cand of [fileRel, pkgRel, topRel]) {
        try {
          if (lstatSync(join(root, cand)).isFile()) {
            targets.push(cand);
            break;
          }
        } catch {
          // continue
        }
      }
    }
  }
  return [...new Set(targets)];
}

const BROAD_NON_ASSET_DIRS = new Set([
  "", ".", "product", "product/app", "product/scripts", "product/local_brain_gateway",
  "product/server", "product/recon", "product/tools", "product/openlumind_browser",
  "design", "design/archive", "design/status", "design/development", "design/architecture",
  "design/decisions", "design/ops", "website",
]);

const FILE_ONLY_EDGE_KINDS = new Set([
  "import", "dynamic-import", "require", "asset-url", "css-url", "css-import",
  "html-attr", "rust-include", "python-import", "script-path", "config-path",
]);

const DIR_ALLOWED_EDGE_KINDS = new Set([
  "glob", "config-dir", "config-alias",
]);

function stripPythonDocstringsForEdges(text) {
  // Only used during dependency-edge extraction (never raw text scanning) so a
  // docstring sentence like "Never modifies install_app.sh" does not pull an
  // unrelated release script into the Next build closure.
  return text.replace(/("""[\s\S]*?"""|'''[\s\S]*?''')/g, (match) => match.replace(/[^\n\r]/g, " "));
}

function collectReachableEdgesFromFile(abs, rel, text, ctx, depsAbs) {
  const edges = [];
  const ext = extname(rel).toLowerCase();
  const baseStripped = stripCommentsForFile(text, rel);
  const stripped = (ext === ".py" || ext === ".spec") ? stripPythonDocstringsForEdges(baseStripped) : baseStripped;
  const lineMeta = buildLineMeta(rel, text, ctx);
  const candidates = [];
  collectBuildCandidates(stripped, rel, candidates);
  const lineStarts = splitLinesWithStarts(stripped);
  const lines = stripped.split(/\r?\n/);

  for (const candidate of candidates) {
    if (!candidate || typeof candidate.value !== "string") continue;
    const line = lineNumberAt(lineStarts, candidate.index ?? 0);
    const lineText = lines[line - 1] ?? "";
    const lineStatus = lineMeta ? lineMeta.get(line) : null;
    if (lineStatus && (lineStatus.kind === "guard-denylist" || lineStatus.kind === "excluded-script" || lineStatus.kind === "optional-disabled-dep")) {
      continue;
    }
    const rawVal = candidate.value.trim();
    if (!rawVal) continue;
    // Skip bare parent traversals like "." or ".." or "../../.." that are
    // base-directory calculations rather than asset/source references.
    if (/^\.{1,2}(?:\/\.{1,2})*\/?$/.test(rawVal)) continue;
    const resolved = resolvePathCandidates(rawVal, rel, ctx, {
      allowBareDirectory: candidate.kind === "config-dir" || candidate.kind === "config-alias",
      baseDirs: candidate.baseDirs,
      kind: candidate.kind,
    });
    const isStrongEdge = FILE_ONLY_EDGE_KINDS.has(candidate.kind) || DIR_ALLOWED_EDGE_KINDS.has(candidate.kind);
    const isShellCopyLine = (ext === ".sh" || ext === ".bash" || ext === ".zsh")
      && /\b(?:cp|mv|ln|rsync|tar|zip|unzip|copy)\b/.test(lineText);
    const isConfigFile = /\.(?:json|jsonc|spec|toml|yaml|yml)$/i.test(rel)
      || /(?:^|\/)(?:vite|webpack|rollup|esbuild|tailwind|postcss)[^/]*\.config\.[cm]?[jt]s$/i.test(rel);
    if (isStrongEdge) {
      for (const rp of resolved.resolvedPaths) {
        const hit = probeRepoFile(ctx.root, rp);
        if (!hit) continue;
        // Skip generic parent container strings inside code files so a single
        // literal like "product/app" or "design/archive" never drags in an
        // entire unrelated repo tree. Explicit copy/glob/legacy imports still
        // pass through and pull in their real targets.
        let isDir = false;
        try { isDir = lstatSync(join(ctx.root, hit)).isDirectory(); } catch { isDir = false; }
        if (isDir) {
          if (BROAD_NON_ASSET_DIRS.has(hit)) continue;
          const allowDir = DIR_ALLOWED_EDGE_KINDS.has(candidate.kind)
            || isShellCopyLine
            || (isConfigFile && (candidate.kind === "config-path" || candidate.kind === "config-dir"))
            || isUnderLegacyDirectory(hit, ctx.compiled);
          if (!allowDir) continue;
          // In code files, config-path strings that are just helper prefixes
          // (like verify-next-independence.mjs referencing path strings) must
          // not expand directories unless explicitly copied/globbed/imported.
          if (ext === ".mjs" || ext === ".js" || ext === ".ts" || ext === ".py") {
            if (!isConfigFile && !DIR_ALLOWED_EDGE_KINDS.has(candidate.kind) && !isUnderLegacyDirectory(hit, ctx.compiled)) {
              continue;
            }
          }
        }
        edges.push({ kind: "repo", rel: hit, edgeKind: candidate.kind });
      }
    }
    if (depsAbs && (candidate.kind === "import" || candidate.kind === "dynamic-import" || candidate.kind === "require")) {
      if (!rawVal.startsWith("./") && !rawVal.startsWith("../") && !rawVal.startsWith("/") && !rawVal.startsWith("@/") && !/^[a-z]+:/i.test(rawVal)) {
        const pkgEntry = resolvePackageEntry(depsAbs, rawVal);
        if (pkgEntry) edges.push({ kind: "dep", abs: pkgEntry, edgeKind: candidate.kind });
      }
    }
  }

  if (ext === ".py" || ext === ".spec") {
    for (const pyRel of collectPythonModuleTargets(stripped, rel, ctx.root, ext === ".spec")) {
      edges.push({ kind: "repo", rel: pyRel, edgeKind: "python-import" });
    }
  }

  if (ext === ".sh" || ext === ".bash" || ext === ".zsh") {
    const callRe = new RegExp(NPM_SCRIPT_CALL_RE.source, NPM_SCRIPT_CALL_RE.flags);
    let m;
    while ((m = callRe.exec(stripped)) !== null) {
      const called = m[1];
      if (called && ctx.invokedNpmScripts) ctx.invokedNpmScripts.add(called);
    }
  }
  return edges;
}

function walkNodeModulesSymlinksAndCount(depsAbs, basePrefix, ctx, reachedDepRealPaths, coverageKey) {
  const stack = [{ abs: depsAbs, rel: basePrefix }];
  let symlinksChecked = 0;
  let unreachedCount = 0;
  let reachedCount = 0;
  while (stack.length > 0) {
    const cur = stack.pop();
    let names;
    try {
      names = readdirSync(cur.abs);
    } catch {
      ctx.counters.unreadableFiles += 1;
      recordPartial(ctx, cur.rel || ".", null, "readdir-error");
      continue;
    }
    names.sort(compareText);
    for (const name of names) {
      if ([".cache", ".vite", ".vite-temp", "__pycache__", ".pytest_cache", ".mypy_cache"].includes(name)) continue;
      const abs = join(cur.abs, name);
      const rel = cur.rel ? `${cur.rel}/${name}` : name;
      let st;
      try {
        st = lstatSync(abs);
      } catch {
        ctx.counters.unreadableFiles += 1;
        recordPartial(ctx, rel, null, "lstat-error");
        continue;
      }
      if (st.isSymbolicLink()) {
        symlinksChecked += 1;
        // pnpm stores internal workspace/store links inside .pnpm and package
        // node_modules; only scan legacy/escaping targets without following.
        let rawTarget = "";
        try { rawTarget = readlinkSync(abs); } catch {
          ctx.counters.unreadableFiles += 1;
          recordPartial(ctx, rel, null, "readlink-error");
          continue;
        }
        ctx.counters.symlinksScanned += 1;
        const lexical = resolve(dirname(abs), rawTarget);
        let canonical = null;
        try {
          canonical = realpathSync(abs);
        } catch (error) {
          if (error?.code === "ELOOP") {
            ctx.counters.cyclicSymlinks += 1;
            recordPartial(ctx, rel, null, "cyclic-symlink");
          } else {
            ctx.counters.brokenSymlinks += 1;
            recordPartial(ctx, rel, null, "broken-symlink");
          }
          continue;
        }
        const outsideDeps = !isInsideOrEqual(depsAbs, canonical);
        const hitsLegacy = checkTargetPath(lexical, ctx) || checkTargetPath(canonical, ctx)
          || (rawTarget && (ctx.matcher.hasMatch(rawTarget) || ctx.matcher.legacyFragmentMatches(rawTarget).length > 0));
        if (hitsLegacy || outsideDeps) {
          const cls = classifyPath(rel, { compiled: ctx.compiled, dependencyCache: ctx.dependencyCache, phase: ctx.phase });
          if (hitsLegacy) {
            ctx.store.add({
              category: "symlink",
              kind: "symlink",
              rule: "legacy-path",
              file: rel,
              line: null,
              column: null,
              classification: cls.classification,
              area: cls.area,
              blocking: true,
              occurrences: 1,
            });
          } else if (outsideDeps) {
            const rootPosix = toPosix(ctx.root);
            const targetPosix = toPosix(canonical);
            if (targetPosix.startsWith(`${rootPosix}/`)) {
              const targetRel = normalizeRelPath(targetPosix.slice(rootPosix.length + 1));
              if (targetRel && ctx.enqueueReferencedRepoPath) ctx.enqueueReferencedRepoPath(targetRel, "dep-symlink");
            } else {
              recordPartial(ctx, rel, null, "symlink-outside-deps");
            }
          }
        }
      } else if (st.isDirectory()) {
        stack.push({ abs, rel });
      } else if (st.isFile()) {
        let real = abs;
        try { real = realpathSync(abs); } catch { real = abs; }
        if (reachedDepRealPaths.has(real)) reachedCount += 1;
        else unreachedCount += 1;
      }
    }
  }
  ctx.unreachedDependencyFiles += unreachedCount;
  if (coverageKey && (symlinksChecked > 0 || reachedCount > 0 || unreachedCount > 0)) {
    ctx.coverageHits.set(coverageKey, (ctx.coverageHits.get(coverageKey) ?? 0) + reachedCount + Math.max(1, symlinksChecked));
  }
}

function scanReachableNextInputs(resolvedRoot, effectiveCoverage, ctx) {
  const pkgPath = join(resolvedRoot, "product/app/package.json");
  const buildScriptPath = join(resolvedRoot, "product/scripts/build_next_app.sh");
  const cargoTomlPath = join(resolvedRoot, "product/app/src-tauri/Cargo.toml");
  const buildScriptText = existsSync(buildScriptPath) ? readFileSync(buildScriptPath, "utf8") : "";

  ctx.invokedNpmScripts = new Set();
  if (existsSync(pkgPath)) {
    const pkgText = readFileSync(pkgPath, "utf8");
    const parsedPkg = parsePackageJsonNextScripts(pkgText, ctx.invokedNpmScripts);
    ctx.excludedNonNextScripts = parsedPkg.excluded;
    ctx.excludedNonNextScriptNames = new Set(parsedPkg.excluded.map((e) => e.name));
  } else {
    ctx.excludedNonNextScripts = [];
    ctx.excludedNonNextScriptNames = new Set();
  }

  ctx.optionalDisabledDeps = [];
  ctx.disabledCargoDepLines = new Map();
  const enabledCargoDepPaths = [];
  if (existsSync(cargoTomlPath)) {
    const cargoText = readFileSync(cargoTomlPath, "utf8");
    const parsedCargo = parseCargoOptionalPathDeps(cargoText, buildScriptText);
    ctx.optionalDisabledDeps = parsedCargo.disabled;
    for (const dep of parsedCargo.disabled) {
      ctx.disabledCargoDepLines.set(dep.line, { kind: "optional-disabled-dep", reason: `optional-feature-disabled:${dep.name}` });
    }
    for (const dep of parsedCargo.enabled) {
      enabledCargoDepPaths.push(dep.path);
    }
  }

  const depsEntry = effectiveCoverage.find((entry) => entry.kind === "production-dependencies");
  const depsAbs = depsEntry && existsSync(depsEntry.absPath) && (() => {
    try { return lstatSync(depsEntry.absPath).isDirectory(); } catch { return false; }
  })() ? depsEntry.absPath : null;

  const visitedRepoFiles = new Set();
  const visitedRepoDirs = new Set();
  const visitedSymlinks = new Set();
  const reachedDepRealPaths = new Set();
  const depQueue = [];
  const fileQueue = [];
  let rootCount = 0;

  const enqueueRepoFile = (rel, referencedFromNonSeed = false) => {
    const clean = normalizeRelPath(rel);
    if (!clean || clean === ".." || clean.startsWith("../") || clean.startsWith("/")) return;
    if (visitedRepoFiles.has(clean)) return;
    if (!referencedFromNonSeed && shouldSkipRel(clean, ctx.protectedPrefixes, ctx.skipPrefixes, ctx.directScanPrefixes)) {
      ctx.counters.skippedToolEntries += 1;
      return;
    }
    const abs = join(resolvedRoot, clean);
    let st;
    try { st = lstatSync(abs); } catch { return; }
    if (st.isSymbolicLink()) {
      if (visitedSymlinks.has(clean)) return;
      visitedSymlinks.add(clean);
      const cls = referencedFromNonSeed
        ? { classification: "active", area: inferArea(clean), blocking: true }
        : undefined;
      scanSymlink(abs, clean, ctx, { classification: cls });
      // Also pull in symlink targets inside repo so referenced legacy/history files are scanned.
      try {
        const canonical = realpathSync(abs);
        if (isStrictlyInside(resolvedRoot, canonical)) {
          const inner = normalizeRelPath(relative(resolvedRoot, canonical));
          if (inner) enqueueRepoPath(inner, true);
        }
      } catch {
        // Broken or cyclic already recorded by scanSymlink.
      }
      return;
    }
    if (!st.isFile()) return;
    visitedRepoFiles.add(clean);
    fileQueue.push({ rel: clean, abs, size: st.size, referenced: referencedFromNonSeed });
  };

  const enqueueRepoDir = (rel, referencedFromNonSeed = false) => {
    const clean = normalizeRelPath(rel);
    if (!clean || clean === ".." || clean.startsWith("../") || clean.startsWith("/")) return;
    if (visitedRepoDirs.has(clean)) return;
    if (!referencedFromNonSeed && shouldSkipRel(clean, ctx.protectedPrefixes, ctx.skipPrefixes, ctx.directScanPrefixes)) {
      ctx.counters.skippedToolEntries += 1;
      return;
    }
    const abs = join(resolvedRoot, clean);
    let names;
    try { names = readdirSync(abs); } catch {
      ctx.counters.unreadableFiles += 1;
      recordPartial(ctx, clean, null, "readdir-error");
      return;
    }
    visitedRepoDirs.add(clean);
    names.sort(compareText);
    for (const name of names) {
      if (shouldSkipDirName(name, false)) continue;
      const childRel = `${clean}/${name}`;
      if (!referencedFromNonSeed && shouldSkipRel(childRel, ctx.protectedPrefixes, ctx.skipPrefixes, ctx.directScanPrefixes)) {
        ctx.counters.skippedToolEntries += 1;
        continue;
      }
      const childAbs = join(abs, name);
      let st;
      try { st = lstatSync(childAbs); } catch {
        ctx.counters.unreadableFiles += 1;
        recordPartial(ctx, childRel, null, "lstat-error");
        continue;
      }
      if (st.isSymbolicLink()) enqueueRepoFile(childRel, referencedFromNonSeed);
      else if (st.isDirectory()) enqueueRepoDir(childRel, referencedFromNonSeed);
      else if (st.isFile()) enqueueRepoFile(childRel, referencedFromNonSeed);
      else ctx.counters.skippedSpecialFiles += 1;
    }
  };

  const enqueueRepoPath = (rel, referencedFromNonSeed = false) => {
    const clean = normalizeRelPath(rel);
    if (!clean) return;
    if (clean === "product/app/node_modules" || clean.startsWith("product/app/node_modules/")) return;
    const abs = join(resolvedRoot, clean);
    let st;
    try { st = lstatSync(abs); } catch { return; }
    if (st.isDirectory()) enqueueRepoDir(clean, referencedFromNonSeed);
    else enqueueRepoFile(clean, referencedFromNonSeed);
  };

  ctx.enqueueReferencedRepoPath = (rel, reason) => {
    ctx.buildInputEdges += 1;
    const clean = normalizeRelPath(rel);
    if (isHistoryDoc(clean)) ctx.referencedHistoryPaths.add(clean);
    if (isUnderLegacyDirectory(clean, ctx.compiled)) ctx.referencedFrozenPaths.add(clean);
    if (reason) ctx.referencedByActiveCount += 1;
    enqueueRepoPath(clean, true);
  };

  const enqueueDepFile = (absPath) => {
    let real = absPath;
    try { real = realpathSync(absPath); } catch { return; }
    if (reachedDepRealPaths.has(real)) return;
    let st;
    try { st = statSync(real); } catch { return; }
    if (!st.isFile()) return;
    reachedDepRealPaths.add(real);
    depQueue.push({ abs: real, size: st.size });
  };

  // Seed 1: explicit requiredCoverage entries (except production-dependencies).
  for (const entry of effectiveCoverage) {
    if (entry.external || entry.kind === "production-dependencies") continue;
    if (!entry.repoRel) continue;
    if (ctx.directScanPrefixes.includes(entry.repoRel)) continue;
    rootCount += 1;
    enqueueRepoPath(entry.repoRel, false);
  }
  // Seed 2: authoritative Next entry files and directories present in repo.
  for (const rel of NEXT_ENTRY_ROOT_FILES) {
    if (existsSync(join(resolvedRoot, rel))) {
      rootCount += 1;
      enqueueRepoFile(rel, false);
    }
  }
  for (const rel of NEXT_ENTRY_ROOT_DIRS) {
    if (existsSync(join(resolvedRoot, rel))) {
      rootCount += 1;
      enqueueRepoDir(rel, false);
    }
  }
  // Seed 3: enabled optional Cargo path deps (if any).
  for (const relDep of enabledCargoDepPaths) {
    const resolved = posix.normalize(posix.join("product/app/src-tauri", relDep));
    if (resolved && !resolved.startsWith("../")) {
      rootCount += 1;
      enqueueRepoPath(resolved, true);
    }
  }

  ctx.reachabilityRootsCount = rootCount;

  // BFS over repo files in Next input closure.
  while (fileQueue.length > 0) {
    const item = fileQueue.shift();
    const baseCls = classifyPath(item.rel, {
      compiled: ctx.compiled,
      dependencyCache: ctx.dependencyCache,
      phase: ctx.phase,
    });
    const effectiveCls = item.referenced && (baseCls.classification === "frozen-legacy" || baseCls.classification === "history-docs" || baseCls.classification === "test-tooling")
      ? { classification: "active", area: baseCls.area, blocking: true }
      : baseCls;
    scanFile(item.abs, item.rel, item.size, ctx, { classification: effectiveCls });

    // Skip expanding edges from pure attribution files and non-text binaries.
    if (effectiveCls.classification === "third-party-attribution") continue;
    if (item.size > MAX_FILE_BYTES) continue;
    const ext = extname(item.rel).toLowerCase();
    if (![".js", ".jsx", ".mjs", ".cjs", ".ts", ".tsx", ".mts", ".cts", ".vue", ".svelte", ".css", ".scss", ".sass", ".less", ".html", ".htm", ".svg", ".json", ".jsonc", ".sh", ".bash", ".zsh", ".py", ".spec", ".rs", ".toml"].includes(ext)) {
      continue;
    }
    let text;
    try {
      const buf = readFileSync(item.abs);
      if (isProbablyBinary(buf, item.rel)) continue;
      text = buf.toString("utf8");
    } catch {
      continue;
    }
    const edges = collectReachableEdgesFromFile(item.abs, item.rel, text, ctx, depsAbs);
    for (const edge of edges) {
      if (edge.kind === "repo") {
        // Avoid expanding unrelated trees from verifier scripts' self-referential
        // test fixtures or generic path literals; real imports/includes/copies
        // and any edge into legacy/history paths are always followed.
        if (item.rel === "product/app/scripts/verify-next-independence.mjs"
          || item.rel === "product/app/scripts/verify-next-clean-build.mjs") {
          if (edge.edgeKind !== "import" && edge.edgeKind !== "dynamic-import" && edge.edgeKind !== "require" && edge.edgeKind !== "rust-include") {
            continue;
          }
        }
        if (edge.rel === item.rel) continue;
        if (!visitedRepoFiles.has(edge.rel) && !visitedRepoDirs.has(edge.rel)) {
          ctx.buildInputEdges += 1;
          const isLegacyTarget = isHistoryDoc(edge.rel) || isUnderLegacyDirectory(edge.rel, ctx.compiled);
          if (isHistoryDoc(edge.rel)) ctx.referencedHistoryPaths.add(edge.rel);
          if (isUnderLegacyDirectory(edge.rel, ctx.compiled)) ctx.referencedFrozenPaths.add(edge.rel);
          if (edge.edgeKind === "rust-include" || edge.edgeKind === "import" || edge.edgeKind === "dynamic-import" || edge.edgeKind === "require" || edge.edgeKind === "python-import" || isLegacyTarget) {
            if (isLegacyTarget) ctx.referencedByActiveCount += 1;
            enqueueRepoPath(edge.rel, isLegacyTarget);
          } else {
            enqueueRepoPath(edge.rel, false);
          }
        }
      } else if (edge.kind === "dep") {
        ctx.buildInputEdges += 1;
        enqueueDepFile(edge.abs);
      }
    }
  }

  // If any Next script invoked an excluded npm script, re-enable it and scan package.json.
  if (ctx.invokedNpmScripts.size > 0 && existsSync(pkgPath)) {
    const newlyActivated = ctx.excludedNonNextScripts.filter((e) => ctx.invokedNpmScripts.has(e.name));
    if (newlyActivated.length > 0) {
      const pkgText = readFileSync(pkgPath, "utf8");
      const refreshed = parsePackageJsonNextScripts(pkgText, ctx.invokedNpmScripts);
      ctx.excludedNonNextScripts = refreshed.excluded;
      ctx.excludedNonNextScriptNames = new Set(refreshed.excluded.map((e) => e.name));
      visitedRepoFiles.delete("product/app/package.json");
      enqueueRepoFile("product/app/package.json", false);
      while (fileQueue.length > 0) {
        const item = fileQueue.shift();
        scanFile(item.abs, item.rel, item.size, ctx);
      }
    }
  }

  // BFS over reachable node_modules files referenced by Next sources.
  const depHitKey = depsEntry ? (depsEntry.external ? depsEntry.absPath : depsEntry.repoRel) : null;
  while (depQueue.length > 0) {
    const depItem = depQueue.shift();
    const insideRepo = isStrictlyInside(resolvedRoot, depItem.abs);
    const rel = insideRepo
      ? normalizeRelPath(relative(resolvedRoot, depItem.abs))
      : `@deps/node_modules/${normalizeRelPath(relative(depsAbs, depItem.abs))}`;
    scanFile(depItem.abs, rel, depItem.size, ctx, { coverageKey: depHitKey });
    const ext = extname(depItem.abs).toLowerCase();
    if (![".js", ".mjs", ".cjs", ".ts", ".tsx", ".css"].includes(ext) || depItem.size > MAX_FILE_BYTES) continue;
    let text;
    try { text = readFileSync(depItem.abs, "utf8"); } catch { continue; }
    const stripped = stripCommentsForFile(text, rel);
    const cands = [];
    collectBuildCandidates(stripped, rel, cands);
    const pkgDir = dirname(depItem.abs);
    for (const c of cands) {
      if (!c || typeof c.value !== "string") continue;
      if (c.kind !== "import" && c.kind !== "dynamic-import" && c.kind !== "require" && c.kind !== "css-import") continue;
      const spec = c.value.trim();
      if (!spec || spec.startsWith("node:") || /^[a-z]+:/i.test(spec)) continue;
      if (spec.startsWith("./") || spec.startsWith("../")) {
        const target = resolve(pkgDir, spec);
        const tries = [target, ...JS_RESOLVE_EXTS.map((e) => `${target}${e}`), ...JS_RESOLVE_EXTS.map((e) => join(target, `index${e}`))];
        for (const t of tries) {
          try {
            if (statSync(t).isFile()) {
              enqueueDepFile(t);
              break;
            }
          } catch {
            // continue
          }
        }
      } else if (depsAbs) {
        const pkgEntry = resolvePackageEntry(depsAbs, spec);
        if (pkgEntry) enqueueDepFile(pkgEntry);
      }
    }
  }

  // Always audit node_modules symlinks for legacy/escaping targets and count unreached files.
  if (depsAbs && (!depsEntry || !depsEntry.external)) {
    walkNodeModulesSymlinksAndCount(
      depsAbs,
      depsEntry?.repoRel ?? "product/app/node_modules",
      ctx,
      reachedDepRealPaths,
      depHitKey,
    );
  }
}

function isProtectedFromRepoWalkSkip(rel, protectedPrefixes, skipPrefixes = SKIP_REL_PREFIXES) {
  return isUnderSkipPrefix(rel, skipPrefixes)
    && protectedPrefixes.some((prefix) => rel === prefix || rel.startsWith(`${prefix}/`) || prefix.startsWith(`${rel}/`));
}

function isPathReferencedByActive(rel, referencedPaths) {
  if (!rel || !referencedPaths || referencedPaths.size === 0) return false;
  for (const ref of referencedPaths) {
    if (!ref) continue;
    if (rel === ref || rel.startsWith(`${ref}/`)) return true;
  }
  return false;
}

function isBlockingPartial(record, ctx) {
  if (ctx.phase === "repo") return true;
  if (!record || record.classification !== "history-docs") return true;
  if (record.isShipped || record.isArtifact) return true;
  if (!isArchivePartialReason(record.reason, record.rawMember)) return true;
  if (!record.rawPath) return true;
  for (const prefix of ctx.coverageRepoKeys ?? []) {
    if (record.rawPath === prefix || record.rawPath.startsWith(`${prefix}/`) || prefix.startsWith(`${record.rawPath}/`)) {
      return true;
    }
  }
  if (isPathReferencedByActive(record.rawPath, ctx.referencedHistoryPaths)) return true;
  return false;
}

function buildReport(ctx, coverageResults, missingCoverage) {
  const findings = ctx.store.findings;
  const byCategory = new Map();
  const byClassification = new Map();
  const byArea = new Map();
  const byKind = new Map();
  let blockingCount = 0;
  let nonBlockingCount = 0;
  let totalOccurrences = 0;
  for (const finding of findings) {
    totalOccurrences += finding.occurrences;
    const categoryEntry = byCategory.get(finding.category) ?? { total: 0, blocking: 0, nonBlocking: 0, occurrences: 0 };
    categoryEntry.total += 1;
    if (finding.blocking) categoryEntry.blocking += 1;
    else categoryEntry.nonBlocking += 1;
    categoryEntry.occurrences += finding.occurrences;
    byCategory.set(finding.category, categoryEntry);
    byClassification.set(finding.classification, (byClassification.get(finding.classification) ?? 0) + 1);
    byArea.set(finding.area, (byArea.get(finding.area) ?? 0) + 1);
    byKind.set(finding.kind, (byKind.get(finding.kind) ?? 0) + 1);
    if (finding.blocking) blockingCount += 1;
    else nonBlockingCount += 1;
  }
  const blockingPartials = [];
  const nonBlockingPartials = [];
  let blockingPartialCount = 0;
  let nonBlockingPartialCount = 0;
  for (const record of ctx.partialRecords ?? []) {
    const entry = {
      path: ctx.matcher.redactPath(record.rawPath),
      member: record.rawMember ? ctx.matcher.redactPath(record.rawMember) : null,
      reason: record.reason,
    };
    if (isBlockingPartial(record, ctx)) {
      blockingPartialCount += 1;
      if (blockingPartials.length < 500) blockingPartials.push(entry);
    } else {
      nonBlockingPartialCount += 1;
      if (nonBlockingPartials.length < 500) nonBlockingPartials.push(entry);
    }
  }
  const effectivePartialCount = ctx.partialRecords ? blockingPartialCount : ctx.counters.partials;
  const effectivePartials = ctx.partialRecords ? blockingPartials : ctx.partials;
  const blockingFindings = findings
    .filter((finding) => finding.blocking)
    .sort((a, b) =>
      compareText(a.area, b.area)
      || compareText(a.file, b.file)
      || (a.line ?? 0) - (b.line ?? 0)
      || compareText(a.category, b.category))
    .slice(0, 500)
    .map((finding) => ({
      category: finding.category,
      kind: finding.kind,
      rule: finding.rule,
      location: finding.location,
      classification: finding.classification,
      area: finding.area,
      occurrences: finding.occurrences,
    }));
  const sortedObject = (map) => Object.fromEntries([...map.entries()].sort((a, b) => compareText(a[0], b[0])));
  const guardDenylistFindings = (ctx.guardDenylistRecords ?? []).map((entry) => ({
    file: ctx.matcher.redactPath(entry.file),
    line: entry.line,
    category: entry.category,
    reason: entry.reason,
  }));
  const thirdPartyAttributionFindings = findings
    .filter((f) => f.classification === "third-party-attribution")
    .slice(0, 500)
    .map((f) => ({
      category: f.category,
      kind: f.kind,
      location: f.location,
      occurrences: f.occurrences,
    }));
  const exemptedFindings = (ctx.exemptedRecords ?? [])
    .slice()
    .sort((a, b) => compareText(a.location, b.location) || compareText(a.category, b.category));
  const ok = blockingCount === 0 && missingCoverage.length === 0 && effectivePartialCount === 0 && ctx.store.truncated === 0;
  return {
    ok,
    phase: ctx.phase,
    scopeMode: ctx.phase === "repo" ? "full-repo" : "reachable-inputs",
    rulesVersion: ctx.compiled.version,
    rulesMeta: ctx.rulesMeta ?? null,
    summary: {
      filesScanned: ctx.counters.filesScanned,
      bytesScanned: ctx.counters.bytesScanned,
      binaryFiles: ctx.counters.binaryFiles,
      archivesScanned: ctx.counters.archivesScanned,
      symlinksScanned: ctx.counters.symlinksScanned,
      brokenSymlinks: ctx.counters.brokenSymlinks,
      cyclicSymlinks: ctx.counters.cyclicSymlinks,
      skippedSecrets: ctx.counters.skippedSecrets,
      skippedSpecialFiles: ctx.counters.skippedSpecialFiles,
      skippedToolEntries: ctx.counters.skippedToolEntries ?? 0,
      unreadableFiles: ctx.counters.unreadableFiles,
      findingsTotal: findings.length,
      findingsOccurrences: totalOccurrences,
      blockingFindings: blockingCount,
      nonBlockingFindings: nonBlockingCount,
      exemptedFindings: exemptedFindings.length,
      blockingFindingsTruncated: Math.max(0, blockingCount - blockingFindings.length),
      findingsTruncated: ctx.store.truncated,
      missingCoverage: missingCoverage.length,
      partialCoverage: effectivePartialCount,
      nonBlockingPartials: nonBlockingPartialCount,
      scopeBreakdown: {
        nextInputs: ctx.scopeCounts?.nextInputs ?? 0,
        actualDependencies: ctx.scopeCounts?.actualDependencies ?? 0,
        packagedArtifacts: ctx.scopeCounts?.packagedArtifacts ?? 0,
        historicalOrLegacy: ctx.scopeCounts?.historicalOrLegacy ?? 0,
        skippedToolEntries: ctx.counters.skippedToolEntries ?? 0,
      },
    },
    ...(ctx.phase !== "repo" ? {
      reachability: {
        rootsCount: ctx.reachabilityRootsCount ?? 0,
        reachedFiles: ctx.counters.filesScanned,
        buildInputEdges: ctx.buildInputEdges ?? 0,
        referencedByActiveCount: ctx.referencedByActiveCount ?? 0,
        unreachedDependencyFiles: ctx.unreachedDependencyFiles ?? 0,
        excludedNonNextScripts: ctx.excludedNonNextScripts ?? [],
        optionalDisabledDeps: ctx.optionalDisabledDeps ?? [],
        guardDenylistCount: guardDenylistFindings.length,
        guardDenylistFindings: guardDenylistFindings.slice(0, 200),
        thirdPartyAttributionCount: findings.filter((f) => f.classification === "third-party-attribution").length,
        thirdPartyAttributionFindings,
        thirdPartyStaticDictCount: findings.filter((f) => f.classification === "third-party-static-dict").length,
        compressedVerifiedAssetCount: findings.filter((f) => f.classification === "compressed-verified-asset").length,
        thirdPartyRuntimeCount: findings.filter((f) => f.classification === "third-party-runtime").length,
        verifiedRangeFindings: (ctx.verifiedRangeRecords ?? []).slice(0, 200).map((entry) => ({
          file: ctx.matcher.redactPath(entry.file),
          offset: entry.offset,
          category: entry.category,
          classification: entry.classification,
          label: entry.label,
          occurrences: entry.occurrences,
        })),
      },
    } : {}),
    categories: sortedObject(byCategory),
    classifications: sortedObject(byClassification),
    areas: sortedObject(byArea),
    kinds: sortedObject(byKind),
    coverage: coverageResults.map((entry) => ({
      path: ctx.matcher.redactPath(entry.path),
      kind: entry.kind,
      ok: entry.ok,
      reason: entry.reason,
      filesScanned: entry.filesScanned ?? 0,
      ...(entry.detail ? { detail: ctx.matcher.redact(entry.detail) } : {}),
    })),
    missingCoverage: missingCoverage.map((entry) => ({
      path: ctx.matcher.redactPath(entry.path),
      kind: entry.kind,
      ...(entry.reason ? { reason: entry.reason } : {}),
      ...(entry.detail ? { detail: ctx.matcher.redact(entry.detail) } : {}),
    })),
    partials: effectivePartials,
    nonBlockingPartials,
    referencedFrozenPaths: [...(ctx.referencedFrozenPaths ?? [])]
      .map((entry) => ctx.matcher.redactPath(entry))
      .sort(compareText)
      .slice(0, 500),
    exemptedFindings,
    blockingFindings,
  };
}

export function verifyNextIndependence(options = {}, maybeOptions = {}) {
  let rulesInput;
  let root = DEFAULT_REPO_ROOT;
  let phase = "repo";
  let bundle = null;
  let targetDir = null;
  let buildMode = "release";
  let extensionDir = null;
  let binariesDir = null;
  let distDir = null;
  let depsDir = null;
  let codegenAssetsDir = null;
  let trustedRuntimeMembersExtra = [];
  let toolDirs = [];
  let rulesPath = null;
  let targetTriple = DEFAULT_TARGET_TRIPLE;
  let minMtimeMs = null;
  let rulesMeta = null;
  let requireSufficient = false;
  let requireExplicitCoverage = false;
  if (options && typeof options === "object" && !Array.isArray(options) && Object.prototype.hasOwnProperty.call(options, "rules")) {
    rulesInput = options.rules;
    if (options.root !== undefined) root = options.root;
    if (options.phase !== undefined) phase = options.phase;
    if (options.bundle !== undefined) bundle = options.bundle;
    if (options.targetDir !== undefined) targetDir = options.targetDir;
    if (options.buildMode !== undefined) buildMode = options.buildMode;
    if (options.extensionDir !== undefined) extensionDir = options.extensionDir;
    if (options.binariesDir !== undefined) binariesDir = options.binariesDir;
    if (options.distDir !== undefined) distDir = options.distDir;
    if (options.depsDir !== undefined) depsDir = options.depsDir;
    if (options.codegenAssetsDir !== undefined) codegenAssetsDir = options.codegenAssetsDir;
    if (Array.isArray(options.trustedRuntimeMembers)) trustedRuntimeMembersExtra = options.trustedRuntimeMembers;
    if (Array.isArray(options.toolDirs)) toolDirs = options.toolDirs;
    if (options.rulesPath !== undefined) rulesPath = options.rulesPath;
    if (options.targetTriple !== undefined) targetTriple = options.targetTriple;
    if (options.minMtimeMs !== undefined) minMtimeMs = options.minMtimeMs;
    if (options.rulesMeta !== undefined) rulesMeta = options.rulesMeta;
    if (options.requireSufficient !== undefined) requireSufficient = Boolean(options.requireSufficient);
    if (options.requireExplicitCoverage !== undefined) requireExplicitCoverage = Boolean(options.requireExplicitCoverage);
  } else {
    rulesInput = options;
    if (maybeOptions && typeof maybeOptions === "object") {
      if (maybeOptions.root !== undefined) root = maybeOptions.root;
      if (maybeOptions.phase !== undefined) phase = maybeOptions.phase;
      if (maybeOptions.bundle !== undefined) bundle = maybeOptions.bundle;
      if (maybeOptions.targetDir !== undefined) targetDir = maybeOptions.targetDir;
      if (maybeOptions.buildMode !== undefined) buildMode = maybeOptions.buildMode;
      if (maybeOptions.extensionDir !== undefined) extensionDir = maybeOptions.extensionDir;
      if (maybeOptions.binariesDir !== undefined) binariesDir = maybeOptions.binariesDir;
      if (maybeOptions.distDir !== undefined) distDir = maybeOptions.distDir;
      if (maybeOptions.depsDir !== undefined) depsDir = maybeOptions.depsDir;
      if (maybeOptions.codegenAssetsDir !== undefined) codegenAssetsDir = maybeOptions.codegenAssetsDir;
      if (Array.isArray(maybeOptions.trustedRuntimeMembers)) trustedRuntimeMembersExtra = maybeOptions.trustedRuntimeMembers;
      if (Array.isArray(maybeOptions.toolDirs)) toolDirs = maybeOptions.toolDirs;
      if (maybeOptions.rulesPath !== undefined) rulesPath = maybeOptions.rulesPath;
      if (maybeOptions.targetTriple !== undefined) targetTriple = maybeOptions.targetTriple;
      if (maybeOptions.minMtimeMs !== undefined) minMtimeMs = maybeOptions.minMtimeMs;
      if (maybeOptions.rulesMeta !== undefined) rulesMeta = maybeOptions.rulesMeta;
      if (maybeOptions.requireSufficient !== undefined) requireSufficient = Boolean(maybeOptions.requireSufficient);
      if (maybeOptions.requireExplicitCoverage !== undefined) requireExplicitCoverage = Boolean(maybeOptions.requireExplicitCoverage);
    }
  }
  if (!VALID_PHASES.has(phase)) {
    throw new UsageError("phase must be source, bundle or repo");
  }
  if (!VALID_BUILD_MODES.has(buildMode)) {
    throw new UsageError("build-mode must be release or debug");
  }
  if (minMtimeMs !== null && (!Number.isFinite(minMtimeMs) || minMtimeMs < 0)) {
    throw new UsageError("min-mtime-ms must be a non-negative number");
  }
  const validatedRules = validateRules(rulesInput, {
    requireSufficient: requireSufficient || phase === "source" || phase === "bundle",
    requireExplicitCoverage: requireExplicitCoverage && phase === "repo",
  });
  if (trustedRuntimeMembersExtra.length > 0) {
    const validatedExtra = validateTrustedRuntimeMembers(trustedRuntimeMembersExtra, "trustedRuntimeMembers");
    validatedRules.trustedRuntimeMembers = validateTrustedRuntimeMembers(
      [...validatedRules.trustedRuntimeMembers, ...validatedExtra],
      "trustedRuntimeMembers",
    );
  }
  const matcher = createMatcher(validatedRules);
  const compiled = matcher.compiled;
  const resolvedRoot = resolve(String(root));
  let rootStat;
  try {
    rootStat = lstatSync(resolvedRoot);
  } catch {
    throw new UsageError("root directory does not exist");
  }
  if (!rootStat.isDirectory()) throw new UsageError("root must be a directory");

  const effectiveCoverage = buildEffectiveCoverage(resolvedRoot, compiled, {
    phase,
    bundle,
    targetDir,
    buildMode,
    extensionDir,
    binariesDir,
    distDir,
    depsDir,
  });
  const skipPrefixes = [...SKIP_REL_PREFIXES];
  const addSkipCandidate = (rawPath) => {
    if (!rawPath || typeof rawPath !== "string") return;
    const abs = isAbsolute(rawPath) ? resolve(rawPath) : resolve(resolvedRoot, rawPath);
    const rel = relative(resolvedRoot, abs);
    if (!rel || rel.startsWith("..") || isAbsolute(rel)) return;
    const normalized = normalizeRelPath(rel);
    if (normalized && !skipPrefixes.includes(normalized)) skipPrefixes.push(normalized);
  };
  for (const dir of toolDirs) addSkipCandidate(dir);
  if (rulesPath) {
    addSkipCandidate(rulesPath);
    addSkipCandidate(`${rulesPath}.sha256`);
  }
  const protectedPrefixes = effectiveCoverage.filter((entry) => entry.repoRel).map((entry) => entry.repoRel);
  // Coverage entries explicitly supplied via --dist-dir/--deps-dir/--bundle/--extension-dir
  // that live under a skipped tool dir are scanned directly so sibling temp/log/run
  // directories stay excluded.
  const directScanEntries = effectiveCoverage.filter((entry) => {
    if (entry.external) return true;
    if (!entry.repoRel || !isUnderSkipPrefix(entry.repoRel, skipPrefixes)) return false;
    return entry.kind === "next-build-output"
      || entry.kind === "production-dependencies"
      || entry.kind === "browser-extension-output"
      || entry.kind === "sidecar-binaries"
      || entry.kind === "next-bundle-output";
  });
  const directScanPrefixes = directScanEntries
    .filter((entry) => !entry.external && entry.repoRel)
    .map((entry) => entry.repoRel);
  const extensionEntry = effectiveCoverage.find((entry) => entry.kind === "browser-extension-output");
  const binariesEntry = effectiveCoverage.find((entry) => entry.kind === "sidecar-binaries");
  const distEntry = effectiveCoverage.find((entry) => entry.kind === "next-build-output");
  const externalDepsEntry = effectiveCoverage.find((entry) => entry.kind === "production-dependencies" && entry.external);
  const dependencyCache = new Map();
  dependencyCache.root = resolvedRoot;
  if (externalDepsEntry) {
    dependencyCache.externalDepsRoot = resolveDepsProjectRoot(externalDepsEntry.absPath, resolvedRoot);
  }
  const ctx = {
    root: resolvedRoot,
    phase,
    targetTriple,
    minMtimeMs,
    extensionDirAbs: extensionEntry ? extensionEntry.absPath : null,
    binariesDirAbs: binariesDir ? resolve(String(binariesDir)) : (binariesEntry ? binariesEntry.absPath : null),
    protectedPrefixes,
    skipPrefixes,
    directScanPrefixes,
    coverageRepoKeys: [...new Set(effectiveCoverage.filter((entry) => entry.repoRel).map((entry) => entry.repoRel))],
    coverageHits: new Map(),
    compiled,
    matcher,
    rulesMeta,
    dependencyCache,
    aliasBaseCache: new Map(),
    referencedHistoryPaths: new Set(),
    referencedFrozenPaths: new Set(),
    guardDenylistRecords: [],
    exemptedRecords: [],
    verifiedRangeRecords: [],
    thirdPartyRuntimeRecords: [],
    verifiedCodegenAssets: [],
    excludedNonNextScripts: [],
    excludedNonNextScriptNames: new Set(),
    optionalDisabledDeps: [],
    disabledCargoDepLines: new Map(),
    buildInputEdges: 0,
    referencedByActiveCount: 0,
    unreachedDependencyFiles: 0,
    reachabilityRootsCount: 0,
    partialRecords: [],
    scopeCounts: {
      nextInputs: 0,
      actualDependencies: 0,
      packagedArtifacts: 0,
      historicalOrLegacy: 0,
    },
    counters: {
      filesScanned: 0,
      bytesScanned: 0,
      binaryFiles: 0,
      archivesScanned: 0,
      symlinksScanned: 0,
      brokenSymlinks: 0,
      cyclicSymlinks: 0,
      skippedSecrets: 0,
      skippedSpecialFiles: 0,
      skippedToolEntries: 0,
      unreadableFiles: 0,
      archivePartials: 0,
      partials: 0,
    },
    partials: [],
    store: createFindingStore(matcher),
  };

  if (codegenAssetsDir && distEntry?.absPath) {
    const resolvedAssetsDir = isAbsolute(codegenAssetsDir)
      ? resolve(String(codegenAssetsDir))
      : resolve(resolvedRoot, String(codegenAssetsDir));
    const assetClassification = {
      classification: "build-artifact",
      area: "app-other",
      blocking: true,
    };
    ctx.verifiedCodegenAssets = loadVerifiedCodegenBrotliAssets(
      resolvedAssetsDir,
      distEntry.absPath,
      assetClassification,
      ctx,
    );
  }

  if (phase === "repo") {
    walkDirectory(resolvedRoot, "", ctx);
  } else {
    scanReachableNextInputs(resolvedRoot, effectiveCoverage, ctx);
  }

  // Explicitly scan external required directories and direct coverage overrides
  // (e.g. a dynamic CARGO_TARGET_DIR, --deps-dir, --dist-dir inside clean-build
  // scratch, or staged extension) so they are never omitted or drag in siblings.
  for (const entry of directScanEntries) {
    let st;
    try { st = lstatSync(entry.absPath); } catch { continue; }
    if (st.isSymbolicLink()) continue;
    const isDeps = entry.kind === "production-dependencies";
    const prefix = entry.external
      ? (entry.kind === "next-bundle-output"
        ? "@bundle"
        : isDeps
          ? "@deps/node_modules"
          : entry.kind === "next-build-output"
            ? "@dist"
            : entry.kind === "sidecar-binaries"
              ? `@binaries/${basename(entry.absPath)}`
              : `@ext/${basename(entry.absPath)}`)
      : entry.repoRel;
    const depCacheForEntry = isDeps && entry.external
      ? (() => {
        const cache = new Map();
        cache.root = resolvedRoot;
        cache.externalDepsRoot = resolveDepsProjectRoot(entry.absPath, resolvedRoot);
        return cache;
      })()
      : null;
    const prevDepCache = ctx.dependencyCache;
    if (depCacheForEntry) ctx.dependencyCache = depCacheForEntry;
    const classification = isDeps
      ? null
      : { classification: "build-artifact", area: "build-output", blocking: true };
    const hitKey = entry.external ? entry.absPath : entry.repoRel;
    try {
      if (isDeps && phase !== "repo" && st.isDirectory()) {
        // In source/bundle phases, audit external deps symlinks & counts without
        // presuming unreferenced dependency assets (README/test/example) are shipped.
        walkNodeModulesSymlinksAndCount(entry.absPath, prefix, ctx, new Set(), hitKey);
      } else if (st.isDirectory()) {
        walkDirectory(entry.absPath, prefix, ctx, {
          disableSkip: true,
          classification,
          coverageKey: hitKey,
        });
      } else if (st.isFile()) {
        scanFile(entry.absPath, prefix, st.size, ctx, {
          classification,
          coverageKey: hitKey,
        });
      }
    } finally {
      ctx.dependencyCache = prevDepCache;
    }
  }

  if (ctx.store.truncated > 0) recordPartial(ctx, "<finding-store>", null, "finding-limit");

  const coverageResults = [];
  const missingCoverage = [];
  for (const entry of effectiveCoverage) {
    const check = inspectCoverageEntry(entry, ctx);
    const hitKey = entry.external ? entry.absPath : entry.repoRel;
    const filesScanned = hitKey ? (ctx.coverageHits.get(hitKey) ?? 0) : 0;
    let finalCheck = { ...check, filesScanned };
    if (finalCheck.ok && filesScanned === 0) {
      finalCheck = {
        ...finalCheck,
        ok: false,
        reason: "not-scanned",
        detail: isProtectedFromRepoWalkSkip(entry.repoRel ?? "", protectedPrefixes, skipPrefixes)
          ? "skipped by walk rule"
          : "zero files scanned under required coverage target",
      };
    }
    coverageResults.push(finalCheck);
    if (!finalCheck.ok) {
      missingCoverage.push({
        path: finalCheck.path,
        kind: finalCheck.kind,
        reason: finalCheck.reason,
        ...(finalCheck.detail ? { detail: finalCheck.detail } : {}),
      });
    }
  }
  return buildReport(ctx, coverageResults, missingCoverage);
}

export function formatHumanReport(report) {
  const lines = [];
  const summary = report.summary;
  lines.push(`Next independence scan: ${report.ok ? "PASS" : "FAIL"} (phase=${report.phase ?? "repo"}, scope=${report.scopeMode ?? "full-repo"})`);
  if (report.rulesMeta) {
    lines.push(
      `Rules: sha256=${report.rulesMeta.sha256.slice(0, 12)}… integrity=${report.rulesMeta.integrityVerified ? report.rulesMeta.integritySource : "unverified"} patterns=${report.rulesMeta.patterns}`,
    );
  }
  lines.push(`Scope: ${summary.filesScanned} files, ${summary.bytesScanned} bytes, ${summary.archivesScanned} archives, ${summary.binaryFiles} binary payloads, ${summary.symlinksScanned} symlinks`);
  if (report.reachability) {
    const rc = report.reachability;
    lines.push(`Reachability: roots=${rc.rootsCount}, edges=${rc.buildInputEdges}, unreachedDeps=${rc.unreachedDependencyFiles}, guardDenylist=${rc.guardDenylistCount}, excludedScripts=${rc.excludedNonNextScripts.length}, optionalDisabledDeps=${rc.optionalDisabledDeps.length}, thirdPartyAttribution=${rc.thirdPartyAttributionCount}`);
  }
  lines.push(`Findings: ${summary.findingsTotal} (${summary.blockingFindings} blocking, ${summary.nonBlockingFindings} non-blocking, ${summary.exemptedFindings ?? 0} exempted), ${summary.findingsOccurrences} occurrences`);
  if (report.exemptedFindings?.length > 0) {
    lines.push(`Exempted locations (${report.exemptedFindings.length}):`);
    for (const finding of report.exemptedFindings.slice(0, MAX_FINDINGS_IN_TEXT)) {
      lines.push(`  - [${finding.category}/${finding.rule}] ${finding.location} (${finding.kind}, x${finding.occurrences})`);
    }
  }
  if (summary.findingsTruncated > 0) {
    lines.push(`Finding store truncated: ${summary.findingsTruncated} additional findings were not retained`);
  }
  lines.push(`Symlinks: ${summary.brokenSymlinks} broken, ${summary.cyclicSymlinks} cyclic; secrets skipped: ${summary.skippedSecrets}; unreadable: ${summary.unreadableFiles}`);
  const classifications = Object.entries(report.classifications);
  if (classifications.length > 0) {
    lines.push("By classification:");
    for (const [name, count] of classifications) lines.push(`  ${name}: ${count}`);
  }
  const categories = Object.entries(report.categories);
  if (categories.length > 0) {
    lines.push("By category:");
    for (const [name, value] of categories) {
      lines.push(`  ${name}: ${value.total} total, ${value.blocking} blocking, ${value.nonBlocking} non-blocking`);
    }
  }
  if (report.missingCoverage.length > 0) {
    lines.push(`Missing required coverage (${report.missingCoverage.length}):`);
    for (const entry of report.missingCoverage) {
      const suffix = entry.reason ? ` [${entry.reason}${entry.detail ? `: ${entry.detail}` : ""}]` : "";
      lines.push(`  - ${entry.path} (${entry.kind})${suffix}`);
    }
  }
  if (report.partials.length > 0) {
    lines.push(`Partial coverage (${summary.partialCoverage}):`);
    for (const entry of report.partials.slice(0, MAX_FINDINGS_IN_TEXT)) {
      const where = `${entry.path}${entry.member ? `!${entry.member}` : ""}`;
      lines.push(`  - ${where} [${entry.reason}]`);
    }
  }
  if (report.nonBlockingPartials?.length > 0) {
    lines.push(`Historical non-blocking partials (${summary.nonBlockingPartials}):`);
    for (const entry of report.nonBlockingPartials.slice(0, MAX_FINDINGS_IN_TEXT)) {
      const where = `${entry.path}${entry.member ? `!${entry.member}` : ""}`;
      lines.push(`  - ${where} [${entry.reason}]`);
    }
  }
  if (report.blockingFindings.length > 0) {
    const shown = Math.min(report.blockingFindings.length, MAX_FINDINGS_IN_TEXT);
    lines.push(`Blocking locations (${shown} of ${summary.blockingFindings}):`);
    for (const finding of report.blockingFindings.slice(0, MAX_FINDINGS_IN_TEXT)) {
      lines.push(`  - [${finding.category}/${finding.classification}] ${finding.location} (${finding.kind}, x${finding.occurrences})`);
    }
  }
  return lines.join("\n");
}

const HELP_TEXT = `Usage: node scripts/verify-next-independence.mjs --rules <rules.json> [options]

Runs the offline Next independence audit against a repository root. Every
prohibited name, domain, account, gateway trust marker and legacy path comes
from the external rules file; this script embeds no product-specific rules.

Options:
  --rules <file>           External rules JSON (schema version 1). Required
                           unless OPENLUMIND_INDEPENDENCE_RULES is set.
  --rules-sha256 <hex>     Expected 64-hex SHA-256 of the rules file (or set
                           OPENLUMIND_INDEPENDENCE_RULES_SHA256, or place a
                           <rules>.sha256 sidecar next to the rules file).
  --require-integrity      Fail closed if no rules SHA-256 digest is supplied.
  --phase <mode>           Audit phase: source | bundle | repo (default: repo).
                           - source: current source, loaded configs/resources,
                             clean dist-next and production node_modules.
                           - bundle: source checks plus sidecars, staged Next
                             extension and the built OpenLumind Next.app bundle.
                           - repo: requires explicit non-empty requiredCoverage
                             in the rules file.
  --root <dir>             Repository root to scan (defaults to this worktree root).
  --dist-dir <dir>         Explicit path to clean-built dist-next for phase=source|bundle.
  --deps-dir <dir>         Explicit path to offline node_modules for phase=source|bundle.
  --tool-dir <dir>         Tool-generated temp/log/cache dir to skip (repeatable;
                           never overrides requiredCoverage).
  --target-dir <dir>       Dynamic Cargo/Tauri target dir for phase=bundle.
  --build-mode <mode>      release | debug (default: release).
  --bundle <path>          Explicit path to OpenLumind Next.app for phase=bundle.
  --extension-dir <path>   Explicit path to staged extension-next directory.
  --binaries-dir <path>    Explicit path to staged sidecar binaries directory.
  --codegen-assets-dir <dir>
                           Explicit path to tauri-codegen Brotli assets dir;
                           decompresses and re-scans plaintext against dist-next.
  --trusted-runtime-manifest <file>
                           Optional JSON manifest (version=1) of exact
                           PyInstaller runtime/guard member size+SHA-256 entries.
  --trusted-runtime-manifest-sha256 <hex>
                           Expected 64-hex SHA-256 of the trusted runtime manifest.
  --target-triple <triple> Expected sidecar target triple (default: aarch64-apple-darwin).
  --min-mtime-ms <ms>      Reject stale build artifacts older than this epoch ms.
  --json                   Print the redacted machine-readable report.
  -h, --help               Show this message.

Exit codes:
  0  clean, fully covered
  1  blocking findings, missing/invalid/stale coverage or partial coverage
  2  invalid usage, missing/insufficient rules or failed integrity check`;

function parseCliArgs(argv, env = process.env) {
  const options = {
    rulesPath: null,
    rulesSha256: null,
    requireIntegrity: false,
    phase: "repo",
    root: DEFAULT_REPO_ROOT,
    distDir: null,
    depsDir: null,
    toolDirs: [],
    targetDir: null,
    buildMode: "release",
    bundle: null,
    extensionDir: null,
    binariesDir: null,
    codegenAssetsDir: null,
    trustedRuntimeManifest: null,
    trustedRuntimeManifestSha256: null,
    targetTriple: DEFAULT_TARGET_TRIPLE,
    minMtimeMs: null,
    json: false,
    help: false,
  };
  const valueFlags = new Map([
    ["--rules", "rulesPath"],
    ["--rules-sha256", "rulesSha256"],
    ["--phase", "phase"],
    ["--root", "root"],
    ["--dist-dir", "distDir"],
    ["--deps-dir", "depsDir"],
    ["--target-dir", "targetDir"],
    ["--build-mode", "buildMode"],
    ["--bundle", "bundle"],
    ["--extension-dir", "extensionDir"],
    ["--binaries-dir", "binariesDir"],
    ["--codegen-assets-dir", "codegenAssetsDir"],
    ["--trusted-runtime-manifest", "trustedRuntimeManifest"],
    ["--trusted-runtime-manifest-sha256", "trustedRuntimeManifestSha256"],
    ["--target-triple", "targetTriple"],
    ["--min-mtime-ms", "minMtimeMs"],
  ]);
  for (let index = 0; index < argv.length; index += 1) {
    const arg = argv[index];
    if (arg === "--help" || arg === "-h") {
      options.help = true;
      continue;
    }
    if (arg === "--json") {
      options.json = true;
      continue;
    }
    if (arg === "--require-integrity") {
      options.requireIntegrity = true;
      continue;
    }
    if (arg === "--tool-dir") {
      const value = argv[index + 1];
      if (value === undefined || value === "" || value.startsWith("--")) {
        throw new UsageError("--tool-dir requires a value");
      }
      index += 1;
      options.toolDirs.push(value);
      continue;
    }
    if (arg.startsWith("--tool-dir=")) {
      const value = arg.slice("--tool-dir=".length);
      if (!value) throw new UsageError("--tool-dir requires a value");
      options.toolDirs.push(value);
      continue;
    }
    if (valueFlags.has(arg)) {
      const value = argv[index + 1];
      if (value === undefined || value === "" || value.startsWith("--")) {
        throw new UsageError(`${arg} requires a value`);
      }
      index += 1;
      options[valueFlags.get(arg)] = value;
      continue;
    }
    let matchedEquals = false;
    for (const [flag, key] of valueFlags) {
      if (arg.startsWith(`${flag}=`)) {
        const value = arg.slice(flag.length + 1);
        if (!value) throw new UsageError(`${flag} requires a value`);
        options[key] = value;
        matchedEquals = true;
        break;
      }
    }
    if (matchedEquals) continue;
    throw new UsageError("unknown argument");
  }
  if (!VALID_PHASES.has(options.phase)) {
    throw new UsageError("--phase must be source, bundle or repo");
  }
  if (!VALID_BUILD_MODES.has(options.buildMode)) {
    throw new UsageError("--build-mode must be release or debug");
  }
  if (options.minMtimeMs !== null) {
    const parsed = Number(options.minMtimeMs);
    if (!Number.isFinite(parsed) || parsed < 0) {
      throw new UsageError("--min-mtime-ms must be a non-negative number");
    }
    options.minMtimeMs = parsed;
  }
  if (!options.help && !options.rulesPath) {
    const envRules = typeof env?.OPENLUMIND_INDEPENDENCE_RULES === "string"
      ? env.OPENLUMIND_INDEPENDENCE_RULES.trim()
      : "";
    if (envRules) options.rulesPath = envRules;
  }
  if (!options.help && !options.rulesSha256) {
    const envSha = typeof env?.OPENLUMIND_INDEPENDENCE_RULES_SHA256 === "string"
      ? env.OPENLUMIND_INDEPENDENCE_RULES_SHA256.trim()
      : "";
    if (envSha) options.rulesSha256 = envSha;
  }
  if (!options.help && !options.rulesPath) {
    throw new UsageError("--rules <rules.json> or OPENLUMIND_INDEPENDENCE_RULES is required");
  }
  return options;
}

function runCli(argv) {
  let options;
  try {
    options = parseCliArgs(argv);
  } catch (error) {
    process.stderr.write(`verify-next-independence: ${error.message}\n`);
    return 2;
  }
  if (options.help) {
    process.stdout.write(`${HELP_TEXT}\n`);
    return 0;
  }
  let report;
  try {
    const loaded = loadRulesWithMeta(options.rulesPath, {
      expectedSha256: options.rulesSha256,
      requireIntegrity: options.requireIntegrity,
      requireSufficient: true,
      requireExplicitCoverage: options.phase === "repo",
    });
    const runtimeManifest = options.trustedRuntimeManifest
      ? loadTrustedRuntimeManifest(options.trustedRuntimeManifest, {
          expectedSha256: options.trustedRuntimeManifestSha256,
          requireIntegrity: options.requireIntegrity,
        })
      : null;
    report = verifyNextIndependence({
      rules: loaded.rules,
      rulesMeta: loaded.meta,
      rulesPath: resolveRulesPath(options.rulesPath),
      root: options.root,
      phase: options.phase,
      distDir: options.distDir,
      depsDir: options.depsDir,
      codegenAssetsDir: options.codegenAssetsDir,
      trustedRuntimeMembers: runtimeManifest?.members ?? [],
      toolDirs: options.toolDirs,
      targetDir: options.targetDir,
      buildMode: options.buildMode,
      bundle: options.bundle,
      extensionDir: options.extensionDir,
      binariesDir: options.binariesDir,
      targetTriple: options.targetTriple,
      minMtimeMs: options.minMtimeMs,
      requireSufficient: true,
      requireExplicitCoverage: options.phase === "repo",
    });
  } catch (error) {
    if (error instanceof RulesError || error instanceof UsageError) {
      process.stderr.write(`verify-next-independence: ${error.message}\n`);
    } else {
      process.stderr.write("verify-next-independence: unexpected failure\n");
    }
    return 2;
  }
  if (options.json) process.stdout.write(`${JSON.stringify(report, null, 2)}\n`);
  else process.stdout.write(`${formatHumanReport(report)}\n`);
  return report.ok ? 0 : 1;
}

function isDirectExecution() {
  if (!process.argv[1]) return false;
  try {
    return realpathSync(process.argv[1]) === realpathSync(fileURLToPath(import.meta.url));
  } catch {
    return resolve(process.argv[1]) === resolve(fileURLToPath(import.meta.url));
  }
}

if (isDirectExecution()) {
  process.exitCode = runCli(process.argv.slice(2));
}

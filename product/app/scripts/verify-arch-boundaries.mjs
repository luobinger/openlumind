/**
 * 自动化架构边界门禁：基于 TypeScript AST 校验分层依赖、循环依赖、跨 feature 导入、Tauri 边界与单文件行数上限。
 * 用法：node scripts/verify-arch-boundaries.mjs [--root <dir>] [--max-lines <n>]
 */

import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { dirname, extname, join, posix, relative, resolve, sep } from "node:path";
import { fileURLToPath } from "node:url";
import ts from "typescript";

const APP_ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const DEFAULT_ROOT = join(APP_ROOT, "src-next");
const DEFAULT_MAX_LINES = 1200;

const SOURCE_EXTENSIONS = new Set([".ts", ".tsx", ".mts", ".js", ".jsx", ".mjs"]);
const RESOLVE_EXTENSIONS = [".ts", ".tsx", ".mts", ".js", ".jsx", ".mjs"];

const ALLOWED_LAYER_TARGETS = {
  app: new Set(["app", "features", "core", "shared", "workers"]),
  features: new Set(["features", "core", "shared"]),
  core: new Set(["core", "shared"]),
  shared: new Set(["shared"]),
  workers: new Set(["workers", "core", "shared"]),
};

const TAURI_IMPORT_WHITELIST = new Set([
  "core/ipc/transport.ts",
  "core/ipc/invoke.ts",
  "app/windowLifecycle.ts",
]);

function toPosix(filePath) {
  return filePath.split(sep).join(posix.sep);
}

function getScriptKind(filePath) {
  const ext = extname(filePath).toLowerCase();
  if (ext === ".tsx") return ts.ScriptKind.TSX;
  if (ext === ".jsx") return ts.ScriptKind.JSX;
  if (ext === ".js" || ext === ".mjs") return ts.ScriptKind.JS;
  return ts.ScriptKind.TS;
}

function collectSourceFiles(rootDir) {
  const results = [];

  function walk(currentDir) {
    const entries = readdirSync(currentDir, { withFileTypes: true });
    entries.sort((a, b) => a.name.localeCompare(b.name));
    for (const entry of entries) {
      if (entry.name === "node_modules" || entry.name === ".git" || entry.name === "dist" || entry.name === "dist-next") {
        continue;
      }
      const fullPath = join(currentDir, entry.name);
      if (entry.isDirectory()) {
        walk(fullPath);
      } else if (entry.isFile() && SOURCE_EXTENSIONS.has(extname(entry.name).toLowerCase())) {
        results.push(fullPath);
      }
    }
  }

  walk(rootDir);
  return results;
}

const GLOBAL_ALIAS_ROOTS = new Set(["globalThis", "window", "self", "global", "require"]);

function unwrapExpression(node) {
  let current = node;
  while (current) {
    if (
      ts.isParenthesizedExpression(current) ||
      ts.isAsExpression(current) ||
      ts.isTypeAssertionExpression(current) ||
      ts.isNonNullExpression(current) ||
      (typeof ts.isSatisfiesExpression === "function" && ts.isSatisfiesExpression(current))
    ) {
      current = current.expression;
      continue;
    }
    return current;
  }
  return current;
}

function isGlobalNamespaceExpression(node) {
  const current = unwrapExpression(node);
  if (!current) return false;
  if (ts.isIdentifier(current)) {
    return GLOBAL_ALIAS_ROOTS.has(current.text);
  }
  if (ts.isPropertyAccessExpression(current) || ts.isElementAccessExpression(current)) {
    return isGlobalNamespaceExpression(current.expression);
  }
  return false;
}

/**
 * Static string evaluator for module specifiers:
 * literals, no-substitution templates, template expressions, string concatenation,
 * file-level `const` bindings and wrapper-call parameter environments.
 * Unresolvable expressions return null so callers never guess (avoids false positives).
 */
function resolveStaticString(node, bindings, env = null, stack = new Set()) {
  const expr = unwrapExpression(node);
  if (!expr) return null;
  if (ts.isStringLiteral(expr) || ts.isNoSubstitutionTemplateLiteral(expr)) {
    return expr.text;
  }
  if (ts.isIdentifier(expr)) {
    if (env && env.has(expr.text)) return env.get(expr.text);
    if (!bindings.has(expr.text) || stack.has(expr.text)) return null;
    const nextStack = new Set(stack);
    nextStack.add(expr.text);
    return resolveStaticString(bindings.get(expr.text), bindings, env, nextStack);
  }
  if (ts.isTemplateExpression(expr)) {
    let out = expr.head.text;
    for (const span of expr.templateSpans) {
      const piece = resolveStaticString(span.expression, bindings, env, stack);
      if (piece === null) return null;
      out += piece + span.literal.text;
    }
    return out;
  }
  if (ts.isBinaryExpression(expr) && expr.operatorToken.kind === ts.SyntaxKind.PlusToken) {
    const left = resolveStaticString(expr.left, bindings, env, stack);
    const right = resolveStaticString(expr.right, bindings, env, stack);
    if (left === null || right === null) return null;
    return left + right;
  }
  return null;
}

/**
 * Static directory prefix of a partially-dynamic template specifier
 * (e.g. `../../app/${name}` -> `../../app/`) so layer/cross-feature rules still apply.
 * Only returns a prefix when it starts like an internal module specifier.
 */
function templateStaticPrefix(node, bindings, env = null) {
  const expr = unwrapExpression(node);
  if (!expr || !ts.isTemplateExpression(expr)) return null;
  let text = expr.head.text;
  for (const span of expr.templateSpans) {
    const piece = resolveStaticString(span.expression, bindings, env);
    if (piece === null) break;
    text += piece + span.literal.text;
  }
  const lastSlash = text.lastIndexOf("/");
  if (lastSlash < 0) return null;
  const prefix = text.slice(0, lastSlash + 1);
  if (prefix.startsWith("./") || prefix.startsWith("../") || prefix.startsWith("@/")) {
    return prefix;
  }
  return null;
}

function collectBindingInfo(sourceFile) {
  const bindings = new Map();
  const rawAliasInits = new Map();
  const wrapperDefs = new Map();
  const wrapperImportCalls = new Set();

  function collectParamNames(params) {
    return params.map((param) => (ts.isIdentifier(param.name) ? param.name.text : null));
  }

  function usesParam(node, paramNames) {
    if (!paramNames.some(Boolean)) return false;
    let found = false;
    function walk(child) {
      if (found) return;
      if (ts.isIdentifier(child) && paramNames.includes(child.text)) {
        found = true;
        return;
      }
      ts.forEachChild(child, walk);
    }
    walk(node);
    return found;
  }

  function recordWrapperCandidate(name, params, body) {
    if (!name || !body) return;
    const paramNames = collectParamNames(params);
    function walk(node) {
      if (node !== body && (ts.isFunctionDeclaration(node) || ts.isFunctionExpression(node) || ts.isArrowFunction(node))) {
        return;
      }
      if (
        ts.isCallExpression(node) &&
        node.expression.kind === ts.SyntaxKind.ImportKeyword &&
        node.arguments.length >= 1
      ) {
        const arg = node.arguments[0];
        if (usesParam(arg, paramNames)) {
          wrapperDefs.set(name, { params: paramNames, importArg: arg });
          wrapperImportCalls.add(node);
          return;
        }
      }
      ts.forEachChild(node, walk);
    }
    walk(body);
  }

  function visitDeclarations(node) {
    if (ts.isVariableDeclaration(node) && ts.isIdentifier(node.name) && node.initializer) {
      const init = node.initializer;
      if (ts.isArrowFunction(init) || ts.isFunctionExpression(init)) {
        recordWrapperCandidate(node.name.text, init.parameters, init.body);
      } else {
        bindings.set(node.name.text, init);
        rawAliasInits.set(node.name.text, init);
      }
    } else if (ts.isFunctionDeclaration(node) && node.name && node.body) {
      recordWrapperCandidate(node.name.text, node.parameters, node.body);
    }
    ts.forEachChild(node, visitDeclarations);
  }
  visitDeclarations(sourceFile);

  // Aliases of import wrappers (const load2 = load).
  let changed = true;
  while (changed) {
    changed = false;
    for (const [name, init] of rawAliasInits) {
      if (wrapperDefs.has(name)) continue;
      const expr = unwrapExpression(init);
      if (expr && ts.isIdentifier(expr) && wrapperDefs.has(expr.text)) {
        wrapperDefs.set(name, wrapperDefs.get(expr.text));
        changed = true;
      }
    }
  }

  // Indirect loader aliases: const req = globalThis.__req / const req = otherAlias.
  // Restricted to global-namespace roots so ordinary `obj.method` aliases stay quiet.
  const aliases = new Set();
  changed = true;
  while (changed) {
    changed = false;
    for (const [name, init] of rawAliasInits) {
      if (aliases.has(name) || wrapperDefs.has(name)) continue;
      const expr = unwrapExpression(init);
      if (!expr) continue;
      let matched = false;
      if (isGlobalNamespaceExpression(expr)) {
        matched =
          ts.isPropertyAccessExpression(expr) ||
          ts.isElementAccessExpression(expr) ||
          ts.isIdentifier(expr);
      } else if (ts.isIdentifier(expr) && aliases.has(expr.text)) {
        matched = true;
      }
      if (matched) {
        aliases.add(name);
        changed = true;
      }
    }
  }

  return { bindings, wrapperDefs, wrapperImportCalls, aliases };
}

function extractModuleReferences(filePath, sourceText) {
  const sourceFile = ts.createSourceFile(
    filePath,
    sourceText,
    ts.ScriptTarget.Latest,
    true,
    getScriptKind(filePath),
  );
  const { bindings, wrapperDefs, wrapperImportCalls, aliases } = collectBindingInfo(sourceFile);
  const refs = [];

  function getLine(node) {
    return sourceFile.getLineAndCharacterOfPosition(node.getStart(sourceFile)).line + 1;
  }

  function addRef(specifier, node, extra = {}) {
    if (typeof specifier !== "string" || specifier === "") return;
    refs.push({ specifier, line: getLine(node), ...extra });
  }

  function visit(node) {
    if (ts.isImportDeclaration(node) && ts.isStringLiteral(node.moduleSpecifier)) {
      refs.push({
        specifier: node.moduleSpecifier.text,
        line: getLine(node.moduleSpecifier),
      });
    } else if (
      ts.isExportDeclaration(node) &&
      node.moduleSpecifier &&
      ts.isStringLiteral(node.moduleSpecifier)
    ) {
      refs.push({
        specifier: node.moduleSpecifier.text,
        line: getLine(node.moduleSpecifier),
      });
    } else if (
      ts.isCallExpression(node) &&
      node.expression.kind === ts.SyntaxKind.ImportKeyword &&
      node.arguments.length >= 1
    ) {
      if (!wrapperImportCalls.has(node)) {
        const firstArg = node.arguments[0];
        const resolved = resolveStaticString(firstArg, bindings);
        if (resolved !== null) {
          addRef(resolved, firstArg);
        } else {
          const prefix = templateStaticPrefix(firstArg, bindings);
          if (prefix !== null) addRef(prefix, node, { directoryPrefix: true });
        }
      } else {
        // Wrapper `(p) => import(`../../app/${p}`)` already pins a forbidden static directory
        // even before a call site is analyzed; plain `(p) => import(p)` yields no prefix.
        const prefix = templateStaticPrefix(node.arguments[0], bindings);
        if (prefix !== null) addRef(prefix, node, { directoryPrefix: true });
      }
    } else if (ts.isCallExpression(node)) {
      const callee = unwrapExpression(node.expression);
      if (callee && ts.isIdentifier(callee)) {
        const wrapper = wrapperDefs.get(callee.text);
        if (wrapper) {
          const env = new Map();
          wrapper.params.forEach((paramName, index) => {
            if (!paramName) return;
            const arg = node.arguments[index];
            if (!arg) return;
            const value = resolveStaticString(arg, bindings);
            if (value !== null) env.set(paramName, value);
          });
          const resolved = resolveStaticString(wrapper.importArg, bindings, env);
          if (resolved !== null) {
            addRef(resolved, callee);
          } else {
            const prefix = templateStaticPrefix(wrapper.importArg, bindings, env);
            if (prefix !== null) addRef(prefix, callee, { directoryPrefix: true });
          }
        } else if (aliases.has(callee.text)) {
          const firstArg = node.arguments[0];
          if (firstArg) {
            const resolved = resolveStaticString(firstArg, bindings);
            if (resolved !== null) addRef(resolved, firstArg);
          }
        }
      }
    }

    ts.forEachChild(node, visit);
  }

  visit(sourceFile);
  return refs;
}

function safeIsFile(filePath) {
  try {
    return statSync(filePath).isFile();
  } catch {
    return false;
  }
}

function safeIsDirectory(dirPath) {
  try {
    return statSync(dirPath).isDirectory();
  } catch {
    return false;
  }
}

/**
 * Case-insensitive path canonicalization against the real directory entries.
 * On macOS' default case-insensitive filesystem `../../App/brand` resolves to
 * `app/brand.ts`, but the written spelling hid the layer violation (P3). Walking
 * the directory tree with a per-run cache returns the on-disk casing on every
 * platform, so `../Core/x` is judged as the real `core/x` target.
 */
function resolveCanonicalPath(rootDir, absPath, dirEntryCache) {
  const rel = relative(rootDir, absPath);
  if (rel === "") return rootDir;
  if (rel.startsWith("..") || rel.startsWith(sep) || /^[A-Za-z]:/.test(rel)) {
    return null;
  }
  const segments = rel.split(sep).filter((segment) => segment && segment !== ".");
  let current = rootDir;
  for (const segment of segments) {
    if (segment === "..") return null;
    let listing = dirEntryCache.get(current);
    if (listing === undefined) {
      try {
        const exact = new Map();
        const lower = new Map();
        for (const entry of readdirSync(current, { withFileTypes: true })) {
          exact.set(entry.name, entry.name);
          const key = entry.name.toLowerCase();
          if (!lower.has(key)) lower.set(key, entry.name);
        }
        listing = { exact, lower };
      } catch {
        listing = null;
      }
      dirEntryCache.set(current, listing);
    }
    if (!listing) return null;
    let actual = listing.exact.get(segment);
    if (!actual) actual = listing.lower.get(segment.toLowerCase());
    if (!actual) return null;
    current = join(current, actual);
  }
  return current;
}

function probeFile(candidateBase, rootDir, dirEntryCache) {
  const candidates = [candidateBase];
  for (const ext of RESOLVE_EXTENSIONS) {
    candidates.push(`${candidateBase}${ext}`);
  }
  for (const ext of RESOLVE_EXTENSIONS) {
    candidates.push(join(candidateBase, `index${ext}`));
  }
  // Handle TS ESM-style `.js` / `.mjs` specifier pointing to `.ts` / `.tsx` source
  const ext = extname(candidateBase).toLowerCase();
  if (ext === ".js" || ext === ".jsx" || ext === ".mjs") {
    const stem = candidateBase.slice(0, -ext.length);
    for (const tsExt of [".ts", ".tsx", ".mts"]) {
      candidates.push(`${stem}${tsExt}`);
    }
  }
  for (const candidate of candidates) {
    const canonical = resolveCanonicalPath(rootDir, candidate, dirEntryCache);
    if (canonical && safeIsFile(canonical)) {
      return canonical;
    }
  }
  return null;
}

function getSpecifierBase(fromFile, specifier, rootDir) {
  if (specifier.startsWith("./") || specifier.startsWith("../")) {
    return resolve(dirname(fromFile), specifier);
  }
  if (specifier.startsWith("@/")) {
    return resolve(rootDir, specifier.slice(2));
  }
  return null;
}

function resolveInternalImport(fromFile, specifier, rootDir, dirEntryCache) {
  const baseTarget = getSpecifierBase(fromFile, specifier, rootDir);
  if (!baseTarget) return null;

  const resolved = probeFile(baseTarget, rootDir, dirEntryCache);
  if (!resolved) {
    return null;
  }
  const rel = relative(rootDir, resolved);
  if (rel.startsWith("..") || rel === "") {
    return null;
  }
  return toPosix(rel);
}

function resolveInternalDirectory(fromFile, specifierPrefix, rootDir, dirEntryCache) {
  const baseTarget = getSpecifierBase(fromFile, specifierPrefix, rootDir);
  if (!baseTarget) return null;
  const canonical = resolveCanonicalPath(rootDir, baseTarget, dirEntryCache);
  if (!canonical || !safeIsDirectory(canonical)) return null;
  const rel = relative(rootDir, canonical);
  if (rel.startsWith("..") || rel === "") return null;
  return `${toPosix(rel)}/`;
}

function getLayer(relPosixPath) {
  const top = relPosixPath.split("/")[0];
  if (top === "app" || top === "features" || top === "core" || top === "shared" || top === "workers") {
    return top;
  }
  if (relPosixPath === "main.tsx" || relPosixPath === "main.ts") {
    return "app";
  }
  return null;
}

function getFeatureName(relPosixPath) {
  const parts = relPosixPath.split("/");
  if (parts[0] === "features" && parts.length >= 2 && parts[1]) {
    return parts[1];
  }
  return null;
}

function detectCycles(graph, lineMap) {
  const violations = [];
  const state = new Map(); // 0/undefined: unvisited, 1: visiting, 2: visited
  const stack = [];
  const seenCycleKeys = new Set();

  function dfs(node) {
    state.set(node, 1);
    stack.push(node);

    const neighbors = graph.get(node) ?? [];
    for (const next of neighbors) {
      const nextState = state.get(next);
      if (nextState === 1) {
        const startIdx = stack.indexOf(next);
        const cycleNodes = stack.slice(startIdx);
        // Canonicalize cycle rotation for deduplication
        let minIdx = 0;
        for (let i = 1; i < cycleNodes.length; i += 1) {
          if (cycleNodes[i] < cycleNodes[minIdx]) {
            minIdx = i;
          }
        }
        const canonical = [
          ...cycleNodes.slice(minIdx),
          ...cycleNodes.slice(0, minIdx),
        ].join(" -> ");
        if (!seenCycleKeys.has(canonical)) {
          seenCycleKeys.add(canonical);
          const cyclePath = [...cycleNodes, next].join(" -> ");
          const edgeLine = lineMap.get(`${node}=>${next}`) ?? 1;
          violations.push({
            code: "NO_CIRCULAR_DEPENDENCY",
            file: node,
            line: edgeLine,
            message: `Circular dependency detected: ${cyclePath}`,
          });
        }
      } else if (!nextState) {
        dfs(next);
      }
    }

    stack.pop();
    state.set(node, 2);
  }

  for (const node of Array.from(graph.keys()).sort()) {
    if (!state.get(node)) {
      dfs(node);
    }
  }

  return violations;
}

export function verifyArchBoundaries(options = {}) {
  const rootDir = resolve(options.rootDir ?? DEFAULT_ROOT);
  const maxLines = options.maxLines ?? DEFAULT_MAX_LINES;

  if (!existsSync(rootDir)) {
    throw new Error(`Root directory does not exist: ${rootDir}`);
  }

  const files = collectSourceFiles(rootDir);
  const graph = new Map();
  const edgeLines = new Map();
  const violations = [];
  const dirEntryCache = new Map();

  for (const absPath of files) {
    const relPath = toPosix(relative(rootDir, absPath));
    const sourceText = readFileSync(absPath, "utf8");
    const lines = sourceText.split(/\r\n|\r|\n/);

    if (!relPath.endsWith(".generated.ts") && lines.length > maxLines) {
      violations.push({
        code: "MAX_FILE_LINES",
        file: relPath,
        line: lines.length,
        message: `File has ${lines.length} lines, exceeding max limit of ${maxLines}`,
      });
    }

    const refs = extractModuleReferences(absPath, sourceText);
    const deps = [];
    const sourceLayer = getLayer(relPath);
    const sourceFeature = getFeatureName(relPath);

    for (const ref of refs) {
      const { specifier, line } = ref;

      if (specifier === "@tauri-apps" || specifier.startsWith("@tauri-apps/")) {
        if (!TAURI_IMPORT_WHITELIST.has(relPath)) {
          violations.push({
            code: "TAURI_IMPORT_BOUNDARY",
            file: relPath,
            line,
            message: `Forbidden direct import of "${specifier}"; only whitelisted IPC/lifecycle modules may import @tauri-apps/*`,
          });
        }
        continue;
      }

      const targetRel = ref.directoryPrefix
        ? resolveInternalDirectory(absPath, specifier, rootDir, dirEntryCache)
        : resolveInternalImport(absPath, specifier, rootDir, dirEntryCache);
      if (!targetRel) {
        continue;
      }

      if (!ref.directoryPrefix && !deps.includes(targetRel)) {
        deps.push(targetRel);
        edgeLines.set(`${relPath}=>${targetRel}`, line);
      }

      const targetLayer = getLayer(targetRel);
      if (sourceLayer && targetLayer) {
        const allowed = ALLOWED_LAYER_TARGETS[sourceLayer];
        if (allowed && !allowed.has(targetLayer)) {
          violations.push({
            code: "LAYER_DIRECTION",
            file: relPath,
            line,
            message: `Layer "${sourceLayer}" must not import "${targetLayer}" (${targetRel})`,
          });
        }
      }

      const targetFeature = getFeatureName(targetRel);
      if (sourceFeature && targetFeature && sourceFeature !== targetFeature) {
        violations.push({
          code: "NO_CROSS_FEATURE_IMPORT",
          file: relPath,
          line,
          message: `Cross-feature import forbidden: "features/${sourceFeature}" -> "features/${targetFeature}" (${targetRel})`,
        });
      }
    }

    graph.set(relPath, deps);
  }

  violations.push(...detectCycles(graph, edgeLines));

  return {
    rootDir,
    fileCount: files.length,
    maxLines,
    violations,
  };
}

function parseCliArgs(argv) {
  let rootDir = DEFAULT_ROOT;
  let maxLines = DEFAULT_MAX_LINES;

  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg === "--root" && i + 1 < argv.length) {
      rootDir = resolve(process.cwd(), argv[i + 1]);
      i += 1;
    } else if (arg === "--max-lines" && i + 1 < argv.length) {
      const parsed = Number.parseInt(argv[i + 1], 10);
      if (!Number.isFinite(parsed) || parsed <= 0) {
        throw new Error(`Invalid --max-lines value: ${argv[i + 1]}`);
      }
      maxLines = parsed;
      i += 1;
    }
  }

  return { rootDir, maxLines };
}

const isMain =
  process.argv[1] !== undefined &&
  resolve(process.argv[1]) === fileURLToPath(import.meta.url);

if (isMain) {
  try {
    const { rootDir, maxLines } = parseCliArgs(process.argv.slice(2));
    const result = verifyArchBoundaries({ rootDir, maxLines });

    if (result.violations.length > 0) {
      console.error(
        `[verify-arch-boundaries] FAIL: ${result.violations.length} violation(s) across ${result.fileCount} files in ${result.rootDir}`,
      );
      for (const v of result.violations) {
        console.error(`  [${v.code}] ${v.file}:${v.line} — ${v.message}`);
      }
      process.exit(1);
    }

    console.log(
      `[verify-arch-boundaries] OK: ${result.fileCount} files verified, 0 violations (maxLines=${result.maxLines})`,
    );
  } catch (err) {
    console.error(`[verify-arch-boundaries] ERROR: ${err instanceof Error ? err.message : String(err)}`);
    process.exit(1);
  }
}

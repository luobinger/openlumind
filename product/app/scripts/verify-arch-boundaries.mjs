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

function extractModuleReferences(filePath, sourceText) {
  const sourceFile = ts.createSourceFile(
    filePath,
    sourceText,
    ts.ScriptTarget.Latest,
    true,
    getScriptKind(filePath),
  );
  const refs = [];

  function getLine(node) {
    return sourceFile.getLineAndCharacterOfPosition(node.getStart(sourceFile)).line + 1;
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
      const firstArg = node.arguments[0];
      if (firstArg && ts.isStringLiteral(firstArg)) {
        refs.push({
          specifier: firstArg.text,
          line: getLine(firstArg),
        });
      }
    }

    ts.forEachChild(node, visit);
  }

  visit(sourceFile);
  return refs;
}

function probeFile(candidateBase) {
  if (existsSync(candidateBase) && statSync(candidateBase).isFile()) {
    return candidateBase;
  }
  for (const ext of RESOLVE_EXTENSIONS) {
    const withExt = `${candidateBase}${ext}`;
    if (existsSync(withExt) && statSync(withExt).isFile()) {
      return withExt;
    }
  }
  for (const ext of RESOLVE_EXTENSIONS) {
    const asIndex = join(candidateBase, `index${ext}`);
    if (existsSync(asIndex) && statSync(asIndex).isFile()) {
      return asIndex;
    }
  }
  // Handle TS ESM-style `.js` / `.mjs` specifier pointing to `.ts` / `.tsx` source
  const ext = extname(candidateBase);
  if (ext === ".js" || ext === ".jsx" || ext === ".mjs") {
    const stem = candidateBase.slice(0, -ext.length);
    for (const tsExt of [".ts", ".tsx", ".mts"]) {
      const mapped = `${stem}${tsExt}`;
      if (existsSync(mapped) && statSync(mapped).isFile()) {
        return mapped;
      }
    }
  }
  return null;
}

function resolveInternalImport(fromFile, specifier, rootDir) {
  let baseTarget = null;
  if (specifier.startsWith("./") || specifier.startsWith("../")) {
    baseTarget = resolve(dirname(fromFile), specifier);
  } else if (specifier.startsWith("@/")) {
    baseTarget = resolve(rootDir, specifier.slice(2));
  } else {
    return null;
  }

  const resolved = probeFile(baseTarget);
  if (!resolved) {
    return null;
  }
  const rel = relative(rootDir, resolved);
  if (rel.startsWith("..") || rel === "") {
    return null;
  }
  return toPosix(rel);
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

      const targetRel = resolveInternalImport(absPath, specifier, rootDir);
      if (!targetRel) {
        continue;
      }

      if (!deps.includes(targetRel)) {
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

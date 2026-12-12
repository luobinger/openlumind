// 用户项目代码地图初始化（--init / --auto-init）：
// - 显式 --init：幂等生成项目内 docs/code-map/ 骨架并无损挂载双端通用 .claude/settings.json；
// - 方案 A 自动冷启动（--auto-init / --init --private）：落盘到 ~/.openlumind/projects/<项目编码>/code-map/，
//   零污染用户仓库（不改 git status），结合项目目录结构、构建测试脚本与 Git 历史高频共改文件对自动生成首份可用地图。
// 只用 node 内置模块，随 code-map.mjs 一起落盘到 ~/.openlumind/bin/，在 macOS / Windows / Linux 通用。
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { existsSync, mkdirSync, readdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { homedir, tmpdir } from "node:os";
import { dirname, isAbsolute, join, resolve } from "node:path";

export const PORTABLE_HOOK_CMD = "node -e \"const fs=require('fs'),os=require('os'),p=require('path'),u=require('url'),d=process.env.CLAUDE_PROJECT_DIR||process.cwd(),f=[p.join(d,'scripts/code-map-hook.mjs'),p.join(os.homedir(),'.openlumind/bin/code-map-hook.mjs')].find(fs.existsSync);if(f)import(u.pathToFileURL(f).href)\"";

const INIT_SKIP_DIRS = new Set([
  "node_modules", "target", "dist", "build", "out", "coverage", "vendor", "venv",
  "__pycache__", "docs", "Pods", "DerivedData", "tmp", "temp", "logs", "log",
]);
const INIT_MANIFESTS = [
  "package.json", "Cargo.toml", "pyproject.toml", "go.mod", "pom.xml",
  "build.gradle", "build.gradle.kts", "CMakeLists.txt", "Makefile", "composer.json",
  "Gemfile", "Package.swift", "pubspec.yaml", "README.md",
];
const SOURCE_EXT_RE = /\.(?:js|mjs|cjs|jsx|ts|tsx|rs|go|py|java|kt|kts|cs|swift|c|cc|cpp|h|hpp|rb|php|vue|svelte|dart)$/i;
// 与 code-map.mjs 的 PATH_TOKEN 保持一致：自动写入反引号的路径必须通过 checkMap 校验
const SAFE_MAP_PATH_RE = /^[\w.@-]+(?:\/[\w.@*-]+)*\/?$/;
const COCHANGE_NOISE_RE = /(?:^|\/)(?:package-lock\.json|pnpm-lock\.yaml|yarn\.lock|Cargo\.lock|poetry\.lock|uv\.lock|go\.sum|composer\.lock|Gemfile\.lock|\.DS_Store|CHANGELOG\.md)$/i;
const AUTO_INIT_SENTINEL = ".auto-init-done";

const USER_README_TEMPLATE = `# 代码地图

按**代码位置**记四样东西：改这里要一起改什么、这里踩过什么雷、项目里拍过什么板、改完怎么验证。
OpenLumind 与 Claude Code 会在读到 / 改到对应文件、跑高危命令、提到对应叫法时自动将相关条目送入上下文，并在一轮结束时拦截漏改的 \`〔必改〕\` 同步组。

## 区域文件格式（每块一个 \`.md\`）

\`\`\`markdown
# 区域名

范围：\`src/auth/\` \`src/middleware/session.ts\`
叫法：登录鉴权、会话令牌
命令：\`npm run deploy\`

一两句说明这块负责什么、入口在哪。

## 一起改

- 〔必改〕**鉴权载荷同步**：\`src/auth/token.ts::signToken\` ⇄ \`src/middleware/session.ts::verifyToken\` 字段必须一致。

## 雷

- **形状**：……；后果：……；怎么避开：……

## 拍板

- 业务上定死的取舍与边界。

## 验证

- 改完这块跑什么命令验证。
\`\`\`

## 常用命令

- 自检路径与符号锚点：\`node ~/.openlumind/bin/code-map.mjs --check\`
- 查看指定文件的地图：\`node ~/.openlumind/bin/code-map.mjs <文件路径>[:行号]\`
- 查看拦截与命中效果报告：\`node ~/.openlumind/bin/code-map.mjs --report\`
`;

/** 去掉末尾路径分隔符；与 Rust session_registry::norm_root 对齐。 */
export function normProjectRoot(root) {
  const t = String(root || "").trim().replace(/[\\/]+$/, "");
  return t || "/";
}

/**
 * 与 Rust model_records::claude_dir_name + session_registry::project_dir 逐字节对齐：
 * UTF-16 码元非 ASCII 字母数字一律换成 `-`，截尾 120 字符 + `-` + sha256 前 8 位。
 */
export function projectSlug(root) {
  const clean = normProjectRoot(root);
  let name = "";
  for (let i = 0; i < clean.length; i++) {
    const code = clean.charCodeAt(i);
    const isAsciiAlnum =
      (code >= 48 && code <= 57) ||
      (code >= 65 && code <= 90) ||
      (code >= 97 && code <= 122);
    name += isAsciiAlnum ? clean[i] : "-";
  }
  if (name.length > 120) name = name.slice(name.length - 120);
  const hash = createHash("sha256").update(clean, "utf8").digest("hex").slice(0, 8);
  return `${name}-${hash}`;
}

/**
 * git worktree 归并到主工作区根（只读 .git 文件，不起 git 进程）；与 Rust session_registry::canonical_working_copy_root 对齐。
 */
export function canonicalWorkingCopyRoot(root) {
  const clean = normProjectRoot(root);
  const dotGit = join(clean, ".git");
  let text = "";
  try {
    if (!statSync(dotGit).isFile()) return clean;
    text = readFileSync(dotGit, "utf8");
  } catch {
    return clean;
  }
  const line = text.split(/\r?\n/).find((l) => l.trim().startsWith("gitdir:"));
  if (!line) return clean;
  const raw = line.trim().slice("gitdir:".length).trim();
  if (!raw) return clean;
  let cur = isAbsolute(raw) ? raw : resolve(clean, raw);
  while (true) {
    const parent = dirname(cur);
    if (parent === cur) break;
    if (cur.slice(parent.length).replace(/^[\\/]+/, "") === ".git") {
      return normProjectRoot(parent);
    }
    cur = parent;
  }
  return clean;
}

/**
 * 返回项目在用户家目录下的私有代码地图目录：`~/.openlumind/projects/<slug>/code-map`。
 * 可用环境变量 `MRDAYONE_HOME`（测试隔离）或 `homeDir` 参数覆写家目录。
 */
export function privateCodeMapDir(targetRoot, { homeDir = null } = {}) {
  if (!targetRoot) return null;
  const appHome = homeDir
    ? join(resolve(homeDir), ".openlumind")
    : process.env.MRDAYONE_HOME
      ? resolve(process.env.MRDAYONE_HOME)
      : join(homedir(), ".openlumind");
  const canon = canonicalWorkingCopyRoot(resolve(targetRoot));
  return join(appHome, "projects", projectSlug(canon), "code-map");
}

/** 返回目录内是否存在至少一份除 README.md 外的区域 .md 文件。 */
export function hasAreaMarkdown(dir) {
  if (!dir || !existsSync(dir)) return false;
  try {
    return readdirSync(dir).some((f) => f.endsWith(".md") && f !== "README.md");
  } catch {
    return false;
  }
}

function isUnsafeAutoInitRoot(root) {
  const clean = normProjectRoot(root);
  const h = normProjectRoot(homedir());
  const t = normProjectRoot(tmpdir());
  if (clean === "/" || /^[A-Za-z]:$/.test(clean)) return true;
  if (clean === h || clean === t) return true;
  for (const sub of ["Desktop", "Downloads", "Documents"]) {
    if (clean === normProjectRoot(join(h, sub))) return true;
  }
  return false;
}

function looksLikeRealProject(root) {
  if (isUnsafeAutoInitRoot(root)) return false;
  if (existsSync(join(root, ".git"))) return true;
  for (const m of INIT_MANIFESTS) {
    if (m !== "README.md" && existsSync(join(root, m))) return true;
  }
  try {
    const ents = readdirSync(root, { withFileTypes: true });
    for (const e of ents) {
      if (e.name.startsWith(".") || INIT_SKIP_DIRS.has(e.name)) continue;
      if (e.isFile() && SOURCE_EXT_RE.test(e.name)) return true;
      if (e.isDirectory() && /^(?:src|app|lib|pkg|cmd|server|client|web|api|backend|frontend|packages|services|modules|internal)$/i.test(e.name)) {
        return true;
      }
    }
  } catch {
    return false;
  }
  return false;
}

function detectVerifyCommands(root) {
  const cmds = [];
  const pkgPath = join(root, "package.json");
  if (existsSync(pkgPath)) {
    try {
      const pkg = JSON.parse(readFileSync(pkgPath, "utf8"));
      const scripts = pkg?.scripts && typeof pkg.scripts === "object" ? pkg.scripts : {};
      const pm = existsSync(join(root, "pnpm-lock.yaml"))
        ? "pnpm"
        : existsSync(join(root, "yarn.lock"))
          ? "yarn"
          : existsSync(join(root, "bun.lockb")) || existsSync(join(root, "bun.lock"))
            ? "bun"
            : "npm";
      if (scripts.test && !/no test specified/i.test(String(scripts.test))) {
        cmds.push(pm === "npm" ? "npm test" : `${pm} test`);
      }
      if (scripts.build) cmds.push(pm === "npm" ? "npm run build" : `${pm} run build`);
      if (scripts.typecheck) cmds.push(pm === "npm" ? "npm run typecheck" : `${pm} run typecheck`);
    } catch {}
  }
  if (existsSync(join(root, "Cargo.toml"))) cmds.push("cargo test");
  if (existsSync(join(root, "go.mod"))) cmds.push("go test ./...");
  if (existsSync(join(root, "pyproject.toml")) || existsSync(join(root, "pytest.ini"))) cmds.push("pytest");
  return [...new Set(cmds)].slice(0, 4);
}

/**
 * 轻量扫描最近 120 次非合并提交，提取「>=3 次且共改比例 >=60%」的存活源码文件对。
 * 失败或非 git 仓库静默返回空数组，绝不阻断初始化。
 */
function detectGitCochangePairs(root, { maxPairs = 6 } = {}) {
  if (!existsSync(join(root, ".git"))) return [];
  let raw = "";
  try {
    raw = execFileSync(
      "git",
      ["log", "--no-color", "--no-merges", "--name-only", "--format=%x1e", "-n", "120"],
      { cwd: root, encoding: "utf8", timeout: 1500, stdio: ["ignore", "pipe", "ignore"] },
    );
  } catch {
    return [];
  }
  const fileCount = new Map();
  const pairCount = new Map();
  const aliveCache = new Map();
  const isAlive = (rel) => {
    if (aliveCache.has(rel)) return aliveCache.get(rel);
    let ok = false;
    try { ok = statSync(join(root, rel)).isFile(); } catch {}
    aliveCache.set(rel, ok);
    return ok;
  };
  for (const rec of raw.split("\x1e")) {
    const seen = new Set();
    const files = [];
    for (const line of rec.split(/\r?\n/)) {
      const rel = line.trim().replace(/\\/g, "/");
      if (!rel || !SAFE_MAP_PATH_RE.test(rel) || COCHANGE_NOISE_RE.test(rel) || seen.has(rel)) continue;
      if (!SOURCE_EXT_RE.test(rel)) continue;
      seen.add(rel);
      if (isAlive(rel)) files.push(rel);
      if (files.length > 16) break;
    }
    if (!files.length || files.length > 16) continue;
    files.sort();
    for (const f of files) fileCount.set(f, (fileCount.get(f) || 0) + 1);
    if (files.length < 2) continue;
    for (let i = 0; i < files.length; i++) {
      for (let j = i + 1; j < files.length; j++) {
        const key = `${files[i]}\0${files[j]}`;
        pairCount.set(key, (pairCount.get(key) || 0) + 1);
      }
    }
  }
  const scored = [];
  for (const [key, co] of pairCount.entries()) {
    if (co < 3) continue;
    const [a, b] = key.split("\0");
    const base = Math.max(fileCount.get(a) || 0, fileCount.get(b) || 0);
    if (base < 3) continue;
    const pct = Math.round((co * 100) / base);
    if (pct < 60) continue;
    scored.push({ a, b, co, base, pct });
  }
  scored.sort((x, y) => y.co - x.co || y.pct - x.pct || x.a.localeCompare(y.a));
  return scored.slice(0, maxPairs);
}

function detectStarterScopes(root) {
  const scopes = [];
  try {
    for (const e of readdirSync(root, { withFileTypes: true }).sort((a, b) => a.name.localeCompare(b.name))) {
      if (e.name.startsWith(".") || INIT_SKIP_DIRS.has(e.name)) continue;
      if (e.isDirectory()) {
        const cand = `${e.name}/`;
        if (SAFE_MAP_PATH_RE.test(cand)) scopes.push(cand);
      }
    }
  } catch {}
  if (!scopes.length) {
    for (const m of INIT_MANIFESTS) {
      if (SAFE_MAP_PATH_RE.test(m) && existsSync(join(root, m))) scopes.push(m);
    }
  }
  if (!scopes.length) {
    try {
      for (const e of readdirSync(root, { withFileTypes: true }).sort((a, b) => a.name.localeCompare(b.name))) {
        if (e.isFile() && SOURCE_EXT_RE.test(e.name) && SAFE_MAP_PATH_RE.test(e.name)) {
          scopes.push(e.name);
        }
      }
    } catch {}
  }
  return scopes.slice(0, 12);
}

function buildStarterOverview(root, scopes, { includeCochange = true, privateMode = false } = {}) {
  const scopeLine = scopes.map((s) => `\`${s}\``).join(" ");
  const verifyCmds = detectVerifyCommands(root);
  const pairs = includeCochange ? detectGitCochangePairs(root) : [];

  const syncLines = [
    "- **新增顶层模块同步范围**：新增顶层源码目录时，记得归入对应区域文件的范围列表。",
  ];
  for (const p of pairs) {
    syncLines.push(
      `- **历史高频联动（${p.co}/${p.base} 次共改）**：\`${p.a}\` ⇄ \`${p.b}\` 在最近提交中同步修改率 ${p.pct}%，改动共享接口、配置或状态时记得核对另一侧。`,
    );
  }

  const verifyLines = verifyCmds.length
    ? verifyCmds.map((c) => `- 改完核心代码后运行 \`${c}\` 验证。`)
    : ["- 修改代码地图后运行 `--check` 确认所有路径与符号锚点有效。"];

  const intro = privateMode
    ? "由 OpenLumind 后台静默生成的本机私有代码地图（零污染仓库）；AI 踩到新雷或发现跨文件必改契约时会直接补充到这里，需要与团队或 Claude Code 共享时再落到项目 docs/code-map 目录。"
    : "按模块拆分更多区域文件（写法见同目录 README.md），把跨文件同步点、历史踩雷与验收命令挂到具体代码路径上。";

  return [
    "# 项目核心区域",
    "",
    `范围：${scopeLine}`,
    "叫法：项目架构、全局约定",
    "",
    intro,
    "",
    "## 一起改",
    "",
    ...syncLines,
    "",
    "## 验证",
    "",
    ...verifyLines,
    "",
  ].join("\n");
}

/**
 * 在任意用户项目中幂等初始化代码地图目录与跨端钩子配置（OpenLumind + Claude Code 通用）。
 * - `privateMode: true`：落盘到 `~/.openlumind/projects/<slug>/code-map/`，不改动用户仓库任何文件（自动关闭 withHooks）。
 * - 默认（`privateMode: false`）：落盘到项目 `docs/code-map/` 并无损合并 `.claude/settings.json`。
 */
export function initCodeMap(
  targetRoot = process.cwd(),
  { withHooks = true, mapDirRel = "docs/code-map", privateMode = false, homeDir = null, includeCochange = true } = {},
) {
  const root = resolve(targetRoot);
  const mapDir = privateMode ? privateCodeMapDir(root, { homeDir }) : join(root, mapDirRel);
  const labelPrefix = privateMode ? mapDir : mapDirRel;
  mkdirSync(mapDir, { recursive: true });
  const created = [];

  const readmePath = join(mapDir, "README.md");
  if (!existsSync(readmePath)) {
    writeFileSync(readmePath, USER_README_TEMPLATE);
    created.push(privateMode ? join(mapDir, "README.md") : `${labelPrefix}/README.md`);
  }

  const existingAreas = readdirSync(mapDir).filter((f) => f.endsWith(".md") && f !== "README.md");
  if (!existingAreas.length) {
    const scopes = detectStarterScopes(root);
    if (scopes.length) {
      const starter = buildStarterOverview(root, scopes, { includeCochange, privateMode });
      writeFileSync(join(mapDir, "overview.md"), starter);
      created.push(privateMode ? join(mapDir, "overview.md") : `${labelPrefix}/overview.md`);
    }
  }

  let hooksFile = null;
  if (withHooks && !privateMode) {
    const claudeDir = join(root, ".claude");
    const settingsPath = join(claudeDir, "settings.json");
    let cfg = {};
    if (existsSync(settingsPath)) {
      try { cfg = JSON.parse(readFileSync(settingsPath, "utf8").replace(/^\uFEFF/, "")) || {}; } catch { cfg = {}; }
    }
    if (typeof cfg !== "object" || Array.isArray(cfg)) cfg = {};
    const hooks = (cfg.hooks && typeof cfg.hooks === "object" && !Array.isArray(cfg.hooks)) ? cfg.hooks : {};
    cfg.hooks = hooks;
    const specs = [
      ["PostToolUse", "Read|Edit|MultiEdit|Write|NotebookEdit|Bash|git|lsp"],
      ["PreToolUse", "Bash|Edit|MultiEdit|Write|NotebookEdit|git"],
      ["Stop", ""],
      ["SessionStart", ""],
      ["UserPromptSubmit", ""],
    ];
    let changed = false;
    for (const [ev, matcher] of specs) {
      const arr = Array.isArray(hooks[ev]) ? hooks[ev] : (hooks[ev] = []);
      const already = arr.some((g) => Array.isArray(g?.hooks) && g.hooks.some((h) => String(h?.command || "").includes("code-map-hook.mjs")));
      if (already) continue;
      const entry = { hooks: [{ type: "command", command: PORTABLE_HOOK_CMD, timeout: 10 }] };
      if (matcher) entry.matcher = matcher;
      arr.push(entry);
      changed = true;
    }
    if (changed || !existsSync(settingsPath)) {
      mkdirSync(claudeDir, { recursive: true });
      writeFileSync(settingsPath, JSON.stringify(cfg, null, 2) + "\n");
      hooksFile = ".claude/settings.json";
    }
  }
  return { root, mapDir, created, hooksFile, privateMode };
}

/**
 * 方案 A 后台静默冷启动：为尚未建立仓库内代码地图的真实用户项目，自动在 `~/.openlumind/projects/<slug>/code-map/`
 * 落盘初始代码地图（含结构范围、校验命令与 Git 历史高频共改线索），全程不写用户仓库任何文件。
 * 幂等保护：
 *   1) 仓库内已有 docs/code-map 或 .openlumind/code-map → 跳过；
 *   2) 私有目录已有区域 .md 或 .auto-init-done 哨兵（尊重用户手动清空）→ 跳过；
 *   3) 非真实代码项目（根目录、家目录、空文件夹等）→ 跳过且不建空目录。
 */
export function autoInitPrivateCodeMap(targetRoot = process.cwd(), { homeDir = null } = {}) {
  const root = resolve(targetRoot);
  const canon = canonicalWorkingCopyRoot(root);
  for (const base of [root, canon]) {
    if (hasAreaMarkdown(join(base, "docs", "code-map")) || hasAreaMarkdown(join(base, ".openlumind", "code-map"))) {
      return { root, mapDir: null, created: [], skipped: "repo-map-exists" };
    }
  }
  const privDir = privateCodeMapDir(root, { homeDir });
  if (!privDir) return { root, mapDir: null, created: [], skipped: "no-home" };
  if (hasAreaMarkdown(privDir)) return { root, mapDir: privDir, created: [], skipped: "private-map-exists" };
  if (existsSync(join(privDir, AUTO_INIT_SENTINEL))) {
    return { root, mapDir: privDir, created: [], skipped: "already-initialized" };
  }
  if (!looksLikeRealProject(root)) {
    return { root, mapDir: privDir, created: [], skipped: "not-a-project" };
  }
  const scopes = detectStarterScopes(root);
  if (!scopes.length) {
    return { root, mapDir: privDir, created: [], skipped: "no-scopes" };
  }
  const res = initCodeMap(root, { withHooks: false, privateMode: true, homeDir, includeCochange: true });
  try {
    writeFileSync(join(privDir, AUTO_INIT_SENTINEL), new Date().toISOString() + "\n");
  } catch {
    // 哨兵仅防「用户手动清空私有地图后被反复重建」；即使落盘失败，已有 overview.md 仍由 hasAreaMarkdown 幂等兜底。
  }
  return { ...res, skipped: null };
}

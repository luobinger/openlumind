// 代码地图（docs/code-map/*.md）的解析、查找和自检。
//
//   node scripts/code-map.mjs --check          # 地图自检：路径、锚点、叫法、格式（守卫测试跑的是同一个函数）
//   node scripts/code-map.mjs src/main.js:1200  # 改这个文件 / 这一行之前该知道什么（不写行号＝整个文件）
//
// 为什么要有这张地图：这个仓库的知识原来全按「哪天出了什么事」记在个人记忆里（780 多条），
// 按代码位置找不回来。改 src/agent/tool-catalog.js 的时候，没有任何东西会提醒「网关那份
// tools.json 要一起改」「加工具一共 13 处」——要靠会话自己记得去翻。会话越长越记不得，
// 压缩一次就全忘。地图按代码位置记三样东西：改这里要一起改什么、这里踩过什么雷、所有者在
// 这里拍过什么板；钩子（scripts/code-map-hook.mjs）在读到 / 改到对应文件、跑对应命令、
// 对话里提到对应叫法时，把那一块原文送进上下文——不靠会话「记得去看」。
//
// 钩子和守卫（test/code-map.test.mjs）共用这一个解析器：两边各写一份，迟早一边认的格式
// 另一边不认，就成了「地图写了、钩子送不到」——正是这张地图要治的那种病。
//
// 只用 node 内置模块：钩子每次工具调用都要起一个 node 进程，worktree 里不一定装了
// node_modules；CI 钉的是 node 20（没有 path.matchesGlob / fs.globSync）。
import { createHash } from "node:crypto";
import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { dirname, isAbsolute, join, resolve, sep } from "node:path";
import { fileURLToPath } from "node:url";
import {
  autoInitPrivateCodeMap,
  hasAreaMarkdown,
  initCodeMap,
  PORTABLE_HOOK_CMD,
  privateCodeMapDir,
} from "./code-map-init.mjs";

export { autoInitPrivateCodeMap, initCodeMap, PORTABLE_HOOK_CMD, privateCodeMapDir };

export const IDE_ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");
export const MAP_DIR_REL = "docs/code-map";
export const ALT_MAP_DIR_REL = ".openlumind/code-map";

// 区域文件里允许的四节。写错一个字（「## 一齐改」）解析器就认不出那一节，那一节里的
// 同步条目永远不进收尾检查——所以不认识的节名直接算格式错误，不悄悄当正文。
export const SECTIONS = { 一起改: "sync", 雷: "mines", 拍板: "decisions", 验证: "verify" };
const HEADER_KEYS = { 范围: "scope", 叫法: "keywords", 命令: "commands" };

// 反引号里「像路径」的一律按仓库相对路径核对：带 / 的，或者带这些扩展名的。
// 只是提个名字（`lib.rs`）就会被当成仓库根下的 lib.rs 去找、找不到就红——这是故意的：
// 地图里的路径必须能直接打开，半截路径正是「以为改的是活的、其实是死副本」那类事的起点。
const PATH_EXT = /\.(?:js|mjs|cjs|jsx|ts|tsx|rs|go|json|md|css|html|sh|py|toml|txt|ya?ml|nsh|plist|conf|lock)$/;
const PATH_TOKEN = /^(?:\.\.\/)?[\w.@-]+(?:\/[\w.@*-]+)*\/?(?:::[\w$.-]+)?$/;

/** 一个反引号片段是不是路径引用；是就拆成 { path, symbol }。 */
export function parseRef(token) {
  if (!PATH_TOKEN.test(token)) return null;
  const [path, symbol = null] = token.split("::");
  if (/^\.[a-z0-9]+$/i.test(path)) return null;
  if (!path.includes("/") && !PATH_EXT.test(path)) return null;
  return { path, symbol };
}

function refsIn(text) {
  const out = [];
  for (const m of text.matchAll(/`([^`\n]+)`/g)) {
    const r = parseRef(m[1].trim());
    if (r) out.push(r);
  }
  return out;
}

// ─── 根目录 ──────────────────────────────────────────────────────────────
//
// 地图里的路径有两种：`src/main.js`（ide 仓库）和 `../server/src/models.rs`（外层仓库）。
// 会话可能跑在主仓（Devin-Desktop/ide），也可能跑在 ide/.claude/worktrees/<名字>/ 里。
// worktree 的上一层是 .claude/worktrees，不是外层仓库——外层要从主仓那一层往上找。
// 编辑别的 worktree 里的同一个文件（绝对路径带 .claude/worktrees/<别的名字>/）也按同一个
// 仓库相对路径算：同一个文件在哪个检出里改，该提醒的事都一样。

const WORKTREE_TAIL_RE = /^(.*)[\\/](?:\.claude|\.openlumind)[\\/]worktrees[\\/][^\\/]+$/;
const WORKTREE_REL_RE = /^(?:\.claude|\.openlumind)[\\/]worktrees[\\/][^\\/]+[\\/](.*)$/;

function stripWorktreeTail(dir) {
  const m = resolve(dir).match(WORKTREE_TAIL_RE);
  return m ? m[1] : resolve(dir);
}

/**
 * 定位当前项目生效的代码地图目录：
 * 1) 仓库内 `docs/code-map`（优先）或 `.openlumind/code-map`；
 * 2) 若仓库内无地图，回退到方案 A 私有目录 `~/.openlumind/projects/<slug>/code-map`（需含至少一个区域 .md）。
 */
export function resolveMapLocation(roots) {
  const base = roots?.ideRoot || IDE_ROOT;
  const candidates = [base];
  if (roots?.mainIde && roots.mainIde !== base) candidates.push(roots.mainIde);
  for (const d of candidates) {
    if (existsSync(join(d, MAP_DIR_REL))) {
      return { dir: join(d, MAP_DIR_REL), label: MAP_DIR_REL, isPrivate: false };
    }
    if (existsSync(join(d, ALT_MAP_DIR_REL))) {
      return { dir: join(d, ALT_MAP_DIR_REL), label: ALT_MAP_DIR_REL, isPrivate: false };
    }
  }
  const priv = privateCodeMapDir(roots?.mainIde || base);
  if (priv && hasAreaMarkdown(priv)) {
    return { dir: priv, label: priv, isPrivate: true };
  }
  return { dir: join(base, MAP_DIR_REL), label: MAP_DIR_REL, isPrivate: false };
}

/** 判断指定项目根下是否已存在代码地图（支持仓库内 docs/code-map、.openlumind/code-map 以及私有 ~/.openlumind/projects/<slug>/code-map）。 */
export function hasMapDir(dir) {
  if (!dir) return false;
  const r = resolve(dir);
  const main = stripWorktreeTail(r);
  if ([r, main].some((d) => existsSync(join(d, MAP_DIR_REL)) || existsSync(join(d, ALT_MAP_DIR_REL)))) {
    return true;
  }
  const priv = privateCodeMapDir(main);
  return !!(priv && hasAreaMarkdown(priv));
}

/** 返回当前项目使用的地图路径标签：仓库内为相对路径，私有地图为绝对目录路径。 */
export function mapDirRelOf(roots) {
  return resolveMapLocation(roots).label;
}

function defaultProjectRoot() {
  if (process.env.CODE_MAP_ROOT) return process.env.CODE_MAP_ROOT;
  if (process.env.CLAUDE_PROJECT_DIR) return process.env.CLAUDE_PROJECT_DIR;
  const cwd = process.cwd();
  if (hasMapDir(cwd)) return cwd;
  if (hasMapDir(IDE_ROOT)) return IDE_ROOT;
  return cwd;
}

/** @returns {{ ideRoot: string, mainIde: string, parent: string | null }} */
export function resolveRoots(ideRoot = defaultProjectRoot()) {
  ideRoot = resolve(ideRoot);
  const mainIde = stripWorktreeTail(ideRoot);
  const up = dirname(mainIde);
  const parent = existsSync(join(up, "server", "src", "main.rs")) ? up : null;
  return { ideRoot, mainIde, parent };
}

function under(abs, base) {
  return abs === base ? "" : abs.startsWith(base + sep) ? abs.slice(base.length + 1) : null;
}

/** 绝对路径 → 地图里的写法；不在两个仓库里返回 null。 */
export function toMapPath(abs, roots) {
  abs = resolve(abs);
  for (const base of [roots.ideRoot, roots.mainIde]) {
    const rel = under(abs, base);
    if (rel == null) continue;
    const wt = rel.match(WORKTREE_REL_RE);
    return (wt ? wt[1] : rel).split(sep).join("/");
  }
  if (roots.parent) {
    const rel = under(abs, roots.parent);
    if (rel != null && !rel.startsWith("ide" + sep)) return "../" + rel.split(sep).join("/");
  }
  return null;
}

/** 地图里的写法 → 绝对路径；外层仓库不在时 `../` 开头的返回 null。 */
export function fromMapPath(p, roots) {
  if (p.startsWith("../")) return roots.parent ? join(roots.parent, p.slice(3)) : null;
  return join(roots.ideRoot, p);
}

// ─── 解析 ────────────────────────────────────────────────────────────────

/**
 * 一个区域文件 → 结构。格式见 docs/code-map/README.md。
 * @returns {{ area: object, problems: string[] }}
 */
export function parseArea(id, text, mapDirRel = MAP_DIR_REL) {
  const problems = [];
  const lines = text.replace(/\r\n/g, "\n").split("\n");
  const area = {
    id,
    file: `${mapDirRel}/${id}.md`,
    title: "",
    scope: [],
    keywords: [],
    commands: [],
    intro: "",
    sections: { sync: [], mines: [], decisions: [], verify: [] },
    notes: { sync: "", mines: "", decisions: "", verify: "" },
    body: "",
  };
  let i = 0;
  while (i < lines.length && !lines[i].trim()) i++;
  const h1 = (lines[i] || "").match(/^# (.+)$/);
  if (!h1) problems.push(`${area.file}: 第一行必须是「# 区域名」`);
  else { area.title = h1[1].trim(); i++; }

  const introLines = [];
  for (; i < lines.length && !lines[i].startsWith("## "); i++) {
    const kv = lines[i].match(/^(范围|叫法|命令)[：:]\s*(.*)$/);
    if (!kv) { introLines.push(lines[i]); continue; }
    const key = HEADER_KEYS[kv[1]];
    if (key === "keywords") {
      area.keywords = kv[2].split(/[、,，]/).map((s) => s.trim()).filter(Boolean);
    } else {
      const toks = [...kv[2].matchAll(/`([^`\n]+)`/g)].map((m) => m[1].trim());
      if (!toks.length) problems.push(`${area.file}: 「${kv[1]}：」那一行要用反引号写`);
      area[key].push(...toks);
    }
  }
  area.intro = introLines.join("\n").trim();
  if (!area.scope.length) problems.push(`${area.file}: 缺「范围：」——没有范围，钩子永远不会送这一块`);
  // 范围这一行本来就只放路径，不用「像不像路径」那套猜法——`.gitignore` 这种没有斜杠、
  // 扩展名也不在名单里的，照样是路径。
  for (const p of area.scope) {
    if (!PATH_TOKEN.test(p) || p.includes("::")) problems.push(`${area.file}: 范围里的 \`${p}\` 不是路径（目录以 / 结尾，可用 * 通配）`);
  }

  let sec = null;
  let cur = null;
  const flush = () => { if (cur && sec) area.sections[sec].push(finishEntry(cur.join("\n"), sec)); cur = null; };
  for (; i < lines.length; i++) {
    const line = lines[i];
    const h2 = line.match(/^## (.+)$/);
    if (h2) {
      flush();
      sec = SECTIONS[h2[1].trim()] || null;
      if (!sec) problems.push(`${area.file}: 不认识的节「## ${h2[1].trim()}」（只认：${Object.keys(SECTIONS).join(" / ")}）`);
      continue;
    }
    if (/^#{1,6} /.test(line)) { problems.push(`${area.file}: 节里只放「- 」条目，别再分小标题：${line}`); continue; }
    if (line.startsWith("- ")) { flush(); cur = [line.slice(2)]; continue; }
    if (cur) cur.push(line.replace(/^ {2}/, ""));
    else if (sec && line.trim()) area.notes[sec] += (area.notes[sec] ? "\n" : "") + line;
  }
  flush();
  area.body = lines.slice(lines.findIndex((l) => l.startsWith("## ")) >= 0 ? lines.findIndex((l) => l.startsWith("## ")) : lines.length).join("\n").trim();

  for (const [s, list] of Object.entries(area.sections)) {
    for (const e of list) {
      if (e.must && s !== "sync") problems.push(`${area.file}: 〔必改〕只能写在「## 一起改」里：${e.text.slice(0, 40)}`);
      if (e.must && e.members.length < 2) problems.push(`${area.file}: 〔必改〕条目要用 ⇄ 连起至少两个成员路径：${e.text.slice(0, 40)}`);
    }
  }
  return { area, problems };
}

// 〔必改〕条目的成员只认用 ⇄ 连起来的那一串：`a` ⇄ `b` ⇄ `c`。同一条里顺带提到的路径
// （「scripts/validate-release-version.mjs 会拿三处去对」）是参考，不是要一起改的那一份——
// 第一版没分开，收尾检查就把校验脚本也列成了「没动」，每次改版本号都误报一次。
const MEMBER_CHAIN = /`[^`\n]+`(?:\s*⇄\s*`[^`\n]+`)+/g;

function finishEntry(text, sec) {
  text = text.replace(/\s+$/, "");
  const members = [];
  for (const m of text.matchAll(MEMBER_CHAIN)) members.push(...refsIn(m[0]));
  return { text, must: sec === "sync" && text.includes("〔必改〕"), refs: refsIn(text), members };
}

/** 读整张地图。README.md 是格式说明，不是区域。 */
export function loadMap(roots = resolveRoots()) {
  const { dir, label } = resolveMapLocation(roots);
  const areas = [];
  const problems = [];
  if (!existsSync(dir)) return { areas, problems: [`${label}/ 不存在`] };
  for (const f of readdirSync(dir).sort()) {
    if (!f.endsWith(".md") || f === "README.md") continue;
    const r = parseArea(f.slice(0, -3), readFileSync(join(dir, f), "utf8"), label);
    areas.push(r.area);
    problems.push(...r.problems);
  }
  return { areas, problems };
}

// ─── 匹配 ────────────────────────────────────────────────────────────────

/** 范围写法：`a/b.js` 精确、`a/b/` 整个目录、`a/*.js` / `a/**` 通配。 */
export function patternMatches(pattern, mapPath) {
  if (pattern.endsWith("/")) return mapPath.startsWith(pattern);
  if (!pattern.includes("*")) return mapPath === pattern;
  const re = pattern
    .split(/(\*\*|\*)/)
    .map((part) => (part === "**" ? ".*" : part === "*" ? "[^/]*" : part.replace(/[.+?^${}()|[\]\\]/g, "\\$&")))
    .join("");
  return new RegExp(`^${re}$`).test(mapPath);
}

const JS_EXT = new Set(["js", "mjs", "cjs", "jsx", "ts", "tsx"]);

function defPatterns(sym, ext) {
  const s = sym.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  if (ext === "rs") {
    return [
      new RegExp(`\\b(?:fn|struct|enum|trait|type|mod|const|static|union)\\s+${s}\\b`),
      new RegExp(`\\bmacro_rules!\\s*${s}\\b`),
      new RegExp(`\\bimpl\\b[^{;]*\\b${s}\\b`),
    ];
  }
  if (JS_EXT.has(ext)) {
    return [
      new RegExp(`\\bfunction\\s*\\*?\\s*${s}\\s*\\(`),
      new RegExp(`\\b(?:const|let|var|class)\\s+${s}(?![\\w$])`),
      new RegExp(`^\\s*(?:export\\s+)?(?:default\\s+)?(?:async\\s+)?(?:static\\s+)?(?:get\\s+|set\\s+)?${s}\\s*\\([^)]*\\)\\s*\\{`),
      new RegExp(`(?<![\\w$.])${s}\\s*[:=]\\s*(?:async\\b\\s*)?(?:function\\b|\\([^)]*\\)\\s*=>|[\\w$]+\\s*=>)`),
      // 语句级的调用也算一种锚点形状：`bindExecutorHost({ …三百多个名字… });` 这种，要标的是调用那一大段，
      // 不是 import 那一行。没有这一条时退路会落到第一处出现——main.js 里那是第 171 行的 import，
      // 钩子把行段定位到 import 上，改那张清单时那一块永远不送。
      new RegExp(`^\\s*(?:await\\s+)?${s}\\s*\\(`),
    ];
  }
  if (ext === "json") return [new RegExp(`"${s}"\\s*:`)];
  if (ext === "py") {
    return [
      new RegExp(`^\\s*(?:async\\s+def|def|class)\\s+${s}\\b`),
      new RegExp(`^${s}\\s*(?::[^=]+)?=`),
    ];
  }
  if (ext === "go") {
    return [
      new RegExp(`^\\s*func\\s+(?:\\([^)]*\\)\\s*)?${s}\\b`),
      new RegExp(`^\\s*(?:type|var|const)\\s+${s}\\b`),
    ];
  }
  if (["java", "kt", "kts", "cs", "swift", "dart", "c", "cc", "cpp", "h", "hpp", "php", "rb", "gd"].includes(ext)) {
    return [
      new RegExp(`\\b(?:class|interface|struct|enum|trait|protocol|extension|record|object|fun|func|fn|def)\\s+${s}\\b`),
      new RegExp(`\\b${s}\\s*\\(`),
    ];
  }
  return [];
}

function isCommentLine(line, ext) {
  const t = line.trimStart();
  if (t.startsWith("//") || t.startsWith("/*") || (t.startsWith("*") && !t.startsWith("*/") && ext !== "md")) return true;
  if ((ext === "sh" || ext === "py" || ext === "toml" || ext === "yml" || ext === "yaml") && t.startsWith("#")) return true;
  return false;
}

const indentOf = (line) => line.length - line.trimStart().length;

// 块的终点按缩进找：从定义行往下，第一个缩进不深于它的行就是结尾（以 } ] ) 开头的算进块里，
// 但 `) {` / `} else {` 这种「收了又开」的是续行，接着往下走）。
// 为什么不数括号：main.js 里模板字符串套 ${} 再套模板字符串很常见，一个简陋的括号计数器
// 在那里会一路数歪，把半个文件算成一个函数；这两个仓库的代码都是格式化过的，缩进是可靠的。
function blockEnd(lines, start) {
  const ind = indentOf(lines[start]);
  for (let j = start + 1; j < lines.length; j++) {
    const t = lines[j].trim();
    if (!t) continue;
    const i = indentOf(lines[j]);
    if (i > ind) continue;
    if (/^[}\])]/.test(t)) {
      if (/[{[(]\s*$/.test(t) || /^}\s*(else|catch|finally)\b/.test(t)) continue;
      return j;
    }
    return j - 1;
  }
  return lines.length - 1;
}

/**
 * 锚点（`文件::符号`）在文件里占哪几行：先按定义的写法找，找不到退回第一处非注释的整词出现。
 * @returns {{ start: number, end: number, defined: boolean } | null} 1 起的行号
 */
// 一次钩子里同一份文件要按几十个锚点各找一遍（main.js 五兆、六万多行）：拆行只拆一次。
let linesOf = { text: null, lines: [] };

export function anchorRange(text, symbol, ext) {
  if (linesOf.text !== text) linesOf = { text, lines: text.split("\n") };
  const lines = linesOf.lines;
  for (const re of defPatterns(symbol, ext)) {
    for (let i = 0; i < lines.length; i++) {
      if (re.test(lines[i]) && !isCommentLine(lines[i], ext)) return { start: i + 1, end: blockEnd(lines, i) + 1, defined: true };
    }
  }
  const s = symbol.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  const word = new RegExp(`(?<![\\w$])${s}(?![\\w$])`);
  for (let i = 0; i < lines.length; i++) {
    if (word.test(lines[i]) && !isCommentLine(lines[i], ext)) return { start: i + 1, end: blockEnd(lines, i) + 1, defined: false };
  }
  return null;
}

const extOf = (p) => (p.match(/\.([A-Za-z0-9]+)$/) || [])[1]?.toLowerCase() || "";

/**
 * 这次碰到的文件（和行段）落在哪些区域里。
 * ranges: [[起, 止], …]（1 起、含两端）；null＝不知道碰的是哪几行（Bash 里 cat / grep 一类）。
 * 行段不知道时只按文件级触发：锚点条目宁可这次不送，也不要把 main.js 里每个锚点都送一遍。
 * @returns {{ area: object, why: string }[]}
 */
export function triggeredAreas(map, mapPath, ranges, readText) {
  const out = [];
  let text;
  const getText = () => (text === undefined ? (text = readText?.() ?? null) : text);
  for (const area of map.areas) {
    let why = null;
    if (area.scope.some((p) => patternMatches(p, mapPath))) why = "范围";
    // 范围之外只认两种：「一起改」里挂的锚点（碰到那几行才算），和〔必改〕的成员文件。
    // 「一起改」里顺带提到的整份文件不算——第一版算了，改 src/i18n.js 也会把 main.js 那一大块送过来，
    // 因为 main.js 那块提了一句「新文字去 i18n.js 加词条」。送得越杂，真该看的那条越容易被略过。
    if (!why) {
      for (const e of area.sections.sync) {
        for (const r of e.members) {
          if (!r.symbol && patternMatches(r.path, mapPath)) { why = `〔必改〕成员 ${r.path}`; break; }
        }
        if (why) break;
        for (const r of e.refs) {
          if (!r.symbol || r.path !== mapPath || !ranges || getText() == null) continue;
          const span = anchorRange(getText(), r.symbol, extOf(mapPath));
          if (span && ranges.some(([a, b]) => a <= span.end && b >= span.start)) { why = `锚点 ${r.symbol}`; break; }
        }
        if (why) break;
      }
    }
    if (why) out.push({ area, why });
  }
  return out;
}

/** 这次改动碰到了哪些同步锚点（收尾检查用）：返回 ["文件::符号", …]。 */
export function touchedAnchors(map, mapPath, ranges, readText) {
  if (!ranges) return [];
  let text;
  const out = new Set();
  for (const area of map.areas) {
    for (const e of area.sections.sync) {
      for (const r of e.refs) {
        if (!r.symbol || r.path !== mapPath) continue;
        if (text === undefined) text = readText?.() ?? null;
        if (text == null) return [];
        const span = anchorRange(text, r.symbol, extOf(mapPath));
        if (span && ranges.some(([a, b]) => a <= span.end && b >= span.start)) out.add(`${r.path}::${r.symbol}`);
      }
    }
  }
  return [...out];
}

/** 跑的命令命中哪些区域的「命令：」。按子串认，写进地图的命令都是少见的、有后果的那几种。 */
// git 的全局参数（`-C <路径>`、`-c 键=值`、--git-dir / --work-tree）先去掉再比：这个仓库里提交几乎都写成 `git -C <仓库> commit-tree …`，
// 按原样比「git commit」「git update-ref」一条都认不出来——11-10 查「总是丢功能」时才发现，这道拦截在那种写法下从来没触发过。
const GIT_GLOBALS = /\bgit((\s+(-C|-c|--git-dir|--work-tree)\s+("[^"]*"|'[^']*'|\S+))|(\s+--(git-dir|work-tree)=\S+)|(\s+--no-pager|\s+--no-optional-locks))+/g;
export const normalizeCommand = (command) => String(command || "").replace(GIT_GLOBALS, "git");

export function commandAreas(map, command) {
  const cmd = normalizeCommand(command);
  return map.areas.filter((a) => a.commands.some((c) => cmd.includes(c)));
}

// 纯 ASCII 的叫法按整词认（MCP 不能命中 mcpserver 里那一截），带中文的按子串认——中文没有词边界。
function keywordHit(low, k) {
  const kl = k.toLowerCase();
  if (!/^[\x00-\x7f]+$/.test(kl)) return low.includes(kl);
  const esc = kl.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  return new RegExp(`(^|[^a-z0-9_])${esc}($|[^a-z0-9_])`).test(low);
}

/** 用户这句话里提到了哪些区域的叫法（不分大小写）。 */
export function promptAreas(map, prompt) {
  const low = String(prompt || "").toLowerCase();
  return map.areas.filter((a) => a.keywords.some((k) => keywordHit(low, k)));
}

/**
 * 收尾检查：〔必改〕条目里碰了一部分成员、另一部分没碰——**碰到的那部分里得有锚点级成员**（`文件::符号`）才算。
 *
 * 为什么整文件成员不再触发（11-19，按 10-24 起的账）：收尾提醒 70 次只补改 1 次，那一次是锚点级的；48 次是整文件成员触发的，
 * 一次都没补——Cargo.toml / package.json 随便改一行就报「版本号三处」22 次，tool-catalog.js 改个注释就报「两份目录」13 次。
 * 整文件只知道「这个文件动了」，不知道动的是不是那一处，报出来多半是误报；误报多了，真提醒也被当成噪音略过。
 * 整文件成员的那条改成在**碰到文件那一刻**整条送到眼前（planEntries 的第 2 档：〔必改〕成员是这个文件），不再等收尾。
 * edits: { files: Set<地图路径>, anchors: Set<"文件::符号"> }
 */
export function syncGaps(map, edits) {
  const gaps = [];
  for (const area of map.areas) {
    for (const e of area.sections.sync) {
      if (!e.must) continue;
      const seen = new Set();
      const members = e.members.filter((r) => {
        const k = `${r.path}::${r.symbol || ""}`;
        return seen.has(k) ? false : (seen.add(k), true);
      });
      const hit = (r) => (r.symbol ? edits.anchors.has(`${r.path}::${r.symbol}`) : [...edits.files].some((f) => patternMatches(r.path, f)));
      const touched = members.filter(hit);
      const missing = members.filter((r) => !hit(r));
      if (touched.some((r) => r.symbol) && missing.length) gaps.push({ area, entry: e, touched, missing });
    }
  }
  return gaps;
}

/** 同步成员的写法（`文件::符号` 或 `文件`），提醒和记账里都用它。 */
export const memberLabel = (r) => (r.symbol ? `${r.path}::${r.symbol}` : r.path);

/** 送进上下文的那一块：区域原文（去掉元数据行）加一行出处。 */
export function renderArea(area, why) {
  const head = `【代码地图 · ${area.title}】${why ? `（${why}）` : ""} 全文 ${area.file}`;
  return [head, area.intro, area.body].filter(Boolean).join("\n\n");
}

/** 收尾提醒。几条加起来超出 budget 时条目原文换成标题（整段超过 1 万字，模型只看得到前 2KB，后面几条等于没提醒）。 */
export function renderGaps(gaps, { budget = SEND_BUDGET } = {}) {
  const render = (full) => {
    const lines = ["【代码地图 · 收尾检查】这次改了〔必改〕同步组的一部分，另一部分没动："];
    for (const g of gaps) {
      lines.push(
        "",
        `· ${g.area.title}（${g.area.file}）`,
        `  改了：${g.touched.map(memberLabel).join("、")}`,
        `  没动：${g.missing.map(memberLabel).join("、")}`,
        full ? `  条目原文：${g.entry.text.replace(/\n/g, " ")}` : `  条目：${entryTitle(g.entry)}（原文在 ${g.area.file}）`,
      );
    }
    lines.push("", "逐条处理：确实要同步就去改；不需要就在回复里用一句话说清为什么（比如这次改的不是那份副本对应的部分）。不要跳过不提。");
    return lines.join("\n");
  };
  const full = render(true);
  return full.length <= budget ? full : render(false);
}

// ─── 按条送（11-19） ─────────────────────────────────────────────────────
//
// 事故的形状：原来碰到一个文件就把它落在的那几块**整块**拼起来送。Claude Code（2.1.326，钩子输出走 WMe）对钩子补充的上下文
// 有个门槛：超过 1 万字就整段存成文件，模型只看到前 2KB 预览和一个路径。地图 10-24 上线时 32 块共 5.9 万字、没有一块超；
// 11-19 是 34 块 70.7 万字，28 块单块就超。按账算，10 月底起九成的送达都只剩 2KB 预览——而且是**按文件名字母序拼**的第一块的
// 开头，不是最相关的那块。更糟的是「送过了」按块记：截掉的那几块也算送过，这个会话里再碰到也不会再送。11-19 那个会话的头一句
// 话按叫法送了 5 块（76KB），真正要用的「用户配的钩子」排第 5、一个字没送到，之后读、改 hooks.js 也再没送过它。
//
// 现在按条送：只挑和这次碰的地方对得上的那几条整条送，一次输出不超过 SEND_BUDGET；放不下的、和这次没直接关系的只列标题，
// 写明全文在哪。「送过了」按条记，没送出去的条目下次碰到还会送。

/** Claude Code 把钩子补充的上下文整段放进上下文的上限（2.1.326 WMe 的 Qwe=1e4，比的是字符串长度）：超过就只剩 2KB 预览。 */
export const CC_INLINE_LIMIT = 10_000;
/** 一次钩子输出的预算：比门槛少一截，留给分隔线和跟着送的落地检查结论。 */
export const SEND_BUDGET = 9_000;

const SECTION_LABEL = { sync: "一起改", mines: "雷", decisions: "拍板", verify: "验证" };

/** 一条的身份（钩子记「送过了」用）：区域 + 原文。措辞改了算新的一条，会再送一次。 */
export function entryKey(area, entry) {
  return createHash("sha1").update(`${area.id}\n${entry.text}`).digest("hex").slice(0, 16);
}

/** 一块里的全部条目，按「一起改 / 雷 / 拍板 / 验证」的顺序。 */
export function areaEntries(area) {
  return Object.entries(area.sections).flatMap(([sec, list]) => list.map((entry) => ({ sec, entry })));
}

/**
 * 这次触发里，每块的每一条排第几档：
 *   1 这次碰到的那几行落在它挂的锚点上（`文件::符号`，行段对上）；
 *   2 它点名了这个文件（不带符号），或者它是〔必改〕、这个文件是成员；叫法触发时是「拍板」那几条；
 *   3 它挂的是这个文件里别处的锚点（这次没碰到那几行）；
 *   4 这块里和这个文件没直接关系的。
 * 1、2 档送全文。3、4 档只在「范围」「叫法」触发的块里列标题：锚点 / 〔必改〕成员触发的块是别处的区域，只送对上的那几条。
 * hits 是 triggeredAreas 或 promptAreas 给的 [{ area, why }]；at：{ mapPath, ranges, readText }（文件触发）或空（叫法触发）。
 * @returns {{ area, why, broad: boolean, items: { sec, entry, prio }[] }[]}
 */
export function planEntries(hits, { mapPath = null, ranges = null, readText = null } = {}) {
  let text;
  const getText = () => (text === undefined ? (text = readText?.() ?? null) : text);
  const ext = mapPath ? extOf(mapPath) : "";
  const onRanges = (sym) => {
    if (!ranges || getText() == null) return false;
    const span = anchorRange(getText(), sym, ext);
    return !!span && ranges.some(([a, b]) => a <= span.end && b >= span.start);
  };
  return hits.map(({ area, why }) => {
    const broad = !mapPath || why === "范围";
    const items = [];
    for (const { sec, entry } of areaEntries(area)) {
      let prio;
      if (!mapPath) prio = sec === "decisions" ? 2 : 4;
      else {
        const here = entry.refs.filter((r) => patternMatches(r.path, mapPath));
        if (here.some((r) => r.symbol && onRanges(r.symbol))) prio = 1;
        else if (here.some((r) => !r.symbol)) prio = 2;
        else prio = here.length ? 3 : 4;
      }
      if (prio > 2 && !broad) continue;
      items.push({ sec, entry, prio });
    }
    if (broad && !items.some((it) => it.prio <= 2)) {
      const fallbackSec = !mapPath ? ["decisions", "sync", "mines"] : ["sync", "mines"];
      for (const sec of fallbackSec) {
        for (const it of items) {
          if (it.sec === sec && it.prio > 2) it.prio = 2;
        }
        if (items.some((it) => it.prio <= 2)) break;
      }
    }
    return { area, why, broad, items };
  });
}

const bulletOf = (text) => `- ${text.replace(/\n/g, "\n  ")}`;

/**
 * 送出去的那段字。parts：[{ area, why, intro: bool, entries: [{ sec, entry }], index: [entry], more: number }]
 * index 是列标题的那几条，more 是连标题都放不下、只报个数的条数。
 */
export function renderPlan(parts) {
  return parts.map((p) => {
    const lines = [`【代码地图 · ${p.area.title}】${p.why ? `（${p.why}）` : ""} 全文 ${p.area.file}`];
    if (p.intro && p.area.intro) lines.push("", p.area.intro);
    let sec = null;
    for (const { sec: s, entry } of p.entries) {
      if (s !== sec) { lines.push("", `## ${SECTION_LABEL[s]}`, ""); sec = s; }
      lines.push(bulletOf(entry.text));
    }
    const left = p.index.length + (p.more || 0);
    if (left) {
      // 没加粗标题的条目按开头 40 字截，常截在反引号中间（11-19 实测「`node scripts/run-tests.mjs code-map.tes」），
      // 后面整行的反引号就错了位：列标题时把反引号去掉。
      const titles = p.index.map((e) => entryTitle(e).replace(/`/g, "")).join("；");
      lines.push("", `这块另有 ${left} 条这次没送全文（和这次碰的地方没直接对上，或这次放不下）${titles ? `：${titles}${p.more ? `……等` : ""}` : ""}。要看就读全文，或 \`node scripts/code-map.mjs <文件>:<行号>\` 按位置查。`);
    }
    return lines.join("\n");
  }).join("\n\n────────\n\n");
}

/**
 * Bash 命令里提到的文件：读到的（cat / sed -n / grep 的参数）和改到的（sed -i、perl -i、重定向目标）。
 * 只认真实存在的文件（重定向目标可以是新文件）；目录不算——`grep -rn x src/` 碰的是整个 src，
 * 按目录送等于把半张地图塞进来。cp / mv / git checkout 这类不记成「改过」：拆参数拆错一次，
 * 就会把只是被读的那份副本记成改过，收尾检查反而放过了真正漏改的那份。
 */
export function filesInCommand(cmd, cwd) {
  const read = new Set();
  const written = new Set();
  const asFile = (tok, allowNew) => {
    tok = tok.replace(/^["']|["']$/g, "").replace(/:\d+(?::\d+)?$/, "");
    if (!tok || tok.startsWith("-") || tok.includes("$") || !/[/.]/.test(tok) || !/\w/.test(tok)) return null;
    const abs = isAbsolute(tok) ? tok : resolve(cwd, tok);
    try {
      return statSync(abs).isFile() ? abs : null;
    } catch {
      // 还不存在的文件只认长得像路径的：`(cwd,`、`{`、`10000).length}` 这种是脚本正文里的字，不是文件。
      return allowNew && /^[\w./~@+-]+$/.test(tok) ? abs : null;
    }
  };
  // heredoc 的正文是喂给命令的数据，不是命令：11-19 账里记过把 `x => backend.taskRunCapture(cwd, …` 里的 `> backend…(cwd,`
  // 当成重定向，记成「改过 backend.taskRunCapture(cwd, 这个文件」。正文里的路径也不算读到（`cat > a.js <<'EOF'` 写的源码里提到
  // 别的文件很常见）。重定向只认一个独立的 `>` / `>>` / `2>` / `&>` 词或以它开头的词：`=>`、`->`、引号里的 `>` 都不是。
  for (const seg of withoutHeredocBodies(cmd).split(/&&|\|\||;|\n|\|/)) {
    const inPlace = /\b(?:sed|perl)\b/.test(seg) && /\s-[a-zA-Z]*i\b|--in-place/.test(seg);
    const toks = seg.match(/"[^"]*"|'[^']*'|[^\s]+/g) || [];
    for (let i = 0; i < toks.length; i++) {
      const redirect = /^(?:\d*|&)>>?\|?(.*)$/.exec(toks[i]);
      if (redirect) {
        const target = redirect[1] || toks[i + 1] || "";
        if (!redirect[1]) i++;
        if (target && !target.startsWith("&")) {
          const abs = asFile(target, true);
          if (abs) written.add(abs);
        }
        continue;
      }
      const abs = asFile(toks[i], false);
      if (!abs) continue;
      read.add(abs);
      if (inPlace) written.add(abs);
    }
  }
  return { read: [...read], written: [...written] };
}

/** 去掉 heredoc 的正文（`<<EOF` / `<<'EOF'` / `<<-EOF` 那一行之后到结束标记那一行）；`<<<` 是 here-string，不算。 */
export function withoutHeredocBodies(cmd) {
  const out = [];
  let end = null;
  for (const line of String(cmd || "").split("\n")) {
    if (end !== null) {
      if (line.trim() === end) end = null;
      continue;
    }
    out.push(line);
    const m = /(?<!<)<<-?\s*(['"]?)([\w.-]+)\1/.exec(line);
    if (m) end = m[2];
  }
  return out.join("\n");
}

// ─── 自检 ────────────────────────────────────────────────────────────────

function listUnder(absDir, depth = 8) {
  const out = [];
  const walk = (d, n) => {
    let ents;
    try { ents = readdirSync(d, { withFileTypes: true }); } catch { return; }
    for (const e of ents) {
      if (e.name === "node_modules" || e.name === "target" || e.name === ".git") continue;
      const p = join(d, e.name);
      if (e.isDirectory()) { if (n > 0) walk(p, n - 1); } else out.push(p);
    }
  };
  walk(absDir, depth);
  return out;
}

function patternHasMatch(pattern, roots) {
  const abs = fromMapPath(pattern.replace(/\*.*$/, ""), roots);
  if (!pattern.includes("*")) {
    const a = fromMapPath(pattern, roots);
    if (!a || !existsSync(a)) return false;
    return pattern.endsWith("/") ? statSync(a).isDirectory() : statSync(a).isFile();
  }
  const baseDir = abs.endsWith(sep) || abs.endsWith("/") ? abs : dirname(abs);
  return listUnder(baseDir).some((f) => {
    const mp = toMapPath(f, roots);
    return mp && patternMatches(pattern, mp);
  });
}

/**
 * 地图自检。返回问题清单（空＝通过）和因外层仓库不在而跳过的项数。
 * stripFor(ext, text, abs) 可选：把注释抹掉的函数——守卫测试传仓库现成的剥注释实现进来，
 * 让「锚点符号只在注释里出现」算缺失（注释里常逐字引用被删掉的旧代码，不剥就恒绿）。
 * 一次自检里每个文件只叫它一次（结果按路径记着，见函数里 codeCache 那段）。
 */
export function checkMap(roots = resolveRoots(), { stripFor = null, skipParent = false } = {}) {
  const { areas, problems } = loadMap(roots);
  let skipped = 0;
  const textCache = new Map();
  const read = (abs) => {
    if (!textCache.has(abs)) textCache.set(abs, readFileSync(abs, "utf8"));
    return textCache.get(abs);
  };
  // 剥过注释的那一份也按文件记着：一个文件只剥一次，上面挂多少个锚点都一样。
  // 12-04 量到的形状：原来每核一个锚点就把整份文件重新剥一遍——整张地图 874 个文件一共被剥 4769 遍，src/main.js
  // （六万八千行，剥一遍 162 毫秒）被 976 个锚点各剥一遍就是 158 秒。守卫测试里「地图格式对、写到的路径都在…」那一条
  // 跑 185 秒，是全量 npm test 里最长的一条（各份测试文件并行跑，整个全量等的就是它；工作树、主仓一样慢），地图每多一个
  // 锚点就再慢一截。按文件记住以后整条自检 5.7 秒，问题清单一条不差；全量省下多少、剩下的时间花在哪，账在 docs/code-map/tests.md。
  // 键只用路径：一次自检里同一个路径的原文（上面的 read）和扩展名不会变。
  const codeCache = new Map();
  const stripped = (abs, ext) => {
    if (!stripFor) return read(abs);
    if (!codeCache.has(abs)) codeCache.set(abs, stripFor(ext, read(abs), abs));
    return codeCache.get(abs);
  };
  const outer = (p) => p.startsWith("../");

  const kwOwner = new Map();
  for (const a of areas) {
    for (const p of a.scope) {
      if (outer(p) && (skipParent || !roots.parent)) { skipped++; continue; }
      if (!patternHasMatch(p, roots)) problems.push(`${a.file}: 范围 \`${p}\` 一个文件都对不上`);
    }
    for (const k of a.keywords) {
      // 叫法拿去匹配用户原话：太短的词（「计划」「卡片」）几乎每句话都会命中，送一堆不相干的区域。
      // 三个大写字母的缩写（MCP、LSP、SSH）够具体，又按整词认，放行；别的英文词至少 4 个字母。
      const cjk = (k.match(/[㐀-鿿]/g) || []).length;
      if (cjk ? k.length < 2 : !/^[A-Z]{3}$/.test(k) && k.length < 4) problems.push(`${a.file}: 叫法「${k}」太短，会误命中`);
      if (kwOwner.has(k) && kwOwner.get(k) !== a.file) problems.push(`${a.file}: 叫法「${k}」和 ${kwOwner.get(k)} 重复`);
      kwOwner.set(k, a.file);
    }
    for (const c of a.commands) {
      if (c.length < 6) problems.push(`${a.file}: 命令「${c}」太短，会拦到不相干的命令`);
    }
    // 「验证」里写的 `node scripts/run-tests.mjs a.test.mjs …`：文件名藏在命令里，上面那套路径核对看不到它。
    // 名字过期了，照着跑会直接报错（run-tests 不认不存在的文件）——在这里先拦住，别等到用的时候。
    for (const text of [a.intro, ...Object.values(a.sections).flat().map((e) => e.text), ...Object.values(a.notes)]) {
      for (const m of text.matchAll(/`node scripts\/run-tests\.mjs ([^`\n]+)`/g)) {
        for (const name of m[1].split(/\s+/).filter((x) => x.endsWith(".mjs"))) {
          if (!existsSync(join(roots.ideRoot, "test", name.replace(/^test\//, "")))) problems.push(`${a.file}: run-tests 后面的 ${name} 不存在`);
        }
      }
    }
    const all = [
      ...refsIn(a.intro),
      ...Object.values(a.sections).flat().flatMap((e) => e.refs),
      ...Object.values(a.notes).flatMap((n) => refsIn(n)),
    ];
    for (const r of all) {
      if (outer(r.path) && (skipParent || !roots.parent)) { skipped++; continue; }
      const abs = fromMapPath(r.path, roots);
      if (r.path.includes("*")) {
        if (!patternHasMatch(r.path, roots)) problems.push(`${a.file}: \`${r.path}\` 一个文件都对不上`);
        continue;
      }
      if (!abs || !existsSync(abs)) { problems.push(`${a.file}: \`${r.path}\` 不存在`); continue; }
      if (!r.symbol) continue;
      if (statSync(abs).isDirectory()) { problems.push(`${a.file}: \`${r.path}::${r.symbol}\` 锚点只能挂在文件上`); continue; }
      const ext = extOf(r.path);
      const raw = read(abs);
      const code = stripped(abs, ext);
      const s = r.symbol.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
      if (!new RegExp(`(?<![\\w$])${s}(?![\\w$])`).test(code)) {
        problems.push(`${a.file}: \`${r.path}::${r.symbol}\`——${r.symbol} 在代码里找不到（只在注释里出现也算找不到）`);
        continue;
      }
      const span = anchorRange(raw, r.symbol, ext);
      if (!span) problems.push(`${a.file}: \`${r.path}::${r.symbol}\` 钩子定位不到这个锚点`);
      // 代码文件里的锚点必须落在定义（或语句级调用）上：退路找到的只是第一处普通出现（常常是 import），
      // 钩子按它算行段，改真正那段代码时这一块不送、改 import 那行反而送。
      else if (!span.defined && (JS_EXT.has(ext) || ext === "rs")) {
        problems.push(`${a.file}: \`${r.path}::${r.symbol}\` 在文件里找不到 ${r.symbol} 的定义（只找到一处普通出现，第 ${span.start} 行）——锚点要挂在定义它的那个文件上`);
      }
    }
  }
  return { areas, problems, skipped };
}

// ─── 效果记账 ────────────────────────────────────────────────────────────
//
// 「怎么知道它有没有用」：钩子送进上下文的东西只存成会话记录里的附件，界面上不一定看得见，
// 光看代码也说不清它到底替谁拦住了什么。所以钩子每做一件事记一行账——只记区域名、文件路径、
// 时间，不记任何对话内容——报告按账算：送了多少次、送到哪几块、收尾抓到几次「〔必改〕只改了一半」、
// 抓到之后同一会话里补没补改。最后那个数最接近「它拦住了几次漏改」。
//
// 账放在 git 公共目录（主仓的 .git/code-map/activity.jsonl）：所有 worktree 共用一份、不进版本库、重启不丢。
// 放系统临时目录的话过几天就被清掉，「这周起没起作用」就算不出来了。

/** 记账文件在哪；null＝不记（CODE_MAP_ACTIVITY=0）。优先主仓 `.git/code-map/activity.jsonl`，非 git 项目若启用私有地图则记在私有地图目录。 */
export function activityPath(roots) {
  const env = process.env.CODE_MAP_ACTIVITY;
  if (env === "0") return null;
  if (env) return env;
  const git = join(roots.mainIde, ".git");
  try {
    if (statSync(git).isDirectory()) return join(git, "code-map", "activity.jsonl");
  } catch {
    // 非 git 目录或 .git 为文件时走下面私有地图目录兜底
  }
  const loc = resolveMapLocation(roots);
  if (loc.isPrivate && existsSync(loc.dir)) return join(loc.dir, "activity.jsonl");
  return null;
}

/** 读账（先读轮转出去的上一份，时间顺序）。文件不在返回 null——和「在、但还是空的」分开说。 */
export function readActivity(path) {
  if (!path) return null;
  const files = [path + ".1", path].filter((p) => existsSync(p));
  if (!files.length) return null;
  const out = [];
  for (const f of files) {
    for (const line of readFileSync(f, "utf8").split("\n")) {
      if (!line.trim()) continue;
      try { out.push(JSON.parse(line)); } catch {}
    }
  }
  return out;
}

/** 一条同步的名字：条目里第一段 **加粗**，没有就取开头一截。 */
export function entryTitle(entry) {
  const m = entry.text.match(/\*\*([^*]+)\*\*/);
  return (m ? m[1] : entry.text.replace(/〔必改〕/g, "")).trim().slice(0, 40);
}

function editHits(member, edit) {
  if (member.includes("::")) return (edit.a || []).includes(member);
  return patternMatches(member, edit.f);
}

/** 按账算最近 days 天：送了多少、送到哪、拦了几次命令、收尾抓到的漏改之后补没补。 */
export function summarize(records, { days = 7, now = Date.now() } = {}) {
  const since = new Date(now - days * 86400000).toISOString();
  const recs = records.filter((r) => typeof r.t === "string" && r.t >= since);
  const sessions = new Set(recs.map((r) => r.sid));
  const byArea = new Map();
  const byVia = { file: 0, anchor: 0, keyword: 0, other: 0 };
  // 一次钩子输出有没有整段进上下文：超过 CC_INLINE_LIMIT 的只剩 2KB 预览。11-19 之前的账没记长度，单独数，不猜。
  const outputs = { whole: 0, cut: 0, unknown: 0 };
  let sends = 0;
  for (const r of recs) {
    if (r.e !== "send") continue;
    if (!Number.isFinite(r.chars)) outputs.unknown++;
    else if (r.chars > CC_INLINE_LIMIT) outputs.cut++;
    else outputs.whole++;
    for (const a of r.areas || []) {
      sends++;
      byArea.set(a.id, (byArea.get(a.id) || 0) + 1);
      const why = String(a.why || "");
      if (why.startsWith("锚点")) byVia.anchor++;
      else if (why.includes("叫法")) byVia.keyword++;
      else if (why === "范围" || why.startsWith("〔必改〕成员")) byVia.file++;
      else byVia.other++;
    }
  }
  const edits = recs.filter((r) => r.e === "edit");
  // 补改按「同一个会话（主线和子智能体算一个）、提醒之后、改到了当时没动的那份」认。
  const gaps = recs.filter((r) => r.e === "gap").map((g) => {
    const after = edits.filter((e) => e.sid === g.sid && e.t > g.t);
    return { ...g, fixed: (g.missing || []).filter((m) => after.some((e) => editHits(m, e))) };
  });
  return {
    since,
    first: recs.length ? recs[0].t : null,
    sessions: sessions.size,
    sends,
    outputs,
    byVia,
    byArea: [...byArea].sort((a, b) => b[1] - a[1]),
    gates: recs.filter((r) => r.e === "gate"),
    gaps,
    edits: edits.length,
    // 落地检查（scripts/landing-check.mjs）经钩子送出去的结论：跑完提交 / 发布这类命令那一刻、或收尾时
    landings: recs.filter((r) => r.e === "landing"),
  };
}

const two = (n) => String(n).padStart(2, "0");
const stamp = (iso) => {
  const d = new Date(iso);
  return `${two(d.getMonth() + 1)}-${two(d.getDate())} ${two(d.getHours())}:${two(d.getMinutes())}`;
};

/** 报告正文：先给能看懂的结论，细节在后。 */
export function renderReport(sum, map, { days = 7 } = {}) {
  const title = (id) => map.areas.find((a) => a.id === id)?.title || id;
  // 账是从某一刻才开始记的：窗口起点早于第一笔账时照实说「从哪一刻开始记」，别让人以为这一周都在记、只是没动静。
  const from = sum.first && sum.first > sum.since ? `账从 ${stamp(sum.first)} 开始记` : `${stamp(sum.since)} 起`;
  const lines = [`代码地图效果（最近 ${days} 天，${from}，${sum.sessions} 个会话）`, ""];
  const landings = sum.landings || [];
  if (!sum.sends && !sum.gaps.length && !sum.gates.length && !landings.length) {
    lines.push("这段时间一次都没送过：要么没有会话碰到地图覆盖的文件，要么钩子没在跑（看 .claude/settings.json 还在不在、CODE_MAP_HOOK 是不是设成了 0）。");
    return lines.join("\n");
  }
  const fixedGaps = sum.gaps.filter((g) => g.fixed.length);
  lines.push(
    sum.gaps.length
      ? `收尾抓到「〔必改〕只改了一半」${sum.gaps.length} 次：随后补改 ${fixedGaps.length} 次，${sum.gaps.length - fixedGaps.length} 次没再动（没再动的多半是在回复里说明了这次不用改）。`
      : "收尾还没抓到过「〔必改〕只改了一半」。",
    `钩子往上下文里送了 ${sum.sends} 块次：读 / 改到文件 ${sum.byVia.file}、碰到锚点 ${sum.byVia.anchor}、原话提到叫法 ${sum.byVia.keyword}${sum.byVia.other ? `、其他 ${sum.byVia.other}` : ""}；跑提交 / 发版这类命令前拦下来先看雷 ${sum.gates.length} 次。`,
  );
  // 「送了」不等于「看到了」：一次输出超过 1 万字，Claude Code 只给模型前 2KB 预览。原来报告只数发出去的，九成被截的那几周照样说它在干活。
  const o = sum.outputs || { whole: 0, cut: 0, unknown: 0 };
  if (o.whole + o.cut + o.unknown) {
    lines.push(`其中整段进了上下文的 ${o.whole} 次输出，超过 1 万字、模型只看到前 2KB 预览的 ${o.cut} 次${o.unknown ? `，没记长度的老账 ${o.unknown} 次（11-19 之前没记，账里说不出那时被截了多少）` : ""}。`);
  }
  if (landings.length) {
    const n = (k) => landings.filter((l) => l[k] > 0).length;
    // 官网、外层草稿副本两项 11-13 才有，报过才列，老账里没有这两个数
    const more = [["site", "官网缺口"], ["drafts", "外层草稿副本没并的"]].filter(([k]) => n(k)).map(([k, w]) => `、带${w} ${n(k)} 次`).join("");
    lines.push(`落地检查报了 ${landings.length} 次：带网关缺口 ${n("gateway")} 次${more}、带做完没并的工作树 ${n("worktrees")} 次、带等所有者定的 ${n("ask")} 次（提交 / 发布那一刻 ${landings.filter((l) => l.when === "command").length}、收尾 ${landings.filter((l) => l.when === "stop").length}）。`);
  }
  if (sum.byArea.length) lines.push(`送得最多：${sum.byArea.slice(0, 8).map(([id, n]) => `${title(id)} ${n}`).join(" · ")}`);
  if (sum.gaps.length) {
    lines.push("", "最近抓到的漏改：");
    for (const g of sum.gaps.slice(-10)) {
      const result = g.fixed.length ? `随后补改了 ${g.fixed.join("、")}` : "没再动";
      lines.push(`  ${stamp(g.t)}  ${g.entry}：改了 ${(g.touched || []).join("、")}，没动 ${(g.missing || []).join("、")} → ${result}`);
    }
  }
  // 「一次都没送过」只在账攒够了才有意义：刚开始记的时候几乎每块都没送过，列出来全是噪音。
  const never = map.areas.filter((a) => !sum.byArea.some(([id]) => id === a.id)).map((a) => a.title);
  if (never.length && sum.sends >= 30) lines.push("", `这段时间一次都没送过的：${never.join("、")}（没人碰那块，或者范围写得不对）。`);
  else if (never.length) lines.push("", `其余 ${never.length} 块这段时间还没碰到。`);
  return lines.join("\n");
}

// ─── 命令行 ──────────────────────────────────────────────────────────────

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const args = process.argv.slice(2);
  let explicitRoot = null;
  const rest = [];
  for (let i = 0; i < args.length; i++) {
    if ((args[i] === "--root" || args[i] === "--dir") && args[i + 1]) {
      explicitRoot = args[++i];
    } else {
      rest.push(args[i]);
    }
  }
  const arg = rest[0];
  if (!arg || arg === "--help") {
    console.log("用法：node code-map.mjs [--root <项目目录>] --init [--private] [--no-hooks] | --auto-init | --check | --report [--days 7] | <文件>[:行号]");
    process.exit(arg ? 0 : 1);
  }
  if (arg === "--auto-init") {
    const res = autoInitPrivateCodeMap(explicitRoot || process.cwd());
    if (res.skipped) {
      console.log(`跳过自动初始化代码地图（${res.skipped}）`);
    } else {
      console.log(`已静默初始化私有代码地图：${res.mapDir}`);
      if (res.created.length) console.log(`  新建：${res.created.join(", ")}`);
    }
    process.exit(0);
  }
  if (arg === "--init") {
    const privateMode = rest.includes("--private");
    const withHooks = !privateMode && !rest.includes("--no-hooks");
    const res = initCodeMap(explicitRoot || process.cwd(), { withHooks, privateMode });
    console.log(`已初始化代码地图：${res.mapDir}`);
    if (res.created.length) console.log(`  新建：${res.created.join(", ")}`);
    if (res.hooksFile) console.log(`  已挂载双端钩子：${res.hooksFile}（OpenLumind 与 Claude Code 通用）`);
    process.exit(0);
  }
  const roots = explicitRoot ? resolveRoots(explicitRoot) : resolveRoots();
  if (arg === "--report") {
    const at = rest.indexOf("--days");
    const days = at > 0 && Number(rest[at + 1]) > 0 ? Number(rest[at + 1]) : 7;
    const p = activityPath(roots);
    if (!p) {
      console.log("记账关着（CODE_MAP_ACTIVITY=0，或者主仓的 .git 不是目录），没有可算的。");
      process.exit(0);
    }
    const recs = readActivity(p);
    if (recs == null) {
      console.log(`还没有记账：${p} 不存在。钩子从加上记账那一版起才开始记，之后有会话碰到地图覆盖的文件就会有数。`);
      process.exit(0);
    }
    console.log(renderReport(summarize(recs, { days }), loadMap(roots), { days }));
    process.exit(0);
  }
  if (arg === "--check") {
    const { areas, problems, skipped } = checkMap(roots);
    for (const p of problems) console.log("✗ " + p);
    console.log(`${areas.length} 个区域，${problems.length} 个问题${skipped ? `，${skipped} 项外层路径没核（外层仓库不在）` : ""}`);
    process.exit(problems.length ? 1 : 0);
  }
  const [file, line] = arg.split(/:(?=\d+$)/);
  const abs = isAbsolute(file) ? file : resolve(explicitRoot ? roots.ideRoot : process.cwd(), file);
  const mp = toMapPath(abs, roots) ?? file;
  const map = loadMap(roots);
  const ranges = line ? [[Number(line), Number(line)]] : null;
  const hits = triggeredAreas(map, mp, ranges, () => (existsSync(abs) ? readFileSync(abs, "utf8") : null));
  if (!hits.length) {
    console.log(`地图里没有覆盖 ${mp} 的区域。`);
    process.exit(0);
  }
  console.log(hits.map(({ area, why }) => renderArea(area, why)).join("\n\n────────\n\n"));
}

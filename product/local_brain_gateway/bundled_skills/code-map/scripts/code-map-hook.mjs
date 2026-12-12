// Claude Code 钩子：把代码地图（docs/code-map/）里相关的那一块送进上下文；收尾时查〔必改〕同步组有没有漏改。
// 接线在 .claude/settings.json；地图的格式和用法见 docs/code-map/README.md。
//
// 五个事件，各管一件事：
//   PostToolUse  读 / 改到某个文件（Read、Edit、Write，或 Bash 里 cat / sed / grep 到的文件）
//                → 这个文件落在哪些区域，就从那几块里挑和这次碰的地方对得上的条目送（按条、每条每个会话只送一次，
//                一次输出不超过 SEND_BUDGET——为什么不再整块送见 code-map.mjs「按条送」那一节）；改动顺手记账。
//   PreToolUse   Bash 命令命中某块的「命令：」（提交、发版、部署这类有后果的）
//                → 这个会话第一次跑时拦一下，把那块雷当作拦截理由送过去；再跑一次就放行。
//   Stop         这个会话改过〔必改〕同步组里锚点级的成员、别的成员没动 → 把清单送回去，让会话接着处理。
//   落地检查     跑了提交 / 发布这类命令（scripts/landing-check.mjs 的 LANDING_COMMANDS）→ 后台刷新落地检查的结论，
//                上次的结论里有没落进主线的、或等所有者定的，跟着这条命令的回执送一次；收尾时刷出了不一样的新结论再送一次。
//                为什么挂在这里：11-10「总是丢功能」查出来的漏口都是「做完了、没人想起来比一下」——比的那一刻得自己来。
//   SessionStart 压缩（compact）之后上下文里的旧块已经被摘要掉了 → 清掉「送过了」的记号，碰到再送。
//   UserPromptSubmit 用户原话里提到某块的「叫法」（差异卡、发版、工具目录……）→ 送那一块。
//
// 为什么非得是钩子：地图只是一份 .md 的话，跟原来那 780 条记忆没区别——要靠会话「记得去看」。
// 会话越长越记不得、压缩一次就全忘，正是所有者说的「越来越不上心」。钩子在碰到文件的那一刻
// 把原文塞到眼前，不依赖记性。
//
// 每做一件事记一行账（送了哪块、拦了什么命令、改了哪个文件、收尾抓到哪次漏改；不记对话内容），
// 记在主仓 .git/code-map/activity.jsonl，`node scripts/code-map.mjs --report` 按账算效果。
//
// 关掉：环境变量 CODE_MAP_HOOK=0（settings.json 的 env 里写也行），或删掉 settings.json 里那几段。
import { appendFileSync, closeSync, existsSync, mkdirSync, openSync, readdirSync, readFileSync, renameSync, rmSync, statSync, writeFileSync } from "node:fs";
import { createHash } from "node:crypto";
import { tmpdir } from "node:os";
import { dirname, isAbsolute, join, resolve } from "node:path";
import { pathToFileURL } from "node:url";
import {
  activityPath,
  areaEntries,
  commandAreas,
  entryKey,
  entryTitle,
  filesInCommand,
  hasMapDir,
  loadMap,
  mapDirRelOf,
  memberLabel,
  planEntries,
  promptAreas,
  renderArea,
  renderGaps,
  renderPlan,
  resolveRoots,
  SEND_BUDGET,
  syncGaps,
  toMapPath,
  touchedAnchors,
  triggeredAreas,
} from "./code-map.mjs";

let _landingMod;
async function loadLanding(roots) {
  if (_landingMod !== undefined) return _landingMod;
  const candidate = join(roots.mainIde || roots.ideRoot, "scripts", "landing-check.mjs");
  if (!existsSync(candidate)) return (_landingMod = null);
  try {
    _landingMod = await import(pathToFileURL(candidate).href);
  } catch {
    _landingMod = null;
  }
  return _landingMod;
}

const FILE_TOOLS = new Set(["Read", "Edit", "MultiEdit", "Write", "NotebookEdit"]);
const SEP = "\n\n────────\n\n";
// 状态按会话分目录放：并行的工具调用会各起一个钩子进程同时跑，「送过了」用独占创建
// （O_EXCL）的空文件当记号——谁先建成谁送，不会两个进程都以为自己是第一个、同一块送两遍。
// 一个 JSON 文件读改写的话，两个进程同时写就会丢一笔。
const STATE_ROOT = process.env.CODE_MAP_STATE_DIR || join(tmpdir(), "claude-code-map");
const STALE_MS = 3 * 24 * 3600 * 1000;
// 账超过这么大就轮转成 .1（只留上一份）：一天几百行、一行百来字节，5MB 够记几个月。
const ACTIVITY_MAX_BYTES = 5 * 1024 * 1024;

const safe = (s) => String(s || "none").replace(/[^\w.-]/g, "_");
let logLine = null;
const out = (obj) => {
  process.stdout.write(JSON.stringify(obj));
  if (logLine) logLine.out = obj;
};

// 排查用：设了 CODE_MAP_HOOK_LOG（一个文件路径）就把每次收到的事件和送出去的东西各记一行。
// 「钩子到底有没有被调、Claude Code 传进来的字段长什么样」只能这样看——模拟的输入证明不了真输入。
function writeLog() {
  const p = process.env.CODE_MAP_HOOK_LOG;
  if (!p || !logLine) return;
  try { appendFileSync(p, JSON.stringify(logLine) + "\n"); } catch {}
}

async function main() {
  if (process.env.CODE_MAP_HOOK === "0") return;
  const raw = readFileSync(0, "utf8");
  if (!raw.trim()) return;
  const input = JSON.parse(raw);
  if (process.env.CODE_MAP_HOOK_LOG) {
    const ti = input.tool_input || {};
    logLine = {
      t: new Date().toISOString(),
      event: input.hook_event_name,
      tool: input.tool_name,
      file: ti.file_path || ti.notebook_path,
      cmd: ti.command ? String(ti.command).slice(0, 200) : undefined,
      source: input.source,
      stop_hook_active: input.stop_hook_active,
      patch: Array.isArray(input.tool_response?.structuredPatch) ? input.tool_response.structuredPatch.map((h) => [h.newStart, h.newLines]) : undefined,
      keys: Object.keys(input),
    };
  }
  const projectDir = input.cwd || process.env.CLAUDE_PROJECT_DIR || undefined;
  const roots = projectDir ? resolveRoots(projectDir) : resolveRoots();
  if (!hasMapDir(roots.ideRoot)) return;
  const mapRel = mapDirRelOf(roots);
  const map = loadMap(roots);
  // 子智能体有自己的上下文：主线送过的块它没看过，所以按 agent_id 分开记。
  const stateDir = join(STATE_ROOT, safe(input.session_id) + (input.agent_id ? "--" + safe(input.agent_id) : ""));
  mkdirSync(stateDir, { recursive: true });
  const landingMod = await loadLanding(roots);
  const ctx = { input, roots, map, mapRel, stateDir, landingMod };

  switch (input.hook_event_name) {
    case "PostToolUse": return postToolUse(ctx);
    case "PreToolUse": return preToolUse(ctx);
    case "Stop": return stop(ctx);
    case "SessionStart": return sessionStart(ctx);
    case "UserPromptSubmit": return userPrompt(ctx);
  }
}

// 记一行账。写不进去不能拦着钩子本身（送地图才是正事）；报告那头分得清「没有账」和「账是空的」。
function logActivity(ctx, rec) {
  const p = activityPath(ctx.roots);
  if (!p) return;
  try {
    mkdirSync(dirname(p), { recursive: true });
    try {
      if (statSync(p).size > ACTIVITY_MAX_BYTES) renameSync(p, p + ".1");
    } catch {}
    const sid = String(ctx.input.session_id || "").slice(0, 8);
    const ag = ctx.input.agent_id ? String(ctx.input.agent_id).slice(0, 8) : undefined;
    appendFileSync(p, JSON.stringify({ t: new Date().toISOString(), sid, ag, ...rec }) + "\n");
  } catch {}
}

function claim(stateDir, name) {
  try {
    closeSync(openSync(join(stateDir, name), "wx"));
    return true;
  } catch (e) {
    if (e.code === "EEXIST") return false;
    throw e;
  }
}

// 「送过了」的记号，全按条记（11-19 起）。原来按块记 shown-<块>：整块被 Claude Code 截成 2KB 预览，没看到的那几十条也算送过，
// 这个会话里再碰到也不再送。现在只有整条真放进了输出的才记；放不下的、只列了标题的下次碰到还会送。
const entryMark = (area, entry) => "e-" + entryKey(area, entry);
const introMark = (area) => "intro-" + safe(area.id);
const indexMark = (area) => "idx-" + safe(area.id);
const has = (stateDir, name) => existsSync(join(stateDir, name));
// 压缩 / 清空之后要清掉的记号前缀（shown- 是 11-19 之前的按块记号，留着的会话状态里还有）。
const SENT_MARKS = ["e-", "intro-", "idx-", "gate-", "shown-"];

/**
 * 按条送。groups：[{ hits, at }]——一个文件一组（Bash 一条命令可能读到好几个文件），hits 是 triggeredAreas / promptAreas 的结果，
 * at 交给 planEntries 排档。几组里同一块合成一份、同一条取最高的那一档；按档位从高到低往输出里放，放到 SEND_BUDGET 为止；
 * 没送过的才放，放进去的才记「送过了」。范围 / 叫法触发的块再补一行没送全文的那些条目的标题（每块每个会话一次）。
 * extra 是跟着一起送的别的话（落地检查的结论），算在预算里。
 */
function deliver(ctx, groups, extra = []) {
  const { stateDir } = ctx;
  const byArea = new Map();
  for (const { hits, at } of groups) {
    for (const p of planEntries(hits, at)) {
      let part = byArea.get(p.area.id);
      if (!part) byArea.set(p.area.id, (part = { area: p.area, why: p.why, broad: p.broad, intro: false, entries: [], index: [], more: 0, items: [] }));
      part.broad ||= p.broad;
      for (const it of p.items) {
        const same = part.items.find((x) => x.entry === it.entry);
        if (!same) part.items.push({ ...it });
        else if (it.prio < same.prio) same.prio = it.prio;
      }
    }
  }
  const extraText = extra.filter(Boolean).join(SEP);
  const parts = [...byArea.values()];
  const size = () => {
    const shown = parts.filter((p) => p.intro || p.entries.length || p.index.length || p.more);
    const body = shown.length ? renderPlan(shown) : "";
    return body.length + (extraText ? extraText.length + (body ? SEP.length : 0) : 0);
  };
  // 整条送的：1、2 档，先 1 档（锚点对上的）再 2 档，同一档按块、按条目原来的顺序。
  const order = { sync: 0, mines: 1, decisions: 2, verify: 3 };
  const full = parts.flatMap((p, pi) => p.items.filter((it) => it.prio <= 2).map((it, k) => ({ p, it, pi, k })))
    .sort((a, b) => a.it.prio - b.it.prio || a.pi - b.pi || order[a.it.sec] - order[b.it.sec] || a.k - b.k);
  for (const { p, it } of full) {
    const mark = entryMark(p.area, it.entry);
    if (has(stateDir, mark)) continue;
    p.entries.push(it);
    p.entries.sort((a, b) => order[a.sec] - order[b.sec]);
    if (size() > SEND_BUDGET || !claim(stateDir, mark)) p.entries.splice(p.entries.indexOf(it), 1);
  }
  for (const p of parts) {
    // 块的开场白：这块第一次有东西送的时候带上（放得下才带）。
    if ((p.entries.length || p.broad) && !has(stateDir, introMark(p.area)) && p.area.intro) {
      p.intro = true;
      if (size() > SEND_BUDGET || !claim(stateDir, introMark(p.area))) p.intro = false;
    }
    // 没送全文的标题，两种：① 和这次对得上、但这次放不下的（1、2 档）——每次都列，不然这一刻什么都没说；
    // ② 和这次没直接关系的（3、4 档）——只给范围 / 叫法触发的块，每块每个会话列一次。标题放不下的只报个数。
    const unsent = (it) => !p.entries.includes(it) && !has(stateDir, entryMark(p.area, it.entry));
    const overflow = p.items.filter((it) => it.prio <= 2 && unsent(it));
    const others = p.broad && !has(stateDir, indexMark(p.area)) ? p.items.filter((it) => it.prio > 2 && unsent(it)) : [];
    if (others.length && !claim(stateDir, indexMark(p.area))) others.length = 0;
    const rest = [...overflow, ...others].map((it) => it.entry);
    if (!rest.length) continue;
    p.index = rest.slice();
    while (p.index.length && size() > SEND_BUDGET) { p.index.pop(); p.more = rest.length - p.index.length; }
    if (!p.index.length) p.more = rest.length;
    if (size() > SEND_BUDGET) {
      // 连个数都放不下：这次不列，标题那一次也还回去，下次碰到再列。
      p.index = [];
      p.more = 0;
      if (others.length) rmSync(join(stateDir, indexMark(p.area)), { force: true });
    }
  }
  const shown = parts.filter((p) => p.intro || p.entries.length || p.index.length || p.more);
  const text = [shown.length ? renderPlan(shown) : "", extraText].filter(Boolean).join(SEP);
  if (!text) return false;
  if (shown.length) {
    // chars：这次输出多长。--report 拿它分「整段进了上下文」和「超过 1 万字只剩预览」，原来只数发出去的次数。
    logActivity(ctx, {
      e: "send", via: ctx.input.hook_event_name, chars: text.length,
      areas: shown.map((p) => ({ id: p.area.id, why: p.why, n: p.entries.length, idx: p.index.length + p.more })),
    });
  }
  out({ hookSpecificOutput: { hookEventName: ctx.input.hook_event_name, additionalContext: text } });
  return true;
}

// ─── 落地检查 ───────────────────────────────────────────────────────────

const LANDING_MARK = "landing-ran";

/** 一份结论在这个会话里只送一次（按送出去的那段字认）；没什么要说的返回 null。 */
function landingNote(ctx, res, when) {
  const L = ctx.landingMod;
  if (!L || !res || !L.needsAttention(res)) return null;
  const text = L.renderReport(res, { brief: true });
  if (!claim(ctx.stateDir, "landing-" + createHash("sha1").update(text).digest("hex").slice(0, 16))) return null;
  const gapFiles = (r) => (r?.status === "gap" ? r.targets.reduce((n, t) => n + t.gaps.length, 0) : 0);
  // 官网、外层草稿副本两项（11-13 补的）也记数：所有者问「起没起作用」时 --report 按这一行数，不记就只看得到网关和工作树。
  logActivity(ctx, {
    e: "landing",
    when,
    gateway: gapFiles(res.gateway),
    site: gapFiles(res.site),
    drafts: res.drafts?.findings?.length || 0,
    worktrees: res.worktrees?.findings?.length || 0,
    ask: (res.worktrees?.ask?.length || 0) + (res.drafts?.ask?.length || 0),
  });
  return `【落地检查】（${L.ago(Date.now() - res.at)}前查的，node scripts/landing-check.mjs 看全文）\n${text}`;
}

/** 提交 / 发布这类命令跑完：记下时间（收尾时只认这之后刷出来的结论），后台刷新，先把上一次的结论送一次。 */
function landingAfterCommand(ctx, cmd) {
  const L = ctx.landingMod;
  if (!L || !L.isLandingCommand(cmd)) return null;
  writeFileSync(join(ctx.stateDir, LANDING_MARK), String(Date.now()));
  if (process.env.LANDING_REFRESH !== "0") {
    try {
      L.refreshInBackground(ctx.roots);
    } catch {}
  }
  return landingNote(ctx, L.readCache(ctx.roots), "command");
}

/** 收尾：这个会话跑过那类命令、之后刷出了新结论，就再送一次（和命令那一刻的一样就不重复）。 */
function landingAtStop(ctx) {
  const L = ctx.landingMod;
  if (!L) return null;
  let ran = 0;
  try {
    ran = Number(readFileSync(join(ctx.stateDir, LANDING_MARK), "utf8")) || 0;
  } catch {
    return null;
  }
  const res = L.readCache(ctx.roots);
  if (!res || res.at < ran) return null;
  return landingNote(ctx, res, "stop");
}

// ─── PostToolUse ────────────────────────────────────────────────────────

function postToolUse(ctx) {
  const { input, roots, map, mapRel } = ctx;
  const ti = input.tool_input || {};
  if (FILE_TOOLS.has(input.tool_name)) {
    const fp = ti.file_path || ti.notebook_path;
    if (!fp) return;
    const abs = isAbsolute(fp) ? fp : resolve(input.cwd || roots.ideRoot, fp);
    const mp = toMapPath(abs, roots);
    if (!mp || mp.startsWith(mapRel + "/")) return;
    const ranges = rangesFor(input.tool_name, ti, input.tool_response || {}, abs);
    let cached;
    const readText = () => {
      if (cached === undefined) {
        try { cached = readFileSync(abs, "utf8"); } catch { cached = null; }
      }
      return cached;
    };
    if (input.tool_name !== "Read") recordEdit(ctx, mp, touchedAnchors(map, mp, ranges, readText));
    return deliver(ctx, [{ hits: triggeredAreas(map, mp, ranges, readText), at: { mapPath: mp, ranges, readText } }]);
  }
  if (input.tool_name === "lsp" && ti.path) {
    const abs = isAbsolute(ti.path) ? ti.path : resolve(input.cwd || roots.ideRoot, ti.path);
    const mp = toMapPath(abs, roots);
    if (!mp || mp.startsWith(mapRel + "/")) return;
    const line = Number(ti.line) > 0 ? Number(ti.line) : null;
    const ranges = line ? [[line, line]] : null;
    let cached;
    const readText = () => {
      if (cached === undefined) {
        try { cached = readFileSync(abs, "utf8"); } catch { cached = null; }
      }
      return cached;
    };
    return deliver(ctx, [{ hits: triggeredAreas(map, mp, ranges, readText), at: { mapPath: mp, ranges, readText } }]);
  }
  if (input.tool_name === "Bash" || input.tool_name === "git") {
    const cmd = input.tool_name === "git" ? (ti.op ? `git ${ti.op}` : "") : String(ti.command || "");
    if (!cmd) return;
    const { read, written } = filesInCommand(cmd, input.cwd || roots.ideRoot);
    // 在用 code-map.mjs 自己查地图（`node scripts/code-map.mjs src/main.js` 或 `~/.openlumind/bin/code-map.mjs`）：
    // 它已经把那几块打出来了，不用再从「读到了这个文件」那头送一遍。只认 node 真在跑它：`wc -l scripts/code-map.mjs` 是在读这个脚本，照常送。
    const queryingMap = /\bnode\s+(?:\S*[\\/])?code-map\.mjs\b/.test(cmd);
    // Bash 读到的文件不知道是哪几行：按文件级排档（点名这个文件的、〔必改〕成员是它的整条送），几个文件合在一份预算里。
    const reads = queryingMap ? [] : read.map((abs) => toMapPath(abs, roots)).filter((mp) => mp && !mp.startsWith(mapRel + "/"));
    // Bash 改的文件只记文件级：不知道改的是哪几行，锚点级的同步条目宁可不算碰过（少提醒），
    // 也不要猜成碰过（那会把没改的那份副本也当成改过，收尾检查就漏了）。
    for (const abs of written) {
      const mp = toMapPath(abs, roots);
      if (mp) recordEdit(ctx, mp, []);
    }
    return deliver(ctx, reads.map((mp) => ({ hits: triggeredAreas(map, mp, null, null), at: { mapPath: mp } })), [landingAfterCommand(ctx, cmd)]);
  }
}

/**
 * 这次碰的是文件的哪几行（1 起、含两端）；不知道就返回 null。
 * Edit / Write 的回执里有 structuredPatch（改后的行号，含上下各 3 行上下文）——
 * 删掉一段的改动在改后的文件里找不到 new_string，只有补丁行号还在。
 */
function rangesFor(tool, ti, tr, abs) {
  if (tool === "Read") {
    const start = Number(ti.offset) > 0 ? Number(ti.offset) : 1;
    const len = Number(ti.limit) > 0 ? Number(ti.limit) : 2000;
    return [[start, start + len - 1]];
  }
  const patch = Array.isArray(tr.structuredPatch) ? tr.structuredPatch : null;
  if (patch && patch.length) return patch.map((h) => [h.newStart, h.newStart + Math.max(h.newLines, 1) - 1]);
  if (tool === "Write") return [[1, Number.MAX_SAFE_INTEGER]];
  const news = tool === "MultiEdit" ? (ti.edits || []).map((e) => e.new_string) : [ti.new_string];
  let text;
  try { text = readFileSync(abs, "utf8"); } catch { return null; }
  const ranges = [];
  for (const s of news) {
    if (!s) continue;
    const at = text.indexOf(s);
    if (at < 0) continue;
    const start = text.slice(0, at).split("\n").length;
    ranges.push([start, start + s.split("\n").length - 1]);
  }
  return ranges.length ? ranges : null;
}

function recordEdit(ctx, mapPath, anchors) {
  appendFileSync(join(ctx.stateDir, "edits.jsonl"), JSON.stringify({ f: mapPath, a: anchors }) + "\n");
  // 账里也记一笔：报告靠它认「收尾提醒之后，没动的那份后来补改了没有」。
  logActivity(ctx, { e: "edit", f: mapPath, a: anchors });
}

// ─── PreToolUse（Bash 与写文件前） ──────────────────────────────────────

function preRangesFor(tool, ti, readText) {
  if (tool === "Write") return [[1, Number.MAX_SAFE_INTEGER]];
  if (tool !== "Edit" && tool !== "MultiEdit") return null;
  const olds = tool === "MultiEdit" ? (ti.edits || []).map((e) => e.old_string) : [ti.old_string];
  const text = readText();
  if (text == null) return null;
  const ranges = [];
  for (const s of olds) {
    if (!s) continue;
    const at = text.indexOf(s);
    if (at < 0) continue;
    const start = text.slice(0, at).split("\n").length;
    ranges.push([start, start + s.split("\n").length - 1]);
  }
  return ranges.length ? ranges : null;
}

function preToolUse(ctx) {
  const { input, roots, map, mapRel, stateDir } = ctx;
  if (FILE_TOOLS.has(input.tool_name) && input.tool_name !== "Read") {
    const ti = input.tool_input || {};
    const fp = ti.file_path || ti.notebook_path;
    if (!fp) return;
    const abs = isAbsolute(fp) ? fp : resolve(input.cwd || roots.ideRoot, fp);
    const mp = toMapPath(abs, roots);
    if (!mp || mp.startsWith(mapRel + "/")) return;
    let cached;
    const readText = () => {
      if (cached === undefined) {
        try { cached = readFileSync(abs, "utf8"); } catch { cached = null; }
      }
      return cached;
    };
    const ranges = preRangesFor(input.tool_name, ti, readText);
    return deliver(ctx, [{ hits: triggeredAreas(map, mp, ranges, readText), at: { mapPath: mp, ranges, readText } }]);
  }
  if (input.tool_name !== "Bash" && input.tool_name !== "git") return;
  const cmd = input.tool_name === "git" ? (input.tool_input?.op ? `git ${input.tool_input.op}` : "") : String(input.tool_input?.command || "");
  if (!cmd) return;
  // 这条命令之前拦过一次的块不再拦；这块每一条都已经整条送过的也不拦：拦的目的是让雷在命令跑之前就在上下文里，已经在了就别再打断。
  // 原来认的是按块记的「送过了」：读文件时那块被拼进一段超过 1 万字的输出、只剩 2KB 预览，也算送过，提交前就不拦了。
  const everyEntrySent = (a) => areaEntries(a).every(({ entry }) => has(stateDir, entryMark(a, entry)));
  const fresh = commandAreas(map, cmd).filter((a) => !everyEntrySent(a) && claim(stateDir, "gate-" + safe(a.id)));
  if (!fresh.length) return;
  // 拦截理由是整块原文：它不走 1 万字那道门（2.1.326 里过 WMe 的只有补充上下文、systemMessage、纯文本 stdout，拦截理由由 nZ 原样
  // 交出去），整块放得下。
  // 送出去了就把这几块的条目都记成送过，之后碰到文件不再重复送。
  for (const a of fresh) for (const { entry } of areaEntries(a)) claim(stateDir, entryMark(a, entry));
  // 只记命中的那几个命令词，不记整条命令（命令里可能带着别的东西）。
  logActivity(ctx, { e: "gate", areas: fresh.map((a) => a.id), cmds: [...new Set(fresh.flatMap((a) => a.commands.filter((c) => cmd.includes(c))))] });
  out({
    hookSpecificOutput: {
      hookEventName: "PreToolUse",
      permissionDecision: "deny",
      permissionDecisionReason:
        "代码地图：这个会话第一次跑这类命令，先过一遍下面这块。看完确认没问题，原样再跑一次就会放行（每个会话只拦这一次）。" +
        SEP +
        fresh.map((a) => renderArea(a, "命令")).join(SEP),
    },
  });
}

// ─── Stop ───────────────────────────────────────────────────────────────

function readEdits(stateDir) {
  const files = new Set();
  const anchors = new Set();
  const p = join(stateDir, "edits.jsonl");
  if (!existsSync(p)) return { files, anchors };
  for (const line of readFileSync(p, "utf8").split("\n")) {
    if (!line.trim()) continue;
    try {
      const e = JSON.parse(line);
      files.add(e.f);
      for (const a of e.a || []) anchors.add(a);
    } catch {}
  }
  return { files, anchors };
}

function stop(ctx) {
  const { input, map, stateDir } = ctx;
  // 上一次 Stop 已经把会话推回去干活了，这一轮再拦就是死循环。
  if (input.stop_hook_active) return;
  const landing = landingAtStop(ctx);
  const edits = readEdits(stateDir);
  // 同一组、同一批「改了哪些」只提醒一次；之后又多改了一份（集合变了）才再提醒。
  const gaps = edits.files.size
    ? syncGaps(map, edits).filter((g) => {
        const sig = g.entry.text + "|" + g.touched.map((r) => `${r.path}::${r.symbol || ""}`).sort().join(",");
        return claim(stateDir, "reminded-" + createHash("sha1").update(sig).digest("hex").slice(0, 16));
      })
    : [];
  for (const g of gaps) {
    logActivity(ctx, { e: "gap", area: g.area.id, entry: entryTitle(g.entry), touched: g.touched.map(memberLabel), missing: g.missing.map(memberLabel) });
  }
  const parts = [gaps.length ? renderGaps(gaps, { budget: SEND_BUDGET - (landing ? landing.length + SEP.length : 0) }) : null, landing].filter(Boolean);
  if (!parts.length) return;
  const text = parts.join(SEP);
  out({
    ...(gaps.length ? { decision: "block", reason: text } : {}),
    hookSpecificOutput: { hookEventName: "Stop", additionalContext: text },
  });
}

// ─── SessionStart ───────────────────────────────────────────────────────

function sessionStart(ctx) {
  const { input, stateDir } = ctx;
  const src = input.source;
  if (src === "compact" || src === "clear") {
    for (const f of readdirSync(stateDir)) {
      if (SENT_MARKS.some((p) => f.startsWith(p)) || (src === "clear" && (f.startsWith("reminded-") || f === "edits.jsonl"))) {
        rmSync(join(stateDir, f), { force: true });
      }
    }
  }
  // 顺手清掉三天没动过的会话状态。
  try {
    const now = Date.now();
    for (const d of readdirSync(STATE_ROOT)) {
      const p = join(STATE_ROOT, d);
      if (p !== stateDir && now - statSync(p).mtimeMs > STALE_MS) rmSync(p, { recursive: true, force: true });
    }
  } catch {}
}

// ─── UserPromptSubmit ───────────────────────────────────────────────────

// 叫法触发没有文件、没有行号：每块整条送「拍板」（叫法最常就是为了让拍板回到眼前），其余列标题。11-19 那个会话的头一句话
// 是别的会话写的任务说明，一下命中 5 块、整块拼起来 76KB，模型只看到第一块的前 2KB。
function userPrompt(ctx) {
  deliver(ctx, [{ hits: promptAreas(ctx.map, ctx.input.prompt).map((area) => ({ area, why: "提到了叫法" })), at: {} }]);
}

try {
  await main();
  writeLog();
} catch (e) {
  // 出错要说出来：钩子悄悄失效，就又回到「地图写了、没人送」。非 0、非 2 的退出码在 Claude Code
  // 里是不拦截的错误提示，不会卡住会话。
  process.stderr.write(`代码地图钩子出错：${e?.stack || e}\n`);
  process.exit(1);
}

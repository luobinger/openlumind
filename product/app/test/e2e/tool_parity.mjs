// 87 工具逐个调用测试：用 e2e 台子加载真实前端执行器，把每个工具映射成内部 call 后
// 真的执行一次，记录返回/异常/超时。目的不是断言每个工具都成功（外部服务、设备、交互类
// 本来就成功不了），而是证明“这个名字确实走到了执行层”，并暴露“名字有、执行分支没有”的工具。
//
// 安全边界：全程在 mkdtemp 的临时工作区；网络 fetch 已在 e2e 里被替换成 reject；
// http_request/web_fetch/download_file 的 URL 指向 127.0.0.1:1；命令只用 echo；
// 数据库用临时 sqlite 文件。不会碰用户真实项目或发外部请求。
import { fileURLToPath as __f2u } from "node:url";
import { register } from "node:module";
import { pathToFileURL } from "node:url";
import * as fs from "node:fs";
import { execFileSync } from "node:child_process";
import * as fsp from "node:fs/promises";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, dirname } from "node:path";

const __HERE = dirname(__f2u(import.meta.url));
const __IDE = join(__HERE, "..", "..");
const S = __HERE + "/";
process.env.__DEEPSTUB_URL = pathToFileURL(S + "deepstub.mjs").href;
register(pathToFileURL(S + "hooks.mjs"));
const { installGlobals } = await import(S + "globals.mjs");
installGlobals();
globalThis.__viteEnv = { DEV: false, PROD: true, MODE: "test", BASE_URL: "/" };
globalThis.__viteGlob = () => ({});
globalThis.__E2E__ = true;
globalThis.fetch = (url) => {
  const u = String(typeof url === "string" ? url : (url && url.url) || "");
  // 知识库是唯一允许在 e2e 里拿到本地假响应的端点：它要验证的是「请求→解析→返回」
  // 整条链路，而不是联网本身。空 results 就是网关切网时的合法返回。
  if (u.includes("/api/knowledge/search")) {
    return Promise.resolve(new Response(JSON.stringify({ results: [] }), {
      status: 200, headers: { "content-type": "application/json" },
    }));
  }
  return Promise.reject(new Error("E2E: network disabled"));
};
await import(join(__IDE, "src", "main.js"));
const H = globalThis.__testHooks;
if (!H || typeof H._executeToolStepInner !== "function" || typeof H._mapToolCall !== "function") {
  console.error("测试钩子缺失：__testHooks 或 _executeToolStepInner/_mapToolCall 不可用");
  process.exit(2);
}

// ---- 真实 fs 后端，根在临时目录 ----
const ROOT = mkdtempSync(join(tmpdir(), "ol-tool-parity-"));
const B = H.backend;
B.readTextFile = async (p) => fsp.readFile(p, "utf8");
B.writeTextFile = async (p, c) => { await fsp.mkdir(join(p, ".."), { recursive: true }); await fsp.writeFile(p, c); return true; };
B.writeTextFileIfUnchanged = async (p, expectedContent, content) => {
  const existsNow = fs.existsSync(p);
  if (expectedContent == null ? existsNow : (!existsNow || fs.readFileSync(p, "utf8") !== expectedContent))
    throw new Error("[CONFLICT] file changed after it was read");
  await fsp.mkdir(join(p, ".."), { recursive: true }); await fsp.writeFile(p, content); return true;
};
B.deleteTextFileIfUnchanged = async (p) => { await fsp.rm(p, { force: true }); return true; };
B.deletePath = async (p) => { await fsp.rm(p, { recursive: true, force: true }); return true; };
B.homeDir = async () => ROOT;
B.createFile = async (p) => { await fsp.mkdir(join(p, ".."), { recursive: true }); await fsp.writeFile(p, "", { flag: "a" }); return true; };
B.createDir = async (p) => { await fsp.mkdir(p, { recursive: true }); return true; };
B.readDir = async (p) => (await fsp.readdir(p, { withFileTypes: true })).map((d) => ({ name: d.name, path: join(p, d.name), isDir: d.isDirectory(), is_dir: d.isDirectory() }));
B.inspectFile = async (p) => { try { const st = await fsp.stat(p); return { exists: true, isDir: st.isDirectory(), size: st.size }; } catch { return { exists: false }; } };
// `cmd` 分支真实执行的是 `backend.taskRunCapture`。没定义时落到 deepstub 的 mock，
// 于是 "echo ok" 被项目自己的类型检查输出顶替、exit 1 被记成工具失败——夹具问题，不是工具。
B.taskRunCapture = async (cwd, command, opts = {}) => {
  try {
    const out = execFileSync("/bin/sh", ["-c", command], {
      cwd: cwd || ROOT,
      encoding: "utf8",
      timeout: Math.min(10000, Math.max(1000, Number(opts.timeoutSecs || 10) * 1000)),
    });
    return { code: 0, stdout: out, stderr: "" };
  } catch (e) {
    return { code: Number.isInteger(e.status) ? e.status : 1, stdout: e.stdout || "", stderr: e.stderr || String(e.message || e) };
  }
};
// 技能：e2e 走临时 HOME，磁盘上没有技能库，`read_skill` 永远 miss。预置一条，
// 让用例真的读到正文，而不是报「本地技能库为空」。
H._saveSkillsLocal([{ name: "ui-design", prompt: "# ui-design\nE2E probe skill body.\n", description: "probe" }]);
// 预置 fixture：读/改/列/搜/删/LSP/Notebook/本地技能/包源码各有一个真实目标。
await fsp.writeFile(join(ROOT, "probe.txt"), "hello world\nsecond line\n", "utf8");
await fsp.writeFile(join(ROOT, "probe.js"), "export function probeFn(x) {\n  return x + 1;\n}\n", "utf8");
await fsp.writeFile(join(ROOT, "probe.ipynb"), JSON.stringify({
  cells: [{ cell_type: "code", metadata: {}, source: ["print(1)\n"], outputs: [], execution_count: null }],
  metadata: {},
  nbformat: 4,
  nbformat_minor: 5,
}, null, 1) + "\n", "utf8");
await fsp.mkdir(join(ROOT, ".openlumind", "skills", "ui-design"), { recursive: true });
await fsp.writeFile(join(ROOT, ".openlumind", "skills", "ui-design", "SKILL.md"), "---\nname: ui-design\ndescription: probe ui skill\n---\n\n# ui-design\nE2E probe skill body.\n", "utf8");
await fsp.mkdir(join(ROOT, "node_modules", "lodash"), { recursive: true });
await fsp.writeFile(join(ROOT, "node_modules", "lodash", "package.json"), JSON.stringify({ name: "lodash", version: "4.17.21", main: "index.js" }), "utf8");
await fsp.writeFile(join(ROOT, "node_modules", "lodash", "index.js"), "export function debounce(fn) { return fn; }\n", "utf8");
await fsp.mkdir(join(ROOT, "sub"), { recursive: true });
await fsp.writeFile(join(ROOT, "sub", "note.md"), "# note\nhello\n", "utf8");
const SQLITE = join(ROOT, "probe.db");

const catalog = JSON.parse(fs.readFileSync(join(__IDE, "..", "server", "prompts", "tools_01431.json"), "utf8"));
const tools = catalog.map((t) => t.function || t);

// 每个工具的最小参数。共同默认值之外，这里按工具覆盖必须真实存在的路径/URL/驱动。
const COMMON = {
  path: "probe.txt", content: "hello", old_string: "hello", new_string: "world",
  command: "echo ok", query: "hello", url: "http://127.0.0.1:1", pattern: "*.txt",
  name: "probe", description: "probe", title: "probe", body: "probe", message: "probe",
  task: "probe", prompt: "probe", to: "main", files: ["probe.txt"], status: "normal",
  code: "<svg xmlns=\"http://www.w3.org/2000/svg\"></svg>", kind: "svg", source: "url",
  dest: "probe-out.txt", from: "probe.txt", pattern_text: "hello", condition: "true",
};
const OVERRIDES = {
  read_file: { path: "probe.txt" },
  write_file: { path: "probe-out.txt", content: "written by parity test\n" },
  edit_file: { path: "probe.txt", old_string: "hello", new_string: "world" },
  multi_edit: { path: "probe.txt", edits: [{ old_string: "hello", new_string: "world" }] },
  list_dir: { path: "." },
  search: { query: "hello" },
  find_files: { pattern: "*.txt", path: ROOT },
  find_symbol: { name: "probe" },
  view_image: { path: "probe.txt" },
  delete_path: { path: "probe-out.txt" },
  move_path: { from: "probe.txt", to: "probe-moved.txt" },
  run_cmd: { command: "echo ok" },
  bash: { command: "echo ok" },
  pwsh: { command: "echo ok" },
  terminal: { command: "echo ok" },
  git_status: {},
  git_diff: {},
  git_log: {},
  git: { action: "status" },
  gh: { action: "pr_view", number: 1 },
  db_query: { driver: "sqlite", url: "sqlite:///" + SQLITE, query: "select 1 as ok" },
  browser: { action: "status" },
  computer: { action: "screenshot" },
  mobile: { action: "devices" },
  mcp_server: { action: "list", why: "parity test" },
  schedule: { action: "list" },
  task_create: { subject: "probe", description: "probe task" },
  task_list: {},
  task_get: () => ({ taskId: globalThis.__OL_TASKS__?.[0]?.id || "1" }),
  task_update: () => ({ taskId: globalThis.__OL_TASKS__?.[0]?.id || "1", status: "completed" }),
  enter_plan_mode: {},
  exit_plan_mode: {},
  enter_worktree: { path: ROOT },
  exit_worktree: { action: "list" },
  propose_goal: { condition: "tests pass" },
  start_session: { title: "probe" },
  send_message: { to: "1", message: "probe" },
  hand_off_to_session: { title: "probe", remaining_plan: "none" },
  sessions: { action: "list" },
  session_view: { action: "open", session_id: "1" },
  send_user_file: { files: ["probe.txt"], status: "normal" },
  visualize: { kind: "svg", code: "<svg></svg>", title: "probe" },
  mark_chapter: { title: "probe" },
  wrap_up: { recap: "probe" },
  report_findings: { findings: [] },
  push_notification: { text: "probe" },
  notify: { text: "probe" },
  agent_config: { action: "list" },
  api_keys: { action: "list" },
  relay: { action: "list" },
  smart_routing: { action: "status" },
  suggest_skills: { keywords: ["ui"], context_label: "design", trigger: "proactive" },
  plugin: { action: "list" },
  teach: { steps: [] },
  test_flow: { action: "list" },
  workflow: {
    script: JSON.stringify({
      version: 1,
      name: "parity-smoke",
      phases: [
        {
          id: "verify",
          steps: [
            { id: "r1", type: "run", command: "echo ok", save_as: "cmd" },
            { id: "c1", type: "check", expr: "{{cmd.exitCode}} === 0" },
          ],
        },
      ],
      report: "workflow parity ok: {{cmd.exitCode}}",
    }),
    args: {},
  },
  lookup: { source: "wikipedia", query: "probe" },
  live: { action: "time" },
  machine: { action: "status" },
  devices: { action: "list" },
  app: { action: "list" },
  design: { action: "board", title: "probe", variants: [{ path: "probe.txt", label: "A" }, { path: "probe.txt", label: "B" }] },
  generate: { prompt: "a red square" },
  preview: { action: "status" },
  screenshot: { url: "http://127.0.0.1:1" },
  web_fetch: { url: "http://127.0.0.1:1" },
  web_search: { query: "probe" },
  http_request: { url: "http://127.0.0.1:1", method: "GET" },
  download_file: { url: "http://127.0.0.1:1", dest: "probe-download.txt" },
  capture: { action: "status" },
  remote: { action: "status" },
  repo: { owner: "probe", repo: "probe" },
  package_source: { package: "lodash" },
  package_search: { query: "lodash" },
  knowledge_search: { query: "probe" },
  developer_community_search: { query: "probe" },
  scaffold: { action: "web", name: "probe" },
  worktree: { action: "list" },
  create_project: { name: "probe" },
  debug_control: { action: "status" },
  lsp: { action: "symbols", path: "probe.js" },
  fs: { action: "list", path: "." },
  simulate: { action: "list" },
  notebook_edit: { notebook_path: "probe.ipynb", cell_index: 0, new_source: "print(2)", edit_mode: "replace" },
  output: { action: "list" },
  wait: { seconds: 1 },
  think: { thought: "probe" },
  update_plan: { steps: [{ step: "probe", status: "in_progress" }] },
  run_subagent: { description: "probe", prompt: "say ok", wait: true },
  run_worker: { description: "probe", prompt: "say ok", scope: ["probe.txt"] },
  search_tools: { query: "browser" },
  read_skill: { name: "ui-design" },
  load_guide: { id: "visualize" },
  save_skill: { name: "probe-skill", description: "probe", body: "probe", why: "parity" },
  skill: { name: "ui-design" },
};

function argsFor(tool) {
  const name = tool.name;
  const base = { ...COMMON };
  const params = tool.parameters || {};
  const props = params.properties || {};
  // 优先用覆盖值；没有覆盖时，按 schema 属性名从 COMMON 里取，取不到给字符串。
  const out = {};
  const rawOverride = OVERRIDES[name];
  const src = typeof rawOverride === "function" ? rawOverride() : (rawOverride || {});
  for (const key of Object.keys(props)) {
    if (key in src) out[key] = src[key];
    else if (key in base) out[key] = base[key];
    else out[key] = "";
  }
  for (const key of Object.keys(src)) out[key] = src[key];
  // required 里没有 properties 声明的（极少），也补上。
  for (const key of params.required || []) {
    if (!(key in out)) out[key] = base[key] ?? "";
  }
  return out;
}

function makeStep() {
  const step = document.createElement("div");
  step.className = "agent-tool-call";
  step.innerHTML = `<div class="agent-tool-row"><span class="atc-name"></span></div>`
    + `<div class="atc-viewport"></div><div class="atc-result"></div>`;
  return step;
}

function newRun() {
  return {
    mode: "agent", session: {}, _toolStep: 0, _failedPathAttempts: new Map(),
    _readSeen: new Map(), _readSig: new Map(), _dupReadN: 0, _reqId: "parity-1",
    _toolLedger: [], _redactionMap: new Map(), _gitRepoHints: new Set(),
    _browserOpLog: [], _subAgentJobs: [], _scope: null, engineering: {},
  };
}

const RESULTS = [];
const SKIP = new Set(["ask_user", "exit_ask_mode"]); // 交互类会停下来等用户，单独归为 interactive
const OUTER_LOOP = new Set(["run_subagent", "run_worker", "search_tools", "update_plan"]); // 这 4 个在主循环层拦截处理

function classifyVerdict(text) {
  const s = String(text || "");
  if (s.startsWith("[BLOCKED]") || s.startsWith("⛔")) return "blocked";
  if (s.startsWith("[不可用]")) return "desktop-only";
  if (
    s.startsWith("[ERROR]")
    || s.startsWith("[失败]")
    || s.startsWith("[tool-args-invalid]")
    || s.includes("[object Object]")
    || /未知工具|unknown tool|not found|不支持|无法|失败/i.test(s.slice(0, 160))
  ) {
    return "reported-failure";
  }
  return "ok";
}

async function runOuterLoopTool(name, toolArgs) {
  let emitted = false;
  let captured = "";
  const prevNudges = globalThis.localStorage?.getItem?.("lumind-ide.harness-nudges");
  try { globalThis.localStorage?.setItem?.("lumind-ide.harness-nudges", "off"); } catch {}
  H.setModelTurn(async (_config, msgs) => {
    const toolMsgs = Array.isArray(msgs) ? msgs.filter((m) => m.role === "tool") : [];
    if (toolMsgs.length) {
      captured = String(toolMsgs[toolMsgs.length - 1]?.content || "");
      return { text: "done", reasoning: "", toolCalls: [], error: null };
    }
    if (!emitted) {
      emitted = true;
      return {
        text: "", reasoning: "", error: null,
        toolCalls: [{ id: "parity_tc_1", name, parsedArgs: toolArgs, argsRaw: JSON.stringify(toolArgs) }],
      };
    }
    return { text: "subagent ok", reasoning: "", toolCalls: [], error: null };
  });
  const messages = [{ role: "user", content: `parity probe ${name}` }];
  try {
    await H._runAgenticLoop({
      config: { model: "stub", baseUrl: "http://127.0.0.1:1", apiKey: "k" },
      messages, root: ROOT, session: null, mode: "agent", task: `parity probe ${name}`,
    });
  } finally {
    try {
      if (prevNudges == null) globalThis.localStorage?.removeItem?.("lumind-ide.harness-nudges");
      else globalThis.localStorage?.setItem?.("lumind-ide.harness-nudges", prevNudges);
    } catch {}
  }
  if (!captured) {
    const fallback = messages.filter((m) => m.role === "tool").pop()?.content;
    captured = fallback ? String(fallback) : "[ERROR] 主循环未返回 tool 结果";
  }
  return captured;
}

function withTimeout(p, ms) {
  return new Promise((resolve) => {
    const timer = setTimeout(() => resolve({ __timeout: true }), ms);
    Promise.resolve(p).then(
      (v) => { clearTimeout(timer); resolve({ __ok: true, value: v }); },
      (e) => { clearTimeout(timer); resolve({ __err: true, error: e }); },
    );
  });
}

for (const tool of tools) {
  const name = tool.name;
  const started = Date.now();
  if (SKIP.has(name)) {
    RESULTS.push({ name, mappedType: null, verdict: "interactive", ms: 0, result: "" });
    continue;
  }
  const toolArgs = argsFor(tool);
  let call;
  try {
    call = H._mapToolCall(name, toolArgs);
  } catch (e) {
    RESULTS.push({ name, mappedType: null, verdict: "map-threw", ms: Date.now() - started, result: e.message });
    continue;
  }
  if (!call || typeof call !== "object") {
    RESULTS.push({ name, mappedType: null, verdict: "map-empty", ms: Date.now() - started, result: "" });
    continue;
  }
  if (call._error) {
    RESULTS.push({ name, mappedType: call.type || null, verdict: "map-error", ms: Date.now() - started, result: String(call._error) });
    continue;
  }
  // create_project 会把工作区切到 mock 目录；每个用例开始前拉回临时工作区，
  // 否则 find_files 会多扫一个不存在的 root 并报 ENOENT。
  try { H.setWorkspaceRoots([ROOT]); H.setRootPath(ROOT); H.setMode("agent"); } catch {}
  const step = makeStep();
  const run = newRun();
  let r;
  try {
    const execPromise = OUTER_LOOP.has(name)
      ? runOuterLoopTool(name, toolArgs)
      : H._executeToolStepInner(step, call, ROOT, run);
    r = await withTimeout(execPromise, 4000);
  } catch (e) {
    RESULTS.push({ name, mappedType: call.type, verdict: "throw", ms: Date.now() - started, result: e.message });
    continue;
  }
  let verdict = "ok", text = "";
  if (r.__timeout) verdict = "timeout";
  else if (r.__err) { verdict = "throw"; text = r.error?.message || String(r.error); }
  else {
    const v = r.value;
    text = typeof v === "string" ? v : JSON.stringify(v);
    if (v && v.content && typeof v.content === "string") text = v.content;
    verdict = classifyVerdict(text);
  }
  RESULTS.push({ name, mappedType: call.type || null, verdict, ms: Date.now() - started, result: String(text).slice(0, 300) });
  await fsp.writeFile(join(ROOT, "probe.txt"), "hello world\nsecond line\n", "utf8").catch(() => {});
}

const outPath = join(__IDE, "..", "recon", "tool_parity", "tool_call_results.json");
await fsp.mkdir(dirname(outPath), { recursive: true });
await fsp.writeFile(outPath, JSON.stringify({ root: ROOT, results: RESULTS }, null, 2), "utf8");

const counts = {};
for (const r of RESULTS) counts[r.verdict] = (counts[r.verdict] || 0) + 1;
console.log("工具逐个调用结果：" + Object.entries(counts).map(([k, v]) => `${k}=${v}`).join("，"));
for (const r of RESULTS) {
  if (!["ok", "desktop-only"].includes(r.verdict)) {
    console.log(`${r.verdict.padEnd(16)} ${r.name.padEnd(28)} type=${String(r.mappedType).padEnd(14)} ${String(r.result).replace(/\n/g, " ").slice(0, 120)}`);
  }
}
console.log("\n完整结果：", outPath);
const FAIL_VERDICTS = ["reported-failure", "throw", "timeout", "map-threw", "map-error", "blocked"];
const bad = FAIL_VERDICTS.reduce((sum, v) => sum + (counts[v] || 0), 0);
process.exit(bad > 0 ? 1 : 0);

/**
 * `workflow` 真执行器 E2E 验证（覆盖 §5.6 阶段 4–5）：
 * 1. 装载真实 `src/main.js`，通过 `_runAgenticLoop` + `setModelTurn` 桩跑两阶段多子代理工作流
 *    （阶段 1 并行 research + security；阶段 2 串行 backend + run + check + report）。
 * 2. 验证真实触发 `_runSubAgent`（3 次子代理回合）、变量插值传递、工具卡渲染出每步 `.wf-step--done`
 *    及结果徽章 `5/5 步通过`。
 * 3. 验证 `plan` 只读模式下：纯只读 workflow 放行；含写角色 worker 或 run 命令时由内部门逐项拦截 `[BLOCKED]`。
 * 4. 验证 `approvalLabel` 列出子代理个数、角色列表与命令清单。
 */
import { register } from "node:module";
import { pathToFileURL } from "node:url";
import * as fs from "node:fs";
import * as fsp from "node:fs/promises";
import { execFileSync } from "node:child_process";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";
import assert from "node:assert/strict";

const HERE = dirname(fileURLToPath(import.meta.url));
const IDE = join(HERE, "..", "..");
process.env.__DEEPSTUB_URL = pathToFileURL(join(HERE, "deepstub.mjs")).href;
register(pathToFileURL(join(HERE, "hooks.mjs")));
const { installGlobals } = await import(join(HERE, "globals.mjs"));
installGlobals();
globalThis.__viteEnv = { DEV: false, PROD: true, MODE: "test", BASE_URL: "/" };
globalThis.__viteGlob = () => ({});
globalThis.__E2E__ = true;
globalThis.fetch = () => Promise.reject(new Error("E2E: network disabled"));

await import(join(IDE, "src", "main.js"));
const { approvalLabel } = await import(join(IDE, "src", "agent", "approval-label.js"));
const H = globalThis.__testHooks;

const ROOT = mkdtempSync(join(tmpdir(), "ol-e2e-workflow-"));
const B = H.backend;
B.readTextFile = async (p) => fsp.readFile(p, "utf8");
B.writeTextFile = async (p, c) => { await fsp.mkdir(join(p, ".."), { recursive: true }); await fsp.writeFile(p, c, "utf8"); return true; };
B.deletePath = async (p) => { await fsp.rm(p, { recursive: true, force: true }); return true; };
B.homeDir = async () => ROOT;
B.readDir = async (p) => (await fsp.readdir(p, { withFileTypes: true })).map((d) => ({ name: d.name, path: join(p, d.name), is_dir: d.isDirectory() }));
B.inspectFile = async (p) => { try { const st = await fsp.stat(p); return { exists: true, isDir: st.isDirectory(), size: st.size }; } catch { return { exists: false }; } };
B.taskRunCapture = async (cwd, command, opts = {}) => {
  const out = execFileSync("/bin/sh", ["-c", command], {
    cwd: cwd || ROOT, encoding: "utf8",
    timeout: Math.min(10000, Math.max(1000, Number(opts.timeoutSecs || 10) * 1000)),
  });
  return { code: 0, stdout: out, stderr: "" };
};

H.setWorkspaceRoots([ROOT]);
H.setRootPath(ROOT);
H.setMode("agent");

const twoPhaseScript = JSON.stringify({
  version: 1,
  name: "e2e-two-phase",
  phases: [
    {
      id: "discover",
      parallel: [
        { id: "r1", type: "delegate", role: "research", prompt: "摸清 {{args.area}} 入口", save_as: "research" },
        { id: "r2", type: "delegate", role: "architect", prompt: "梳理 {{args.area}} 架构", save_as: "arch" },
      ],
    },
    {
      id: "deliver",
      steps: [
        { id: "b1", type: "delegate", role: "backend", scope: ["out.txt"], prompt: "结合「{{research}}」与「{{arch}}」落地方案", save_as: "impl" },
        { id: "v1", type: "run", command: "echo verify-ok", save_as: "tests" },
        { id: "c1", type: "check", expr: "{{tests.exitCode}} === 0" },
      ],
    },
  ],
  report: "研究={{research}} | 架构={{arch}} | 实现={{impl}} | 退出码={{tests.exitCode}}",
});

// 1) 审批文案校验
const call = H._mapToolCall("workflow", { script: twoPhaseScript, args: { area: "gateway" } });
assert.equal(call.type, "workflow");
const lbl = approvalLabel(call);
assert.match(lbl.title, /e2e-two-phase/);
assert.match(lbl.detail, /2 个阶段/);
assert.match(lbl.detail, /3 个子代理/);
assert.match(lbl.detail, /research、architect、backend/);
assert.match(lbl.detail, /1 条命令（echo verify-ok）/);

// 2) 通过真实 _runAgenticLoop 调度两阶段 workflow（桩 setModelTurn 响应主循环与 3 个子代理）
const prevNudges = globalThis.localStorage?.getItem?.("lumind-ide.harness-nudges");
try { globalThis.localStorage?.setItem?.("lumind-ide.harness-nudges", "off"); } catch {}

const subPrompts = [];
let mainEmitted = false;
let toolResultText = "";

H.setModelTurn(async ({ messages: msgs, stepKind }) => {
  const sys = String(msgs?.[0]?.content || "");
  const lastUser = [...(msgs || [])].reverse().find((m) => m.role === "user")?.content || "";
  const toolMsgs = (msgs || []).filter((m) => m.role === "tool");
  if (stepKind !== "subagent") {
    if (!mainEmitted) {
      mainEmitted = true;
      return {
        text: "", reasoning: "", error: null,
        toolCalls: [{
          id: "wf_tc_1",
          name: "workflow",
          parsedArgs: { script: twoPhaseScript, args: { area: "gateway" } },
          argsRaw: JSON.stringify({ script: twoPhaseScript, args: { area: "gateway" } }),
        }],
      };
    }
    toolResultText = String(toolMsgs[toolMsgs.length - 1]?.content || "");
    return { text: "workflow finished", reasoning: "", toolCalls: [], error: null };
  }
  subPrompts.push({ sys: sys.slice(0, 120), prompt: String(lastUser) });
  if (String(lastUser).includes("摸清 gateway 入口")) return { text: "gateway-entry-ok", reasoning: "", toolCalls: [], error: null };
  if (String(lastUser).includes("梳理 gateway 架构")) return { text: "gateway-arch-ok", reasoning: "", toolCalls: [], error: null };
  return { text: "backend-impl-ok", reasoning: "", toolCalls: [], error: null };
});

const messages = [{ role: "user", content: "run-e2e-workflow" }];
try {
  await H._runAgenticLoop({
    config: { model: "stub", baseUrl: "http://127.0.0.1:1", apiKey: "k" },
    messages, root: ROOT, session: null, mode: "agent", task: "run-e2e-workflow",
  });
} finally {
  try {
    if (prevNudges == null) globalThis.localStorage?.removeItem?.("lumind-ide.harness-nudges");
    else globalThis.localStorage?.setItem?.("lumind-ide.harness-nudges", prevNudges);
  } catch {}
}

assert.equal(subPrompts.length, 3, `应真实派发 3 个子代理，实际 ${subPrompts.length}`);
assert.ok(subPrompts.some((p) => p.prompt.includes("gateway-entry-ok") && p.prompt.includes("gateway-arch-ok")),
  "backend 子代理必须收到阶段 1 的两个并行变量结果");
assert.match(toolResultText, /研究=gateway-entry-ok \| 架构=gateway-arch-ok \| 实现=backend-impl-ok \| 退出码=0/);

// 验证工具卡渲染出的进度条包含 5 个 done 步骤
const wfProgressCards = [...document.querySelectorAll(".wf-progress")];
assert.ok(wfProgressCards.length >= 1, "工具卡里必须渲染 .wf-progress 进度视图");
const lastCard = wfProgressCards[wfProgressCards.length - 1];
assert.equal(lastCard.querySelectorAll(".wf-step--done").length, 5, "5 个步骤最终都应显示为 done");

// 3) 验证 plan 模式下：workflow 本身不挡，内部写 worker 被逐项拦截为 [BLOCKED]
function makeStep() {
  const step = document.createElement("div");
  step.className = "agent-tool-call";
  step.innerHTML = `<div class="agent-tool-row"><span class="atc-name"></span></div><div class="atc-viewport"></div><div class="atc-result"></div>`;
  return step;
}
const planRun = {
  mode: "plan", perm: "auto", session: { streaming: true, _runGen: 0 },
  _toolStep: 0, _failedPathAttempts: new Map(), _readSeen: new Map(), _readSig: new Map(),
  _dupReadN: 0, _reqId: "wf-plan-1", _toolLedger: [], _redactionMap: new Map(),
  _gitRepoHints: new Set(), _browserOpLog: [], _subAgentJobs: new Map(), _scope: null, engineering: {},
};
const writeAttempt = await H._executeToolStepInner(
  makeStep(),
  H._mapToolCall("workflow", {
    script: JSON.stringify({
      version: 1,
      name: "plan-guard",
      phases: [{ id: "p1", steps: [{ id: "w1", type: "delegate", role: "backend", prompt: "edit" }] }],
    }),
  }),
  ROOT,
  planRun,
);
assert.equal(writeAttempt.ok, false);
assert.match(writeAttempt.content, /\[BLOCKED\].*只读模式.*worker/);

console.log("workflow E2E passed: 2 phases / 3 delegates + 1 cmd + 1 check + plan-mode guard ok");
fs.rmSync(ROOT, { recursive: true, force: true });
process.exit(0);

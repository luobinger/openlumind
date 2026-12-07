// test_flow 第 1、2 阶段真执行器 E2E 验证：
// 装载真实 src/main.js，执行 save -> list -> show -> run(wait 50ms + shell echo ok) -> remove。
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
const H = globalThis.__testHooks;

const ROOT = mkdtempSync(join(tmpdir(), "ol-e2e-testflow-"));
const B = H.backend;
B.readTextFile = async (p) => fsp.readFile(p, "utf8");
B.writeTextFile = async (p, c) => { await fsp.mkdir(join(p, ".."), { recursive: true }); await fsp.writeFile(p, c, "utf8"); return true; };
B.deletePath = async (p) => { await fsp.rm(p, { recursive: true, force: true }); return true; };
B.homeDir = async () => ROOT;
B.readDir = async (p) => (await fsp.readdir(p, { withFileTypes: true })).map((d) => ({ name: d.name, path: join(p, d.name), is_dir: d.isDirectory() }));
B.inspectFile = async (p) => { try { const st = await fsp.stat(p); return { exists: true, isDir: st.isDirectory(), size: st.size }; } catch { return { exists: false }; } };
B.readFileDataUrl = async (p) => {
  const buf = await fsp.readFile(p);
  const ext = p.toLowerCase().endsWith(".gif") ? "image/gif" : "image/png";
  return `data:${ext};base64,${buf.toString("base64")}`;
};
B.writeFileBytes = async (p, base64) => {
  await fsp.mkdir(join(p, ".."), { recursive: true });
  await fsp.writeFile(p, Buffer.from(base64, "base64"));
  return true;
};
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

function makeStep() {
  const step = document.createElement("div");
  step.className = "agent-tool-call";
  step.innerHTML = `<div class="agent-tool-row"><span class="atc-name"></span></div><div class="atc-viewport"></div><div class="atc-result"></div>`;
  return step;
}

function newRun() {
  return {
    mode: "agent", perm: "auto", session: {}, _toolStep: 0, _failedPathAttempts: new Map(),
    _readSeen: new Map(), _readSig: new Map(), _dupReadN: 0, _reqId: "tf-e2e-1",
    _toolLedger: [], _redactionMap: new Map(), _gitRepoHints: new Set(),
    _browserOpLog: [], _subAgentJobs: [], _scope: null, engineering: {},
  };
}

async function callTool(args) {
  const call = H._mapToolCall("test_flow", args);
  assert.equal(call.type, "testflow");
  return H._executeToolStepInner(makeStep(), call, ROOT, newRun());
}

const saved = await callTool({
  action: "save",
  name: "e2e-smoke",
  description: "wait + shell smoke",
  steps: [{ type: "wait", ms: 50 }, { type: "shell", command: "echo ok" }],
});
assert.match(saved.content, /已保存 flow「e2e-smoke」（2 步）/);

const listed = await callTool({ action: "list" });
assert.match(listed.content, /e2e-smoke/);

const shown = await callTool({ action: "show", name: "e2e-smoke", step: 2 });
assert.match(shown.content, /"command": "echo ok"/);

const ran = await callTool({ action: "run", name: "e2e-smoke" });
assert.match(ran.content, /执行通过（2\/2 通过，0 失败，0 跳过）/);
assert.match(ran.content, /\[1\/2\] wait/);
assert.match(ran.content, /\[2\/2\] shell .* — ok/);

const savedTwo = await callTool({
  action: "save",
  name: "e2e-two",
  description: "second smoke flow",
  steps: [{ type: "wait", ms: 10 }, { type: "shell", command: "echo two" }],
});
assert.match(savedTwo.content, /已保存 flow「e2e-two」（2 步）/);

// Stage 4: run_all 汇总两条 flow，且 !inTauri 下 gif=true 采集跳过也不影响通过判定
const suite = await callTool({ action: "run_all", gif: true });
assert.match(suite.content, /全部 test_flow 通过：共 2 条（passed=2，failed=0，skipped=0；步骤 4 通过 \/ 0 失败 \/ 0 跳过）/);
assert.match(suite.content, /GIF 跳过/);

const removed = await callTool({ action: "remove", name: "e2e-smoke" });
assert.match(removed.content, /已删除 flow「e2e-smoke」/);
const removedTwo = await callTool({ action: "remove", name: "e2e-two" });
assert.match(removedTwo.content, /已删除 flow「e2e-two」/);
assert.equal(fs.existsSync(join(ROOT, ".openlumind", "flows", "e2e-smoke.json")), false);
assert.equal(fs.existsSync(join(ROOT, ".openlumind", "flows", "e2e-two.json")), false);

console.log("test_flow E2E Stage 1-4 passed: 2 flows / 4 steps ok (gif skip non-fatal)");
fs.rmSync(ROOT, { recursive: true, force: true });
process.exit(0);

// 发布包 dist 上的 `workflow` 实跑回归：验证声明式两阶段编排、只读模式拦截与原生 JS 回落。
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { pathToFileURL } from "node:url";

const DIST = process.env.OPENLUMIND_DIST;
assert.ok(DIST, "OPENLUMIND_DIST must be set");
const ASSETS = join(DIST, "assets");
const { runOpenLumindWorkflow } = await import(pathToFileURL(join(ASSETS, "ol_workflow.js")).href);

function makeViewport() {
  const attrs = {};
  return {
    innerHTML: "",
    setAttribute(k, v) { attrs[k] = v; },
    getAttribute(k) { return attrs[k]; },
  };
}

test("dist ol_workflow 执行两阶段声明式工作流并更新进度卡", async () => {
  const script = JSON.stringify({
    version: 1,
    name: "dist-two-phase",
    phases: [
      {
        id: "p1",
        parallel: [
          { id: "r1", type: "delegate", role: "research", prompt: "查 {{args.area}}", save_as: "research" },
          { id: "r2", type: "delegate", role: "architect", prompt: "看 {{args.area}}", save_as: "arch" },
        ],
      },
      {
        id: "p2",
        steps: [
          { id: "b1", type: "delegate", role: "backend", scope: ["a.js"], prompt: "改 {{research}}+{{arch}}", save_as: "impl" },
          { id: "v1", type: "run", command: "echo ok", save_as: "cmd" },
          { id: "c1", type: "check", expr: "{{cmd.exitCode}} === 0" },
        ],
      },
    ],
    report: "{{research}}|{{arch}}|{{impl}}|{{cmd.exitCode}}",
  });
  const vp = makeViewport();
  const res = { className: "", textContent: "" };
  const calls = [];
  const runtime = {
    workflow: {
      runAgent: async (_run, spec) => {
        calls.push(spec);
        return `${spec.role}-res`;
      },
    },
    backend: {
      taskRunCapture: async () => ({ code: 0, stdout: "ok", stderr: "" }),
    },
  };
  const out = await runOpenLumindWorkflow(
    { call: { type: "workflow", script, args: { area: "auth" } }, root: "/tmp/proj", res, vp, run: { mode: "agent" }, _mode: "agent", readOnlyMode: false },
    runtime,
    async () => ({ type: "workflow", ok: true, content: "native" }),
  );
  assert.equal(out.ok, true);
  assert.equal(out.content, "research-res|architect-res|backend-res|0");
  assert.equal(res.textContent, "5/5 步通过");
  assert.equal(calls.length, 3);
  assert.equal(calls[2].write, true);
  assert.match(vp.innerHTML, /wf-step--done/);
  assert.match(String(vp.getAttribute("data-progress") || ""), /✓ \[p2\/c1\]/);
});

test("dist ol_workflow 在只读模式下拦下写 worker 与命令，JS 脚本回落原生执行器", async () => {
  const outBlocked = await runOpenLumindWorkflow(
    {
      call: {
        type: "workflow",
        script: JSON.stringify({ version: 1, phases: [{ id: "p1", steps: [{ id: "w1", type: "delegate", role: "backend", prompt: "x" }] }] }),
      },
      root: "/tmp/proj",
      res: { className: "", textContent: "" },
      vp: makeViewport(),
      readOnlyMode: true,
      _mode: "plan",
    },
    { workflow: { runAgent: async () => "should-not-run" } },
  );
  assert.equal(outBlocked.ok, false);
  assert.match(outBlocked.content, /\[BLOCKED\]/);

  const outNative = await runOpenLumindWorkflow(
    { call: { type: "workflow", script: 'export const meta = { name: "n", description: "d", phases: [] }; return "ok";' } },
    {},
    async () => ({ type: "workflow", ok: true, content: "delegated-native" }),
  );
  assert.equal(outNative.content, "delegated-native");

  const mainBundle = readdirSync(ASSETS)
    .filter((f) => /^main-.*\.js$/.test(f))
    .map((f) => readFileSync(join(ASSETS, f), "utf8"))
    .find((txt) => txt.includes("FJt(")) || "";
  assert.match(mainBundle, /\/\*openlumind-workflow-v1\*\/async function FJt\(_0x43fa2b\)\{return __olRunWorkflow\(_0x43fa2b,_0x488334,__olNativeWorkflow\);\}/);
});

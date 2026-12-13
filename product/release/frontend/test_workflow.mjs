// 发布包 dist 上的 `workflow` 实跑回归：验证声明式两阶段编排、只读模式拦截与原生 JS 回落。
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { pathToFileURL } from "node:url";

const DIST = process.env.OPENLUMIND_DIST;
assert.ok(DIST, "OPENLUMIND_DIST must be set");
const ASSETS = join(DIST, "assets");
const { runOpenLumindWorkflow, dispatchAgent } = await import(pathToFileURL(join(ASSETS, "ol_workflow.js")).href);
assert.equal(typeof dispatchAgent, 'function', 'dist ol_workflow.js 缺少主包静态导入的 dispatchAgent');
assert.equal(typeof runOpenLumindWorkflow, 'function');

/** 运行发布包里实际的原生派工、runAgent 和 a3 包装器。仅替换模型执行和混淆字典。 */
function adapters(execute, mutate = source => source) {
  const source = mutate(readdirSync(ASSETS).filter(f => /^main-.*\.js$/.test(f))
    .map(f => readFileSync(join(ASSETS,f),'utf8')).find(s => s.includes('function L0t(')));
  const cut = (from,to) => {
    const start = source.indexOf(from), end = source.indexOf(to,start);
    assert.ok(start >= 0 && end > start, from);
    return source.slice(start,end);
  };
  const direct = cut('async function a3(spec)', 'async function __olExecuteAgent(');
  const adapter = cut("'runAgent':(_0x5cc4dd,", ",'isDesktop':JW");
  const native = cut('_0xc980a2=(_0x1f507d,', ',_0x1811c8').split('=').slice(1).join('=');
  const names = {0x65c5:'write',0x4af8:'role',0x191c:'signal',0x74c1:'root',0x47b4:'worktree',0x51a1:'isolation',
    0x59fc:'agent',0x69ab:'options',0x3d7a:'runAgent',0x5403:'label',0x83a2:'thread',0x635c:'model'};
  return Function('__olDispatchAgent','__olExecuteAgent','_0x19bce0', `
    ${direct}
    const workflow = {${adapter}};
    const native = (run,options) => {
      const _0x385fee=_0x19bce0, _0x2879d9={agent:{id:'j1'},write:true,options}, _0x3f6a53=null,
        _0x3713fc={}, _0x4635df={runAgent:spec=>workflow.runAgent(run,spec)};
      return (${native})('edit',false);
    };
    return {direct:a3, workflow, native};
  `)(dispatchAgent,execute,n => names[n]);
}

const worker = {root:'/project',role:'frontend',scope:['src/ui/'],write:true,prompt:'edit'};
const definition = extra => JSON.stringify({version:1, phases:[{id:'p',steps:[{id:'ui',type:'delegate',...worker,...extra}]}]});

test('直派、恢复、声明和原生派工均把范围送到子执行器，丢失范围即停写', async () => {
  const run = {root:worker.root};
  const seen = [];
  const execute = spec => { seen.push(spec); spec.onMutation('src/ui/label.txt'); return 'ok'; };
  const runtime = adapters(execute);
  assert.equal(await runtime.direct({...worker,run,keep:{id:'j1'}}),'ok');
  assert.equal(await runtime.direct({...worker,run,resume:{id:'j1',scope:worker.scope}}),'ok');
  assert.equal(await runtime.native(run,worker),'ok');
  const out = await runOpenLumindWorkflow({run,call:{script:definition()}}, runtime);
  assert.equal(out.ok && out.mutated,true);
  assert.equal(seen.length,4);
  for (const spec of seen) assert.deepEqual([spec.role,spec.scope],['frontend',['src/ui']]);
  assert.equal(seen[0].jobId,seen[1].jobId);
  assert.equal(new Set(run._olDelegationReports.map(item=>item.reportId)).size,4);
  for (const bad of [{scope:[]},{scope:['../data']},{root:'/other'},{run:{mode:'plan'}},{resume:{scope:['src/data']}}]) {
    assert.match(await runtime.direct({...worker,run,...bad}),/BLOCKED/);
  }
  assert.match(await runtime.native({...run,readOnlyMode:true},worker),/BLOCKED/);
  const mutated = adapters(execute, s => s.replace("'scope':_0x4f4b7b.scope,",''));
  assert.match(await mutated.native(run,worker),/BLOCKED/);
  assert.equal(seen.length,4);
});

test('未确认退出时停止调度、保留占用，晚到结果只回收一次', async () => {
  const run = {root:worker.root};
  let finish, signal;
  const runtime = adapters(spec => new Promise(resolve => {
    signal = spec.signal;
    finish = () => {spec.onMutation('src/ui/a'); resolve('late');};
  }));
  const out = await runOpenLumindWorkflow({run,call:{script:definition({timeout_ms:20})}},runtime);
  assert.equal(signal.aborted,true);
  assert.equal(out.ok,false);
  assert.match(out.content,/CANCEL_PENDING/);
  assert.equal(run._olDelegations.size,1);
  const next = adapters(() => 'ok');
  assert.match(await next.direct({...worker,run,scope:['src/ui/a']}),/BLOCKED/);
  assert.equal(await next.direct({...worker,run,scope:['src/data']}),'ok');
  finish(); finish();
  await new Promise(resolve => setTimeout(resolve,0));
  assert.equal(run._olDelegations.size,0);
  assert.equal(run._olDelegationReports.filter(item=>item.cancelled && item.mutated).length,1);
  assert.equal(await next.direct({...worker,run}),'ok');
});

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
    .find((txt) => txt.includes("L0t(")) || "";
  assert.match(mainBundle, /\/\*openlumind-workflow-v1\*\/async function L0t\(_0x565f11\)\{return __olRunWorkflow\(_0x565f11,_0x471591,__olNativeWorkflow\);\}/);
});

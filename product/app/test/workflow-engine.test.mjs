/**
 * `workflow-engine.js` 单元测试（覆盖 §5.6 阶段 1–3）：
 * - 阶段 1：串行 phase + delegate + 变量表 + 模板替换 + YAML/JSON + 运行前未定义变量拒止
 * - 阶段 2：parallel 并发上限 4 + depends_on + fail-fast 原错保留 + continue_on_error + 超时
 * - 阶段 3：run 退出码 0/1 双路径 + check 安全表达式（禁止函数调用/JS 注入）+ report + 进度回调
 */
import test from "node:test";
import assert from "node:assert/strict";
import {
  evaluateCheckExpr,
  formatWorkflowProgressText,
  parseSimpleYaml,
  parseWorkflowScript,
  resolveWorkflowDelegateKind,
  runWorkflow,
  summarizeWorkflowScript,
  validateWorkflow,
} from "../src/agent/workflow-engine.js";

test("阶段 1：串行 phase + delegate 调用顺序、角色派发类型与变量替换", async () => {
  const calls = [];
  const script = JSON.stringify({
    version: 1,
    name: "feature-delivery",
    phases: [
      {
        id: "research",
        steps: [
          { id: "r1", type: "delegate", role: "research", prompt: "摸清 {{args.area}} 的现状", save_as: "research" },
          { id: "r2", type: "delegate", role: "security", prompt: "基于 {{research}} 查边界", save_as: "security" },
        ],
      },
      {
        id: "build",
        steps: [
          { id: "b1", type: "delegate", role: "backend", scope: ["src/auth.js"], prompt: "按 {{research}} 与 {{security.content}} 实现", save_as: "impl" },
        ],
      },
    ],
    report: "研究：{{research}}\n安全：{{security}}\n实现：{{impl}}",
  });

  const res = await runWorkflow({
    script,
    args: { area: "auth" },
    deps: {
      delegate: async (spec) => {
        calls.push({ id: spec.id, role: spec.role, kind: spec.kind, prompt: spec.prompt, scope: spec.scope });
        return { content: `report-${spec.id}`, status: "done" };
      },
    },
  });

  assert.equal(res.ok, true);
  assert.deepEqual(
    calls.map((c) => `${c.id}:${c.role}:${c.kind}`),
    ["r1:research:subagent", "r2:security:worker", "b1:backend:worker"],
  );
  assert.equal(calls[0].prompt, "摸清 auth 的现状");
  assert.equal(calls[1].prompt, "基于 report-r1 查边界");
  assert.equal(calls[2].prompt, "按 report-r1 与 report-r2 实现");
  assert.deepEqual(calls[2].scope, ["src/auth.js"]);
  assert.equal(res.report, "研究：report-r1\n安全：report-r2\n实现：report-b1");
});

test("阶段 1：YAML 声明式脚本解析 + 禁止任意 JS 执行", async () => {
  const yaml = `
version: 1
name: yaml-demo
phases:
  - id: discover
    parallel:
      - id: r1
        type: delegate
        role: research
        prompt: "检查 {{args.target}}"
        save_as: r1
      - id: r2
        type: delegate
        role: architect
        prompt: "看架构 {{args.target}}"
        save_as: r2
  - id: verify
    steps:
      - id: v1
        type: run
        command: "echo ok"
        save_as: tests
      - id: c1
        type: check
        expr: "{{tests.exitCode}} === 0"
report: |
  r1={{r1}}
  r2={{r2}}
`;
  const parsed = parseSimpleYaml(yaml);
  assert.equal(parsed.name, "yaml-demo");
  assert.equal(parsed.phases.length, 2);
  assert.equal(parsed.phases[0].parallel.length, 2);

  const res = await runWorkflow({
    script: yaml,
    args: { target: "gateway" },
    deps: {
      delegate: async (spec) => ({ content: `${spec.role}-ok`, status: "done" }),
      runCommand: async () => ({ exitCode: 0, stdout: "ok\n", stderr: "" }),
    },
  });
  assert.equal(res.ok, true);
  assert.match(res.report, /r1=research-ok/);
  assert.match(res.report, /r2=architect-ok/);

  assert.throws(
    () => parseWorkflowScript('export const meta = { name: "x", description: "y" }; return 1;'),
    /不执行任意 JavaScript/,
  );
  assert.throws(
    () => parseWorkflowScript('const fs = require("fs");'),
    /不执行任意 JavaScript/,
  );
});

test("阶段 1：未定义变量与错误 depends_on 在开始执行前报错，不跑到一半", async () => {
  let executed = 0;
  const badScript = JSON.stringify({
    version: 1,
    phases: [
      {
        id: "p1",
        steps: [
          { id: "s1", type: "delegate", role: "research", prompt: "看 {{args.missing}}", save_as: "s1" },
        ],
      },
    ],
  });
  const r1 = await runWorkflow({
    script: badScript,
    args: {},
    deps: {
      delegate: async () => { executed++; return { content: "x", status: "done" }; },
    },
  });
  assert.equal(r1.ok, false);
  assert.match(r1.error, /未定义变量 \{\{args\.missing\}\}/);
  assert.equal(executed, 0, "未定义变量必须在执行任何步骤之前拦截");

  // 同一 parallel 中未声明 depends_on 却引用同伴输出，或引用未来阶段变量
  assert.throws(() => validateWorkflow({
    phases: [
      { id: "p1", parallel: [
        { id: "a", type: "delegate", role: "research", prompt: "a", save_as: "a" },
        { id: "b", type: "delegate", role: "research", prompt: "用 {{a}}", save_as: "b" },
      ] },
    ],
  }), /未定义变量 \{\{a\}\}/);

  // depends_on 环检测
  assert.throws(() => validateWorkflow({
    phases: [
      { id: "p1", parallel: [
        { id: "a", type: "delegate", role: "research", prompt: "a", depends_on: ["b"] },
        { id: "b", type: "delegate", role: "research", prompt: "b", depends_on: ["a"] },
      ] },
    ],
  }), /循环 depends_on/);
});

test("阶段 2：parallel 并发上限（<=4）与 depends_on 波次调度", async () => {
  let active = 0;
  let peak = 0;
  const order = [];
  const parallel = Array.from({ length: 6 }, (_, i) => ({
    id: `p${i + 1}`,
    type: "delegate",
    role: "research",
    prompt: `task ${i + 1}`,
    save_as: `p${i + 1}`,
  }));
  // 再加一个依赖 p1 和 p2 的同阶段步骤
  parallel.push({
    id: "p7",
    type: "delegate",
    role: "architect",
    prompt: "汇总 {{p1}} + {{p2}}",
    depends_on: ["p1", "p2"],
    save_as: "p7",
  });

  const res = await runWorkflow({
    script: JSON.stringify({ version: 1, name: "parallel-cap", phases: [{ id: "fanout", parallel }] }),
    deps: {
      maxParallel: 4,
      delegate: async (spec) => {
        active++;
        if (active > peak) peak = active;
        await new Promise((r) => setTimeout(r, 20));
        order.push(spec.id);
        active--;
        return { content: spec.id, status: "done" };
      },
    },
  });

  assert.equal(res.ok, true);
  assert.ok(peak <= 4 && peak >= 2, `并发峰值应为 2..4，实际 ${peak}`);
  assert.equal(order[order.length - 1], "p7", "depends_on 的步骤必须等前置完成后才跑");
});

test("阶段 2：默认 fail-fast 保留原始错误并短路后续阶段；continue_on_error 继续跑完且报告标失败", async () => {
  const ran = [];
  const scriptObj = {
    version: 1,
    name: "fail-fast-demo",
    phases: [
      {
        id: "p1",
        steps: [
          { id: "s1", type: "delegate", role: "research", prompt: "ok", save_as: "s1" },
          { id: "s2", type: "delegate", role: "backend", prompt: "boom", save_as: "s2" },
        ],
      },
      {
        id: "p2",
        steps: [
          { id: "s3", type: "delegate", role: "test", prompt: "after", save_as: "s3" },
        ],
      },
    ],
  };

  const failFast = await runWorkflow({
    script: JSON.stringify(scriptObj),
    deps: {
      delegate: async (spec) => {
        ran.push(spec.id);
        if (spec.id === "s2") throw new Error("数据库连接拒绝 ECONNREFUSED");
        return { content: "done", status: "done" };
      },
    },
  });
  assert.equal(failFast.ok, false);
  assert.deepEqual(ran, ["s1", "s2"], "fail-fast 命中后后续阶段 p2 不得再跑");
  assert.equal(failFast.failedStep.id, "s2");
  assert.match(failFast.error, /数据库连接拒绝 ECONNREFUSED/);
  assert.equal(failFast.completedSteps.length, 1);
  assert.equal(failFast.steps.find((s) => s.id === "s3").status, "skipped");

  // continue_on_error: true — 独立步骤继续跑，显式 depends_on 失败步骤的被跳过
  const ran2 = [];
  const contScript = {
    version: 1,
    name: "continue-demo",
    continue_on_error: true,
    phases: [
      {
        id: "p1",
        steps: [
          { id: "s1", type: "delegate", role: "research", prompt: "fail", save_as: "s1" },
          { id: "s2", type: "delegate", role: "security", prompt: "still-run", save_as: "s2" },
          { id: "s3", type: "delegate", role: "backend", prompt: "use {{s1}}", depends_on: ["s1"], save_as: "s3" },
        ],
      },
    ],
  };
  const cont = await runWorkflow({
    script: JSON.stringify(contScript),
    deps: {
      delegate: async (spec) => {
        ran2.push(spec.id);
        if (spec.id === "s1") throw new Error("上游超时");
        return { content: "ok", status: "done" };
      },
    },
  });
  assert.equal(cont.ok, false);
  assert.deepEqual(ran2, ["s1", "s2"]);
  assert.equal(cont.steps.find((s) => s.id === "s2").status, "done");
  assert.equal(cont.steps.find((s) => s.id === "s3").status, "skipped");
  assert.match(cont.report, /有 1 步失败/);
  assert.match(cont.report, /上游超时/);
});

test("阶段 2：step timeout_ms 超时截断", async () => {
  const res = await runWorkflow({
    script: JSON.stringify({
      version: 1,
      phases: [{
        id: "p1",
        steps: [{ id: "slow", type: "delegate", role: "research", prompt: "wait", timeout_ms: 30 }],
      }],
    }),
    deps: {
      delegate: () => new Promise((r) => setTimeout(() => r({ content: "late", status: "done" }), 500)),
    },
  });
  assert.equal(res.ok, false);
  assert.match(res.error, /\[TIMEOUT\].*slow/);
});

test("阶段 3：run + check + report 退出码 0/1 两条路径，以及 check 表达式安全限制", async () => {
  const script = JSON.stringify({
    version: 1,
    name: "verify-loop",
    phases: [
      {
        id: "verify",
        steps: [
          { id: "v1", type: "run", command: "npm test", save_as: "tests" },
          { id: "c1", type: "check", expr: "{{tests.exitCode}} === 0 && {{tests.stdout}} !== ''" },
        ],
      },
    ],
    report: "退出码={{tests.exitCode}} 输出={{tests.stdout}}",
  });

  const okRes = await runWorkflow({
    script,
    deps: {
      runCommand: async () => ({ exitCode: 0, stdout: "all green", stderr: "" }),
    },
  });
  assert.equal(okRes.ok, true);
  assert.equal(okRes.report, "退出码=0 输出=all green");

  const failRes = await runWorkflow({
    script,
    deps: {
      runCommand: async () => ({ exitCode: 1, stdout: "", stderr: "1 failed" }),
    },
  });
  assert.equal(failRes.ok, false);
  assert.equal(failRes.failedStep.id, "c1");
  assert.match(failRes.error, /检查未通过/);

  // 禁止函数调用和 JS 注入
  assert.throws(() => evaluateCheckExpr("contains({{a}}, 'x')", { a: "xyz" }), /不支持标识符或函数调用/);
  assert.throws(() => evaluateCheckExpr("process.exit(1)", {}), /不支持标识符或函数调用/);
  assert.equal(evaluateCheckExpr("({{a.count}} >= 2 && {{a.ok}} === true) || {{b}} === 'fallback'", { a: { count: 3, ok: true }, b: "no" }), true);
});

test("阶段 3/4：进度回调、角色读写判定与审批摘要", async () => {
  const events = [];
  const script = JSON.stringify({
    version: 1,
    name: "prog-demo",
    phases: [
      { id: "p1", steps: [{ id: "r1", type: "delegate", role: "research", prompt: "hi", save_as: "r1" }] },
      { id: "p2", steps: [{ id: "v1", type: "run", command: "echo hi", save_as: "v1" }] },
    ],
  });
  const summary = summarizeWorkflowScript(script);
  assert.equal(summary.ok, true);
  assert.equal(summary.phaseCount, 2);
  assert.equal(summary.delegateCount, 1);
  assert.deepEqual(summary.roles, ["research"]);
  assert.equal(summary.commandCount, 1);

  assert.equal(resolveWorkflowDelegateKind({ role: "research" }), "subagent");
  assert.equal(resolveWorkflowDelegateKind({ role: "backend" }), "worker");
  assert.equal(resolveWorkflowDelegateKind({ role: "research", scope: ["a.js"] }), "worker");
  assert.equal(resolveWorkflowDelegateKind({ role: "backend", write: false }), "subagent");

  const res = await runWorkflow({
    script,
    deps: {
      delegate: async () => ({ content: "ok", status: "done" }),
      runCommand: async () => ({ exitCode: 0, stdout: "hi", stderr: "" }),
      onProgress: (snap) => events.push(snap.steps.map((s) => `${s.id}:${s.status}`).join(",")),
    },
  });
  assert.equal(res.ok, true);
  assert.ok(events.some((e) => e.includes("r1:running,v1:pending")));
  assert.ok(events.some((e) => e.includes("r1:done,v1:running")));
  assert.equal(events[events.length - 1], "r1:done,v1:done");
  assert.match(formatWorkflowProgressText({ steps: res.steps }), /✓ \[p1\/r1\]/);
});

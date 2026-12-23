import assert from "node:assert/strict";
import { test } from "node:test";
import { register } from "tsx/esm/api";

register();

const { applyAgentPolicyGates } = await import("../src-next/app/agentPolicyGates.ts");
const { createLoopApproval } = await import("../src-next/features/agent/approvalPolicy.ts");
const { DEFAULT_GENERAL_SETTINGS } = await import(
  "../src-next/features/settings/settingsPrefs.ts"
);
const { advertisedStaticToolNames, checkToolCapability } = await import(
  "../src-next/features/agent/toolContract.ts"
);
const {
  buildWorkflowScalePrompt,
  ultracodeRequested,
} = await import("../src-next/app/chatPreferencePrompt.ts");

const root = "/fixture";

function settings(patch = {}) {
  return { ...DEFAULT_GENERAL_SETTINGS, ...patch };
}

// 走真实 createLoopApproval（默认 ask 档），拿到工具循环里真正会出现的判定，
// 而不是手写一个“恰好能通过”的 allow。
function gateRequest(call, request = {}) {
  const approval = createLoopApproval({
    readSecuritySettings: () => ({
      defaultApprovalMode: "ask",
      blockDangerousCommands: true,
    }),
  });
  const securityRequest = {
    toolType: call.type,
    workspaceRoots: [root],
    mode: "default",
    isWrite: true,
    isReadOnly: false,
    ...request,
  };
  return { approval, securityRequest, decision: approval.securityGate(securityRequest) };
}

function apply(call, policy, request = {}) {
  const { securityRequest, decision } = gateRequest(call, {
    isWrite: call.action !== "status" && call.action !== "diff" && call.action !== "log",
    isReadOnly: call.action === "status" || call.action === "diff" || call.action === "log",
    ...request,
  });
  return applyAgentPolicyGates(call, securityRequest, decision, policy);
}

test("默认 ask 档下的普通 git 提交，按「推送前问/不问」放行，按「每一步都问」升级审批", () => {
  const commit = { type: "git", action: "commit", message: "fixture" };

  const baseline = apply(commit, null);
  assert.equal(baseline.action, "require_approval");
  assert.equal(baseline.reason, "WRITE_APPROVAL_REQUIRED");

  assert.equal(apply(commit, settings({ gitApproval: "never" })).action, "allow");
  assert.equal(apply(commit, settings({ gitApproval: "before-push" })).action, "allow");

  const everyStep = apply(commit, settings({ gitApproval: "every-step" }));
  assert.equal(everyStep.action, "require_approval");
  assert.equal(everyStep.reason, "GIT_STEP_APPROVAL_REQUIRED");
  assert.equal(everyStep.gate, "git");
});

test("push 只在「推送前问」与「每一步都问」弹审批，「不问」直接放行", () => {
  const push = { type: "git", action: "push" };

  const beforePush = apply(push, settings({ gitApproval: "before-push" }));
  assert.equal(beforePush.action, "require_approval");
  assert.equal(beforePush.reason, "GIT_PUSH_APPROVAL_REQUIRED");
  assert.equal(beforePush.approvalKey, "git:push");

  const everyStep = apply(push, settings({ gitApproval: "every-step" }));
  assert.equal(everyStep.action, "require_approval");
  assert.equal(everyStep.reason, "GIT_STEP_APPROVAL_REQUIRED");

  assert.equal(apply(push, settings({ gitApproval: "never" })).action, "allow");
});

test("git 只读查询在任何档位都不升级为审批", () => {
  for (const action of ["status", "diff", "log"]) {
    const call = { type: "git", action };
    const { securityRequest, decision } = gateRequest(call, {
      isWrite: false,
      isReadOnly: true,
    });
    assert.equal(decision.action, "allow");
    for (const level of ["every-step", "before-push", "never"]) {
      const result = applyAgentPolicyGates(
        call,
        securityRequest,
        decision,
        settings({ gitApproval: level }),
      );
      assert.equal(result.action, "allow", `${action} 在 ${level} 下不应要求审批`);
    }
  }
});

test("Git 档位只放宽写分类审批：核心 deny 与出网/路径审批原样保留", () => {
  // 出网审批：git clone 远端地址即使“不问”也必须先确认。
  const clone = { type: "git", action: "clone", source: "https://example.com/repo.git", target: "/fixture/repo" };
  const egress = apply(clone, settings({ gitApproval: "never" }), {
    url: "https://example.com/repo.git",
  });
  assert.equal(egress.action, "require_approval");
  assert.equal(egress.gate, "egress");

  // 核心拒绝：作用域阻塞不能被任何 Git 档位改成放行。
  const blocked = apply(
    { type: "git", action: "commit", message: "fixture" },
    settings({ gitApproval: "never" }),
    { blockedReason: "PLAN_MODE_READ_ONLY" },
  );
  assert.equal(blocked.action, "deny");
  assert.equal(blocked.gate, "scope");

  // 工作区外写入在核心门禁就是拒绝，Git 档位不能把它变成放行。
  const outsideWrite = apply(
    { type: "git", action: "clone", source: "/elsewhere/repo", target: "/etc/repo" },
    settings({ gitApproval: "never" }),
    { targets: ["/etc/repo"], workspaceRoots: [root] },
  );
  assert.equal(outsideWrite.action, "deny");
  assert.equal(outsideWrite.gate, "path");
  assert.equal(outsideWrite.reason, "PATH_OUTSIDE_WORKSPACE");

  // 只读越界在核心层是“审批”，同样不能被 Git 档位降级为放行。
  const outsideRead = apply(
    { type: "git", action: "commit", message: "fixture" },
    settings({ gitApproval: "never" }),
    {
      targets: ["/etc/passwd"],
      workspaceRoots: [root],
      isWrite: false,
      isReadOnly: false,
    },
  );
  assert.equal(outsideRead.action, "require_approval");
  assert.equal(outsideRead.gate, "path");
});

test("动态 MCP 策略 read/ask/act 分别生效，act 不绕过核心审批", () => {
  const call = { type: "mcp__fixture__write_thing" };
  const { securityRequest, decision } = gateRequest(call, {
    isWrite: true,
    isReadOnly: false,
  });
  assert.equal(decision.action, "require_approval");

  const act = applyAgentPolicyGates(
    call,
    securityRequest,
    decision,
    settings({ mcpPolicies: { fixture: "act" } }),
  );
  assert.equal(act.action, "allow");

  const ask = applyAgentPolicyGates(
    call,
    securityRequest,
    decision,
    settings({ mcpPolicies: { fixture: "ask" } }),
  );
  assert.equal(ask.action, "require_approval");
  assert.equal(ask.reason, "WRITE_APPROVAL_REQUIRED");

  const read = applyAgentPolicyGates(
    call,
    securityRequest,
    decision,
    settings({ mcpPolicies: { fixture: "read" } }),
  );
  assert.equal(read.action, "deny");
  assert.equal(read.reason, "MCP_POLICY_READ_ONLY");

  // 非只读的 act 策略遇到核心出网审批也不能放行。
  const { securityRequest: egressRequest, decision: egressDecision } = gateRequest(call, {
    isWrite: true,
    isReadOnly: false,
    url: "https://example.com/api",
  });
  assert.equal(egressDecision.gate, "egress");
  const egress = applyAgentPolicyGates(
    call,
    egressRequest,
    egressDecision,
    settings({ mcpPolicies: { fixture: "act" } }),
  );
  assert.equal(egress.action, "require_approval");
  assert.equal(egress.gate, "egress");
});

test("智能体团队关闭时不下发也不执行子智能体派发工具", () => {
  const enabled = advertisedStaticToolNames({ gatewayMode: "agent", agentTeamEnabled: true });
  const disabled = advertisedStaticToolNames({ gatewayMode: "agent", agentTeamEnabled: false });
  assert.ok(enabled.includes("run_subagent") || enabled.includes("subagent"));
  assert.ok(!disabled.includes("run_subagent"));
  assert.ok(!disabled.includes("subagent"));

  for (const type of ["run_subagent", "subagent"]) {
    const decision = checkToolCapability(
      { type },
      { gatewayMode: "agent", agentTeamEnabled: false },
    );
    assert.equal(decision.allowed, false);
    assert.equal(decision.code, "AGENT_TEAM_DISABLED");
  }
});

test("动态工作流提示只在开关打开且智能体团队可用时生效，并指向真实 run_subagent", () => {
  const off = { dynamicWorkflows: false, workflowScale: "small", agentTeam: true };
  const on = { dynamicWorkflows: true, workflowScale: "small", agentTeam: true };
  const noTeam = { dynamicWorkflows: true, workflowScale: "small", agentTeam: false };

  assert.equal(buildWorkflowScalePrompt(off, true), "");
  assert.equal(buildWorkflowScalePrompt(noTeam, true), "");

  const plain = buildWorkflowScalePrompt(on, false);
  assert.match(plain, /run_subagent/);
  assert.doesNotMatch(plain, /workflow 工具/);
  assert.match(plain, /小（一次大约 5 个子智能体以内）/);

  const triggered = buildWorkflowScalePrompt(on, true);
  assert.match(triggered, /ultracode/);
  assert.match(triggered, /小（一次大约 5 个子智能体以内）/);

  assert.equal(
    ultracodeRequested("请用 ULTRACODE 并行调查", {
      dynamicWorkflows: true,
      ultracodeKeyword: true,
    }),
    true,
  );
  assert.equal(
    ultracodeRequested("ultracode", { dynamicWorkflows: false, ultracodeKeyword: true }),
    false,
  );
  assert.equal(
    ultracodeRequested("ultracode", { dynamicWorkflows: true, ultracodeKeyword: false }),
    false,
  );
  assert.equal(
    ultracodeRequested("普通消息", { dynamicWorkflows: true, ultracodeKeyword: true }),
    false,
  );
});

import assert from "node:assert/strict";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import React, { createElement as h } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { parse } from "node-html-parser";
import { register } from "tsx/esm/api";

register({
  tsconfig: fileURLToPath(
    new URL("../tsconfig.next.json", import.meta.url),
  ),
});
globalThis.React = React;

const {
  ApprovalDialog,
  ApprovalRequestDetails,
  formatApprovalGateReason,
  formatApprovalInitiator,
  resolveApprovalInitiator,
} = await import("../src-next/features/chat/ui/ApprovalDialog.tsx");
const { createApprovalQueue } = await import(
  "../src-next/app/desktopAgent.ts"
);
const { createWorkflowPanelRunPreparer } = await import(
  "../src-next/app/workflowPanelRunPreparation.ts"
);
const { createWorkflowRuntimeWiring } = await import(
  "../src-next/app/workflowRuntimeWiring.ts"
);
const { createWorkflowRunRegistry } = await import(
  "../src-next/app/workflowRunRegistry.ts"
);
const { createWorkflowToolAuthorizer } = await import(
  "../src-next/app/workflowToolGuard.ts"
);
const { prepareWorkflowApproval } = await import(
  "../src-next/app/workflowApproval.ts"
);
const { prepareTestFlowApproval } = await import(
  "../src-next/app/testFlowApproval.ts"
);
const { createAuthorizedTestFlowPanelExecutor } = await import(
  "../src-next/app/testFlowPanelRunner.ts"
);
const { createWorkflowRunContext } = await import(
  "../src-next/core/security/workflowRunContext.ts"
);
const { createTestFlowService } = await import(
  "../src-next/features/workflow/testFlowService.ts"
);
const { DialogContent } = await import("../src-next/shared/ui/Dialog.tsx");

function createHookHarness() {
  const states = [];
  const refs = [];
  const effects = [];
  let stateCursor = 0;
  let refCursor = 0;
  let effectCursor = 0;
  const internals = React.__CLIENT_INTERNALS_DO_NOT_USE_OR_WARN_USERS_THEY_CANNOT_UPGRADE;

  function render(fn) {
    stateCursor = 0;
    refCursor = 0;
    effectCursor = 0;
    const prev = internals.H;
    internals.H = {
      useState(init) {
        const idx = stateCursor++;
        if (!(idx in states)) {
          states[idx] = typeof init === "function" ? init() : init;
        }
        const setState = (next) => {
          states[idx] = typeof next === "function" ? next(states[idx]) : next;
        };
        return [states[idx], setState];
      },
      useRef(init) {
        const idx = refCursor++;
        if (!(idx in refs)) {
          refs[idx] = { current: init };
        }
        return refs[idx];
      },
      useEffect(fnEffect, deps) {
        const idx = effectCursor++;
        const prevEntry = effects[idx];
        const changed =
          !prevEntry ||
          !deps ||
          !prevEntry.deps ||
          deps.length !== prevEntry.deps.length ||
          deps.some((value, i) => !Object.is(value, prevEntry.deps[i]));
        if (changed) {
          effects[idx] = { fn: fnEffect, deps, pending: true };
        }
      },
      useMemo(factory) {
        return factory();
      },
      useCallback(cb) {
        return cb;
      },
    };
    try {
      return fn();
    } finally {
      internals.H = prev;
    }
  }

  function flushEffects() {
    for (const entry of effects) {
      if (entry?.pending) {
        entry.pending = false;
        entry.cleanup?.();
        entry.cleanup = entry.fn();
      }
    }
  }

  return { render, flushEffects };
}

function findElement(node, predicate) {
  if (!node || typeof node !== "object") return null;
  if (Array.isArray(node)) {
    for (const child of node) {
      const hit = findElement(child, predicate);
      if (hit) return hit;
    }
    return null;
  }
  if (predicate(node)) return node;
  return findElement(node.props?.children, predicate);
}

function createMemoryTestFlowStorage() {
  const files = new Map();
  const dirs = new Set(["/"]);
  const parents = (path) => {
    const parts = path.split("/").filter(Boolean);
    for (let i = 1; i < parts.length; i += 1) {
      dirs.add(`/${parts.slice(0, i).join("/")}`);
    }
  };
  return {
    files,
    port: {
      async inspect(path) {
        if (files.has(path)) return { exists: true, isDirectory: false };
        if (dirs.has(path)) return { exists: true, isDirectory: true };
        return { exists: false };
      },
      async listDir(path) {
        const prefix = path.endsWith("/") ? path : `${path}/`;
        const out = [];
        for (const file of files.keys()) {
          if (!file.startsWith(prefix)) continue;
          const rest = file.slice(prefix.length);
          if (!rest.includes("/")) out.push({ name: rest, path: file, isDirectory: false });
        }
        return out;
      },
      async readText(path) {
        if (!files.has(path)) throw new Error(`ENOENT: ${path}`);
        return files.get(path);
      },
      async writeText(path, content) {
        const parent = path.slice(0, path.lastIndexOf("/"));
        parents(parent);
        dirs.add(parent);
        files.set(path, content);
      },
      async trash(path) {
        if (!files.has(path)) return { gone: false };
        files.delete(path);
        return { gone: true, restoreFrom: `trash://${path}` };
      },
    },
  };
}

function createRunSnapshot(overrides = {}) {
  return createWorkflowRunContext({
    mode: "agent",
    sessionId: "session-ux",
    workspaceRoot: "/fixture/project-ux",
    agentTeamEnabled: true,
    securityPolicyFingerprint: '["ask",true]',
    ...overrides,
  });
}

const READ_AND_WRITE_SCRIPT = JSON.stringify({
  name: "ux-dual-entry",
  writeScope: ["src"],
  steps: [
    {
      id: "read-seed",
      kind: "read",
      command: "src/seed.txt",
    },
    {
      id: "write-out",
      kind: "run",
      command: "echo ux-command-line-1 && echo ux-command-line-2",
      writeTargets: ["src/out.txt"],
    },
  ],
});

test("Workflow 面板顶层与二次步骤审批均识别为 Workflow 面板，绝不误标 Agent", async () => {
  const runContext = createRunSnapshot();
  const capturedViews = [];
  const queue = createApprovalQueue();
  const runtimeWiring = createWorkflowRuntimeWiring({
    captureRunContext: () => runContext,
    registry: createWorkflowRunRegistry(),
    invokeJournal: async () => ({ pending: false, state: "idle" }),
  });

  const authorizer = createWorkflowToolAuthorizer({
    getContext: () => ({
      mode: "agent",
      sessionId: runContext.sessionId,
      workspaceRoot: runContext.workspaceRoot,
      agentTeamEnabled: true,
    }),
    readSecuritySettings: () => ({
      defaultApprovalMode: "ask",
      blockDangerousCommands: true,
    }),
    requestApproval: async (call, decision, signal, correlation, approvalContext) => {
      const pending = queue.requestApproval(
        call,
        decision,
        signal,
        correlation,
        approvalContext,
      );
      capturedViews.push(queue.getQueue()[0]);
      queue.resolveApproval(queue.getQueue()[0].id, false);
      return pending;
    },
  });

  const preparer = createWorkflowPanelRunPreparer({
    freezeRunContext: runtimeWiring.freezeRunContext,
    getRunContext: () => runContext,
    authorize: (call, signal, approvalContext, frozen) =>
      authorizer(call, signal, undefined, approvalContext, frozen),
    getExecutor: () => async () => undefined,
  });

  const res = await preparer({
    runId: "wf_panel_ux_top",
    script: READ_AND_WRITE_SCRIPT,
    args: {},
    runContext,
    signal: new AbortController().signal,
  });
  assert.equal(res.allowed, false);
  assert.equal(capturedViews.length, 1);
  const topView = capturedViews[0];
  assert.equal(resolveApprovalInitiator(topView), "workflow-panel");
  assert.equal(formatApprovalInitiator("workflow-panel").badge, "Workflow 面板");

  const topHtml = renderToStaticMarkup(
    h(ApprovalRequestDetails, { request: topView }),
  );
  const topDoc = parse(topHtml);
  assert.equal(topDoc.querySelector('[data-testid="approval-initiator"]').text.trim(), "Workflow 面板（人工触发）");
  assert.match(topDoc.querySelector('[data-testid="approval-scope"]').text, /单次运行授权/);
  assert.match(topDoc.querySelector('[data-testid="approval-read-targets"]').text, /src\/seed\.txt/);
  assert.match(topDoc.querySelector('[data-testid="approval-sandbox-summary"]').text, /隔离沙箱/);
  assert.match(topDoc.querySelector('[data-testid="approval-network-summary"]').text, /默认断网隔离/);
  assert.match(topDoc.querySelector('[data-testid="approval-consequence"]').text, /不会派发且零写入/);
  assert.doesNotMatch(formatApprovalInitiator(resolveApprovalInitiator(topView)).descriptionPrefix, /Agent/i);

  // 面板触发的二次步骤审批（无 parentOperationId）也必须辨认为 Workflow 面板
  const stepAuth = await authorizer(
    { type: "write_file", path: "src/out.txt", content: "panel-step" },
    new AbortController().signal,
    {
      runId: "wf_panel_ux_step",
      stepId: "write-out",
      stepOperationId: "wf_panel_ux_step:step:write-out:attempt:1",
      attempt: 1,
    },
  );
  assert.equal(stepAuth.allowed, false);
  const stepView = capturedViews[1];
  assert.equal(resolveApprovalInitiator(stepView), "workflow-panel");
  const stepDoc = parse(renderToStaticMarkup(h(ApprovalRequestDetails, { request: stepView })));
  assert.equal(stepDoc.querySelector('[data-testid="approval-initiator"]').text.trim(), "Workflow 面板（人工触发）");
  assert.match(stepDoc.querySelector('[data-testid="approval-scope"]').text, /单步执行授权/);
  assert.doesNotMatch(stepDoc.querySelector('[data-testid="approval-initiator"]').text, /Agent/i);
  queue.dispose();
});

test("test_flow 面板审批标为测试流面板，不误标 Agent，并准确呈现沙箱、网络与读写路径", async () => {
  const root = "/fixture/project-tf-ux";
  const storage = createMemoryTestFlowStorage();
  const service = createTestFlowService({
    projectRoot: root,
    storePort: storage.port,
    runtime: {
      createTempDir: async () => `${root}/.openlumind/flows/.runs/tmp-1`,
      cleanupTempDir: async () => undefined,
      executeStep: async () => "ok",
    },
  });
  await service.execute({
    action: "save",
    name: "ux-net",
    steps: [
      { type: "shell", command: "printf tf-ok" },
      { type: "navigate", url: "https://example.com/check" },
    ],
  });

  const capturedViews = [];
  const queue = createApprovalQueue();
  const runContext = createRunSnapshot({ workspaceRoot: root });
  const authorizer = createWorkflowToolAuthorizer({
    getContext: () => ({
      mode: "agent",
      sessionId: runContext.sessionId,
      workspaceRoot: root,
      agentTeamEnabled: true,
    }),
    readSecuritySettings: () => ({
      defaultApprovalMode: "ask",
      blockDangerousCommands: true,
    }),
    requestApproval: async (call, decision, signal, correlation, approvalContext) => {
      const pending = queue.requestApproval(call, decision, signal, correlation, approvalContext);
      capturedViews.push(queue.getQueue()[0]);
      queue.resolveApproval(queue.getQueue()[0].id, false);
      return pending;
    },
  });

  const panelExec = createAuthorizedTestFlowPanelExecutor({
    getContext: () => ({
      mode: "agent",
      sessionId: runContext.sessionId,
      workspaceRoot: root,
      agentTeamEnabled: true,
    }),
    getRunContext: () => runContext,
    resolveService: () => service,
    authorize: (call, signal, approvalContext, frozen) =>
      authorizer(call, signal, undefined, approvalContext, frozen),
  });

  const result = await panelExec.execute({ action: "run", name: "ux-net" });
  assert.equal(result.ok, false);
  assert.equal(capturedViews.length, 1);

  const view = capturedViews[0];
  assert.equal(resolveApprovalInitiator(view), "test-flow-panel");
  const info = formatApprovalInitiator(resolveApprovalInitiator(view));
  assert.equal(info.badge, "测试流面板 (test_flow)");
  assert.doesNotMatch(info.descriptionPrefix, /Agent/i);

  const doc = parse(renderToStaticMarkup(h(ApprovalRequestDetails, { request: view })));
  assert.equal(doc.querySelector('[data-testid="approval-initiator"]').text.trim(), "测试流面板（test_flow 人工触发）");
  assert.match(doc.querySelector('[data-testid="approval-scope"]').text, /单次运行授权/);
  assert.match(doc.querySelector('[data-testid="approval-read-targets"]').text, /ux-net/);
  assert.match(doc.querySelector('[data-testid="approval-sandbox-summary"]').text, /shell 步骤/);
  assert.match(doc.querySelector('[data-testid="approval-sandbox-summary"]').text, /桌面\/浏览器交互步骤/);
  assert.match(doc.querySelector('[data-testid="approval-network-summary"]').text, /外部 URL（共 1 个）/);
  assert.match(doc.querySelector('[data-testid="approval-consequence"]').text, /残留路径/);
  queue.dispose();
});

test("Agent 会话审批（Workflow、test_flow 与普通工具）明确标识 Agent 会话", async () => {
  const wfPrep = await prepareWorkflowApproval({
    call: { type: "workflow", script: READ_AND_WRITE_SCRIPT, args: {} },
    script: READ_AND_WRITE_SCRIPT,
    args: {},
    workspaceRoot: "/fixture/project-ux",
    initiator: "agent",
    runId: "wf_agent_ux",
  });
  assert.equal(wfPrep.allowed, true);
  assert.equal(wfPrep.approvalContext.initiator, "agent");

  const storage = createMemoryTestFlowStorage();
  const service = createTestFlowService({
    projectRoot: "/fixture/project-ux",
    storePort: storage.port,
    runtime: {
      createTempDir: async () => "/fixture/project-ux/.runs/1",
      cleanupTempDir: async () => undefined,
      executeStep: async () => "ok",
    },
  });
  const tfPrep = await prepareTestFlowApproval({
    service,
    request: {
      action: "save",
      name: "agent-save",
      steps: [{ type: "wait", ms: 10 }],
    },
    workspaceRoot: "/fixture/project-ux",
    initiator: "agent",
  });
  assert.equal(tfPrep.allowed, true);
  assert.equal(tfPrep.approvalContext.initiator, "agent");

  const plainAgentView = {
    id: "plain-1",
    toolName: "task_run_capture",
    argsSummary: '{"command":"ls"}',
    gateReason: "COMMAND_APPROVAL_REQUIRED",
    riskLevel: "high",
    ruleId: "command",
  };
  assert.equal(resolveApprovalInitiator(plainAgentView), "agent");
  const info = formatApprovalInitiator("agent");
  assert.equal(info.badge, "Agent 会话");
  assert.match(info.descriptionPrefix, /Agent 请求执行/);
  const doc = parse(renderToStaticMarkup(h(ApprovalRequestDetails, { request: plainAgentView })));
  assert.equal(doc.querySelector('[data-testid="approval-initiator"]').text.trim(), "Agent 会话工具调用");
  assert.match(doc.querySelector('[data-testid="approval-sandbox-summary"]').text, /隔离沙箱/);
  assert.match(doc.querySelector('[data-testid="approval-network-summary"]').text, /默认断网隔离/);
  assert.equal(
    formatApprovalGateReason("COMMAND_APPROVAL_REQUIRED"),
    "执行终端命令需人工确认（COMMAND_APPROVAL_REQUIRED）",
  );
});

test("ApprovalRequestDetails 长命令默认保留 max-h-48，点击展开/收起及切换请求时重置", () => {
  const longCommand = Array.from({ length: 40 }, (_, i) => `echo line-${i + 1}`).join("\n");
  const requestA = {
    id: "req-a",
    toolName: "workflow",
    argsSummary: "{}",
    gateReason: "COMMAND_APPROVAL_REQUIRED",
    riskLevel: "high",
    approvalContext: {
      workspaceRoot: "/fixture/long",
      writeScope: ["src"],
      writeScopeExplicit: true,
      targets: ["src/a.txt"],
      urls: [],
      initiator: "workflow-panel",
      command: longCommand,
      displayCommand: longCommand,
    },
  };
  const requestB = { ...requestA, id: "req-b" };

  const harness = createHookHarness();
  let tree = harness.render(() => ApprovalRequestDetails({ request: requestA }));
  harness.flushEffects();

  const preBefore = findElement(tree, (el) => el.props?.["data-testid"] === "approval-full-command");
  const toggleBefore = findElement(tree, (el) => el.props?.["data-testid"] === "approval-command-toggle");
  assert.ok(preBefore);
  assert.ok(toggleBefore);
  assert.match(preBefore.props.className, /max-h-48 overflow-auto/);
  assert.equal(preBefore.props.children, longCommand);
  assert.equal(toggleBefore.props["aria-expanded"], false);

  toggleBefore.props.onClick();
  tree = harness.render(() => ApprovalRequestDetails({ request: requestA }));
  const preExpanded = findElement(tree, (el) => el.props?.["data-testid"] === "approval-full-command");
  const toggleExpanded = findElement(tree, (el) => el.props?.["data-testid"] === "approval-command-toggle");
  assert.match(preExpanded.props.className, /max-h-none/);
  assert.equal(toggleExpanded.props["aria-expanded"], true);
  assert.equal(toggleExpanded.props.children, "收起");

  // 切换到新审批请求后必须自动收起
  tree = harness.render(() => ApprovalRequestDetails({ request: requestB }));
  harness.flushEffects();
  tree = harness.render(() => ApprovalRequestDetails({ request: requestB }));
  const preReset = findElement(tree, (el) => el.props?.["data-testid"] === "approval-full-command");
  assert.match(preReset.props.className, /max-h-48 overflow-auto/);
});

test("ApprovalDialog 动态渲染来源文案、拒绝/Esc 回传 false、默认聚焦拒绝并在关闭后归还焦点", () => {
  const prevDocument = globalThis.document;
  const prevHTMLElement = globalThis.HTMLElement;
  class FakeHTMLElement {
    constructor(name) {
      this.name = name;
      this.isConnected = true;
      this.focused = 0;
    }
    focus() {
      this.focused += 1;
      globalThis.document.activeElement = this;
    }
    closest() {
      return null;
    }
  }
  const triggerBtn = new FakeHTMLElement("trigger");
  const denyBtn = new FakeHTMLElement("deny");
  globalThis.HTMLElement = FakeHTMLElement;
  globalThis.document = {
    body: new FakeHTMLElement("body"),
    activeElement: triggerBtn,
  };

  try {
    const resolved = [];
    const panelRequest = {
      id: "dlg-panel-1",
      toolName: "workflow",
      argsSummary: "{}",
      gateReason: "COMMAND_APPROVAL_REQUIRED",
      riskLevel: "high",
      approvalContext: {
        workspaceRoot: "/fixture/panel",
        writeScope: [],
        writeScopeExplicit: false,
        targets: ["."],
        urls: [],
        initiator: "workflow-panel",
      },
    };

    const harness = createHookHarness();
    let tree = harness.render(() =>
      ApprovalDialog({
        request: panelRequest,
        pendingCount: 2,
        onResolve: (approved) => resolved.push(approved),
      }),
    );

    const badge = findElement(tree, (el) => el.props?.["data-testid"] === "approval-initiator-badge");
    const desc = findElement(tree, (el) => el.props?.["data-testid"] === "approval-description");
    const content = findElement(tree, (el) => el.type === DialogContent);
    const denyEl = findElement(tree, (el) => el.props?.["data-testid"] === "approval-deny-btn");

    assert.equal(badge.props.children, "Workflow 面板");
    const descText = Array.isArray(desc.props.children)
      ? desc.props.children.join("")
      : String(desc.props.children);
    assert.match(descText, /Workflow 面板请求执行/);
    assert.doesNotMatch(descText, /Agent/i);
    assert.match(descText, /共 2 项待审批/);

    // 绑定拒绝按钮 ref 后，打开默认聚焦安全拒绝键
    denyEl.props.ref.current = denyBtn;
    let openPrevented = false;
    content.props.onOpenAutoFocus({
      preventDefault() {
        openPrevented = true;
      },
    });
    assert.equal(openPrevented, true);
    assert.equal(globalThis.document.activeElement, denyBtn);

    // 模拟按 Esc / Radix onOpenChange(false) 拒绝
    tree.props.onOpenChange(false);
    assert.deepEqual(resolved, [false]);

    // 关闭时 onCloseAutoFocus 必须把焦点归还给打开前触发按钮（而非 body）
    globalThis.document.activeElement = globalThis.document.body;
    let closePrevented = false;
    content.props.onCloseAutoFocus({
      preventDefault() {
        closePrevented = true;
      },
    });
    assert.equal(closePrevented, true);
    assert.equal(globalThis.document.activeElement, triggerBtn);

    // 验证外部取消关闭（未触发 Radix onCloseAutoFocus）时 effect 兜底归还焦点
    globalThis.document.activeElement = triggerBtn;
    harness.render(() =>
      ApprovalDialog({
        request: null,
        onResolve: (approved) => resolved.push(approved),
      }),
    );
    harness.flushEffects();

    harness.render(() =>
      ApprovalDialog({
        request: { ...panelRequest, id: "dlg-panel-2" },
        onResolve: (approved) => resolved.push(approved),
      }),
    );
    harness.flushEffects();
    globalThis.document.activeElement = globalThis.document.body;
    harness.render(() =>
      ApprovalDialog({
        request: null,
        onResolve: (approved) => resolved.push(approved),
      }),
    );
    harness.flushEffects();
    assert.equal(globalThis.document.activeElement, triggerBtn);
  } finally {
    globalThis.document = prevDocument;
    globalThis.HTMLElement = prevHTMLElement;
  }
});

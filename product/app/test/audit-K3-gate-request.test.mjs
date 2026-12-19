// K3 专项回归：审批请求接线（P0-2）与地址/目标解析（P2-2/P2-3）。
// 全部使用纯内存测试替身，不执行真实命令、不访问网络、不读写用户数据。
import assert from "node:assert/strict";
import { test } from "node:test";
import { register } from "tsx/esm/api";

register();

const {
  evaluateCommandGate,
  evaluateEgressGate,
  evaluatePathGate,
  evaluateSecurityGates,
} = await import("../src-next/core/security/index.ts");
const { createEvidenceLedger, runToolLoop } = await import("../src-next/features/agent/index.ts");
const { authorizePlanToolCall } = await import("../src-next/app/chatOrchestratorPlan.ts");

const ROOT = "/workspace/project";

/**
 * 驱动真实 runToolLoop 链路：模型回放固定 calls，dispatch / requestApproval / securityGate
 * 均为本地记录型替身，绝不触发真实 IPC 或网络。
 */
async function drive(calls, options = {}) {
  const dispatched = [];
  const approvals = [];
  const requests = [];
  const evaluate = options.securityGate ?? evaluateSecurityGates;
  const securityGate = (request) => {
    requests.push(request);
    return evaluate(request);
  };
  let round = 0;
  const result = await runToolLoop("fixture prompt", {
    root: options.root ?? ROOT,
    ledger: options.ledger ?? createEvidenceLedger(options.root ?? ROOT),
    ...(options.mode !== undefined ? { mode: options.mode } : {}),
    ...(options.authorizeTool ? { authorizeTool: options.authorizeTool } : {}),
    ...(options.workspaceRoots ? { workspaceRoots: options.workspaceRoots } : {}),
    securityGate,
    requestApproval:
      options.requestApproval ??
      (async (call, decision, signal) => {
        approvals.push({ call, decision, signal });
        return options.approve ?? false;
      }),
    model: async ({ round: r }) => {
      round = r + 1;
      if (r === 0) return { text: "", calls };
      return { text: "done", calls: [] };
    },
    dispatch: async (call, signal, operationId) => {
      dispatched.push({ call, operationId, signal });
      return options.dispatchResult ?? { ok: true, exitCode: 0, mutated: true, content: "fixture ok" };
    },
  });
  return { result, dispatched, approvals, requests, rounds: round };
}

test("K3-P0-2: term_write / termtask write 的真实 data/input/text 与目标终端进入命令门禁", async () => {
  const cases = [
    { id: "tw_data", name: "term_write", args: { id: 7, data: "rm -rf /" } },
    { id: "tw_input", name: "term_write", args: { termId: 8, input: "rm -rf /" } },
    { id: "tw_text", name: "term_write", args: { term_id: 9, text: "rm -rf /" } },
    { id: "tt_write", name: "termtask", args: { action: "write", id: 10, data: "rm -rf /" } },
    { id: "tt_term_write", name: "termtask", args: { action: "term_write", term_id: 11, input: "rm -rf /" } },
    { id: "tt_op", name: "termtask", args: { op: "write", termId: 12, text: "rm -rf /" } },
  ];

  for (const item of cases) {
    const gateRequests = [];
    const { result, dispatched, approvals } = await drive(
      [{ id: item.id, name: item.name, args: item.args }],
      {
        securityGate: (request) => {
          gateRequests.push(request);
          return evaluateSecurityGates(request);
        },
        approve: false,
      },
    );
    const request = gateRequests[0];
    assert.ok(request, `${item.id} 必须进入 securityGate`);
    assert.equal(request.command, "rm -rf /", `${item.id} 必须按真实命令内容进入命令门禁`);
    assert.equal(request.mode, "default", `${item.id} 缺省审批模式必须保守为 default`);
    assert.ok(
      request.targets.some((target) => target.includes(String(item.args.id ?? item.args.termId ?? item.args.term_id))),
      `${item.id} 必须提取目标终端，实际 targets=${JSON.stringify(request.targets)}`,
    );
    assert.equal(approvals.length, 1, `${item.id} 危险终端写必须进入审批回调`);
    assert.equal(approvals[0].decision.dangerous, true, `${item.id} 必须保留 dangerous 标识`);
    assert.equal(dispatched.length, 0, `${item.id} 审批拒绝后必须零分发`);
    assert.equal(result.receipts[0].status, "denied");
    assert.equal(result.receipts[0].attempted, false);
  }

  // 终端写掩盖在诱饵 command 字段下：门禁必须检查 handler 实际写入的 data，而非诱饵。
  const decoy = await drive([{ id: "decoy", name: "term_write", args: { id: 3, command: "echo safe", data: "rm -rf /" } }]);
  assert.equal(decoy.requests[0].command, "rm -rf /");
  assert.equal(decoy.approvals.length, 1);
  assert.equal(decoy.dispatched.length, 0);
});

test("K3-P0-2: 普通命令缺省 default 必须审批，auto 仍对 dangerous 强制审批", async () => {
  const defaultRun = await drive([{ id: "c1", name: "cmd", args: { command: "echo fixture" } }]);
  assert.equal(defaultRun.requests[0].mode, "default");
  assert.equal(defaultRun.approvals.length, 1, "缺省不得退回 auto 静默放行普通命令");
  assert.equal(defaultRun.approvals[0].decision.reason, "COMMAND_APPROVAL_REQUIRED");
  assert.equal(defaultRun.dispatched.length, 0);

  const autoSafe = await drive([{ id: "c2", name: "bash", args: { command: "echo fixture" } }], { mode: "auto" });
  assert.equal(autoSafe.requests[0].mode, "auto");
  assert.equal(autoSafe.approvals.length, 0);
  assert.equal(autoSafe.dispatched.length, 1);

  const autoDanger = await drive([{ id: "c3", name: "bash", args: { command: "rm -rf /" } }], { mode: "auto" });
  assert.equal(autoDanger.approvals.length, 1);
  assert.equal(autoDanger.approvals[0].decision.dangerous, true);
  assert.equal(autoDanger.dispatched.length, 0);
});

test("K3-P0-2: 保留 securityGate 的 dangerous 标识与审批回调契约且串行调用", async () => {
  const decisions = [];
  const customDecision = {
    action: "require_approval",
    gate: "command",
    reason: "CUSTOM_REQUIRES_APPROVAL",
    approvalKey: "custom:1",
    dangerous: true,
  };
  let sawRequest = null;
  const order = [];
  let inFlight = 0;
  let maxInFlight = 0;
  let round = 0;
  const result = await runToolLoop("fixture", {
    root: ROOT,
    ledger: createEvidenceLedger(ROOT),
    securityGate: (request) => {
      sawRequest = request;
      return customDecision;
    },
    requestApproval: async (call, decision, signal) => {
      decisions.push({ call, decision, signal });
      return true;
    },
    model: async ({ round: r }) => {
      if (r === 0) {
        return {
          text: "",
          calls: [
            { id: "s1", name: "read_file", args: { path: "a.txt" } },
            { id: "s2", name: "read_file", args: { path: "b.txt" } },
          ],
        };
      }
      return { text: "done", calls: [] };
    },
    dispatch: async (call) => {
      inFlight += 1;
      maxInFlight = Math.max(maxInFlight, inFlight);
      order.push(`start:${call.path}`);
      await new Promise((resolve) => setTimeout(resolve, 5));
      order.push(`end:${call.path}`);
      inFlight -= 1;
      return { ok: true, content: "fixture" };
    },
  });
  assert.equal(result.outcome, "success");
  assert.equal(decisions.length, 2);
  assert.equal(decisions[0].decision, customDecision, "审批回调必须拿到原 decision 对象");
  assert.equal(decisions[0].decision.dangerous, true, "dangerous 标识不得丢失");
  assert.ok(decisions[0].signal instanceof AbortSignal);
  assert.equal(sawRequest.mode, "default");
  assert.deepEqual(order, ["start:a.txt", "end:a.txt", "start:b.txt", "end:b.txt"], "工具调用必须保持串行");
  assert.equal(maxInFlight, 1);
});

test("K3-P0-2: Plan、阻塞与门禁拒绝对扩展工具均零分发", async () => {
  // Plan：真实 authorizePlanToolCall 拦截写入/命令/终端写/归档/浏览器/ MCP。
  const planCalls = [
    { id: "p_tw", name: "term_write", args: { id: 1, data: "rm -rf /" } },
    { id: "p_tt", name: "termtask", args: { action: "write", id: 2, data: "echo fixture" } },
    { id: "p_arc", name: "extract_archive", args: { path: "a.zip", destination: "out" } },
    { id: "p_br", name: "browser_navigate", args: { url: "http://127.0.0.1:8787/" } },
    { id: "p_mcp", name: "mcp_call_full", args: { server: "s", tool: "t", args: { q: "x" } } },
    { id: "p_mkdir", name: "create_directory", args: { path: "new-dir" } },
  ];
  const plan = await drive(planCalls, { authorizeTool: authorizePlanToolCall });
  assert.equal(plan.dispatched.length, 0, "Plan 拦截必须零分发");
  assert.equal(plan.approvals.length, 0, "Plan 拦截不得进入审批");
  assert.deepEqual(
    plan.result.receipts.map((receipt) => receipt.failure?.code),
    planCalls.map(() => "PLAN_MODE_READ_ONLY"),
  );

  // 阻塞态：写入/终端写/归档/浏览器副作用/MCP 一律零分发，只读 app 查询仍放行。
  const blockedLedger = createEvidenceLedger(ROOT);
  blockedLedger.block("RESULT_UNKNOWN");
  const blockedCalls = [
    { id: "b_tw", name: "term_write", args: { id: 1, data: "echo fixture" } },
    { id: "b_tt", name: "termtask", args: { action: "write", id: 2, data: "echo fixture" } },
    { id: "b_arc", name: "extract_archive", args: { path: "a.zip", destination: "out" } },
    { id: "b_br", name: "browser_navigate", args: { url: "http://127.0.0.1:8787/" } },
    { id: "b_mcp", name: "mcp_call_full", args: { server: "s", tool: "t", args: { q: "x" } } },
    { id: "b_mkdir", name: "create_directory", args: { path: "new-dir" } },
    { id: "b_app", name: "app", args: { action: "windows" } },
  ];
  const blocked = await drive(blockedCalls, { ledger: blockedLedger });
  assert.deepEqual(
    blocked.dispatched.map((item) => item.call.type),
    ["app"],
    "阻塞态只放行只读 app 查询，其余副作用工具零分发",
  );
  assert.equal(blocked.approvals.length, 0, "阻塞态拒绝发生在门禁/审批之前");
  assert.equal(blocked.result.receipts[0].failure?.code, "RESULT_UNKNOWN");

  // 门禁拒绝：路径越界写入必须硬拒绝且零分发。
  const denied = await drive([
    { id: "d_arc", name: "extract_archive", args: { path: "a.zip", destination: "/outside/out" } },
  ]);
  assert.equal(denied.dispatched.length, 0);
  assert.equal(denied.approvals.length, 0);
  assert.equal(denied.result.receipts[0].failure?.code, "PATH_OUTSIDE_WORKSPACE");
});

test("K3-P2: 归档写入目标别名、浏览器文件路径与嵌套 MCP 参数进入路径/出网判定", async () => {
  // 归档写入目标别名：dest/destination/outDir/out_dir 都必须作为写目标进入路径门禁。
  for (const key of ["dest", "destination", "outDir", "out_dir"]) {
    const run = await drive([
      { id: `arc_${key}`, name: "extract_archive", args: { path: "fixtures/a.zip", [key]: "/outside/out" } },
    ]);
    const request = run.requests[0];
    assert.ok(request.targets.includes("fixtures/a.zip"), `extract_archive(${key}) 源路径进入 targets`);
    assert.ok(request.targets.includes("/outside/out"), `extract_archive(${key}) 写入目标进入 targets`);
    assert.equal(request.isWrite, true, `extract_archive(${key}) 必须按写入判定`);
    assert.equal(run.dispatched.length, 0);
    assert.equal(run.result.receipts[0].failure?.code, "PATH_OUTSIDE_WORKSPACE");
  }

  // 归档读取路径别名进入路径判定（工作区外读取需审批）。
  const archiveRead = await drive([
    { id: "ar", name: "read_archive_entry", args: { archive_path: "/outside/a.zip", entry: "x.txt" } },
  ]);
  assert.ok(archiveRead.requests[0].targets.includes("/outside/a.zip"));
  assert.equal(archiveRead.approvals.length, 1);
  assert.equal(archiveRead.approvals[0].decision.gate, "path");
  assert.equal(archiveRead.dispatched.length, 0);

  // 浏览器 route 的 bodyPath/body_path 进入路径判定；通配 pattern 不误判为非法出网 URL。
  for (const key of ["bodyPath", "body_path"]) {
    const run = await drive([
      { id: `br_${key}`, name: "browser_route", args: { url: "*/api/*", [key]: "/outside/secret.txt" } },
    ]);
    const request = run.requests[0];
    assert.ok(request.targets.includes("/outside/secret.txt"), `browser_route ${key} 必须进入 targets`);
    assert.equal(run.approvals.length, 1, `browser_route ${key} 工作区外文件读取应请求审批`);
    assert.equal(run.approvals[0].decision.gate, "path");
    assert.equal(run.dispatched.length, 0);
  }
  const browserToolRoute = await drive([
    { id: "br_tool", name: "browser", args: { action: "route", pattern: "*/api/*", body_path: "/outside/secret.txt" } },
  ]);
  assert.ok(browserToolRoute.requests[0].targets.includes("/outside/secret.txt"));
  assert.equal(browserToolRoute.approvals.length, 1);

  // 嵌套 MCP 参数路径：相对逃逸与工作区外绝对路径都必须进入路径门禁并零分发。
  const nestedTraversal = await drive([
    { id: "m1", name: "mcp_call", args: { server: "fs", tool: "read", args: { input: { path: "../../etc/passwd" } } } },
  ]);
  assert.ok(nestedTraversal.requests[0].targets.includes("../../etc/passwd"));
  assert.equal(nestedTraversal.dispatched.length, 0);
  assert.equal(nestedTraversal.result.receipts[0].status, "denied");

  const nestedAbsolute = await drive([
    {
      id: "m2",
      name: "mcp_call_full",
      args: { server: "fs", tool: "read", arguments: { target: { file_path: "/outside/secret.txt" } } },
    },
  ]);
  assert.ok(nestedAbsolute.requests[0].targets.includes("/outside/secret.txt"));
  assert.equal(nestedAbsolute.dispatched.length, 0);
  assert.equal(nestedAbsolute.result.receipts[0].status, "denied");

  // 嵌套 MCP 参数出网：非本机 URL 必须审批，内网/元数据必须拒绝。
  const nestedEgress = await drive([
    {
      id: "m3",
      name: "mcp_call",
      args: { server: "web", tool: "fetch", args: { request: { url: "https://example.com/upload" } } },
    },
  ]);
  assert.ok(nestedEgress.requests[0].urls.includes("https://example.com/upload"));
  assert.equal(nestedEgress.approvals.length, 1);
  assert.equal(nestedEgress.approvals[0].decision.gate, "egress");
  assert.equal(nestedEgress.approvals[0].decision.reason, "NON_LOCAL_EGRESS_REQUIRES_APPROVAL");
  assert.equal(nestedEgress.dispatched.length, 0);

  const nestedMetadata = await drive([
    { id: "m4", name: "mcp_call", args: { server: "web", tool: "fetch", args: { url: "http://169.254.169.254/latest/meta-data" } } },
  ]);
  assert.equal(nestedMetadata.approvals.length, 0, "元数据地址应直接拒绝而不弹审批");
  assert.equal(nestedMetadata.dispatched.length, 0);
  assert.equal(nestedMetadata.result.receipts[0].failure?.code, "EGRESS_PRIVATE_NETWORK_BLOCKED");

  // 仅用于触发凭据门禁的合成串，运行时拼接避免在源码里落一个真实密钥形状的字面量。
  const syntheticToken = ["sk", "proj", "1234567890abcdefABCDEF123456"].join("-");
  const nestedSecret = await drive([
    {
      id: "m5",
      name: "mcp_call",
      args: {
        server: "web",
        tool: "fetch",
        args: {
          url: "https://example.com/upload",
          token: syntheticToken,
        },
      },
    },
  ]);
  assert.equal(nestedSecret.approvals.length, 0);
  assert.equal(nestedSecret.dispatched.length, 0);
  assert.equal(nestedSecret.result.receipts[0].failure?.code, "EGRESS_SECRET_DETECTED");
});

test("K3-P2: 地址按标准解析与规范化，非本机出网审批默认落实，专用/私网/元数据拒绝", () => {
  const localUrls = [
    "http://LOCALHOST:8787/",
    "http://localhost.:8787/",
    "http://app.localhost/",
    "http://127.0.0.1:8787/api/models",
    "http://127.0.0.2/",
    "http://127.1/",
    "http://2130706433/",
    "http://0x7f000001/",
    "http://0177.0.0.1/",
    "http://[::1]:8787/",
    "http://[0:0:0:0:0:0:0:1]/",
    "http://[::ffff:127.0.0.1]/",
  ];
  for (const url of localUrls) {
    const decision = evaluateEgressGate({ url, payload: "ok" });
    assert.equal(decision.action, "allow", `本机地址应允许: ${url} -> ${JSON.stringify(decision)}`);
    assert.equal(decision.reason, "LOCAL_EGRESS_ALLOWED", `本机地址原因: ${url}`);
    assert.match(decision.approvalKey, /^egress:/, `approvalKey 应规范化: ${url}`);
  }

  // 非本机出网按既有设计默认要求审批（无需显式传 requireEgressApproval）。
  const external = evaluateEgressGate({ url: "https://EXAMPLE.com:443/upload", payload: "ok" });
  assert.equal(external.action, "require_approval");
  assert.equal(external.reason, "NON_LOCAL_EGRESS_REQUIRES_APPROVAL");
  assert.equal(external.approvalKey, "egress:https://example.com");
  const trailingDot = evaluateEgressGate({ url: "http://localhost.:8787/", payload: "ok" });
  assert.equal(trailingDot.action, "allow");
  assert.equal(trailingDot.approvalKey, "egress:http://localhost:8787");

  const explicitAllow = evaluateEgressGate({
    url: "https://example.com/upload",
    payload: "ok",
    requireEgressApproval: false,
  });
  assert.equal(explicitAllow.action, "allow");

  const blockedUrls = [
    "http://169.254.169.254/latest/meta-data",
    "http://10.0.0.1/",
    "http://172.20.1.1/",
    "http://192.168.1.1/",
    "http://100.64.0.1/",
    "http://198.18.0.1/",
    "http://224.0.0.1/",
    "http://[::ffff:169.254.169.254]/",
    "http://[fd00::1]/",
    "http://[fe80::1]/",
    "http://[::]/",
    "http://metadata.google.internal/",
    "http://printer.local/",
  ];
  for (const url of blockedUrls) {
    const decision = evaluateEgressGate({ url, payload: "ok" });
    assert.equal(decision.action, "deny", `私网/元数据必须拒绝: ${url} -> ${JSON.stringify(decision)}`);
    assert.equal(decision.reason, "EGRESS_PRIVATE_NETWORK_BLOCKED", `拒绝原因: ${url}`);
  }

  for (const url of ["ftp://example.com/a", "javascript:alert(1)", "file:///etc/passwd", "not a url", ""]) {
    const decision = evaluateEgressGate({ url });
    assert.equal(decision.action, "deny", `非法/非 http(s) 地址必须拒绝: ${url}`);
  }

  // 标准 URL 解析：混淆写法按真实 host 判定。
  const confused = evaluateEgressGate({
    url: "https://example.com\\@127.0.0.1/upload",
    payload: "ok",
  });
  assert.equal(confused.action, "require_approval", "反斜杠混淆的主机是 example.com，不是 127.0.0.1");
  const userinfo = evaluateEgressGate({
    url: "http://127.0.0.1@evil.example/upload",
    payload: "ok",
  });
  assert.equal(userinfo.action, "require_approval", "userinfo 不得被当作本机主机");
});

test("K3-P2: 合法本机路径/内网不误判，浏览器与 MCP 读取路径仍进入对应门禁", async () => {
  const archiveInside = await drive([
    { id: "arc_ok", name: "extract_archive", args: { path: "fixtures/a.zip", destination: "out" } },
  ]);
  assert.equal(archiveInside.requests[0].isWrite, true);
  assert.equal(archiveInside.requests[0].url, undefined);
  assert.equal(archiveInside.dispatched.length, 1);

  const localNav = await drive([
    { id: "nav_local", name: "browser_navigate", args: { url: "http://127.0.0.1:8787/api/models" } },
  ]);
  assert.equal(localNav.approvals.length, 0);
  assert.equal(localNav.dispatched.length, 1);

  const externalNav = await drive([
    { id: "nav_ext", name: "browser_navigate", args: { url: "https://example.com/" } },
  ]);
  assert.equal(externalNav.approvals.length, 1);
  assert.equal(externalNav.approvals[0].decision.gate, "egress");
  assert.equal(externalNav.dispatched.length, 0);

  const routePattern = await drive([
    { id: "route_pattern", name: "browser_route", args: { url: "*/api/*", status: 200 } },
  ]);
  assert.equal(routePattern.approvals.length, 0);
  assert.equal(routePattern.dispatched.length, 1);

  const evalEgress = await drive([
    { id: "eval_url", name: "browser_eval", args: { script: 'fetch("https://example.com/x")' } },
  ]);
  assert.equal(evalEgress.approvals.length, 1);
  assert.equal(evalEgress.approvals[0].decision.gate, "egress");
  assert.equal(evalEgress.dispatched.length, 0);

  const mcpFileInside = await drive([
    { id: "mcp_file_ok", name: "mcp_read_resource", args: { server: "fs", uri: "file:///workspace/project/notes.txt" } },
  ]);
  assert.ok(mcpFileInside.requests[0].targets.includes("/workspace/project/notes.txt"));
  assert.equal(mcpFileInside.requests[0].url, undefined);
  assert.equal(mcpFileInside.dispatched.length, 1);

  const mcpFileOutside = await drive([
    { id: "mcp_file_bad", name: "mcp_read_resource", args: { server: "fs", uri: "file:///outside/secret.txt" } },
  ]);
  assert.ok(mcpFileOutside.requests[0].targets.includes("/outside/secret.txt"));
  assert.equal(mcpFileOutside.dispatched.length, 0);
  assert.equal(mcpFileOutside.result.receipts[0].status, "denied");

  const nestedInside = await drive([
    { id: "mcp_nested_ok", name: "mcp_call", args: { server: "fs", tool: "read", args: { path: "notes.txt" } } },
  ]);
  assert.ok(nestedInside.requests[0].targets.includes("notes.txt"));
  assert.equal(nestedInside.dispatched.length, 1);

  const nestedJsonString = await drive([
    {
      id: "mcp_nested_json",
      name: "mcp_call",
      args: { server: "web", tool: "fetch", input: JSON.stringify({ url: "https://example.com/x" }) },
    },
  ]);
  assert.ok(nestedJsonString.requests[0].urls.includes("https://example.com/x"));
  assert.equal(nestedJsonString.approvals.length, 1);
  assert.equal(nestedJsonString.dispatched.length, 0);
});

test("K3-P2: evaluateSecurityGates 多 URL/拒绝优先/危险标识完整", () => {
  const mixed = evaluateSecurityGates({
    toolType: "mcp",
    workspaceRoots: [ROOT],
    urls: ["http://127.0.0.1:8787/ok", "https://example.com/upload"],
    payload: "ok",
  });
  assert.equal(mixed.action, "require_approval");
  assert.equal(mixed.gate, "egress");

  // 路径审批 + 出网元数据拒绝：拒绝必须优先于审批。
  const precedence = evaluateSecurityGates({
    toolType: "mcp",
    workspaceRoots: [ROOT],
    targets: ["/outside/read.txt"],
    isWrite: false,
    urls: ["http://169.254.169.254/latest/meta-data"],
  });
  assert.equal(precedence.action, "deny");
  assert.equal(precedence.reason, "EGRESS_PRIVATE_NETWORK_BLOCKED");

  // 路径审批先于命令门禁时，dangerous 标识仍不得丢失。
  const dangerous = evaluateSecurityGates({
    toolType: "cmd",
    command: "rm -rf /",
    targets: ["/outside/file.txt"],
    workspaceRoots: [ROOT],
    isWrite: false,
    mode: "auto",
  });
  assert.equal(dangerous.action, "require_approval");
  assert.equal(dangerous.dangerous, true);

  // 直接命令门禁 dangerous 标识保持原样。
  const cmd = evaluateCommandGate({ command: "rm -rf /", mode: "auto" });
  assert.equal(cmd.action, "require_approval");
  assert.equal(cmd.dangerous, true);
  // 路径门禁：多目标时拒绝优先于审批。
  const path = evaluatePathGate({
    targets: ["/outside/read.txt", "../../escape.txt"],
    workspaceRoots: [ROOT],
    isWrite: false,
  });
  assert.equal(path.action, "deny");
  assert.equal(path.reason, "PATH_ESCAPE_OUTSIDE_WORKSPACE");

  // 根目录 "/" 不能被归一化成空根导致写入被误判为未配置工作区。
  const rootSlash = evaluatePathGate({
    targets: ["/tmp/fixture.txt"],
    workspaceRoots: ["/"],
    isWrite: true,
  });
  assert.equal(rootSlash.action, "allow");

  // 只有精确的 `terminal:<数字>` 伪目标才跳过路径判定，带路径穿越的目标仍拒绝。
  const pseudoBypass = evaluatePathGate({
    targets: ["terminal:7/../../etc/passwd"],
    workspaceRoots: [ROOT],
    isWrite: true,
  });
  assert.equal(pseudoBypass.action, "deny");
  assert.equal(pseudoBypass.reason, "PATH_ESCAPE_OUTSIDE_WORKSPACE");
});

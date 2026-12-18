import { describe, test } from "node:test";
import assert from "node:assert/strict";
import { register } from "tsx/esm/api";

register();

const {
  evaluateSecurityGates,
} = await import("../src-next/core/security/index.ts");

const {
  classifyTermtaskResult,
  createEvidenceLedger,
  inspectReceipt,
  isDocOnlyWrite,
  isExecutionUnknown,
  isReadOnlyQueryCall,
  isTermtaskStarting,
  normalizeTermtaskResult,
  runToolLoop,
  workspaceMutationFor,
} = await import("../src-next/features/agent/index.ts");

const {
  AutoResumeGuard,
  buildAutoHandoffPacket,
  canAutoHandoff,
  createWave3ContextHost,
  detectSecretCategory,
  handoffModelLimit,
  manualPersistenceAllowed,
  scanCredentialBeforePersist,
} = await import("../src-next/features/context/index.ts");

const {
  buildAuxCompactRequest,
  GatewayClient,
  REASONING_KEYS_TO_STRIP,
} = await import("../src-next/core/gateway/index.ts");

const {
  computeAutoCompactWindow,
  replayTranscriptToMessages,
  resolveEffectiveContextWindow,
} = await import("../src-next/features/chat/engine/index.ts");

const {
  SnapshotManager,
  slimStreamDraftPayload,
} = await import("../src-next/core/storage/index.ts");

const {
  parseCardFence,
  sanitizeHref,
} = await import("../src-next/features/chat/cards/cardParser.ts");

const {
  parseMarkdown,
} = await import("../src-next/features/chat/markdown/markdownParser.ts");

// ============================================================================
// 矩阵 1：交付防假完成与 scratch 隔离
// ============================================================================
describe("Matrix 1: delivery anti-fake-completion & scratch isolation", () => {
  const WS_ROOT = "/workspace/openlumind";

  test("1.1 纯工作区源码修改缺测试 -> CHECK_MISSING", () => {
    const ledger = createEvidenceLedger(WS_ROOT);
    const ticket = ledger.start();
    ledger.record(ticket, null, true, false, { docOnly: false });

    const gate = ledger.evaluateCompletionGate();
    assert.equal(gate.allow, false);
    assert.equal(gate.status, "CHECK_MISSING");
    assert.equal(gate.verification, "unverified");
  });

  test("1.2 外部 scratch 写入 -> 不武装验证义务 (pass)", async () => {
    const scratchPath = "/tmp/ol-scratch/notes.ts";
    const mutated = await workspaceMutationFor(
      { type: "write", path: scratchPath },
      true,
      {
        roots: [WS_ROOT],
        resolveTargets: async (_roots, targets) =>
          targets.map(() => ({ inside: false, known: true })),
      },
    );
    assert.equal(mutated, false, "外部 scratch 写入不得判定为工作区净变化");

    const ledger = createEvidenceLedger(WS_ROOT);
    const ticket = ledger.start();
    ledger.record(ticket, null, mutated, false, { docOnly: false });
    ledger.recordExternalMutation([scratchPath]);

    const gate = ledger.evaluateCompletionGate();
    assert.equal(gate.allow, true);
    assert.equal(gate.status, "pass");
    assert.deepEqual(ledger.externalMutations(), [scratchPath]);
  });

  test("1.3 纯图片/文档交付经 agent_artifact_probe 验证合法 -> pass", () => {
    const imgCall = { type: "write", path: "assets/diagram.png" };
    assert.equal(isDocOnlyWrite(imgCall), true);

    const ledger = createEvidenceLedger(WS_ROOT);
    const ticket = ledger.start();
    ledger.record(ticket, null, true, false, { docOnly: true });

    // 尚未探针核验前仍缺证据
    assert.equal(ledger.evaluateCompletionGate().status, "CHECK_MISSING");

    const verifyTicket = ledger.start();
    ledger.replaceArtifact(verifyTicket, {
      status: "verified",
      files: [
        {
          path: "assets/diagram.png",
          sha256: "a".repeat(64),
          bytes: 4096,
        },
      ],
    });

    const gate = ledger.evaluateCompletionGate();
    assert.equal(gate.allow, true);
    assert.equal(gate.status, "pass");
    assert.equal(gate.verification, "verified");
  });

  test("1.4 截断/损坏图片或源码+图片混改缺源码测试 -> 仍拦 ARTIFACT_MISMATCH / CHECK_MISSING", () => {
    // 场景 A：损坏/空字节图片（bytes=0）或 invalid 状态
    const ledgerBadImg = createEvidenceLedger(WS_ROOT);
    const t1 = ledgerBadImg.start();
    ledgerBadImg.record(t1, null, true, false, { docOnly: true });
    ledgerBadImg.replaceArtifact(ledgerBadImg.start(), {
      status: "verified",
      files: [{ path: "assets/broken.png", sha256: "b".repeat(64), bytes: 0 }],
    });
    assert.equal(ledgerBadImg.evaluateCompletionGate().allow, false);
    assert.equal(ledgerBadImg.evaluateCompletionGate().status, "CHECK_MISSING");

    ledgerBadImg.replaceArtifact(ledgerBadImg.start(), {
      status: "invalid",
      problem: "truncated png",
      files: [],
    });
    assert.equal(ledgerBadImg.evaluateCompletionGate().allow, false);
    assert.equal(ledgerBadImg.evaluateCompletionGate().status, "ARTIFACT_MISMATCH");

    // 场景 B：源码 + 图片混改但缺源码测试，即便图片 artifact 验证合法，仍拦 CHECK_MISSING
    const ledgerMixed = createEvidenceLedger(WS_ROOT);
    const tCode = ledgerMixed.start();
    ledgerMixed.record(tCode, null, true, false, { docOnly: false });
    const tDoc = ledgerMixed.start();
    ledgerMixed.record(tDoc, null, true, false, { docOnly: true });
    ledgerMixed.replaceArtifact(ledgerMixed.start(), {
      status: "verified",
      files: [{ path: "assets/diagram.png", sha256: "c".repeat(64), bytes: 2048 }],
    });

    const mixedGate = ledgerMixed.evaluateCompletionGate();
    assert.equal(mixedGate.allow, false);
    assert.equal(mixedGate.status, "CHECK_MISSING");
  });
});

// ============================================================================
// 矩阵 2：termtask 启动态与阻塞态 fail-closed
// ============================================================================
describe("Matrix 2: termtask not_started & blocked-state fail-closed", () => {
  const WS_ROOT = "/workspace/openlumind";

  test("2.1 not_started 永不判 RESULT_UNKNOWN、永不判有效证据 (CHECK_UNAVAILABLE)、pendingStart 拦完成", () => {
    const starting = {
      status: "not_started",
      running: false,
      completed: false,
      termtaskStarting: true,
      shellExited: false,
      ok: false,
    };
    assert.equal(isTermtaskStarting(starting), true);
    assert.equal(isExecutionUnknown(starting), false, "not_started 永不判 RESULT_UNKNOWN");

    const cls = classifyTermtaskResult(starting);
    assert.equal(cls.kind, "starting");
    assert.equal(cls.executionUnknown, false);
    assert.equal(cls.checkReason, "CHECK_UNAVAILABLE");
    assert.equal(cls.blocksCompletion, true);

    const normalized = normalizeTermtaskResult({ status: "not_started", ok: true });
    assert.equal(normalized.termtaskStarting, true);
    assert.equal(normalized.ok, false);

    const inspected = inspectReceipt(
      { type: "termtask", command: "npm test" },
      starting,
      WS_ROOT,
    );
    assert.ok(inspected);
    assert.equal(inspected.reason, "CHECK_UNAVAILABLE");

    const ledger = createEvidenceLedger(WS_ROOT);
    ledger.pendingStart();
    const gate = ledger.evaluateCompletionGate();
    assert.equal(gate.allow, false);
    assert.equal(gate.status, "CHECK_UNAVAILABLE");
    assert.equal(gate.startPending, true);
  });

  test("2.2 shell_exited / result == null 锁 RESULT_UNKNOWN", () => {
    assert.equal(isExecutionUnknown(null), true);
    assert.equal(isExecutionUnknown({ status: "shell_exited" }), true);
    assert.equal(isExecutionUnknown({ shellExited: true, termtaskStarting: true }), true);

    const nullCls = classifyTermtaskResult(null);
    assert.equal(nullCls.executionUnknown, true);
    assert.equal(nullCls.checkReason, "RESULT_UNKNOWN");

    const exitedCls = classifyTermtaskResult({ status: "shell_exited", shellExited: true });
    assert.equal(exitedCls.executionUnknown, true);
    assert.equal(exitedCls.checkReason, "RESULT_UNKNOWN");
  });

  test("2.3 阻塞态下写入/命令/脚本 fail-closed，app(apps/windows) 只读查询放行", async () => {
    assert.equal(isReadOnlyQueryCall({ type: "app", action: "apps" }), true);
    assert.equal(isReadOnlyQueryCall({ type: "app", action: "windows" }), true);
    assert.equal(isReadOnlyQueryCall({ type: "write", path: "a.ts" }), false);
    assert.equal(isReadOnlyQueryCall({ type: "cmd", command: "npm test" }), false);
    assert.equal(isReadOnlyQueryCall({ type: "workflow", op: "run" }), false);

    const writeGate = evaluateSecurityGates({
      toolType: "write",
      targets: [`${WS_ROOT}/a.ts`],
      workspaceRoots: [WS_ROOT],
      isWrite: true,
      isReadOnly: false,
      blockedReason: "RESULT_UNKNOWN",
    });
    assert.equal(writeGate.action, "deny");
    assert.equal(writeGate.reason, "RESULT_UNKNOWN");

    const cmdGate = evaluateSecurityGates({
      toolType: "cmd",
      command: "echo hi",
      isWrite: false,
      isReadOnly: false,
      blockedReason: "RESULT_UNKNOWN",
    });
    assert.equal(cmdGate.action, "deny");
    assert.equal(cmdGate.reason, "RESULT_UNKNOWN");

    const appAppsGate = evaluateSecurityGates({
      toolType: "app",
      isWrite: false,
      isReadOnly: isReadOnlyQueryCall({ type: "app", action: "apps" }),
      blockedReason: "RESULT_UNKNOWN",
    });
    assert.equal(appAppsGate.action, "allow");

    // 端到端验证 runToolLoop 在阻塞态下拦截写入/命令并放行 app(windows)
    const ledger = createEvidenceLedger(WS_ROOT);
    ledger.block("RESULT_UNKNOWN");
    const dispatched = [];
    let round = 0;
    const loopResult = await runToolLoop("检查窗口", {
      root: WS_ROOT,
      ledger,
      model: async () => {
        round += 1;
        if (round === 1) {
          return {
            text: "",
            calls: [
              { id: "c1", name: "write", args: { path: "a.ts", content: "x" } },
              { id: "c2", name: "app", args: { action: "windows" } },
            ],
          };
        }
        return { text: "done", calls: [] };
      },
      dispatch: async (call) => {
        dispatched.push(call.type);
        return { ok: true };
      },
    });
    assert.deepEqual(dispatched, ["app"], "阻塞态下仅应放行只读 app 查询");
    assert.equal(loopResult.gate.allow, false);
    assert.equal(loopResult.gate.status, "RESULT_UNKNOWN");
  });

  test("2.4 revoke 首因锁定不覆盖 RESULT_UNKNOWN", () => {
    const ledger = createEvidenceLedger(WS_ROOT);
    ledger.block("RESULT_UNKNOWN");
    ledger.block("REVOKE");
    assert.equal(ledger.blockedReason(), "RESULT_UNKNOWN");

    const gate = ledger.evaluateCompletionGate();
    assert.equal(gate.allow, false);
    assert.equal(gate.status, "RESULT_UNKNOWN");
    assert.equal(gate.blockedReason, "RESULT_UNKNOWN");
  });
});

// ============================================================================
// 矩阵 3：Wave3 记忆/技能门控与 M1/M2/M4
// ============================================================================
describe("Matrix 3: Wave3 memory/skill gates & M1/M2/M4", () => {
  function makeHost(overrides = {}) {
    const settings = {
      productDocs: true,
      autoMemoryExtraction: true,
      autoSkillCrystallize: true,
      ...(overrides.settings ?? {}),
    };
    return createWave3ContextHost({
      setting: (k) => settings[k],
      memoryEnabled: () => settings.autoMemoryExtraction === true,
      refreshSettings: async () => {},
      invoke: async () => ({ enabled: false }),
      request: async () => ({ ok: true, context: "product-info", diagnostics: [] }),
      notify: () => {},
      toolName: (c) => c.type,
      succeeded: (_c, r) => Boolean((r)?.ok ?? true),
      hostFeatureFlags: overrides.hostFeatureFlags,
    });
  }

  test("3.1 纠偏本轮不污染长期规则", async () => {
    const host = makeHost();
    const session = { id: "s-corr", project: "/ws/proj", _runGen: 1 };
    const snap = await host.prepare(session, "你之前记错了，那个端口不是 8080");
    assert.equal(snap?.noRecall, true);
    assert.equal(host.recallAllowed(session), false);

    let factoryCalled = 0;
    const runner = host.automaticFactory(
      () => ({
        afterRun: () => {
          factoryCalled += 1;
          return "ok";
        },
      }),
      {},
      "memory",
    );
    const out = runner.afterRun(session, {});
    assert.equal(out, "skip:context-policy");
    assert.equal(factoryCalled, 0, "纠偏本轮不得触发自动记忆提取");
  });

  test("3.2 保存/遗忘词识别（含禁止词与引号/代码块隔离）", () => {
    assert.equal(manualPersistenceAllowed("请记住我偏好用 pnpm", { type: "memory" }), true);
    assert.equal(manualPersistenceAllowed("请忘掉之前记住的测试账号", { type: "memory" }), true);
    assert.equal(manualPersistenceAllowed("不要保存这个密码进记忆", { type: "memory" }), false);
    assert.equal(manualPersistenceAllowed("你还记得我上次说的吗？", { type: "memory" }), false);
    assert.equal(manualPersistenceAllowed("请帮我记住这个规范", { type: "memory" }), true);
    assert.equal(manualPersistenceAllowed("把这个流程沉淀为一个技能", { type: "saveskill" }), true);
    assert.equal(
      manualPersistenceAllowed('`请记住` 只是代码里的字符串', { type: "memory" }),
      false,
    );
  });

  test("3.3 换轮不丢未落盘批次且去重生效", async () => {
    const host = makeHost();
    const session = { id: "s-m2", project: "/ws/proj", _runGen: 1 };
    const writes = [];
    const batch = [];

    const runner = host.automaticFactory(
      (deps) => ({
        afterRun: async (_sess, opts) => {
          batch.push(opts.item);
          if (opts.flush) {
            for (const entry of batch) {
              await deps.writeText(entry.path, entry.content);
            }
          }
          return "batched";
        },
      }),
      {
        writeText: async (path, content) => {
          writes.push({ path, content });
        },
      },
      "memory",
    );

    await host.prepare(session, "第一轮普通任务，请帮我分析架构");
    await runner.afterRun(session, { item: { path: "prefs.md", content: "use strict mode" }, flush: false });

    await host.prepare(session, "第二轮继续分析模块依赖关系");
    await runner.afterRun(session, { item: { path: "prefs.md", content: "use strict mode" }, flush: true });

    assert.equal(batch.length, 2, "换轮不得丢失上一轮未落盘批次");
    assert.equal(writes.length, 1, "相同路径与内容去重后仅写入 1 次");
  });

  test("3.4 含 API Key / Token / 私钥内容写入记忆或技能被彻底拦截且不回显原文", async () => {
    const secrets = [
      "sk-proj-1234567890abcdef1234567890abcdef",
      "ghp_1234567890abcdefghij1234567890",
      "-----BEGIN RSA PRIVATE KEY-----\nMIIEowIBAAKCAQEA",
      "Bearer eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJzdWIiOiIxMjMifQ.signature123",
    ];

    for (const secret of secrets) {
      assert.ok(detectSecretCategory(secret), "应识别出凭据类别");
      const scan = scanCredentialBeforePersist(secret);
      assert.equal(scan.blocked, true);
      assert.ok(scan.reason && !scan.reason.includes(secret.slice(0, 12)), "reason 不得回显秘钥原文");
    }

    const host = makeHost();
    const session = { id: "s-sec", project: "/ws/proj", _runGen: 1 };
    await host.prepare(session, "总结本轮配置约定与调试经验");

    let persisted = 0;
    const memRunner = host.automaticFactory(
      (deps) => ({
        afterRun: () => deps.writeText("token.md", `api_key=${secrets[0]}`),
      }),
      { writeText: async () => { persisted += 1; } },
      "memory",
    );
    await assert.rejects(
      () => memRunner.afterRun(session, {}),
      (err) => {
        assert.ok(!String(err.message).includes(secrets[0]));
        return true;
      },
    );

    const skillRunner = host.automaticFactory(
      (deps) => ({
        afterRun: () => deps.writeSkillFile("my-skill", "SKILL.md", secrets[2]),
      }),
      { writeSkillFile: async () => { persisted += 1; } },
      "skill",
    );
    await assert.rejects(
      () => skillRunner.afterRun(session, {}),
      (err) => {
        assert.ok(!String(err.message).includes("MIIEowIBAAKCAQEA"));
        return true;
      },
    );
    assert.equal(persisted, 0, "含凭据内容绝对不得落盘");
  });

  test("3.5 productDocs 宿主 false 覆盖本地 true", async () => {
    const host = makeHost({
      settings: { productDocs: true },
      hostFeatureFlags: () => ({ productDocs: false }),
    });
    assert.equal(host.flags().productDocs, false);

    const session = { id: "s-pd", project: "/ws/proj", _runGen: 1 };
    await host.prepare(session, "OpenLumind 当前支持什么功能？");
    const block = await host.productBlock({
      userText: "OpenLumind 当前支持什么功能？",
      session,
    });
    assert.equal(block.text, "");
    assert.equal(block.why, "");
  });
});

// ============================================================================
// 矩阵 4：压缩窗口、自动交接与 24h/2 次恢复上限
// ============================================================================
describe("Matrix 4: compact window, auto-handoff opt-in & 24h/2 resume cap", () => {
  test("4.1 自定义模型 reportedContext: 960000 正确识别与自动窗口夹紧", () => {
    assert.equal(handoffModelLimit("custom-pro2"), 128_000, "o\\d 不能误匹配 pro2");
    assert.equal(handoffModelLimit("demo1"), 128_000, "o\\d 不能误匹配 demo1");

    const effective = resolveEffectiveContextWindow({
      model: "workbuddy/hy4flash-free",
      customModelId: "custom:hy4flash",
      reportedContext: 960_000,
    });
    assert.equal(effective, 960_000);

    const compactAt = computeAutoCompactWindow(effective);
    assert.equal(compactAt, 320_000, "960k * 0.35 = 336k 须夹紧到 320k 上限");
    assert.equal(computeAutoCompactWindow(100_000), 128_000, "小窗口须夹紧到 128k 下限");
  });

  test("4.2 x-ide-aux: compact 剥离 tools 与 12 推理键且最多重试 1 次", async () => {
    const dirtyBody = {
      model: "workbuddy/hy4flash-free",
      messages: [{ role: "user", content: "summarize" }],
      tools: [{ type: "function", function: { name: "write" } }],
      tool_choice: "auto",
      toolSchemas: [],
      toolRegistry: {},
      skillsBlock: "skills",
      mode: "agent",
      ideMode: "ide",
    };
    assert.equal(REASONING_KEYS_TO_STRIP.length, 12);
    for (const key of REASONING_KEYS_TO_STRIP) {
      dirtyBody[key] = "high";
    }

    const built = buildAuxCompactRequest({
      body: dirtyBody,
      contextWindow: 960_000,
    });
    assert.equal(built.headers.aux, "compact");
    assert.equal(built.headers.contextWindow, 960_000);
    assert.equal(built.retryPolicy.retryLimit, 1);
    assert.equal(built.retryPolicy.resumeLimit, 0);
    assert.equal("tools" in built.body, false);
    assert.equal("tool_choice" in built.body, false);
    for (const key of REASONING_KEYS_TO_STRIP) {
      assert.equal(key in built.body, false, `必须剥离推理键 ${key}`);
    }

    let attempts = 0;
    const client = new GatewayClient({
      baseUrl: "http://127.0.0.1:8787",
      fetch: async (_url, init) => {
        attempts += 1;
        assert.equal(init?.headers?.["x-ide-aux"], "compact");
        return new Response("gateway busy", { status: 503 });
      },
    });
    await assert.rejects(() =>
      client.compactSummary({ body: dirtyBody, contextWindow: 960_000 }),
    );
    assert.equal(attempts, 2, "初始 1 次 + 最多重试 1 次 = 2 次");
  });

  test("4.3 默认禁止擅自自动交接 (autoHandoffEnabled !== true 必拒)", () => {
    const messages = Array.from({ length: 8 }, (_, i) => ({
      role: i % 2 === 0 ? "user" : "assistant",
      content: `turn ${i}`,
    }));
    const session = {
      id: "no-auto-handoff",
      mode: "agent",
      memory: { recent: messages },
      _ctxRealFloor: { total: 960_000 },
    };

    assert.equal(canAutoHandoff({ session, snapshot: {}, config: {} }), false);
    assert.equal(
      canAutoHandoff({ session, snapshot: {}, config: { autoHandoffEnabled: false } }),
      false,
    );
    assert.equal(
      canAutoHandoff({ session, snapshot: {}, config: { autoHandoffEnabled: true } }),
      true,
    );

    const packet = buildAutoHandoffPacket(session, {}, {
      model: "workbuddy/hy4flash-free",
      reportedContext: 960_000,
    });
    assert.equal(packet?.limit, 960_000);
  });

  test("4.4 24h 内连续 2 次恢复后第 3 次必暂停待人工介入", () => {
    let nowMs = 1_700_000_000_000;
    const guard = new AutoResumeGuard({
      now: () => nowMs,
      maxResumes: 2,
    });

    assert.equal(guard.canResume(true).allowed, true);
    guard.recordResume();
    nowMs += 60_000;
    assert.equal(guard.canResume(true).allowed, true);
    guard.recordResume();

    nowMs += 60_000;
    const third = guard.canResume(true);
    assert.equal(third.allowed, false);
    assert.equal(third.requiresUserInput, true);
    assert.equal(third.reason, "auto_resume_cap_reached");

    // 超过 24 小时后滑窗释放
    nowMs += 24 * 60 * 60 * 1000 + 1;
    assert.equal(guard.canResume(true).allowed, true);
  });
});

// ============================================================================
// 矩阵 5：快照前置守卫、无快照重放与 8 类卡片防闪烁
// ============================================================================
describe("Matrix 5: snapshot pre-write guard, snapshotless replay & 8-type cards", () => {
  test("5.1 archiveIncomplete === true 拒绝覆写 SQLite 主库", async () => {
    let saveCalled = 0;
    const manager = new SnapshotManager({
      saveSnapshot: async () => {
        saveCalled += 1;
      },
    });
    const res = await manager.savePrimarySnapshot(
      { sessions: [{ id: "s1", messages: [] }] },
      { archiveIncomplete: true },
    );
    assert.equal(res.saved, false);
    assert.equal(res.reason, "archive_incomplete");
    assert.equal(saveCalled, 0);
    manager.dispose();
  });

  test("5.2 超大 stream_draft 自动瘦身", () => {
    const hugeBase64 = `data:image/png;base64,${"A".repeat(20_000)}`;
    const hugeText = "X".repeat(30_000);
    const slimmed = slimStreamDraftPayload(
      {
        html: "<div>transient</div>",
        recoveredMsgHtml: "<p>old</p>",
        image: hugeBase64,
        output: hugeText,
      },
      {
        maxBase64Chars: 1024,
        maxToolOutputChars: 1024,
        maxDraftBytes: 4096,
      },
    );
    assert.ok(slimmed.length <= 4096);
    assert.equal(slimmed.includes("transient"), false, "应剥离瞬态 html 字段");
    assert.equal(slimmed.includes("AAAA".repeat(100)), false, "应剥离超大 base64");
  });

  test("5.3 无快照历史事件幂等重放", async () => {
    const events = [
      { role: "user", content: "你好" },
      {
        role: "assistant",
        content: "",
        tool_calls: [{ id: "tc1", function: { name: "read", arguments: "{\"path\":\"a.ts\"}" } }],
      },
      { role: "tool", tool_call_id: "tc1", content: "ok" },
      { role: "assistant", content: "已完成检查。" },
    ];
    const first = await replayTranscriptToMessages(events);
    const second = await replayTranscriptToMessages(events);
    assert.deepEqual(first, second, "无快照事件重放必须幂等");
    assert.equal(first.length, 2);
    assert.equal(first[0].role, "user");
    assert.equal(first[1].role, "assistant");
  });

  test("5.4 流式未闭合信息卡片不闪烁、闭合后 8 类卡片完整解析与 javascript: XSS 拦截", () => {
    // 流式未闭合卡片：isStreaming=true 且无结束围栏 -> 保持 code，不闪烁成 card
    const streamingRaw = "```ol-kpi\nlabel: 延迟\nvalue: 12ms";
    const streamingBlocks = parseMarkdown(streamingRaw, { isStreaming: true });
    assert.equal(streamingBlocks.length, 1);
    assert.equal(streamingBlocks[0].type, "code");

    // 闭合后 8 类卡片完整解析（7 类围栏卡片 + callout 引用卡片）
    const cardSamples = [
      ["ol-summary", "title: 发布摘要\nbody: 已完成双轨验收"],
      ["ol-kpi", "label: 覆盖率 | value: 100% | accent: green"],
      ["ol-cards", "- title: 门禁\n  desc: 全绿\n  url: https://example.com"],
      ["ol-spec", "title: 参数\nnode: 26.13.0"],
      ["ol-compare", "[旧版]\n- 混淆构建\n[新版 | 推荐]\n- 纯源码构建"],
      ["ol-steps", "done | 对齐基线\ndone | 跑通回归"],
      ["ol-check", "pass | npm test 通过"],
    ];
    for (const [kind, body] of cardSamples) {
      const closedMd = `\`\`\`${kind}\n${body}\n\`\`\``;
      const blocks = parseMarkdown(closedMd, { isStreaming: false });
      assert.equal(blocks[0]?.type, "card", `${kind} 闭合后应解析为 card`);
      const parsed = parseCardFence(kind, body);
      assert.equal(parsed.ok, true, `${kind} parseCardFence 应成功`);
      assert.ok(parsed.data, `${kind} parseCardFence 应返回 data`);
    }
    const calloutBlocks = parseMarkdown("> [!NOTE]\n> 注意保持只读边界", { isStreaming: false });
    assert.equal(calloutBlocks[0]?.type, "callout", "callout 应解析为第 8 类卡片");

    // javascript: XSS 拦截
    assert.equal(sanitizeHref("javascript:alert(1)"), null);
    assert.equal(sanitizeHref("vbscript:msgbox(1)"), null);
    assert.equal(sanitizeHref("data:text/html,<script>alert(1)</script>"), null);
    assert.equal(sanitizeHref("https://openlumind.dev"), "https://openlumind.dev");

    const xssMd = "[点击](javascript:alert(1))";
    const xssBlocks = parseMarkdown(xssMd);
    const para = xssBlocks[0];
    assert.equal(para.type, "paragraph");
    assert.equal(
      para.inlines.some((n) => n.type === "link"),
      false,
      "javascript: 链接不得生成 link 节点",
    );
  });
});

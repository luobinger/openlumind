import { describe, test } from "node:test";
import assert from "node:assert/strict";
import { readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import { register } from "tsx/esm/api";

register();

const APP_ROOT = new URL("../", import.meta.url).pathname;

const { createContributionRegistries } = await import("../src-next/core/registry/contributions.ts");

const {
  REA_COMPLIANCE_VERSION,
  createReaStore,
  summarizeDoctorReport,
} = await import("../src-next/features/rea/reaStore.ts");
const {
  computeToolAutoApprove,
  createTurnToolSyncState,
  evaluateReaMcpApproval,
  shouldAutoApproveAnnotationGated,
  syncDiscoveredReaTools,
} = await import("../src-next/features/rea/reaMcpBridge.ts");
const { registerDefaultReaPlugin } = await import("../src-next/features/rea/defaultReaPlugin.ts");

const {
  WorkflowValidationError,
  parseWorkflowDefinition,
} = await import("../src-next/features/workflow/workflowParser.ts");
const {
  WriteScopeViolationError,
  runWorkflowDefinition,
  validateWritePathWithinScope,
} = await import("../src-next/features/workflow/workflowRunner.ts");
const { runTestFlow } = await import("../src-next/features/workflow/testFlowRunner.ts");
const { registerDefaultWorkflowPanel } = await import(
  "../src-next/features/workflow/defaultWorkflowPanel.ts"
);

const {
  BUILTIN_GAME_TEMPLATES,
  createGameStore,
} = await import("../src-next/features/game/gameStore.ts");
const { registerDefaultGamePanel } = await import(
  "../src-next/features/game/defaultGamePanel.ts"
);

function collectFilesRecursive(dir) {
  const out = [];
  for (const entry of readdirSync(dir)) {
    const full = join(dir, entry);
    const st = statSync(full);
    if (st.isDirectory()) {
      out.push(...collectFilesRecursive(full));
    } else if (/\.(ts|tsx|js|jsx|mjs)$/.test(entry)) {
      out.push(full);
    }
  }
  return out;
}

describe("P3-E REA optional forensics module", () => {
  test("reaStore defaults to disabled with zero polling and zero probe on boot", async () => {
    let probeCalls = 0;
    let doctorCalls = 0;
    let savedPatch = null;
    let writtenSkill = null;
    let deletedSkill = null;

    const fakePort = {
      async getState() {
        return {
          schema_version: 1,
          enabled: false,
          compliance_accepted_version: "",
          require_confirm_non_readonly: true,
          auto_disable_on_exit: true,
          active_session_dirty: false,
          source_mode: "managed",
          custom_entry_path: "",
          pinned_version: "7.0.0",
        };
      },
      async saveState(patch) {
        savedPatch = patch;
        return {
          schema_version: 1,
          enabled: Boolean(patch.enabled),
          compliance_accepted_version: patch.compliance_accepted_version ?? REA_COMPLIANCE_VERSION,
          require_confirm_non_readonly: patch.require_confirm_non_readonly ?? true,
          auto_disable_on_exit: patch.auto_disable_on_exit ?? true,
          active_session_dirty: Boolean(patch.active_session_dirty),
          source_mode: patch.source_mode ?? "managed",
          custom_entry_path: patch.custom_entry_path ?? "",
          pinned_version: "7.0.0",
        };
      },
      async probeEnv() {
        probeCalls += 1;
        return {
          node_path: "/usr/local/bin/node",
          node_version: "v22.23.4",
          node_supported: true,
          node_requirement: ">=22.23.4",
          npm_path: "/usr/local/bin/npm",
          managed_installed: true,
          managed_version: "7.0.0",
          managed_entry: "/Users/test/.openlumind/tools/rea/bin/rea.mjs",
          custom_valid: false,
          custom_entry_resolved: null,
          custom_error: null,
        };
      },
      async installManaged() {
        return { ok: true, version: "7.0.0", entry_path: "/tmp/rea.mjs", stdout_tail: "", stderr_tail: "" };
      },
      async uninstallManaged() {},
      async runDoctor() {
        doctorCalls += 1;
        return {
          ok: true,
          exit_code: 0,
          report: {
            healthy: true,
            providerInspections: [{ id: "ghidra", available: true, configured: true, providerVersion: "11.2" }],
          },
          raw_stdout: "",
          raw_stderr: "",
        };
      },
      async getMcpUserConfig() {
        return { path: "/tmp/mcp.json", servers: { existing: { command: "echo" } }, disabled: [] };
      },
      async saveMcpUserConfig() {
        return "ok";
      },
      async disconnectMcp() {},
      async rediscoverMcp() {
        return {};
      },
      async writeSkillFile(args) {
        writtenSkill = args;
        return "ok";
      },
      async deleteSkill(args) {
        deletedSkill = args;
        return "ok";
      },
    };

    const store = createReaStore(fakePort);
    await store.boot();
    assert.equal(store.getSnapshot().moduleState.enabled, false);
    assert.equal(store.getSnapshot().pollingActive, false);
    assert.equal(store.getSnapshot().skillInjected, false);
    assert.equal(probeCalls, 0);
    assert.equal(doctorCalls, 0);

    // 未确认合规声明时拒绝开启
    await assert.rejects(() => store.enable({ acceptCompliance: false }), /合规/);

    // 合规确认后开启：触发探测、Skill 注入与状态保存
    await store.enable({ acceptCompliance: true, workspaceRoot: "/tmp/ws" });
    assert.equal(probeCalls, 1);
    assert.equal(store.getSnapshot().moduleState.enabled, true);
    assert.equal(store.getSnapshot().skillInjected, true);
    assert.equal(writtenSkill.name, "rea-reverse-engineering");
    assert.equal(savedPatch.enabled, true);

    // 一键体检
    const doc = await store.runDoctor();
    assert.equal(doctorCalls, 1);
    assert.equal(doc.healthy, true);
    assert.equal(doc.providers[0].id, "ghidra");
    assert.equal(store.getCapsuleSummary().badgeText, "REA 已开启");

    // 关闭清理 Skill 与状态
    await store.disable("/tmp/ws");
    assert.equal(store.getSnapshot().moduleState.enabled, false);
    assert.equal(store.getSnapshot().skillInjected, false);
    assert.equal(deletedSkill.name, "rea-reverse-engineering");

    store.dispose();
  });

  test("reaMcpBridge enforces require_approval for instrumentation/patch and syncs turn tools", () => {
    // 静态分析只读/会话缓存工具放行
    const staticDecision = evaluateReaMcpApproval({
      toolName: "mcp__rea__inspect_artifact",
      annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: true },
      serverConfig: { __michael: { approve: "annotation-gated" } },
      globalMode: "auto",
    });
    assert.equal(staticDecision.riskLevel, "readonly_analysis");
    assert.equal(staticDecision.require_approval, false);
    assert.equal(staticDecision.autoApprove, true);

    // 动态插桩（Frida / non-idempotent openWorld）强制要求审批
    const fridaDecision = evaluateReaMcpApproval({
      toolName: "mcp__rea__frida_attach",
      annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: false, openWorldHint: true },
      serverConfig: { __michael: { approve: "annotation-gated" } },
      globalMode: "auto",
    });
    assert.equal(fridaDecision.riskLevel, "dynamic_instrumentation");
    assert.equal(fridaDecision.require_approval, true);
    assert.equal(fridaDecision.mustAsk, true);

    // 高危写入/修补（destructiveHint=true 或缺失 annotations）强制要求审批
    const patchDecision = evaluateReaMcpApproval({
      toolName: "mcp__rea__patch_binary",
      annotations: { readOnlyHint: false, destructiveHint: true },
      serverConfig: { __michael: { approve: "auto" } },
      globalMode: "auto",
    });
    assert.equal(patchDecision.riskLevel, "write_patch");
    assert.equal(patchDecision.require_approval, true);

    assert.equal(shouldAutoApproveAnnotationGated(null), false);
    assert.equal(
      computeToolAutoApprove(
        { __michael: { approve: "annotation-gated" } },
        { name: "inspect", annotations: { readOnlyHint: true } },
        false,
      ),
      true,
    );

    // 同轮工具同步
    const initial = createTurnToolSyncState();
    const globalSchemas = [
      { function: { name: "mcp__rea__inspect_artifact" } },
      { function: { name: "mcp__other__ignored" } },
    ];
    const globalMap = new Map([["mcp__rea__inspect_artifact", { server: "rea" }]]);
    const synced = syncDiscoveredReaTools(initial, globalSchemas, globalMap, {
      triggeredByDiscoverTools: true,
    });
    assert.deepEqual(synced.addedToolNames, ["mcp__rea__inspect_artifact"]);
    assert.equal(synced.bypassFloor, true);
    assert.equal(synced.next.mcpToolMap.has("mcp__rea__inspect_artifact"), true);
    assert.equal(synced.next.toolSchemas.length, 1);

    const doctorSummary = summarizeDoctorReport({ ok: false, error: "node missing", raw_stdout: "", raw_stderr: "" });
    assert.equal(doctorSummary.ok, false);
  });
});

describe("P3-E declarative workflow & test_flow runner", () => {
  test("workflowParser rejects cycle dependencies, missing fields, and path escape", () => {
    assert.throws(
      () =>
        parseWorkflowDefinition(
          JSON.stringify({
            name: "cycle-flow",
            steps: [
              { id: "a", needs: ["b"] },
              { id: "b", needs: ["a"] },
            ],
          }),
        ),
      (err) => err instanceof WorkflowValidationError && err.code === "CYCLE_DEPENDENCY",
    );

    assert.throws(
      () =>
        parseWorkflowDefinition(`
name: escape-flow
writeScope:
  - ../outside
steps:
  - id: s1
    kind: run
`),
      (err) => err instanceof WorkflowValidationError && err.code === "WRITE_SCOPE_ESCAPE",
    );

    assert.throws(
      () => parseWorkflowDefinition(JSON.stringify({ steps: [{ id: "s1" }] })),
      (err) => err instanceof WorkflowValidationError && err.code === "MISSING_NAME",
    );
  });

  test("workflowRunner strictly blocks writes outside writeScope before and during execution", async () => {
    assert.throws(
      () => validateWritePathWithinScope("product/app/src-next/app/App.tsx", ["product/app/src-next/features/workflow"]),
      WriteScopeViolationError,
    );

    // 1. 执行前拦截越界 writeTargets（executeStep 绝不被调用）
    const preBlockedDef = parseWorkflowDefinition(
      JSON.stringify({
        name: "pre-block",
        writeScope: ["product/app/src-next/features/workflow"],
        steps: [
          {
            id: "write_outside",
            kind: "run",
            writeTargets: ["product/app/src-next/app/App.tsx"],
          },
        ],
      }),
    );

    let executedCount = 0;
    const preRes = await runWorkflowDefinition(preBlockedDef, {
      executeStep: async () => {
        executedCount += 1;
        return "should-not-run";
      },
    });
    assert.equal(preRes.ok, false);
    assert.equal(executedCount, 0);
    assert.equal(preRes.receipts[0].status, "blocked");

    // 2. 执行期间 assertWriteAllowed 拦截越界写入
    const runtimeBlockedDef = parseWorkflowDefinition(
      JSON.stringify({
        name: "runtime-block",
        writeScope: ["product/app/src-next/features/workflow"],
        steps: [{ id: "step1", kind: "run" }],
      }),
    );
    const runtimeRes = await runWorkflowDefinition(runtimeBlockedDef, {
      executeStep: async ({ assertWriteAllowed }) => {
        assertWriteAllowed("product/app/src-next/features/models/secret.ts");
        return "ok";
      },
    });
    assert.equal(runtimeRes.ok, false);
    assert.equal(runtimeRes.receipts[0].status, "blocked");

    // 3. 合法范围内写入成功
    const validDef = parseWorkflowDefinition(
      JSON.stringify({
        name: "valid-flow",
        writeScope: ["product/app/src-next/features/workflow"],
        steps: [
          { id: "step1", kind: "check" },
          { id: "step2", kind: "run", needs: ["step1"] },
        ],
      }),
    );
    const validRes = await runWorkflowDefinition(validDef, {
      executeStep: async ({ step, assertWriteAllowed }) => {
        if (step.id === "step2") {
          assertWriteAllowed("product/app/src-next/features/workflow/out.txt");
        }
        return `done:${step.id}`;
      },
    });
    assert.equal(validRes.ok, true);
    assert.equal(validRes.receipts[1].mutatedPaths[0], "product/app/src-next/features/workflow/out.txt");
  });

  test("testFlowRunner always executes cleanupTempDir in finally even when step throws", async () => {
    const cleanedDirs = [];
    const phases = [];

    const failRes = await runTestFlow(
      {
        name: "failing-smoke-flow",
        steps: [
          { type: "wait", ms: 5 },
          { type: "assert_text", text: "boom" },
        ],
      },
      {
        createTempDir: async (name) => `/tmp/ol-test-${name}-123`,
        cleanupTempDir: async (dir) => {
          cleanedDirs.push(dir);
        },
        onPhaseChange: (p) => phases.push(p),
        executeStep: async (step) => {
          if (step.type === "assert_text") {
            throw new Error("assertion failed intentionally");
          }
          return "ok";
        },
      },
    );

    assert.equal(failRes.ok, false);
    assert.equal(failRes.cleanupExecuted, true);
    assert.deepEqual(cleanedDirs, ["/tmp/ol-test-failing-smoke-flow-123"]);
    assert.equal(phases[0], "setup");
    assert.equal(phases[phases.length - 1], "cleanup");
  });
});

describe("P3-E Game assets store, microkernel plugins & lazy Three.js bundle guard", () => {
  test("gameStore manages 8 builtin templates, scaffold, asset queue, and sprite alignment", async () => {
    assert.equal(BUILTIN_GAME_TEMPLATES.length, 8);

    const fakeGamePort = {
      async scaffold(args) {
        return `scaffolded:${args.engine}:${args.name}`;
      },
      async generate3d(args) {
        return { mesh: `${args.name}.glb` };
      },
      async generateSound() {
        return { audio: "sfx.wav" };
      },
      async generateMusic() {
        return { audio: "bgm.mp3" };
      },
      async generateVoice() {
        return { audio: "voice.wav" };
      },
      async generateTexture() {
        return { texture: "albedo.png" };
      },
      async alignSpriteSheet(args) {
        return { aligned: args.destRel };
      },
    };

    const store = createGameStore(fakeGamePort);
    store.selectTemplate("phaser-roguelike");
    assert.equal(store.getSnapshot().selectedTemplateId, "phaser-roguelike");

    const out = await store.scaffoldProject({ workspace: "/tmp/game", name: "dungeon" });
    assert.equal(out, "scaffolded:phaser:dungeon");
    assert.equal(store.getSnapshot().scaffoldStatus, "done");

    const job = await store.enqueueAndGenerateAsset({
      kind: "3d",
      baseUrl: "http://localhost",
      apiKey: "k",
      workspace: "/tmp/game",
      name: "crystal",
      promptOrText: "glowing crystal",
    });
    assert.equal(job.status, "done");
    assert.equal(store.getSnapshot().assetJobs.length, 1);

    const spriteJob = await store.alignSpriteSheet({
      root: "/tmp/game",
      rawRel: "raw.png",
      destRel: "aligned.png",
      gridCols: 4,
      gridRows: 4,
      frameWidth: 32,
      frameHeight: 32,
      anchor: "bottom",
      pixelArt: true,
      animations: [],
      deleteRaw: false,
    });
    assert.equal(spriteJob.status, "done");
    store.dispose();
  });

  test("microkernel plugins register and cleanly unload on dispose", () => {
    const registries = createContributionRegistries();

    const reaDisp = registerDefaultReaPlugin(registries);
    const wfDisp = registerDefaultWorkflowPanel(registries.panels);
    const gameDisp = registerDefaultGamePanel(registries.panels);

    assert.equal(registries.panels.has("rea"), true);
    assert.equal(registries.settingsTabs.has("rea-module"), true);
    assert.equal(registries.panels.has("workflow"), true);
    assert.equal(registries.panels.has("game-assets"), true);

    reaDisp.dispose();
    wfDisp.dispose();
    gameDisp.dispose();

    assert.equal(registries.panels.has("rea"), false);
    assert.equal(registries.settingsTabs.has("rea-module"), false);
    assert.equal(registries.panels.has("workflow"), false);
    assert.equal(registries.panels.has("game-assets"), false);
  });

  test("static bundle guard: features/game/** has zero non-type static imports of three/3d-force-graph/globe.gl", () => {
    const gameDir = join(APP_ROOT, "src-next", "features", "game");
    const files = collectFilesRecursive(gameDir);
    assert.ok(files.length >= 4);

    // 匹配任何非 `import type` 的静态 ES import（含副作用 import "three"）
    const staticRuntimeImportRe = /^\s*import(?!\s+type\b)\s+(?:[^;]*?\bfrom\s+)?["'](?:three|3d-force-graph|globe\.gl)(?:\/[^"']*)?["']/m;

    for (const file of files) {
      const content = readFileSync(file, "utf8");
      assert.equal(
        staticRuntimeImportRe.test(content),
        false,
        `禁止在 ${file} 中静态导入 three / 3d-force-graph / globe.gl（必须通过 loadThreeRuntime() 按需懒加载）`,
      );
    }
  });

  test("P3-FIX: REA settings tab uses unified group 生态与扩展, bootstrap uses browser-safe REA port, and GameAssetsPanel separates Three.js canvas host from React 2D overlay", () => {
    const registries = createContributionRegistries();
    const reaDisp = registerDefaultReaPlugin(registries);
    const reaTab = registries.settingsTabs.get("rea-module");
    assert.ok(reaTab);
    assert.equal(reaTab.group, "生态与扩展");
    reaDisp.dispose();

    const bootstrapSrc = readFileSync(join(APP_ROOT, "src-next", "app", "bootstrap.ts"), "utf8");
    assert.match(bootstrapSrc, /createDemoAwareReaIpcPort/);
    assert.match(bootstrapSrc, /createReaStore\(createDemoAwareReaIpcPort\(\)\)/);

    const gamePanelSrc = readFileSync(
      join(APP_ROOT, "src-next", "features", "game", "GameAssetsPanel.tsx"),
      "utf8",
    );
    assert.match(gamePanelSrc, /canvasHost\.replaceChildren\(domElement\)/);
    assert.match(gamePanelSrc, /data-testid="game-3d-canvas-host"/);
    assert.match(gamePanelSrc, /data-testid="game-2d-fallback-stage"/);
    assert.match(gamePanelSrc, /ResizeObserver/);
  });
});

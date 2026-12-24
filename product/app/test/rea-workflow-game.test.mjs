import { describe, test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { register } from "tsx/esm/api";

register();

const APP_ROOT = fileURLToPath(new URL("../", import.meta.url));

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
const { createDurableWorkflowJournalPort } = await import(
  "../src-next/features/workflow/workflowJournal.ts"
);
const { runTestFlow } = await import("../src-next/features/workflow/testFlowRunner.ts");
const { registerDefaultWorkflowPanel } = await import(
  "../src-next/features/workflow/defaultWorkflowPanel.ts"
);

function makeReaState(overrides = {}) {
  return {
    schema_version: 1,
    enabled: false,
    compliance_accepted_version: REA_COMPLIANCE_VERSION,
    require_confirm_non_readonly: true,
    auto_disable_on_exit: true,
    active_session_dirty: false,
    source_mode: "managed",
    custom_entry_path: "",
    pinned_version: "7.0.0",
    ...overrides,
  };
}

function memoryJournal() {
  let state;
  return createDurableWorkflowJournalPort({
    load: () => state,
    save: (next) => {
      state = structuredClone(next);
    },
  });
}

function makeReaPort(initialState = makeReaState(), overrides = {}) {
  let moduleState = structuredClone(initialState);
  const savedPatches = [];
  const port = {
    async getState() {
      return structuredClone(moduleState);
    },
    async saveState(patch) {
      savedPatches.push(patch);
      moduleState = { ...moduleState, ...patch };
      return structuredClone(moduleState);
    },
    async probeEnv() {
      return {
        node_path: "/usr/local/bin/node",
        node_version: "v22.23.4",
        node_supported: true,
        node_requirement: ">=22.23.4",
        npm_path: "/usr/local/bin/npm",
        managed_installed: true,
        managed_version: "7.0.0",
        managed_entry: "/tmp/rea.mjs",
        custom_valid: false,
        custom_entry_resolved: null,
        custom_error: null,
      };
    },
    async installManaged() {
      return { ok: true, version: "7.0.0", entry_path: "/tmp/rea.mjs" };
    },
    async uninstallManaged() {},
    async runDoctor() {
      return { ok: false, error: "not used" };
    },
    async setEnabledTransactional(args) {
      const patch = args.enabled
        ? {
            enabled: true,
            compliance_accepted_version: REA_COMPLIANCE_VERSION,
            active_session_dirty: Boolean(moduleState.auto_disable_on_exit),
          }
        : { enabled: false, active_session_dirty: false };
      savedPatches.push(patch);
      moduleState = { ...moduleState, ...patch };
      return { state: structuredClone(moduleState), warning: null };
    },
    async updateSettingsTransactional(patch) {
      savedPatches.push(patch);
      moduleState = {
        ...moduleState,
        ...patch,
      };
      if (moduleState.enabled && patch.auto_disable_on_exit != null) {
        moduleState.active_session_dirty = moduleState.auto_disable_on_exit;
      }
      if (moduleState.enabled && moduleState.auto_disable_on_exit) {
        moduleState.active_session_dirty = true;
      }
      return { state: structuredClone(moduleState), warning: null };
    },
    async getMcpUserConfig() {
      return { path: "/tmp/mcp.json", servers: {}, disabled: [] };
    },
    async saveMcpUserConfig() {
      return "ok";
    },
    async disconnectMcp() {},
    async rediscoverMcp() {},
    async writeSkillFile() {
      return "ok";
    },
    async deleteSkill() {
      return "ok";
    },
    ...overrides,
  };
  return {
    port,
    savedPatches,
    getState() {
      return structuredClone(moduleState);
    },
  };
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
      async setEnabledTransactional(args) {
        const patch = args.enabled
          ? {
              enabled: true,
              compliance_accepted_version: REA_COMPLIANCE_VERSION,
              active_session_dirty: true,
            }
          : { enabled: false, active_session_dirty: false };
        const state = await this.saveState(patch);
        if (args.enabled) {
          writtenSkill = {
            name: "rea-reverse-engineering",
            rel: "SKILL.md",
            text: args.skillText,
          };
        } else {
          deletedSkill = { name: "rea-reverse-engineering" };
        }
        return { state, warning: null };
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

  test("reaStore records active_session_dirty from auto_disable_on_exit when enabling", async () => {
    const savedPatches = [];
    let moduleState = {
      schema_version: 1,
      enabled: false,
      compliance_accepted_version: REA_COMPLIANCE_VERSION,
      require_confirm_non_readonly: true,
      auto_disable_on_exit: false,
      active_session_dirty: false,
      source_mode: "managed",
      custom_entry_path: "",
      pinned_version: "7.0.0",
    };
    const port = {
      async getState() {
        return structuredClone(moduleState);
      },
      async saveState(patch) {
        savedPatches.push(patch);
        moduleState = { ...moduleState, ...patch };
        return structuredClone(moduleState);
      },
      async probeEnv() {
        return {
          node_path: "/usr/local/bin/node",
          node_version: "v22.23.4",
          node_supported: true,
          node_requirement: ">=22.23.4",
          npm_path: "/usr/local/bin/npm",
          managed_installed: true,
          managed_version: "7.0.0",
          managed_entry: "/tmp/rea.mjs",
          custom_valid: false,
          custom_entry_resolved: null,
          custom_error: null,
        };
      },
      async installManaged() {
        return { ok: true, version: "7.0.0", entry_path: "/tmp/rea.mjs" };
      },
      async uninstallManaged() {},
      async runDoctor() {
        return { ok: false, error: "not used" };
      },
      async setEnabledTransactional(args) {
        const patch = args.enabled
          ? {
              enabled: true,
              compliance_accepted_version: REA_COMPLIANCE_VERSION,
              active_session_dirty: Boolean(moduleState.auto_disable_on_exit),
            }
          : { enabled: false, active_session_dirty: false };
        savedPatches.push(patch);
        moduleState = { ...moduleState, ...patch };
        return { state: structuredClone(moduleState), warning: null };
      },
      async getMcpUserConfig() {
        return { path: "/tmp/mcp.json", servers: {}, disabled: [] };
      },
      async saveMcpUserConfig() {
        return "ok";
      },
      async disconnectMcp() {},
      async rediscoverMcp() {},
      async writeSkillFile() {
        return "ok";
      },
      async deleteSkill() {
        return "ok";
      },
    };

    const store = createReaStore(port);
    await store.boot();
    assert.equal(store.getSnapshot().moduleState.auto_disable_on_exit, false);
    await store.enable({ acceptCompliance: true });
    assert.equal(savedPatches.at(-1).active_session_dirty, false);
    assert.equal(store.getSnapshot().moduleState.active_session_dirty, false);
    store.dispose();
  });

  test("reaMcpBridge enforces require_approval for instrumentation/patch and syncs turn tools", () => {
    // 静态分析只读/会话缓存工具放行
    const staticDecision = evaluateReaMcpApproval({
      toolName: "mcp__rea__inspect_artifact",
      annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: true },
      serverConfig: { __openlumind: { approve: "annotation-gated" } },
      globalMode: "auto",
    });
    assert.equal(staticDecision.riskLevel, "readonly_analysis");
    assert.equal(staticDecision.require_approval, false);
    assert.equal(staticDecision.autoApprove, true);

    // 动态插桩（Frida / non-idempotent openWorld）强制要求审批
    const fridaDecision = evaluateReaMcpApproval({
      toolName: "mcp__rea__frida_attach",
      annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: false, openWorldHint: true },
      serverConfig: { __openlumind: { approve: "annotation-gated" } },
      globalMode: "auto",
    });
    assert.equal(fridaDecision.riskLevel, "dynamic_instrumentation");
    assert.equal(fridaDecision.require_approval, true);
    assert.equal(fridaDecision.mustAsk, true);

    // 高危写入/修补（destructiveHint=true 或缺失 annotations）强制要求审批
    const patchDecision = evaluateReaMcpApproval({
      toolName: "mcp__rea__patch_binary",
      annotations: { readOnlyHint: false, destructiveHint: true },
      serverConfig: { __openlumind: { approve: "auto" } },
      globalMode: "auto",
    });
    assert.equal(patchDecision.riskLevel, "write_patch");
    assert.equal(patchDecision.require_approval, true);

    assert.equal(shouldAutoApproveAnnotationGated(null), false);
    assert.equal(
      computeToolAutoApprove(
        { __openlumind: { approve: "annotation-gated" } },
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

  test("reaStore refuses to enable over broken mcp.json and never force-overwrites it", async () => {
    let savedMcp = null;
    let wroteSkill = false;
    let moduleState = {
      schema_version: 1,
      enabled: false,
      compliance_accepted_version: REA_COMPLIANCE_VERSION,
      require_confirm_non_readonly: true,
      auto_disable_on_exit: true,
      active_session_dirty: false,
      source_mode: "managed",
      custom_entry_path: "",
      pinned_version: "7.0.0",
    };
    const port = {
      async getState() {
        return structuredClone(moduleState);
      },
      async saveState(patch) {
        moduleState = { ...moduleState, ...patch };
        return structuredClone(moduleState);
      },
      async probeEnv() {
        return {
          node_path: "/usr/local/bin/node",
          node_version: "v22.23.4",
          node_supported: true,
          node_requirement: ">=22.23.4",
          npm_path: "/usr/local/bin/npm",
          managed_installed: true,
          managed_version: "7.0.0",
          managed_entry: "/tmp/rea.mjs",
          custom_valid: false,
          custom_entry_resolved: null,
          custom_error: null,
        };
      },
      async installManaged() {
        return { ok: true, version: "7.0.0", entry_path: "/tmp/rea.mjs" };
      },
      async uninstallManaged() {},
      async runDoctor() {
        return { ok: false, error: "not used" };
      },
      async setEnabledTransactional() {
        throw new Error("不应调用：坏配置必须在预检阶段被拒绝");
      },
      async getMcpUserConfig() {
        return {
          path: "/tmp/.openlumind/mcp.json",
          servers: { existing: { command: "node", args: ["keep.js"] } },
          disabled: [],
          parseError: "trailing comma at line 4",
        };
      },
      async saveMcpUserConfig(args) {
        savedMcp = args;
        return "ok";
      },
      async writeSkillFile() {
        wroteSkill = true;
        return "ok";
      },
      async deleteSkill() {
        return "ok";
      },
      async disconnectMcp() {},
      async rediscoverMcp() {},
    };
    const store = createReaStore(port);
    await store.boot();

    await assert.rejects(
      () => store.enable({ acceptCompliance: true }),
      /mcp\.json.*语法错误.*trailing comma at line 4/,
    );
    assert.equal(savedMcp, null, "坏配置不得被 JSON.stringify 重建后覆盖");
    assert.equal(wroteSkill, false);
    assert.equal(store.getSnapshot().moduleState.enabled, false);
    assert.match(store.getSnapshot().error ?? "", /已阻止启用 REA/);
    assert.match(store.getSnapshot().error ?? "", /本次未覆盖原文件/);
    store.dispose();
  });

  test("reaStore keeps broken mcp.json untouched when disabling or updating guard policy", async () => {
    let savedMcp = null;
    let deletedSkill = 0;
    let moduleState = {
      schema_version: 1,
      enabled: true,
      compliance_accepted_version: REA_COMPLIANCE_VERSION,
      require_confirm_non_readonly: true,
      auto_disable_on_exit: true,
      active_session_dirty: true,
      source_mode: "managed",
      custom_entry_path: "",
      pinned_version: "7.0.0",
    };
    const port = {
      async getState() {
        return structuredClone(moduleState);
      },
      async saveState(patch) {
        moduleState = { ...moduleState, ...patch };
        return structuredClone(moduleState);
      },
      async probeEnv() {
        return {
          node_path: "/usr/local/bin/node",
          node_version: "v22.23.4",
          node_supported: true,
          node_requirement: ">=22.23.4",
          npm_path: "/usr/local/bin/npm",
          managed_installed: true,
          managed_version: "7.0.0",
          managed_entry: "/tmp/rea.mjs",
          custom_valid: false,
          custom_entry_resolved: null,
          custom_error: null,
        };
      },
      async installManaged() {
        return { ok: true, version: "7.0.0", entry_path: "/tmp/rea.mjs" };
      },
      async uninstallManaged() {},
      async runDoctor() {
        return { ok: false, error: "not used" };
      },
      async setEnabledTransactional(args) {
        if (args.enabled) {
          throw new Error("不应启用");
        }
        moduleState = {
          ...moduleState,
          enabled: false,
          active_session_dirty: true,
        };
        deletedSkill += 1;
        return {
          state: structuredClone(moduleState),
          warning:
            "REA 已关闭，但未能更新 mcp.json 停用记录：invalid JSON at line 2；原文件未覆盖。修复文件后重新关闭或重启应用会继续重试。",
        };
      },
      async updateSettingsTransactional(patch) {
        moduleState = { ...moduleState, ...patch };
        return {
          state: structuredClone(moduleState),
          warning:
            "REA 设置已保存，但未能同步到 MCP 配置：invalid JSON at line 2。修复上述问题后重新保存即可重试同步。",
        };
      },
      async getMcpUserConfig() {
        return {
          path: "/tmp/.openlumind/mcp.json",
          servers: { existing: { command: "node", args: ["keep.js"] } },
          disabled: [],
          parseError: "",
          parse_error: "invalid JSON at line 2",
        };
      },
      async saveMcpUserConfig(args) {
        savedMcp = args;
        return "ok";
      },
      async writeSkillFile() {
        return "ok";
      },
      async deleteSkill() {
        deletedSkill += 1;
        return "ok";
      },
      async disconnectMcp() {},
      async rediscoverMcp() {},
    };
    const store = createReaStore(port);
    await store.boot();

    const policy = await store.setConfirmPolicy(false);
    assert.equal(policy.require_confirm_non_readonly, false);
    assert.equal(savedMcp, null);
    assert.match(store.getSnapshot().error ?? "", /设置已保存/);
    assert.match(store.getSnapshot().error ?? "", /未能同步到 MCP 配置/);
    assert.match(store.getSnapshot().error ?? "", /invalid JSON at line 2/);

    const disabled = await store.disable("/tmp/ws");
    assert.equal(disabled.enabled, false);
    assert.equal(savedMcp, null, "关闭流程也只能跳过坏配置，不得强制覆盖");
    assert.equal(deletedSkill, 1);
    assert.match(store.getSnapshot().error ?? "", /REA 已关闭/);
    assert.doesNotMatch(store.getSnapshot().error ?? "", /后再关闭 REA/);
    assert.match(store.getSnapshot().error ?? "", /invalid JSON at line 2/);
    store.dispose();
  });

  test("reaStore publishes persisted enabled state before reporting rediscovery failure", async () => {
    const { port, getState } = makeReaPort(makeReaState(), {
      async rediscoverMcp() {
        throw new Error("server failed after save");
      },
    });
    const store = createReaStore(port);
    await store.boot();

    const saved = await store.enable({ acceptCompliance: true, workspaceRoot: "/tmp/ws" });
    assert.equal(saved.enabled, true);
    assert.equal(getState().enabled, true, "enable 已落盘，重连失败不得回滚持久化事实");
    assert.equal(store.getSnapshot().moduleState.enabled, true);
    assert.equal(store.getSnapshot().skillInjected, true);
    assert.equal(store.getSnapshot().toggling, false);
    assert.match(store.getSnapshot().error ?? "", /REA 已启用并保存/);
    assert.match(store.getSnapshot().error ?? "", /MCP 重连接失败：server failed after save/);
    store.dispose();
  });

  test("reaStore policy update uses backend transaction and survives warning without probing", async () => {
    let probeCalls = 0;
    const { port, savedPatches, getState } = makeReaPort(
      makeReaState({ enabled: true }),
      {
        async probeEnv() {
          probeCalls += 1;
          throw new Error("probe IPC exploded");
        },
        async updateSettingsTransactional(patch) {
          savedPatches.push(patch);
          const state = { ...getState(), ...patch };
          return {
            state,
            warning:
              "REA 设置已保存，但未能同步到 MCP 配置：未检测到本机 Node.js。修复上述问题后重新保存即可重试同步。",
          };
        },
      },
    );
    const store = createReaStore(port);
    await store.boot();
    const saved = await store.setConfirmPolicy(false);
    assert.equal(saved.require_confirm_non_readonly, false);
    assert.equal(store.getSnapshot().moduleState.require_confirm_non_readonly, false);
    assert.equal(probeCalls, 0, "policy update must not probe from the frontend");
    assert.deepEqual(savedPatches, [{ require_confirm_non_readonly: false }]);
    assert.match(store.getSnapshot().error ?? "", /设置已保存，但未能同步到 MCP 配置/);
    assert.match(store.getSnapshot().error ?? "", /未检测到本机 Node\.js/);
    store.dispose();

    let failedState = makeReaState({ enabled: true });
    const writeFailed = makeReaPort(failedState, {
      async updateSettingsTransactional(patch) {
        failedState = { ...failedState, ...patch };
        return {
          state: structuredClone(failedState),
          warning:
            "REA 设置已保存，但未能同步到 MCP 配置：disk full。修复上述问题后重新保存即可重试同步。",
        };
      },
    });
    const second = createReaStore(writeFailed.port);
    await second.boot();
    const persisted = await second.setConfirmPolicy(false);
    assert.equal(persisted.require_confirm_non_readonly, false);
    assert.equal(second.getSnapshot().moduleState.require_confirm_non_readonly, false);
    assert.match(second.getSnapshot().error ?? "", /设置已保存，但未能同步到 MCP 配置/);
    assert.match(second.getSnapshot().error ?? "", /disk full/);
    second.dispose();
  });

  test("reaStore updates exit auto-disable through one transaction and accepts backend-derived dirty state", async () => {
    const { port, savedPatches, getState } = makeReaPort(
      makeReaState({ enabled: true, active_session_dirty: true }),
    );
    const store = createReaStore(port);
    await store.boot();

    const next = await store.setAutoDisableOnExit(false);
    assert.equal(next.auto_disable_on_exit, false);
    assert.equal(next.active_session_dirty, false);
    assert.equal(getState().auto_disable_on_exit, false);
    assert.equal(getState().active_session_dirty, false);
    assert.deepEqual(savedPatches, [
      { auto_disable_on_exit: false },
    ]);
    assert.equal(store.getSnapshot().error, null);
    store.dispose();
  });

  test("reaStore settings transaction failure never falls back to split state or MCP writes", async () => {
    let saveStateCalls = 0;
    let saveMcpCalls = 0;
    const { port } = makeReaPort(makeReaState({ enabled: true }), {
      async saveState(patch) {
        saveStateCalls += 1;
        return makeReaState(patch);
      },
      async updateSettingsTransactional() {
        throw new Error("transaction rejected");
      },
      async saveMcpUserConfig() {
        saveMcpCalls += 1;
        return "should-not-write";
      },
    });
    const store = createReaStore(port);
    await store.boot();
    await assert.rejects(
      () => store.setAutoDisableOnExit(false),
      /transaction rejected/,
    );
    assert.equal(saveStateCalls, 0);
    assert.equal(saveMcpCalls, 0);
    assert.match(store.getSnapshot().error ?? "", /transaction rejected/);
    store.dispose();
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
              { id: "a", kind: "run", needs: ["b"] },
              { id: "b", kind: "run", needs: ["a"] },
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
      journal: memoryJournal(),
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
      journal: memoryJournal(),
      executeStep: async ({ step, assertWriteAllowed }) => {
        if (step.id === "step2") {
          const path = assertWriteAllowed("product/app/src-next/features/workflow/out.txt");
          // 授权本身不证明写入，成功夹具需返回执行器实际报告的路径。
          return { attempted: true, mutated: true, mutatedPaths: [path] };
        }
        return `done:${step.id}`;
      },
    });
    assert.equal(validRes.ok, true);
    assert.equal(validRes.receipts[1].mutatedPaths[0], "product/app/src-next/features/workflow/out.txt");
  });

  test("workflowRunner fails closed before dispatch when the journal port is unavailable", async () => {
    const definition = parseWorkflowDefinition(
      JSON.stringify({
        name: "missing-journal",
        steps: [{ id: "run", kind: "run", command: "touch should-not-exist" }],
      }),
    );
    let executions = 0;
    const result = await runWorkflowDefinition(definition, {
      executeStep: async () => {
        executions += 1;
        return "should-not-run";
      },
    });

    assert.equal(result.ok, false);
    assert.equal(result.code, "WORKFLOW_JOURNAL_UNAVAILABLE");
    assert.equal(result.receipts[0].status, "blocked");
    assert.equal(result.receipts[0].attempted, false);
    assert.equal(executions, 0);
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

  test("testFlowRunner reports cleanup failure without claiming the temp directory was cleaned", async () => {
    const result = await runTestFlow(
      { name: "cleanup-failure", steps: [{ type: "wait", ms: 1 }] },
      {
        createTempDir: async () => "/tmp/ol-test-cleanup-failure",
        cleanupTempDir: async () => {
          throw new Error("cleanup target is busy");
        },
        executeStep: async () => "ok",
      },
    );

    assert.equal(result.ok, false);
    assert.equal(result.cleanupExecuted, false);
    assert.equal(result.cleanupError, "cleanup target is busy");
    assert.equal(result.error, "cleanup target is busy");
  });
});

describe("P3-E REA & Workflow microkernel plugins", () => {
  test("microkernel plugins register and cleanly unload on dispose", () => {
    const registries = createContributionRegistries();

    const reaDisp = registerDefaultReaPlugin(registries);
    const wfDisp = registerDefaultWorkflowPanel(registries.panels);

    assert.equal(registries.panels.has("rea"), true);
    assert.equal(registries.settingsTabs.has("rea-module"), true);
    assert.equal(registries.panels.has("workflow"), true);

    reaDisp.dispose();
    wfDisp.dispose();

    assert.equal(registries.panels.has("rea"), false);
    assert.equal(registries.settingsTabs.has("rea-module"), false);
    assert.equal(registries.panels.has("workflow"), false);
  });

  test("P3-FIX: REA settings tab uses unified group 扩展 and bootstrap uses browser-safe REA port", () => {
    const registries = createContributionRegistries();
    const reaDisp = registerDefaultReaPlugin(registries);
    const reaTab = registries.settingsTabs.get("rea-module");
    assert.ok(reaTab);
    assert.equal(reaTab.group, "扩展");
    reaDisp.dispose();

    const bootstrapSrc = readFileSync(join(APP_ROOT, "src-next", "app", "bootstrap.ts"), "utf8");
    assert.match(bootstrapSrc, /createRuntimeReaIpcPort/);
    assert.match(bootstrapSrc, /createReaStore\(createRuntimeReaIpcPort\(\)\)/);
  });
});

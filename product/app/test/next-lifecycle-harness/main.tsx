// 仅测试用的真实组件生命周期夹具：直接挂载 src-next 的真实组件与真实样式，
// 运行在独立无头 Chromium 中。不进入生产构建；模型与工作流均为纯内存夹具，
// 不读写用户配置、模型注册表或凭据，不调用真实工具、网关或文件系统。
import { StrictMode, useState } from "react";
import { flushSync } from "react-dom";
import { createRoot } from "react-dom/client";
import "../../src-next/styles/index.css";
import { MemoryStorage } from "../../src-next/core/storage";
import { ModelStore, createModelStore } from "../../src-next/features/models/modelStore";
import type { ModelDefinition } from "../../src-next/features/models/types";
import { ModelDialog, ModelsSettingsView } from "../../src-next/features/models/ModelDialog";
import { SettingsSearchTargetContext } from "../../src-next/shared/settingsSearch";
import { WorkflowPanel } from "../../src-next/features/workflow/WorkflowPanel";
import {
  TestFlowPanelSection,
  type TestFlowPanelPort,
} from "../../src-next/features/workflow/TestFlowPanelSection";
import { createDesktopWorkflowExecutor } from "../../src-next/features/workflow/workflowExecutor";
import { createDurableWorkflowJournalPort } from "../../src-next/features/workflow/workflowJournal";
import type { WorkflowPanelRuntimePort } from "../../src-next/features/workflow/workflowPanelRuntime";
import { createWorkflowPanelRunPreparer } from "../../src-next/app/workflowPanelRunPreparation";
import { createWorkflowRuntimeWiring } from "../../src-next/app/workflowRuntimeWiring";
import { createWorkflowRunRegistry } from "../../src-next/app/workflowRunRegistry";
import { createWorkflowToolAuthorizer } from "../../src-next/app/workflowToolGuard";
import {
  clearWorkflowRunApproval,
  getWorkflowRunApproval,
} from "../../src-next/app/workflowApprovalRegistry";
import {
  createSecurityPolicyFingerprint,
  createWorkflowRunContext,
} from "../../src-next/core/security/workflowRunContext";

interface ModelProbe {
  readonly instances: ModelStore[];
  readonly disposed: ModelStore[];
}

interface WorkflowPrepareEvent {
  readonly type: string;
  readonly reason?: string;
  readonly status?: string;
  readonly code?: string;
  readonly runId?: string;
}

interface HarnessApi {
  readonly probe: ModelProbe;
  readonly hostStore: ModelStore;
  readonly models: Record<"a" | "b" | "c" | "ownedOne" | "ownedTwo" | "stale", ModelDefinition>;
  unmount(): void;
  setExternal?(mode: "host" | "none"): void;
  workflowRecords?: readonly WorkflowDispatchRecord[];
  unmountWorkflowPanel?(): void;
  setWorkflowContext?(next: {
    readonly workspaceRoot: string | null;
    readonly sessionId: string | null;
  }): void;
  releaseWorkflowScan?(): void;
  testFlowExecutions?: readonly {
    readonly action: string;
    readonly context: {
      readonly workspaceRoot: string;
      readonly sessionId: string;
    } | null;
    readonly signalAborted: boolean;
  }[];
  setTestFlowContext?(next: {
    readonly workspaceRoot: string | null;
    readonly sessionId: string | null;
  }): void;
  workflowPrepareEvents?: readonly WorkflowPrepareEvent[];
}

declare global {
  interface Window {
    __harness: HarnessApi;
  }
}

const params = new URLSearchParams(window.location.search);
const which = params.get("case") || "models";

// 记录组件生命周期中真实创建的 ModelStore 实例与 dispose 调用，用来区分
// 「外部宿主实例」与「组件自建实例」，并证明已释放实例不被复用。
const modelProbe: ModelProbe = { instances: [], disposed: [] };
const modelStoreProto = ModelStore.prototype as unknown as Record<string, (...args: unknown[]) => unknown>;
const originalLoadFromStorage = modelStoreProto.loadFromStorage!;
modelStoreProto.loadFromStorage = function (this: ModelStore, ...args: unknown[]) {
  if (!modelProbe.instances.includes(this)) modelProbe.instances.push(this);
  return originalLoadFromStorage.apply(this, args);
};
const originalDispose = modelStoreProto.dispose!;
modelStoreProto.dispose = function (this: ModelStore, ...args: unknown[]) {
  modelProbe.disposed.push(this);
  return originalDispose.apply(this, args);
};

function model(
  id: string,
  displayName: string,
  reportedContext = 128_000,
): ModelDefinition {
  return {
    id,
    provider: "custom",
    displayName,
    baseUrl: `https://${id}.example.invalid/v1`,
    protocol: "openai",
    reportedContext,
    managed: false,
    source: "custom",
    isLocal: false,
  };
}

const HOST_MODELS = {
  a: model("host-a", "宿主模型A"),
  b: model("host-b", "宿主模型B"),
  c: model("host-c", "宿主模型C"),
} as const;
const OWNED_ONE = model("owned-one", "自建模型一");
const OWNED_TWO = model("owned-two", "自建模型二");
const STALE_MODEL = model("owned-stale", "已释放旧模型");

// 外部宿主实例：使用独立 MemoryStorage，避免与组件自建实例经 localStorage 串状态。
const hostStore = createModelStore({
  storage: new MemoryStorage(),
  initialModels: [HOST_MODELS.a, HOST_MODELS.b],
  initialActiveModelId: HOST_MODELS.a.id,
});

function ModelsLifecycleHarness({
  initialExternal,
  strict,
}: {
  initialExternal: "host" | "none";
  strict: boolean;
}) {
  const [externalMode, setExternalMode] = useState<"host" | "none">(initialExternal);
  window.__harness.setExternal = (mode) => {
    flushSync(() => setExternalMode(mode));
  };
  const tree = (
    <ModelsSettingsView store={externalMode === "host" ? hostStore : undefined} />
  );
  return strict ? <StrictMode>{tree}</StrictMode> : tree;
}

const anchorId = params.get("anchor") || "models:field:displayName";
const anchorTab = params.get("tab") || "editor";
const anchorTarget = {
  id: "models",
  label: params.get("label") || "显示名称",
  anchor: anchorId,
  tab: anchorTab,
};

function ModelsAnchorHarness({ external }: { external: boolean }) {
  return (
    <SettingsSearchTargetContext.Provider value={anchorTarget}>
      <ModelsSettingsView store={external ? hostStore : undefined} />
    </SettingsSearchTargetContext.Provider>
  );
}

if (which === "models-quick" && params.get("many") === "1") {
  // 长列表夹具：让菜单内容高度超过可用视口，验证 maxHeight 内滚动可达。
  const extra = Array.from({ length: 60 }, (_, index) =>
    model(`scroll-${index + 1}`, `滚动模型 ${String(index + 1).padStart(2, "0")}`, 64_000),
  );
  hostStore.replaceModels([HOST_MODELS.a, ...extra]);
}

function ModelsQuickHarness() {
  const [open, setOpen] = useState(false);
  const nearTop = params.get("top") === "1";
  const alignRight = params.get("align") === "right";
  return (
    <div style={{ minHeight: 720, padding: 24, boxSizing: "border-box", background: "var(--surface-page)" }}>
      <div
        className="wb-composer"
        style={{
          position: "relative",
          width: "min(520px, 100%)",
          height: 160,
          marginTop: nearTop ? 8 : 320,
          border: "1px solid var(--border-subtle)",
          borderRadius: 16,
          background: "var(--surface-card)",
        }}
      >
        <button
          type="button"
          className="wb-model"
          data-testid="open-model"
          style={
            alignRight
              ? { position: "absolute", right: 16, top: 16, padding: "6px 12px" }
              : { margin: 16, padding: "6px 12px" }
          }
          onClick={() => setOpen(true)}
        >
          选择模型
        </button>
        <output data-testid="dialog-open">{String(open)}</output>
      </div>
      <ModelDialog open={open} onOpenChange={setOpen} store={hostStore} />
    </div>
  );
}

interface WorkflowDispatchRecord {
  readonly type: string;
  readonly command: string | null;
  readonly abortedAtStart: boolean;
  aborted: boolean;
  abortReason: string | null;
  readonly startedAt: number;
  settledAt: number | null;
}

const workflowMode = params.get("mode") === "fast" ? "fast" : "hang";
const workflowRecords: WorkflowDispatchRecord[] = [];
let workflowJournalState: unknown;

function memoryWorkflowRuntime(
  getContext: () => {
    readonly workspaceRoot: string | null;
    readonly sessionId: string | null;
  },
): WorkflowPanelRuntimePort {
  return {
    captureRunContext() {
      const context = getContext();
      return {
        runContext: context,
        contextKey: JSON.stringify([context.sessionId, context.workspaceRoot]),
      };
    },
    createJournal() {
      return createDurableWorkflowJournalPort({
        load: () => workflowJournalState,
        save: (next) => {
          workflowJournalState = JSON.parse(JSON.stringify(next));
        },
      });
    },
    registerRun: () => () => undefined,
  };
}

const WORKFLOW_SOURCE = JSON.stringify({
  name: "unmount-cancel",
  steps: [
    { id: "s1", name: "第一步", kind: "run", command: "mem-step-one" },
    { id: "s2", name: "第二步", kind: "run", command: "mem-step-two", needs: ["s1"] },
    { id: "s3", name: "第三步", kind: "run", command: "mem-step-three", needs: ["s2"] },
  ],
});

// 隔离内存执行器：复用真实 createDesktopWorkflowExecutor 的参数映射与信号传递，
// 但 dispatchTool 只读写本页内存数组，不接任何真实工具/IPC/进程/网络/文件。
const workflowExecutor = createDesktopWorkflowExecutor({
  dispatchTool: async (call, signal) => {
    const command = typeof call.command === "string" ? call.command : null;
    const record: WorkflowDispatchRecord = {
      type: String(call.type),
      command,
      abortedAtStart: signal.aborted,
      aborted: false,
      abortReason: null,
      startedAt: Date.now(),
      settledAt: null,
    };
    workflowRecords.push(record);
    if (workflowMode === "hang" && workflowRecords.length === 1) {
      return await new Promise((_resolve, reject) => {
        const onAbort = () => {
          record.aborted = true;
          record.abortReason = String(signal.reason ?? "");
          record.settledAt = Date.now();
          reject(new Error("memory-step-aborted"));
        };
        if (signal.aborted) {
          onAbort();
          return;
        }
        signal.addEventListener("abort", onAbort, { once: true });
      });
    }
    record.settledAt = Date.now();
    return {
      ok: true,
      toolName: call.type,
      content: `memory-only:${command ?? call.type}`,
      exitCode: 0,
    };
  },
});

function WorkflowHarness({ strict }: { strict: boolean }) {
  const [mounted, setMounted] = useState(true);
  window.__harness.unmountWorkflowPanel = () => {
    flushSync(() => setMounted(false));
  };
  const runtime = memoryWorkflowRuntime(() => ({
    workspaceRoot: "/memory-workflow",
    sessionId: "memory-session",
  }));
  const tree = (
    <div>
      <button
        type="button"
        data-testid="unmount-workflow"
        onClick={() => setMounted(false)}
      >
        卸载面板
      </button>
      {mounted && (
        <WorkflowPanel
          initialSource={WORKFLOW_SOURCE}
          executor={workflowExecutor}
          runtime={runtime}
        />
      )}
    </div>
  );
  return strict ? <StrictMode>{tree}</StrictMode> : tree;
}

let releaseSlowWorkflowScan: (() => void) | undefined;
const slowWorkflowScan = new Promise<string>((resolve) => {
  releaseSlowWorkflowScan = () => resolve(
    JSON.stringify({
      name: "stale-project-a",
      steps: [{ id: "a", kind: "run", command: "echo stale-a" }],
    }),
  );
});

const workflowContextPort = {
  async listProjectFiles({ root }: { readonly root?: string | null }) {
    return {
      files: [
        {
          path: `${root}/workflows/context.yaml`,
          name: "context.yaml",
          rel: "workflows/context.yaml",
        },
      ],
      truncated: false,
    };
  },
  async readTextFile({ path }: { readonly path: string }) {
    if (path.startsWith("/project-a/")) return slowWorkflowScan;
    if (path.startsWith("/project-b/")) {
      return JSON.stringify({
        name: "current-project-b",
        steps: [{ id: "b", kind: "run", command: "echo current-b" }],
      });
    }
    throw new Error("unexpected workflow context path");
  },
};

function WorkflowContextHarness() {
  const [context, setContext] = useState({
    workspaceRoot: "/project-a",
    sessionId: "session-a",
  });
  window.__harness.setWorkflowContext = (next) => {
    flushSync(() => setContext(next));
  };
  window.__harness.releaseWorkflowScan = () => releaseSlowWorkflowScan?.();
  const runtime = memoryWorkflowRuntime(() => context);
  return (
    <WorkflowPanel
      workspaceRoot={context.workspaceRoot}
      sessionId={context.sessionId}
      filePort={workflowContextPort}
      executor={workflowExecutor}
      runtime={runtime}
    />
  );
}

const testFlowExecutions: Array<{
  readonly action: string;
  readonly context: {
    readonly workspaceRoot: string;
    readonly sessionId: string;
  } | null;
  readonly signalAborted: boolean;
}> = [];

const testFlowContextPort: TestFlowPanelPort = {
  async execute(request, options) {
    const action = String(request.action ?? "");
    testFlowExecutions.push({
      action,
      context: options?.context ?? null,
      signalAborted: options?.signal?.aborted ?? false,
    });
    return {
      ok: true,
      action: action === "list" ? "list" : "unknown",
      content: "内存 test_flow 刷新已完成",
      attempted: false,
      mutated: false,
    };
  },
};

function TestFlowContextHarness() {
  const [context, setContext] = useState({
    workspaceRoot: "/project-a",
    sessionId: "session-a",
  });
  window.__harness.setTestFlowContext = (next) => {
    flushSync(() => setContext(next));
  };
  return (
    <TestFlowPanelSection
      workspaceRoot={context.workspaceRoot}
      sessionId={context.sessionId}
      port={testFlowContextPort}
    />
  );
}

type WorkflowPrepareScenario =
  | "human"
  | "auto"
  | "deny"
  | "wait-cancel"
  | "wait-unmount";

const workflowPrepareEvents: WorkflowPrepareEvent[] = [];
const WORKFLOW_PREPARE_SOURCE = JSON.stringify({
  name: "prepare-approval",
  steps: [
    {
      id: "prepare-step",
      name: "审批准备步骤",
      kind: "run",
      command: "echo prepared",
    },
  ],
});

function requestedWorkflowPrepareScenario(): WorkflowPrepareScenario {
  const raw = params.get("scenario");
  return raw === "human" ||
    raw === "deny" ||
    raw === "wait-cancel" ||
    raw === "wait-unmount"
    ? raw
    : "auto";
}

function createWorkflowPrepareFixture(scenario: WorkflowPrepareScenario) {
  const workspaceRoot = "/prepare-project";
  const sessionId = "prepare-session";
  const readSecuritySettings = () => ({
    defaultApprovalMode: (scenario === "auto" ? "auto" : "ask") as
      | "ask"
      | "strict"
      | "auto",
    blockDangerousCommands: true,
  });
  const runContext = createWorkflowRunContext({
    mode: "agent",
    sessionId,
    workspaceRoot,
    agentTeamEnabled: true,
    securityPolicyFingerprint: createSecurityPolicyFingerprint(
      readSecuritySettings,
    ),
  });
  const getContext = () => ({
    mode: "agent",
    sessionId,
    workspaceRoot,
    agentTeamEnabled: true,
  });
  const executor = async (ctx: {
    readonly step: { readonly id: string };
    readonly markAttempted: () => void;
  }) => {
    ctx.markAttempted();
    workflowPrepareEvents.push({
      type: "step",
      runId: ctx.step.id,
    });
    return {
      ok: true,
      exitCode: 0,
      content: `memory:${ctx.step.id}`,
    };
  };
  const authorizer = createWorkflowToolAuthorizer({
    getContext,
    getAgentTeamEnabled: () => true,
    readSecuritySettings,
    requestApproval: async (
      _call,
      _decision,
      signal,
    ) => {
      workflowPrepareEvents.push({ type: "approval-request" });
      if (scenario === "wait-cancel" || scenario === "wait-unmount") {
        return await new Promise<boolean>((resolve) => {
          workflowPrepareEvents.push({ type: "approval-wait" });
          const abort = () => {
            workflowPrepareEvents.push({
              type: "approval-aborted",
              reason: String(signal.reason ?? ""),
            });
            resolve(false);
          };
          if (signal.aborted) {
            abort();
          } else {
            signal.addEventListener("abort", abort, { once: true });
          }
        });
      }
      return scenario !== "deny";
    },
  });
  const registry = createWorkflowRunRegistry();
  const wiring = createWorkflowRuntimeWiring({
    captureRunContext: () => runContext,
    registry,
    invokeJournal: async () => ({ pending: false, state: "idle" }),
  });
  let journalState: unknown;
  const basePreparer = createWorkflowPanelRunPreparer({
    freezeRunContext: wiring.freezeRunContext,
    authorize: (call, signal, approvalContext, frozenContext) =>
      authorizer(
        call,
        signal,
        undefined,
        approvalContext,
        frozenContext,
      ),
    getExecutor: () => executor,
  });
  const runtime: WorkflowPanelRuntimePort = {
    captureRunContext: wiring.panelRuntime.captureRunContext,
    async prepareRun(input) {
      workflowPrepareEvents.push({
        type: "prepare-start",
        runId: input.runId,
      });
      const result = await basePreparer(input);
      workflowPrepareEvents.push({
        type: "prepare-settled",
        runId: input.runId,
        status: getWorkflowRunApproval(
          input.runId,
          runContext,
        ).status,
        ...(result.allowed ? {} : { code: result.code }),
      });
      return result;
    },
    createJournal() {
      workflowPrepareEvents.push({ type: "journal-created" });
      return createDurableWorkflowJournalPort({
        load: () => journalState,
        save: (next) => {
          journalState = JSON.parse(JSON.stringify(next));
        },
      });
    },
    registerRun(registration) {
      const unregister = wiring.panelRuntime.registerRun(registration);
      workflowPrepareEvents.push({
        type: "register",
        runId: registration.runId,
        status: getWorkflowRunApproval(
          registration.runId,
          runContext,
        ).status,
      });
      return () => {
        workflowPrepareEvents.push({
          type: "unregister",
          runId: registration.runId,
        });
        unregister();
      };
    },
    clearRunApproval(runId) {
      workflowPrepareEvents.push({ type: "clear-approval", runId });
      clearWorkflowRunApproval(runId);
    },
  };
  return {
    workspaceRoot,
    sessionId,
    executor,
    runtime,
  };
}

function WorkflowPrepareHarness() {
  const [fixture] = useState(() =>
    createWorkflowPrepareFixture(requestedWorkflowPrepareScenario()),
  );
  const [mounted, setMounted] = useState(true);
  window.__harness.unmountWorkflowPanel = () => {
    flushSync(() => setMounted(false));
  };
  return (
    <div>
      <button
        type="button"
        data-testid="unmount-workflow"
        onClick={() => setMounted(false)}
      >
        卸载面板
      </button>
      {mounted && (
        <WorkflowPanel
          initialSource={WORKFLOW_PREPARE_SOURCE}
          workspaceRoot={fixture.workspaceRoot}
          sessionId={fixture.sessionId}
          executor={fixture.executor}
          runtime={fixture.runtime}
        />
      )}
    </div>
  );
}

const strict = params.get("strict") === "1";
// React 19.3 的 StrictMode 副作用重建需要根级 unstable_strictMode 选项，
// 否则只做双次渲染、不会执行 effect 的 setup→cleanup→setup。
const root = createRoot(
  document.getElementById("root")!,
  strict ? ({ unstable_strictMode: true } as never) : undefined,
);
window.__harness = {
  probe: modelProbe,
  hostStore,
  models: {
    a: HOST_MODELS.a,
    b: HOST_MODELS.b,
    c: HOST_MODELS.c,
    ownedOne: OWNED_ONE,
    ownedTwo: OWNED_TWO,
    stale: STALE_MODEL,
  },
  unmount: () => root.unmount(),
  workflowRecords,
  testFlowExecutions,
  workflowPrepareEvents,
};

root.render(
  which === "models-anchor" ? (
    <ModelsAnchorHarness external={params.get("external") !== "none"} />
  ) : which === "models-quick" ? (
    <ModelsQuickHarness />
  ) : which === "workflow-context" ? (
    <WorkflowContextHarness />
  ) : which === "workflow" ? (
    <WorkflowHarness strict={strict} />
  ) : which === "test-flow-context" ? (
    <TestFlowContextHarness />
  ) : which === "workflow-prepare" ? (
    <WorkflowPrepareHarness />
  ) : (
    <ModelsLifecycleHarness
      initialExternal={params.get("external") === "none" ? "none" : "host"}
      strict={strict}
    />
  ),
);

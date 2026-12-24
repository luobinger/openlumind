import {
  createDesktopTestFlowRuntime,
  createDesktopTestFlowStorage,
  type TestFlowDesktopIpcPort,
} from "./testFlowDesktopPorts";
import {
  createTestFlowService,
  type TestFlowExecuteOptions,
  type TestFlowRequest,
  type TestFlowService,
} from "../features/workflow/testFlowService";

export interface TestFlowHost {
  resolveService(workspaceRoot: string): TestFlowService | null;
  abortProject(workspaceRoot: string | null | undefined): void;
  abortAll(): void;
  dispose(): void;
}

export interface CreateDesktopTestFlowHostOptions {
  /** 测试与内嵌宿主可注入 IPC 端口；生产默认使用当前桌面 IPC。 */
  readonly ipcPort?: TestFlowDesktopIpcPort;
}

function projectKey(root: string): string {
  const normalized = root.trim().replace(/\\/g, "/");
  return normalized === "/" ? normalized : normalized.replace(/\/+$/, "");
}

/**
 * 按项目缓存真实 test_flow 服务，并为每次运行建立可中止登记。
 * 切换项目、关闭面板或销毁内核时，旧项目的执行信号会被主动中止，回执不能串入新项目。
 */
export function createDesktopTestFlowHost(
  options: CreateDesktopTestFlowHostOptions = {},
): TestFlowHost {
  const storage = createDesktopTestFlowStorage(
    options.ipcPort ? { ipcPort: options.ipcPort } : {},
  );
  const services = new Map<string, TestFlowService>();
  const activeRuns = new Map<string, Set<AbortController>>();
  let disposed = false;

  function rawService(key: string): TestFlowService {
    const existing = services.get(key);
    if (existing) return existing;
    const created = createTestFlowService({
      projectRoot: key,
      storePort: storage,
      runtime: createDesktopTestFlowRuntime({
        projectRoot: key,
        ...(options.ipcPort ? { ipcPort: options.ipcPort } : {}),
      }),
    });
    services.set(key, created);
    return created;
  }

  function resolveService(workspaceRoot: string): TestFlowService | null {
    if (disposed) return null;
    const key = projectKey(workspaceRoot);
    if (!key || !(key.startsWith("/") || /^[A-Za-z]:\//.test(key))) {
      return null;
    }
    const service = rawService(key);
    return {
      store: service.store,
      async execute(
        request: TestFlowRequest,
        runOptions?: TestFlowExecuteOptions,
      ) {
        if (disposed || runOptions?.signal?.aborted) {
          return {
            ok: false,
            action: "unknown" as const,
            code: "TEST_FLOW_CANCELLED",
            content: "test_flow 已取消，未执行。",
            attempted: false,
            mutated: false,
          };
        }
        const controller = new AbortController();
        const external = runOptions?.signal;
        const onAbort = () => controller.abort(external?.reason ?? "cancelled");
        external?.addEventListener("abort", onAbort, { once: true });
        const runs = activeRuns.get(key) ?? new Set<AbortController>();
        runs.add(controller);
        activeRuns.set(key, runs);
        try {
          return await service.execute(request, {
            signal: controller.signal,
            ...(runOptions?.context ? { context: runOptions.context } : {}),
            ...(runOptions?.approvedExecution
              ? { approvedExecution: runOptions.approvedExecution }
              : {}),
            ...(runOptions?.networkApproved === true
              ? { networkApproved: true }
              : {}),
          });
        } finally {
          external?.removeEventListener("abort", onAbort);
          runs.delete(controller);
          if (runs.size === 0) activeRuns.delete(key);
        }
      },
    };
  }

  function abortProject(workspaceRoot: string | null | undefined): void {
    if (!workspaceRoot) return;
    const key = projectKey(workspaceRoot);
    const runs = activeRuns.get(key);
    if (!runs) return;
    for (const controller of runs) {
      controller.abort("workspace_changed");
    }
  }

  function abortAll(): void {
    for (const runs of activeRuns.values()) {
      for (const controller of runs) {
        controller.abort("host_disposed");
      }
    }
    activeRuns.clear();
  }

  return {
    resolveService,
    abortProject,
    abortAll,
    dispose() {
      if (disposed) return;
      disposed = true;
      abortAll();
      services.clear();
    },
  };
}

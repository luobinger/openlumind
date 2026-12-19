/**
 * 真实 `Wave3HostDeps` 默认构造工厂（`features/context/defaultWave3Deps.ts`）。
 * 彻底替代旧空桩回调：
 * - 从真实 `safeStorage` / 可注入偏好读取器读取特性开关、记忆开关与自动交接设置；
 * - 通过真实 `core/ipc` (`ipc.invoke`) 透传 `rea_module_state` 等 Rust 命令；
 * - 通过真实 `GatewayClient` 透传 `/api/ide/context-event` 与 `/api/ide/product-context`。
 * 依赖边界：纯 TS，不导入 `@/shared` 顶层 JSX 桶。
 */

import type { GatewayClient, GatewayHeaderOptions } from "../../core/gateway";
import { ipc, type IpcCommandArgs, type IpcCommandName } from "../../core/ipc";
import {
  readJson,
  resolveBrowserStorage,
  type StorageLike,
} from "../../core/storage";
import type { AutoHandoffPacket, HandoffConfigLike } from "./autoHandoff";
import { createContextToolExecutor } from "./contextTools";
import type {
  Wave3ContextRequestResult,
  Wave3HostDeps,
  Wave3SessionLike,
  Wave3ToolCall,
} from "./wave3Host";

export const WAVE3_SETTINGS_STORAGE_KEY = "openlumind.contextSettings.v1" as const;
export const MEMORY_SETTINGS_STORAGE_KEY = "openlumind.memory.v1" as const;

export interface Wave3StoredSettings {
  readonly productDocs?: boolean;
  readonly autoMemoryExtraction?: boolean;
  readonly autoSkillCrystallize?: boolean;
  readonly commercialWriteNote?: boolean;
  readonly fileBloatNote?: boolean;
  readonly boundaryCaseNote?: boolean;
  readonly autoHandoffEnabled?: boolean;
  readonly advisor?: boolean | string;
  readonly wallAutoAdvisor?: boolean;
  readonly [key: string]: unknown;
}

export interface DefaultWave3HostDepsOptions {
  readonly storage?: StorageLike | null;
  readonly settingsReader?: () => Wave3StoredSettings | null | undefined;
  readonly gatewayClient?: GatewayClient;
  readonly invoke?: (command: string, args?: Record<string, unknown>) => Promise<unknown>;
  readonly getWorkspaceRoot?: () => string;
  readonly getSessionId?: () => string;
  readonly hostFeatureFlags?: () => Record<string, unknown> | undefined;
  readonly notify?: (message: string, session?: Wave3SessionLike) => void;
  readonly skillsChanged?: () => void;
  readonly isCurrent?: (session: Wave3SessionLike) => boolean;
  readonly autoHandoff?: (
    packet: AutoHandoffPacket,
    session: Wave3SessionLike,
  ) => Promise<unknown>;
  readonly contextLimit?: (model: string, group: string) => number;
  readonly summary?: Wave3HostDeps["summary"];
  readonly overrides?: Partial<Wave3HostDeps>;
}

function readStoredWave3Settings(storage: StorageLike | null): Wave3StoredSettings {
  const fromContextKey = readJson<Wave3StoredSettings | null>(
    storage,
    WAVE3_SETTINGS_STORAGE_KEY,
    null,
  );
  const fromMemoryKey = readJson<Record<string, unknown> | null>(
    storage,
    MEMORY_SETTINGS_STORAGE_KEY,
    null,
  );
  const merged: Record<string, unknown> = {};
  if (fromMemoryKey && typeof fromMemoryKey === "object") {
    if (typeof fromMemoryKey.enabled === "boolean") {
      merged.autoMemoryExtraction = fromMemoryKey.enabled;
    }
    if (typeof fromMemoryKey.autoMemoryExtraction === "boolean") {
      merged.autoMemoryExtraction = fromMemoryKey.autoMemoryExtraction;
    }
    if (typeof fromMemoryKey.autoSkillCrystallize === "boolean") {
      merged.autoSkillCrystallize = fromMemoryKey.autoSkillCrystallize;
    }
    if (typeof fromMemoryKey.advisor === "boolean" || typeof fromMemoryKey.advisor === "string") {
      merged.advisor = fromMemoryKey.advisor;
    }
    if (typeof fromMemoryKey.wallAutoAdvisor === "boolean") {
      merged.wallAutoAdvisor = fromMemoryKey.wallAutoAdvisor;
    }
  }
  if (fromContextKey && typeof fromContextKey === "object") {
    Object.assign(merged, fromContextKey);
  }
  return merged;
}

/** 读取当前持久化的 Wave3/记忆设置快照（供请求组装判断 advisor 等开关是否启用）。 */
export function readWave3SettingsSnapshot(
  storage?: StorageLike | null,
): Wave3StoredSettings {
  return readStoredWave3Settings(resolveBrowserStorage(storage));
}

function toGatewayHeaders(rawHeaders: Record<string, string>): GatewayHeaderOptions {
  // 合同要求 x-ide-project-root 保持 URL 编码：contextHeaders 已 encodeURIComponent，
  // 网关用 unquote(header) 与 body.root 比对；Rust 侧同样编码。这里若先 decode 再发，
  // 含中文/空格的临时项目路径会因 fetch 拒绝非 ByteString 头直接抛错。
  const rootHeader = rawHeaders["x-ide-project-root"];
  return {
    projectRoot: rootHeader || undefined,
    sessionId: rawHeaders["x-ide-session-id"],
    contextEvents: rawHeaders["x-ide-context-events"],
    extra: {
      ...(rawHeaders["x-ide-task-origin"]
        ? { "x-ide-task-origin": rawHeaders["x-ide-task-origin"] }
        : {}),
      ...(rawHeaders["x-ide-feature-flags"]
        ? { "x-ide-feature-flags": rawHeaders["x-ide-feature-flags"] }
        : {}),
    },
  };
}

function defaultToolSucceeded(_call: Wave3ToolCall, result: unknown): boolean {
  if (!result || typeof result !== "object") {
    return Boolean(result);
  }
  const rec = result as { ok?: unknown; cancelled?: unknown; failure?: unknown };
  if (rec.cancelled === true || rec.failure) {
    return false;
  }
  return rec.ok !== false;
}

/**
 * 构造真实对接偏好存储、`core/ipc` 与 `GatewayClient` 的 `Wave3HostDeps`。
 * 所有默认开关遵循 fail-closed 原则（如 `autoMemoryExtraction`、`autoHandoffEnabled` 未显式开启时返回 `false`）。
 */
export function createDefaultWave3HostDeps(
  options: DefaultWave3HostDepsOptions = {},
): Wave3HostDeps {
  const storage = resolveBrowserStorage(options.storage);
  let cachedSettings: Wave3StoredSettings = options.settingsReader
    ? { ...(options.settingsReader() ?? {}) }
    : readStoredWave3Settings(storage);

  const refreshSettings = async (): Promise<void> => {
    cachedSettings = options.settingsReader
      ? { ...(options.settingsReader() ?? {}) }
      : readStoredWave3Settings(storage);
  };

  const invokeImpl: Wave3HostDeps["invoke"] =
    options.invoke ??
    ((command, args) =>
      ipc.invoke(
        command as IpcCommandName,
        args as IpcCommandArgs<IpcCommandName>,
      ));

  const contextTools = createContextToolExecutor({
    invoke: invokeImpl,
    gatewayClient: options.gatewayClient,
    setting: (name) => cachedSettings[name],
    skillsChanged: options.skillsChanged,
    getWorkspaceRoot: options.getWorkspaceRoot,
  });

  const requestImpl: Wave3HostDeps["request"] = async (
    endpoint,
    body,
    headers,
    signal,
  ): Promise<Wave3ContextRequestResult> => {
    const gatewayClient = options.gatewayClient;
    if (!gatewayClient) {
      return {
        ok: false,
        status: "code-map-unavailable",
        context: "",
        diagnostics: [{ code: "gateway-missing", message: "GatewayClient not configured" }],
        degraded: true,
      };
    }

    const gwHeaders = toGatewayHeaders(headers);
    if (endpoint === "/api/ide/context-event" && typeof gatewayClient.postContextEvent !== "function") {
      // 只实现流式对话的网关替身/旧客户端没有上下文事件能力：按 gateway-missing 降级，
      // 不把工具调用变成未捕获 TypeError（真实桌面 GatewayClient 始终实现该方法）。
      return {
        ok: false,
        status: "code-map-unavailable",
        context: "",
        diagnostics: [{ code: "gateway-missing", message: "GatewayClient context events unavailable" }],
        degraded: true,
      };
    }
    if (endpoint === "/api/ide/product-context") {
      const resp = await gatewayClient.getProductContext(
        {
          prompt: String(body.prompt ?? ""),
          model: typeof body.model === "string" ? body.model : undefined,
        },
        gwHeaders,
        signal,
      );
      return {
        ok: true,
        context: typeof resp?.context === "string" ? resp.context : "",
      };
    }

    const resp = await gatewayClient.postContextEvent(
      {
        root: String(body.root ?? options.getWorkspaceRoot?.() ?? ""),
        sessionId: String(body.sessionId ?? options.getSessionId?.() ?? ""),
        event: String(body.event ?? ""),
        ...(typeof body.turnId === "string" ? { turnId: body.turnId } : {}),
        ...(typeof body.prompt === "string" ? { prompt: body.prompt } : {}),
        ...(typeof body.tool === "string" ? { tool: body.tool } : {}),
        ...(Array.isArray(body.targets) ? { targets: body.targets } : {}),
        ...(typeof body.success === "boolean" ? { success: body.success } : {}),
        ...(typeof body.command === "string" ? { command: body.command } : {}),
      },
      gwHeaders,
      signal,
    );
    return {
      ok: typeof resp?.ok === "boolean" ? resp.ok : true,
      ...(typeof resp?.status === "string" ? { status: resp.status } : {}),
      ...(typeof resp?.context === "string" ? { context: resp.context } : {}),
      ...(typeof resp?.root === "string" ? { root: resp.root } : {}),
      ...(Array.isArray(resp?.missing) ? { missing: resp.missing as string[] } : {}),
      ...(Array.isArray(resp?.diagnostics)
        ? {
            diagnostics: resp.diagnostics as Array<
              string | { code?: string; message?: string }
            >,
          }
        : {}),
      ...(typeof resp?.degraded === "boolean" ? { degraded: resp.degraded } : {}),
    };
  };

  const base: Wave3HostDeps = {
    setting: (name) => cachedSettings[name],
    memoryEnabled: () => cachedSettings.autoMemoryExtraction === true,
    refreshSettings,
    invoke: invokeImpl,
    contextTools,
    request: requestImpl,
    notify:
      options.notify ??
      ((message) => {
        if (typeof console !== "undefined" && typeof console.warn === "function") {
          console.warn(`[wave3-context] ${message}`);
        }
      }),
    toolName: (call) => call.name || call.type,
    succeeded: defaultToolSucceeded,
    ...(options.hostFeatureFlags ? { hostFeatureFlags: options.hostFeatureFlags } : {}),
    ...(options.skillsChanged ? { skillsChanged: options.skillsChanged } : {}),
    ...(options.isCurrent ? { isCurrent: options.isCurrent } : {}),
    autoHandoffEnabled: (config?: HandoffConfigLike) =>
      config?.autoHandoffEnabled === true || cachedSettings.autoHandoffEnabled === true,
    ...(options.autoHandoff ? { autoHandoff: options.autoHandoff } : {}),
    ...(options.contextLimit ? { contextLimit: options.contextLimit } : {}),
    summary:
      options.summary ??
      (async (record) => {
        await invokeImpl("session_summary_write", { record });
      }),
  };

  if (!options.overrides) {
    return base;
  }
  return {
    ...base,
    ...options.overrides,
  };
}

/**
 * REA 最小 MCP 分级审批门控与同轮工具同步元数据（纯 TS，脱离 React）。
 * 承接 `design/decisions/ADR-006_optional-rea-mcp-module.md` 与 `patch_rea_mcp_hooks.py`。
 * 依赖边界：零外部重依赖，不依赖 React 或其他 `features/*`。
 */

export const REA_SERVER_NAME = "rea";
export const REA_TOOL_PREFIX = "mcp__rea__";

export type ReaRiskLevel = "readonly_analysis" | "dynamic_instrumentation" | "write_patch";

export interface McpToolAnnotations {
  readonly readOnlyHint?: boolean;
  readonly destructiveHint?: boolean;
  readonly idempotentHint?: boolean;
  readonly openWorldHint?: boolean;
}

export interface ReaToolDefinition {
  readonly name: string;
  readonly annotations?: McpToolAnnotations | null;
  readonly description?: string;
}

export interface ReaServerApprovalConfig {
  readonly __michael?: {
    readonly approve?: "annotation-gated" | "auto" | string;
    readonly desc?: string;
    readonly managed_by?: string;
  };
}

export interface ReaApprovalDecision {
  readonly toolName: string;
  readonly riskLevel: ReaRiskLevel;
  readonly autoApprove: boolean;
  readonly require_approval: boolean;
  readonly mustAsk: boolean;
  readonly reason: string;
}

const DYNAMIC_INSTRUMENTATION_RE = /(?:^|[_/.-])(frida|adb|attach|hook|trace|capture|browser|process|debugger|spawn)(?:$|[_/.-])/i;
const WRITE_PATCH_RE = /(?:^|[_/.-])(patch|write|modify|edit|delete|remove|kill|inject|install|flash)(?:$|[_/.-])/i;

/**
 * 按 MCP ToolAnnotations 判定 `annotation-gated` 是否允许自动放行。
 * - 缺失 annotations 时 fail-closed（返回 false）。
 * - `readOnlyHint === true` 放行。
 * - `destructiveHint === true` 或非boolean 拦截。
 * - `idempotentHint === false && openWorldHint === true` 拦截。
 */
export function shouldAutoApproveAnnotationGated(annotations: McpToolAnnotations | null | undefined): boolean {
  if (!annotations || typeof annotations !== "object") {
    return false;
  }
  if (annotations.readOnlyHint === true) {
    return true;
  }
  if (annotations.destructiveHint === true) {
    return false;
  }
  if (typeof annotations.destructiveHint !== "boolean") {
    return false;
  }
  if (annotations.idempotentHint === false && annotations.openWorldHint === true) {
    return false;
  }
  return true;
}

/**
 * 计算某条 MCP 工具在装配时的 `autoApprove` 布尔值。
 * 仅当服务端配置显式声明 `__michael.approve === "annotation-gated"` 时接管，其余保留 fallback。
 */
export function computeToolAutoApprove(
  serverConfig: ReaServerApprovalConfig | null | undefined,
  toolDef: ReaToolDefinition | null | undefined,
  fallbackAutoApprove: boolean,
): boolean {
  const mode = serverConfig?.__michael?.approve;
  if (mode !== "annotation-gated") {
    return Boolean(fallbackAutoApprove);
  }
  return shouldAutoApproveAnnotationGated(toolDef?.annotations);
}

/**
 * 按风险分级判定 REA MCP 工具调用是否需要强制审批：
 * - `readonly_analysis`：只读分析或本地静态分析（仅写会话缓存），`require_approval: false`；
 * - `dynamic_instrumentation`：Frida / ADB / 进程 / 抓包等动态插桩，强制 `require_approval: true`；
 * - `write_patch`：破坏性写入/修补或缺失注解（fail-closed），强制 `require_approval: true`。
 */
export function evaluateReaMcpApproval(input: {
  readonly toolName: string;
  readonly annotations?: McpToolAnnotations | null;
  readonly serverConfig?: ReaServerApprovalConfig | null;
  readonly globalMode?: "auto" | "approve" | string;
}): ReaApprovalDecision {
  const toolName = String(input.toolName || "").trim();
  const annotations = input.annotations ?? null;
  const approveMode = input.serverConfig?.__michael?.approve ?? "annotation-gated";

  if (!annotations || typeof annotations !== "object") {
    return {
      toolName,
      riskLevel: WRITE_PATCH_RE.test(toolName)
        ? "write_patch"
        : DYNAMIC_INSTRUMENTATION_RE.test(toolName)
          ? "dynamic_instrumentation"
          : "write_patch",
      autoApprove: false,
      require_approval: true,
      mustAsk: true,
      reason: "缺失 ToolAnnotations，按 fail-closed 强制要求用户显式审批。",
    };
  }

  const isDynamic =
    (annotations.idempotentHint === false && annotations.openWorldHint === true) ||
    DYNAMIC_INSTRUMENTATION_RE.test(toolName);

  const isWritePatch =
    annotations.destructiveHint === true ||
    typeof annotations.destructiveHint !== "boolean" ||
    (WRITE_PATCH_RE.test(toolName) && annotations.readOnlyHint !== true);

  if (isWritePatch) {
    return {
      toolName,
      riskLevel: "write_patch",
      autoApprove: false,
      require_approval: true,
      mustAsk: true,
      reason: "高危写入/修补操作，强制要求用户显式审批。",
    };
  }

  if (isDynamic) {
    return {
      toolName,
      riskLevel: "dynamic_instrumentation",
      autoApprove: false,
      require_approval: true,
      mustAsk: true,
      reason: "动态插桩或外部目标采集操作，强制要求用户显式审批。",
    };
  }

  if (approveMode === "annotation-gated") {
    const autoApprove = shouldAutoApproveAnnotationGated(annotations);
    return {
      toolName,
      riskLevel: "readonly_analysis",
      autoApprove,
      require_approval: !autoApprove,
      mustAsk: !autoApprove,
      reason: autoApprove ? "静态只读分析工具，annotation-gated 自动放行。" : "未通过注解校验，需确认。",
    };
  }

  const globalIsApprove = String(input.globalMode || "auto").toLowerCase() === "approve";
  return {
    toolName,
    riskLevel: "readonly_analysis",
    autoApprove: !globalIsApprove,
    require_approval: globalIsApprove,
    mustAsk: globalIsApprove,
    reason: globalIsApprove ? "全局审批模式下需确认。" : "非受控模式自动放行。",
  };
}

export interface ReaToolSchemaEntry {
  readonly function?: {
    readonly name?: string;
  };
  readonly [key: string]: unknown;
}

export interface ReaRunToolSyncTarget {
  readonly mcpToolMap: Map<string, unknown>;
  readonly toolRegistry: Map<string, ReaToolSchemaEntry>;
  readonly toolSchemas: ReaToolSchemaEntry[];
  readonly syncGeneration: number;
  readonly lastSyncedTools: readonly string[];
  readonly bypassCooldownFloor: boolean;
}

export function createTurnToolSyncState(): ReaRunToolSyncTarget {
  return {
    mcpToolMap: new Map<string, unknown>(),
    toolRegistry: new Map<string, ReaToolSchemaEntry>(),
    toolSchemas: [],
    syncGeneration: 0,
    lastSyncedTools: [],
    bypassCooldownFloor: false,
  };
}

/**
 * 对应 `patch_rea_mcp_hooks.py` 中的同轮工具同步钩子：
 * 当 `discover_tools` 成功解锁冷工具后，绕过 10s 冷却地板并将新 `mcp__rea__*`
 * 工具同步进当前轮的 `mcpToolMap`、`toolRegistry` 与 `toolSchemas`。
 */
export function syncDiscoveredReaTools(
  target: ReaRunToolSyncTarget,
  globalSchemas: readonly ReaToolSchemaEntry[],
  globalToolMap: ReadonlyMap<string, unknown>,
  options?: { readonly triggeredByDiscoverTools?: boolean },
): {
  readonly next: ReaRunToolSyncTarget;
  readonly addedToolNames: readonly string[];
  readonly bypassFloor: boolean;
} {
  const bypassFloor = options?.triggeredByDiscoverTools !== false;
  const loadedNames = new Set(
    target.toolSchemas
      .map((s) => String(s?.function?.name || "").trim())
      .filter(Boolean),
  );

  const nextToolMap = new Map(target.mcpToolMap);
  const nextRegistry = new Map(target.toolRegistry);
  const nextSchemas = target.toolSchemas.slice();
  const addedToolNames: string[] = [];

  for (const schema of globalSchemas) {
    const toolName = String(schema?.function?.name || "").trim();
    if (!toolName.startsWith(REA_TOOL_PREFIX)) {
      continue;
    }
    if (globalToolMap.has(toolName)) {
      nextToolMap.set(toolName, globalToolMap.get(toolName));
    }
    nextRegistry.set(toolName, schema);
    if (!loadedNames.has(toolName)) {
      loadedNames.add(toolName);
      nextSchemas.push(schema);
      addedToolNames.push(toolName);
    }
  }

  return {
    next: {
      mcpToolMap: nextToolMap,
      toolRegistry: nextRegistry,
      toolSchemas: nextSchemas,
      syncGeneration: target.syncGeneration + 1,
      lastSyncedTools: addedToolNames,
      bypassCooldownFloor: bypassFloor,
    },
    addedToolNames,
    bypassFloor,
  };
}

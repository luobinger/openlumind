/**
 * Workflow 副作用持久化端口。
 *
 * runner 只依赖本模块定义的结构化端口；生产环境通过
 * `createAgentJournalWorkflowPort` 复用现有 `agent_journal` IPC。
 * 所有不可用、会话未保存、协议不匹配与写入失败都会显式抛错，由 runner
 * 在真实分发前 fail-closed。
 */

export type WorkflowJournalEffect = "read" | "write" | "command";

export type WorkflowJournalVerification =
  | "not_required"
  | "unverified"
  | "verified"
  | "failed"
  | "stale";

export interface WorkflowJournalCandidate {
  readonly runId: string;
  readonly stepId: string;
  readonly attempt: number;
  readonly operationId: string;
  readonly effect: WorkflowJournalEffect;
}

export interface WorkflowJournalIntent {
  readonly stepNumber?: number;
  readonly runId: string;
  readonly stepId: string;
  readonly attempt: number;
  readonly operationId: string;
  readonly effect: WorkflowJournalEffect;
  readonly toolName: string;
  readonly targets: readonly string[];
  readonly reason?: string;
}

export interface WorkflowJournalReceipt {
  readonly runId: string;
  readonly stepId: string;
  readonly attempt: number;
  readonly operationId: string;
  readonly effect: WorkflowJournalEffect;
  readonly toolOperationId?: string;
  readonly status: "done" | "failed" | "blocked" | "cancelled";
  readonly attempted: boolean;
  readonly mutated: boolean | null;
  readonly workspaceMutated?: boolean | null;
  readonly ok: boolean;
  readonly code?: string;
  readonly originalCode?: string;
  readonly resultUnknown?: boolean;
  readonly recheckRequired?: boolean;
  readonly changedFiles?: number;
  readonly mutatedPaths?: readonly string[];
  readonly fileSummary?: string;
  readonly verification: WorkflowJournalVerification;
  readonly reason?: string;
}

export interface WorkflowJournalPendingAction {
  readonly runId: string;
  readonly stepId: string;
  readonly attempt: number;
  readonly operationId: string;
  readonly effect: WorkflowJournalEffect;
  readonly state: string;
  readonly startRev?: number;
  readonly endRev?: number | null;
  /** agent_journal 返回的步骤摘要；显式核查时可直接回传。 */
  readonly journalStepId?: string;
  /** 显式核查所需的活动 journal 句柄与乐观并发序号。 */
  readonly journalRunId?: string;
  readonly journalGeneration?: number;
  readonly journalExpectedSeq?: number;
}

export interface WorkflowJournalRecoveryRequest {
  readonly runId: string;
  readonly candidates: readonly WorkflowJournalCandidate[];
}

export interface WorkflowJournalPort {
  finish?(outcome: "success" | "failed" | "cancelled"): Promise<void>;
  recoverPending(
    request: WorkflowJournalRecoveryRequest,
  ): Promise<readonly WorkflowJournalPendingAction[]>;
  recordIntent(intent: WorkflowJournalIntent): Promise<void>;
  recordReceipt(receipt: WorkflowJournalReceipt): Promise<void>;
}

export interface WorkflowPendingWorkspaceStep {
  readonly stepId: string;
  readonly effect: WorkflowJournalEffect;
  readonly state: "intent" | "unknown";
  readonly stepNumber?: number;
  readonly attempt?: number;
}

export interface WorkflowPendingWorkspaceRun {
  readonly sessionId: string;
  readonly runId: string;
  readonly generation: number;
  readonly seq: number;
  readonly sameWindow: boolean;
  readonly steps: readonly WorkflowPendingWorkspaceStep[];
}

export interface WorkflowPendingCheckResult {
  readonly blocked: boolean;
  readonly code?: string;
  readonly message?: string;
  readonly runs?: readonly WorkflowPendingWorkspaceRun[];
}

export class WorkflowJournalError extends Error {
  readonly code: string;
  readonly conflictRuns?: readonly WorkflowPendingWorkspaceRun[];

  constructor(
    code: string,
    message: string,
    cause?: unknown,
    conflictRuns?: readonly WorkflowPendingWorkspaceRun[],
  ) {
    super(message, cause === undefined ? undefined : { cause });
    this.name = "WorkflowJournalError";
    this.code = code;
    if (conflictRuns && conflictRuns.length > 0) {
      this.conflictRuns = conflictRuns;
    }
  }
}

export function isWorkflowJournalError(
  error: unknown,
): error is WorkflowJournalError {
  return error instanceof WorkflowJournalError;
}

function asRecord(value: unknown): Record<string, unknown> | undefined {
  return value !== null && typeof value === "object" && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : undefined;
}

function errorText(error: unknown): string {
  if (error instanceof Error) return error.message;
  if (typeof error === "string") return error;
  try {
    return JSON.stringify(error);
  } catch {
    return String(error);
  }
}

const KNOWN_AGENT_JOURNAL_RPC_CODE_PATTERN =
  /(?:^|[^A-Z0-9_])(?:WORKFLOW_JOURNAL_)?(PENDING_CONFLICT|SCHEMA_MISMATCH|FORBIDDEN_PATH|SESSION_NOT_SAVED|SESSION_DELETED|SCOPE_REQUIRED|STORE_UNAVAILABLE|STORE_BUSY|STORE_FULL|STORE_CORRUPT|RESULT_UNKNOWN|STALE_GENERATION|STALE_SEQUENCE|EVENT_CONFLICT|STEP_NOT_FOUND|STEP_ALREADY_RECORDED|CANCEL_PENDING|CANCELLED|PROTOCOL_MISMATCH)(?=$|[^A-Z0-9_])/;

const STORAGE_ERROR_CODES = new Set([
  "WORKFLOW_JOURNAL_UNAVAILABLE",
  "WORKFLOW_JOURNAL_STORE_UNAVAILABLE",
  "WORKFLOW_JOURNAL_STORE_BUSY",
  "WORKFLOW_JOURNAL_STORE_FULL",
  "WORKFLOW_JOURNAL_STORE_CORRUPT",
  "WORKFLOW_JOURNAL_SCHEMA_MISMATCH",
]);

export function resolveWorkflowJournalRpcCode(
  error: unknown,
  fallback = "WORKFLOW_JOURNAL_UNAVAILABLE",
): string {
  if (isWorkflowJournalError(error)) return error.code;
  const text = errorText(error).trim().toUpperCase();
  const matched = text.match(KNOWN_AGENT_JOURNAL_RPC_CODE_PATTERN);
  if (matched) return `WORKFLOW_JOURNAL_${matched[1]}`;
  return fallback;
}

export function isWorkflowJournalStorageErrorCode(
  code: string | undefined,
): boolean {
  return Boolean(code && STORAGE_ERROR_CODES.has(code));
}

export function formatWorkflowJournalStorageErrorMessage(
  code: string,
  detail: string,
  action: string,
): string {
  const cleanDetail = detail.trim();
  return `持久化日志存储不可用，已禁止执行（${code}）：Workflow ${action}失败${cleanDetail ? `（${cleanDetail}）` : ""}；已停止真实分发（非运行冲突，请排查存储状态后重试）。`;
}

export function parseRecoverWorkspaceRuns(
  reply: unknown,
): readonly WorkflowPendingWorkspaceRun[] {
  const record = asRecord(reply);
  if (!record || !Array.isArray(record.runs)) {
    throw new WorkflowJournalError(
      "WORKFLOW_JOURNAL_PROTOCOL_ERROR",
      "未决日志响应无效：缺少 runs 数组，已禁止执行。",
    );
  }
  const runs: WorkflowPendingWorkspaceRun[] = [];
  for (const rawRun of record.runs) {
    const run = asRecord(rawRun);
    if (
      !run ||
      typeof run.sessionId !== "string" ||
      !run.sessionId.trim() ||
      typeof run.runId !== "string" ||
      !run.runId.trim() ||
      typeof run.generation !== "number" ||
      !Number.isSafeInteger(run.generation) ||
      typeof run.seq !== "number" ||
      !Number.isSafeInteger(run.seq) ||
      typeof run.sameWindow !== "boolean" ||
      !Array.isArray(run.steps)
    ) {
      throw new WorkflowJournalError(
        "WORKFLOW_JOURNAL_PROTOCOL_ERROR",
        "未决日志响应无效：运行记录缺少合法字段，已禁止执行。",
      );
    }
    const steps: WorkflowPendingWorkspaceStep[] = [];
    for (const rawStep of run.steps) {
      const step = asRecord(rawStep);
      if (
        !step ||
        typeof step.stepId !== "string" ||
        !step.stepId.trim() ||
        !validEffect(step.effect) ||
        (step.state !== "intent" && step.state !== "unknown")
      ) {
        throw new WorkflowJournalError(
          "WORKFLOW_JOURNAL_PROTOCOL_ERROR",
          "未决日志响应无效：步骤记录缺少合法字段，已禁止执行。",
        );
      }
      const stepNumber = safeNonNegativeInt(step.stepNumber);
      const attempt = safeNonNegativeInt(step.attempt);
      steps.push({
        stepId: step.stepId,
        effect: step.effect,
        state: step.state,
        ...(stepNumber !== undefined ? { stepNumber } : {}),
        ...(attempt !== undefined ? { attempt } : {}),
      });
    }
    runs.push({
      sessionId: run.sessionId,
      runId: run.runId,
      generation: run.generation,
      seq: run.seq,
      sameWindow: run.sameWindow,
      steps,
    });
  }
  return runs;
}

export function formatWorkflowPendingConflictMessage(
  runs: readonly WorkflowPendingWorkspaceRun[],
  currentSessionId?: string | null,
): string {
  const normalizedSession = normalizeSessionId(currentSessionId);
  const needsReview = runs.some(
    (run) => !run.sameWindow || run.steps.some((step) => step.state === "unknown"),
  );
  if (runs.length === 0) {
    return "检测到工作区存在未决 Workflow 运行（WORKFLOW_JOURNAL_PENDING_CONFLICT），禁止重复执行；请打开「工作流核查」确认原运行状态。";
  }
  const summary = runs
    .map((run) => {
      const ownerLabel =
        normalizedSession && run.sessionId === normalizedSession
          ? `当前会话 ${run.sessionId}`
          : `会话 ${run.sessionId}`;
      return `${run.runId}（${ownerLabel}）`;
    })
    .join("、");
  const guidance = needsReview
    ? "请前往「工作流核查」完成二次确认后再决定是否新建运行；不会自动重放。"
    : "同窗口存在在途运行，请等待当前运行结束或取消后再重试。";
  return `检测到工作区存在未决运行冲突（WORKFLOW_JOURNAL_PENDING_CONFLICT）：原运行标识 ${summary}。已阻止重复执行且未弹出执行审批；${guidance}`;
}

function rpcError(
  error: unknown,
  fallback: string,
  action: string,
  conflictRuns?: readonly WorkflowPendingWorkspaceRun[],
): WorkflowJournalError {
  const code = resolveWorkflowJournalRpcCode(error, fallback);
  const detail = errorText(error).trim();
  if (code === "WORKFLOW_JOURNAL_PENDING_CONFLICT") {
    return new WorkflowJournalError(
      code,
      conflictRuns && conflictRuns.length > 0
        ? formatWorkflowPendingConflictMessage(conflictRuns)
        : `Workflow ${action}被未决运行冲突阻断（${code}）：${detail || "工作区存在未决运行"}；请前往「工作流核查」确认原运行状态，已停止真实分发。`,
      error,
      conflictRuns,
    );
  }
  if (isWorkflowJournalStorageErrorCode(code)) {
    return new WorkflowJournalError(
      code,
      formatWorkflowJournalStorageErrorMessage(code, detail, action),
      error,
    );
  }
  return new WorkflowJournalError(
    code,
    `Workflow ${action}失败（${code}）：${detail || "持久化端口不可用"}；已停止真实分发。`,
    error,
  );
}

export async function checkWorkflowWorkspacePending(options: {
  readonly workspaceRoot?: string | null;
  readonly sessionId?: string | null;
  readonly invoke?: AgentJournalInvoke;
}): Promise<WorkflowPendingCheckResult> {
  if (!options.invoke) {
    const code = "WORKFLOW_JOURNAL_UNAVAILABLE";
    return {
      blocked: true,
      code,
      message: formatWorkflowJournalStorageErrorMessage(
        code,
        "当前宿主未注入 agent_journal IPC 端口",
        "预检持久化日志",
      ),
    };
  }
  const root = absoluteWorkspaceRoot(options.workspaceRoot);
  if (!root) {
    return {
      blocked: true,
      code: "WORKFLOW_JOURNAL_WORKSPACE_UNAVAILABLE",
      message:
        "Workflow 预检持久化日志失败（WORKFLOW_JOURNAL_WORKSPACE_UNAVAILABLE）：当前工作区路径无效，无法检查未决运行；已禁止执行。",
    };
  }
  try {
    const reply = await options.invoke({ op: "recover_workspace", root });
    const runs = parseRecoverWorkspaceRuns(reply);
    if (runs.length > 0) {
      return {
        blocked: true,
        code: "WORKFLOW_JOURNAL_PENDING_CONFLICT",
        message: formatWorkflowPendingConflictMessage(runs, options.sessionId),
        runs,
      };
    }
    return { blocked: false, runs: [] };
  } catch (error) {
    const err = rpcError(
      error,
      "WORKFLOW_JOURNAL_UNAVAILABLE",
      "预检持久化日志",
    );
    return {
      blocked: true,
      code: err.code,
      message: err.message,
      ...(err.conflictRuns?.length ? { runs: err.conflictRuns } : {}),
    };
  }
}

/* -------------------------------------------------------------------------- */
/* Durable JSON storage port (tests / non-IPC hosts)                           */
/* -------------------------------------------------------------------------- */

export interface WorkflowJournalStoragePort {
  load(): unknown | Promise<unknown>;
  save(state: unknown): void | Promise<void>;
}

interface StoredJournalEntry {
  readonly intent: WorkflowJournalIntent;
  receipt?: WorkflowJournalReceipt;
}

interface StoredJournalState {
  readonly version: 1;
  readonly runs: Record<string, Record<string, StoredJournalEntry>>;
}

function cloneJson<T>(value: T): T {
  return JSON.parse(JSON.stringify(value)) as T;
}

function emptyJournalState(): StoredJournalState {
  return { version: 1, runs: {} };
}

function parseJournalState(raw: unknown): StoredJournalState {
  if (raw === undefined || raw === null) return emptyJournalState();
  const record = asRecord(raw);
  if (!record || record.version !== 1 || !asRecord(record.runs)) {
    throw new WorkflowJournalError(
      "WORKFLOW_JOURNAL_STORE_CORRUPT",
      "Workflow 持久化状态格式无效，拒绝继续分发。",
    );
  }
  return cloneJson(record as unknown as StoredJournalState);
}

function validEffect(value: unknown): value is WorkflowJournalEffect {
  return value === "read" || value === "write" || value === "command";
}

function validateIntent(intent: WorkflowJournalIntent): void {
  if (
    !intent.runId.trim() ||
    !intent.stepId.trim() ||
    !intent.operationId.trim() ||
    !Number.isSafeInteger(intent.attempt) ||
    intent.attempt < 1 ||
    !validEffect(intent.effect)
  ) {
    throw new WorkflowJournalError(
      "WORKFLOW_JOURNAL_PROTOCOL_ERROR",
      "Workflow journal intent 缺少合法的运行、步骤、尝试或副作用类型。",
    );
  }
}

function validateReceipt(receipt: WorkflowJournalReceipt): void {
  if (
    !receipt.runId.trim() ||
    !receipt.stepId.trim() ||
    !receipt.operationId.trim() ||
    !Number.isSafeInteger(receipt.attempt) ||
    receipt.attempt < 1 ||
    !validEffect(receipt.effect) ||
    typeof receipt.attempted !== "boolean" ||
    typeof receipt.ok !== "boolean"
  ) {
    throw new WorkflowJournalError(
      "WORKFLOW_JOURNAL_PROTOCOL_ERROR",
      "Workflow journal receipt 缺少合法字段。",
    );
  }
}

/**
 * 以调用方提供的持久化存储实现 intent/receipt 日志。
 * 每次写操作都先加载最新状态再保存，可用于验证跨进程恢复与禁止重放。
 */
export function createDurableWorkflowJournalPort(
  storage: WorkflowJournalStoragePort,
): WorkflowJournalPort {
  let queue: Promise<unknown> = Promise.resolve();
  function enqueue<T>(operation: () => Promise<T>): Promise<T> {
    const next = queue.then(operation, operation);
    queue = next.then(
      () => undefined,
      () => undefined,
    );
    return next;
  }

  async function load(): Promise<StoredJournalState> {
    try {
      return parseJournalState(await storage.load());
    } catch (error) {
      if (isWorkflowJournalError(error)) throw error;
      throw rpcError(error, "WORKFLOW_JOURNAL_STORE_UNAVAILABLE", "读取持久化日志");
    }
  }

  async function save(state: StoredJournalState): Promise<void> {
    try {
      await storage.save(cloneJson(state));
    } catch (error) {
      throw rpcError(error, "WORKFLOW_JOURNAL_STORE_UNAVAILABLE", "保存持久化日志");
    }
  }

  return {
    recoverPending(request) {
      return enqueue(async () => {
        const state = await load();
        const entries = state.runs[request.runId] ?? {};
        const candidates = new Map(
          request.candidates.map((candidate) => [
            candidate.operationId,
            candidate,
          ]),
        );
        const pending: WorkflowJournalPendingAction[] = [];
        for (const [operationId, entry] of Object.entries(entries)) {
          const receipt = entry.receipt;
          const isUnknownReceipt =
            receipt !== undefined &&
            (receipt.resultUnknown === true ||
              receipt.recheckRequired === true ||
              (receipt.attempted && receipt.mutated === null));
          if (receipt && !isUnknownReceipt) continue;
          const intent = entry.intent;
          const candidate = candidates.get(operationId);
          pending.push({
            runId: request.runId,
            journalRunId: request.runId,
            stepId: candidate?.stepId ?? intent.stepId,
            attempt: candidate?.attempt ?? intent.attempt,
            operationId,
            effect: intent.effect,
            state: isUnknownReceipt ? "unknown" : "intent",
          });
        }
        return pending;
      });
    },
    recordIntent(intent) {
      validateIntent(intent);
      return enqueue(async () => {
        const state = await load();
        const run = (state.runs[intent.runId] ??= {});
        const prior = run[intent.operationId];
        if (prior) {
          if (JSON.stringify(prior.intent) === JSON.stringify(intent)) return;
          throw new WorkflowJournalError(
            "WORKFLOW_JOURNAL_EVENT_CONFLICT",
            `步骤「${intent.stepId}」的 intent 已存在且内容冲突，禁止覆盖或重放。`,
          );
        }
        run[intent.operationId] = { intent: cloneJson(intent) };
        await save(state);
      });
    },
    recordReceipt(receipt) {
      validateReceipt(receipt);
      return enqueue(async () => {
        const state = await load();
        const entry = state.runs[receipt.runId]?.[receipt.operationId];
        if (!entry) {
          throw new WorkflowJournalError(
            "WORKFLOW_JOURNAL_INTENT_MISSING",
            `步骤「${receipt.stepId}」缺少已持久化的 intent，拒绝写入孤立 receipt。`,
          );
        }
        if (entry.receipt) {
          if (JSON.stringify(entry.receipt) === JSON.stringify(receipt)) return;
          throw new WorkflowJournalError(
            "WORKFLOW_JOURNAL_EVENT_CONFLICT",
            `步骤「${receipt.stepId}」的 receipt 已存在且内容冲突，禁止覆盖。`,
          );
        }
        entry.receipt = cloneJson(receipt);
        await save(state);
      });
    },
  };
}

/* -------------------------------------------------------------------------- */
/* Existing agent_journal IPC adapter                                          */
/* -------------------------------------------------------------------------- */

export type AgentJournalJsonValue =
  | null
  | boolean
  | number
  | string
  | AgentJournalJsonValue[]
  | { [key: string]: AgentJournalJsonValue };

export type AgentJournalRequest = {
  [key: string]: AgentJournalJsonValue;
};

export type AgentJournalInvoke = (
  request: AgentJournalRequest,
) => Promise<unknown>;

export interface CreateAgentJournalWorkflowPortOptions {
  readonly sessionId?: string | null;
  readonly workspaceRoot?: string | null;
  /** 宿主传入 `(request) => ipc.agentRuntime.journal({ request })`。 */
  readonly invoke?: AgentJournalInvoke;
  readonly origin?:
    | "interactive"
    | "schedule"
    | "scheduled"
    | "routine"
    | "unattended"
    | "automation"
    | "autonomy";
}

interface AgentJournalHandle {
  runId: string;
  generation: number;
  seq: number;
}

const ALLOWED_ORIGINS = new Set([
  "interactive",
  "schedule",
  "scheduled",
  "routine",
  "unattended",
  "automation",
  "autonomy",
]);

function absoluteWorkspaceRoot(value: string | null | undefined): string | undefined {
  const root = typeof value === "string" ? value.trim() : "";
  if (!root || /[\0\r\n]/.test(root)) return undefined;
  return /^(?:\/|[A-Za-z]:[\\/])/.test(root) ? root : undefined;
}

function normalizeSessionId(value: string | null | undefined): string | undefined {
  const sessionId = typeof value === "string" ? value.trim() : "";
  return sessionId && !/[\0\r\n]/.test(sessionId) ? sessionId : undefined;
}

async function sha256Hex(value: string): Promise<string> {
  const subtle = globalThis.crypto?.subtle;
  if (!subtle || typeof TextEncoder === "undefined") {
    throw new WorkflowJournalError(
      "WORKFLOW_JOURNAL_UNAVAILABLE",
      "当前宿主缺少 SHA-256 能力，无法映射 agent_journal 的未决步骤。",
    );
  }
  const digest = await subtle.digest(
    "SHA-256",
    new TextEncoder().encode(value),
  );
  return Array.from(new Uint8Array(digest), (byte) =>
    byte.toString(16).padStart(2, "0"),
  ).join("");
}

function safeNonNegativeInt(value: unknown): number | undefined {
  return typeof value === "number" &&
    Number.isSafeInteger(value) &&
    value >= 0
    ? value
    : undefined;
}

function receiptReason(receipt: WorkflowJournalReceipt): string | undefined {
  if (
    receipt.resultUnknown === true ||
    receipt.recheckRequired === true ||
    (receipt.attempted && receipt.mutated === null)
  ) {
    return "RESULT_UNKNOWN";
  }
  if (
    receipt.reason &&
    /^[A-Za-z0-9_-]{1,64}$/.test(receipt.reason)
  ) {
    return receipt.reason;
  }
  return undefined;
}

/**
 * 把 runner 的高层 journal 端口接到现有 `agent_journal` IPC。
 *
 * 每次 Workflow 以界面运行标识创建独立 run，禁止接管旧句柄。若会话未保存、
 * IPC 不可用、存在未决步骤或协议不匹配，所有写入都会在分发前显式失败。
 */
export function createAgentJournalWorkflowPort(
  options: CreateAgentJournalWorkflowPortOptions,
): WorkflowJournalPort {
  const sessionId = normalizeSessionId(options.sessionId);
  const root = absoluteWorkspaceRoot(options.workspaceRoot);
  const invoke = options.invoke;
  const origin =
    options.origin && ALLOWED_ORIGINS.has(options.origin)
      ? options.origin
      : "interactive";
  let handle: AgentJournalHandle | undefined;
  let initialized = false;
  let queue: Promise<unknown> = Promise.resolve();

  function scope(action: string): { sessionId: string; root: string } {
    if (!invoke) {
      throw new WorkflowJournalError(
        "WORKFLOW_JOURNAL_UNAVAILABLE",
        `Workflow ${action}失败：当前宿主未注入 agent_journal IPC 端口；已停止真实分发。`,
      );
    }
    if (!sessionId) {
      throw new WorkflowJournalError(
        "WORKFLOW_JOURNAL_SESSION_NOT_SAVED",
        `Workflow ${action}失败：当前会话尚未保存或 sessionId 无效，无法持久化副作用记录；已停止真实分发。`,
      );
    }
    if (!root) {
      throw new WorkflowJournalError(
        "WORKFLOW_JOURNAL_WORKSPACE_UNAVAILABLE",
        `Workflow ${action}失败：当前工作区路径无效，无法绑定 agent_journal；已停止真实分发。`,
      );
    }
    return { sessionId, root };
  }

  async function call(
    request: AgentJournalRequest,
    action: string,
  ): Promise<Record<string, unknown>> {
    if (!invoke) throw scope(action);
    let reply: unknown;
    try {
      reply = await invoke(request);
    } catch (error) {
      const code = resolveWorkflowJournalRpcCode(
        error,
        "WORKFLOW_JOURNAL_UNAVAILABLE",
      );
      let conflictRuns: readonly WorkflowPendingWorkspaceRun[] | undefined;
      if (
        code === "WORKFLOW_JOURNAL_PENDING_CONFLICT" &&
        request.op !== "recover_workspace" &&
        typeof request.root === "string" &&
        request.root.trim()
      ) {
        try {
          const recovered = await invoke({
            op: "recover_workspace",
            root: request.root,
          });
          const parsed = parseRecoverWorkspaceRuns(recovered);
          if (parsed.length > 0) conflictRuns = parsed;
        } catch {
          // 反查失败仅降级展示原运行标识，不影响主错误码分类。
        }
      }
      throw rpcError(error, "WORKFLOW_JOURNAL_UNAVAILABLE", action, conflictRuns);
    }
    const record = asRecord(reply);
    if (!record) {
      throw new WorkflowJournalError(
        "WORKFLOW_JOURNAL_PROTOCOL_ERROR",
        `Workflow ${action}失败：agent_journal 返回了无效响应；已停止真实分发。`,
      );
    }
    return record;
  }

  function enqueue<T>(operation: () => Promise<T>): Promise<T> {
    const next = queue.then(operation, operation);
    queue = next.then(
      () => undefined,
      () => undefined,
    );
    return next;
  }

  async function prepareRun(runId: string): Promise<readonly WorkflowJournalPendingAction[]> {
    if (initialized && handle) {
      if (handle.runId !== runId) throw new WorkflowJournalError("WORKFLOW_JOURNAL_STALE_GENERATION", "运行标识不一致");
      return [];
    }
    const request = { ...scope("准备持久化日志"), op: "recover" };
    const recovered = await call(request, "恢复持久化日志");
    if (typeof recovered.pending !== "boolean") {
      throw new WorkflowJournalError(
        "WORKFLOW_JOURNAL_PROTOCOL_ERROR",
        "Workflow 恢复持久化日志失败：agent_journal 响应缺少 pending 布尔值；已停止真实分发。",
      );
    }
    if (recovered.pending) {
      const runId = typeof recovered.runId === "string" ? recovered.runId : "";
      const generation = recovered.generation;
      const seq = recovered.seq;
      if (
        !runId ||
        typeof generation !== "number" ||
        !Number.isSafeInteger(generation) ||
        typeof seq !== "number" ||
        !Number.isSafeInteger(seq)
      ) {
        throw new WorkflowJournalError(
          "WORKFLOW_JOURNAL_PROTOCOL_ERROR",
          "Workflow 恢复持久化日志失败：未决响应缺少 runId/generation/seq；已停止真实分发。",
        );
      }
      const steps = Array.isArray(recovered.pendingSteps)
        ? recovered.pendingSteps
        : [];
      if (steps.length === 0) {
        throw new WorkflowJournalError(
          "WORKFLOW_JOURNAL_PENDING_CONFLICT",
          `Workflow 恢复被阻塞（WORKFLOW_JOURNAL_PENDING_CONFLICT）：原运行标识 ${runId}（state=${String(recovered.state ?? "unknown")}）存在未决运行，但没有可核查步骤；禁止自动重放，请前往「工作流核查」检查。`,
        );
      }
      return steps.map((raw) => {
        const step = asRecord(raw);
        const journalStepId =
          typeof step?.stepId === "string" ? step.stepId : "unknown";
        const effect = validEffect(step?.effect) ? step.effect : "command";
        return {
          runId: "",
          stepId: journalStepId,
          attempt: 0,
          operationId: journalStepId,
          effect,
          state:
            typeof step?.state === "string" ? step.state : "unknown",
          ...(safeNonNegativeInt(step?.startRev) !== undefined
            ? { startRev: safeNonNegativeInt(step?.startRev) }
            : {}),
          ...(step?.endRev === null || safeNonNegativeInt(step?.endRev) !== undefined
            ? {
                endRev:
                  step?.endRev === null
                    ? null
                    : safeNonNegativeInt(step?.endRev),
              }
            : {}),
          journalStepId,
          journalRunId: runId,
          journalGeneration: generation,
          journalExpectedSeq: seq,
        };
      });
    }

    if (recovered.state === "reconcile" || recovered.state === "cancelling") {
      const recoveredRunId =
        typeof recovered.runId === "string" && recovered.runId.trim()
          ? `原运行标识 ${recovered.runId.trim()}，`
          : "";
      throw new WorkflowJournalError(
        "WORKFLOW_JOURNAL_PENDING_CONFLICT",
        `Workflow 持久化日志处于 ${String(recovered.state)} 状态（WORKFLOW_JOURNAL_PENDING_CONFLICT）：${recoveredRunId}请前往「工作流核查」确认后再重试，已停止真实分发。`,
      );
    }

    const begun = await call(
      { ...scope("创建持久化日志"), op: "begin", origin, workflowRunId: runId },
      "创建持久化日志",
    );
    if (
      typeof begun.runId !== "string" ||
      !begun.runId || begun.runId !== runId ||
      typeof begun.generation !== "number" ||
      !Number.isSafeInteger(begun.generation) ||
      typeof begun.seq !== "number" ||
      !Number.isSafeInteger(begun.seq)
    ) {
      throw new WorkflowJournalError(
        "WORKFLOW_JOURNAL_PROTOCOL_ERROR",
        "Workflow 创建持久化日志失败：agent_journal 未返回合法 runId/generation/seq；已停止真实分发。",
      );
    }
    handle = {
      runId: begun.runId,
      generation: begun.generation,
      seq: begun.seq,
    };
    initialized = true;
    return [];
  }

  async function submit(
    op: "intent" | "receipt" | "finish",
    data: { readonly [key: string]: AgentJournalJsonValue },
  ): Promise<void> {
    if (!handle) {
      throw new WorkflowJournalError(
        "WORKFLOW_JOURNAL_NOT_PREPARED",
        `Workflow 写入 ${op} 失败：持久化日志尚未准备完成；已停止真实分发。`,
      );
    }
    const current = handle;
    const reply = await call(
      {
        ...scope(`写入 ${op}`),
        op,
        runId: current.runId,
        generation: current.generation,
        expectedSeq: current.seq,
        data,
      },
      `写入 ${op}`,
    );
    if (op === "finish" && (reply.pending !== false ||
        reply.state !== (data.outcome === "cancelled" ? "cancelled" : "terminal"))) {
      throw new WorkflowJournalError("WORKFLOW_JOURNAL_PROTOCOL_ERROR", "日志未确认运行结束");
    }
    const seq = reply.seq;
    if (typeof seq !== "number" || !Number.isSafeInteger(seq)) {
      throw new WorkflowJournalError(
        "WORKFLOW_JOURNAL_PROTOCOL_ERROR",
        `Workflow 写入 ${op} 失败：agent_journal 响应缺少合法 seq。`,
      );
    }
    const duplicate = reply.duplicate === true;
    if (duplicate ? seq !== current.seq : seq !== current.seq + 1) {
      throw new WorkflowJournalError(
        "WORKFLOW_JOURNAL_STALE_SEQUENCE",
        `Workflow 写入 ${op} 失败：agent_journal 序号未按预期推进（${current.seq} → ${seq}）。`,
      );
    }
    current.seq = seq;
    if (op === "intent" && duplicate) {
      throw new WorkflowJournalError(
        "WORKFLOW_JOURNAL_STEP_ALREADY_RECORDED",
        "Workflow 发现同一步骤已有未关闭的 intent；拒绝重复分发。",
      );
    }
    if (op === "intent" && reply.pending === true) {
      throw new WorkflowJournalError(
        "WORKFLOW_JOURNAL_PENDING_CONFLICT",
        "Workflow intent 写入后日志进入未决状态；已停止真实分发。",
      );
    }
  }

  return {
    recoverPending(request) {
      return enqueue(async () => {
        const pending = await prepareRun(request.runId);
        if (pending.length === 0) return [];
        const candidates = new Map<
          string,
          WorkflowJournalCandidate & { readonly hash: string }
        >();
        for (const candidate of request.candidates) {
          candidates.set(candidate.operationId, {
            ...candidate,
            hash: await sha256Hex(candidate.operationId),
          });
        }
        const byHash = new Map(
          [...candidates.values()].map((candidate) => [
            candidate.hash,
            candidate,
          ]),
        );
        return pending.map((action) => {
          const rawId = action.journalStepId ?? action.operationId;
          const candidate =
            byHash.get(rawId) ?? candidates.get(rawId);
          return {
            ...action,
            ...(candidate
              ? {
                  runId: request.runId,
                  stepId: candidate.stepId,
                  attempt: candidate.attempt,
                  operationId: candidate.operationId,
                  effect: candidate.effect,
                }
              : { runId: request.runId }),
          };
        });
      });
    },
    finish(outcome) {
      return enqueue(async () => {
        await submit("finish", { outcome });
        handle = undefined;
        initialized = false;
      });
    },
    recordIntent(intent) {
      validateIntent(intent);
      return enqueue(async () => {
        await prepareRun(intent.runId);
        const data: { [key: string]: AgentJournalJsonValue } = {
          stepId: intent.operationId,
          ...(intent.stepNumber ? { stepNumber: intent.stepNumber, attempt: intent.attempt } : {}),
          effect: intent.effect,
          type: intent.toolName,
          ...(intent.targets.length > 0
            ? { targets: [...intent.targets] }
            : {}),
          ...(intent.reason ? { reason: intent.reason } : {}),
        };
        await submit("intent", data);
      });
    },
    recordReceipt(receipt) {
      validateReceipt(receipt);
      return enqueue(async () => {
        await prepareRun(receipt.runId);
        const reason = receiptReason(receipt);
        const attempted = receipt.attempted;
        const mutated =
          attempted && (receipt.mutated === true || receipt.mutated === false)
            ? receipt.mutated
            : attempted
              ? null
              : false;
        const requestedWorkspaceMutation =
          typeof receipt.workspaceMutated === "boolean"
            ? receipt.workspaceMutated
            : undefined;
        const workspaceMutated =
          mutated === true && requestedWorkspaceMutation !== false
            ? true
            : undefined;
        const data: { [key: string]: AgentJournalJsonValue } = {
          stepId: receipt.operationId,
          attempted,
          mutated,
          ...(workspaceMutated !== undefined ? { workspaceMutated } : {}),
          ok: receipt.ok,
          verification: receipt.verification,
          ...(reason ? { reason } : {}),
          status: receipt.status,
          effect: receipt.effect,
          ...(receipt.toolOperationId
            ? { toolOperationId: receipt.toolOperationId }
            : {}),
          ...(receipt.code ? { code: receipt.code } : {}),
          ...(receipt.originalCode ? { originalCode: receipt.originalCode } : {}),
          ...(receipt.changedFiles !== undefined
            ? { changedFiles: receipt.changedFiles }
            : {}),
          ...(receipt.mutatedPaths?.length
            ? { mutatedPaths: [...receipt.mutatedPaths] }
            : {}),
          ...(receipt.fileSummary ? { fileSummary: receipt.fileSummary } : {}),
        };
        await submit("receipt", data);
      });
    },
  };
}

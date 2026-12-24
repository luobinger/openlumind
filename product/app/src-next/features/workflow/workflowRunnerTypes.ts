/**
 * Workflow runner 公共类型定义。
 * 独立成模块，供执行器、准备阶段与状态机共享，避免单文件超过架构上限。
 */

import type { WorkflowStepSpec } from "./workflowParser";
import type {
  WorkflowJournalEffect,
  WorkflowJournalPendingAction,
  WorkflowJournalPort,
} from "./workflowJournal";

export type WorkflowStepStatus =
  | "pending"
  | "running"
  | "done"
  | "skipped"
  | "failed"
  | "blocked"
  | "cancelled";

export interface WorkflowStepReceipt {
  readonly runId: string;
  readonly id: string;
  readonly name: string;
  readonly kind: string;
  /** 是否真正进入工具或业务动作；与重试次数 attempts 分开记账。 */
  readonly attempted?: boolean;
  readonly parentOperationId?: string;
  /** 本次步骤尝试的逻辑操作标识；预检阶段未尝试执行时缺省。 */
  readonly operationId?: string;
  /** 真实桌面工具回执的 operationId，用于与工具证据账本反查。 */
  readonly toolOperationId?: string;
  readonly toolName?: string;
  readonly status: WorkflowStepStatus;
  readonly attempts: number;
  readonly durationMs: number;
  readonly exitCode?: number | null;
  readonly output?: unknown;
  readonly error?: string;
  /** 有效终态错误码；进入真实分发后的失败固定为 RESULT_UNKNOWN。 */
  readonly code?: string;
  /** 首个原始错误码，不因 RESULT_UNKNOWN 收敛而丢失。 */
  readonly originalCode?: string;
  readonly denied?: boolean;
  readonly blocked?: boolean;
  readonly cancelled?: boolean;
  /** 操作已经进入真实工具，但终态不足以确认副作用是否完整发生。 */
  readonly resultUnknown?: boolean;
  readonly recheckRequired?: boolean;
  /** 真实工具回执确认的变更事实；null 表示已尝试但变更情况未知。 */
  readonly mutated?: boolean | null;
  readonly changedFiles?: number;
  readonly mutatedPaths: readonly string[];
  readonly fileSummary?: string;
}

export interface WorkflowRunResult {
  readonly ok: boolean;
  readonly name: string;
  readonly runId: string;
  readonly parentOperationId?: string;
  readonly totalDurationMs: number;
  readonly cancelled: boolean;
  readonly code?: string;
  readonly originalCode?: string;
  readonly denied?: boolean;
  readonly blocked?: boolean;
  readonly resultUnknown?: boolean;
  readonly recheckRequired?: boolean;
  readonly mutated?: boolean;
  readonly mutationUnknown?: boolean;
  readonly changedFiles?: number;
  readonly mutatedPaths?: readonly string[];
  readonly fileSummary?: string;
  readonly failureStepId?: string;
  /** 恢复时发现的最小未决步骤集合，供 UI 展示并触发显式核查。 */
  readonly pendingJournalActions?: readonly WorkflowJournalPendingAction[];
  readonly receipts: readonly WorkflowStepReceipt[];
  readonly resultsById: Readonly<Record<string, unknown>>;
}

export interface WorkflowStepExecutionDescriptor {
  readonly effect: WorkflowJournalEffect;
  readonly toolName: string;
  readonly targets: readonly string[];
  readonly mutationExpected: boolean;
}

export interface WorkflowStepExecContext {
  readonly step: WorkflowStepSpec;
  readonly signal: AbortSignal;
  readonly results: Readonly<Record<string, unknown>>;
  readonly runId: string;
  readonly parentOperationId?: string;
  readonly attempt: number;
  readonly operationId: string;
  readonly assertWriteAllowed: (targetPath: string) => string;
  /** 真实工具已获授权并即将分发时调用，用于准确区分拒绝/审批与已启动操作。 */
  readonly markAttempted: () => void;
  /** 本次运行固定的不透明上下文，执行器原样透传，不解释或改写。 */
  readonly runContext?: unknown;
}

export interface WorkflowStepExecutor {
  (ctx: WorkflowStepExecContext): Promise<unknown>;
  /** 可选整次运行预检：在取得任何步骤执行权前检查模式与宿主上下文。 */
  validateRun?: () => void;
  /** 可选同步预检：必须在任何步骤取得执行权之前发现不支持的步骤。 */
  validateStep?: (step: WorkflowStepSpec) => void;
  /** 可选描述步骤的副作用类型；缺省时使用保守的内置分类。 */
  describeStep?: (step: WorkflowStepSpec) => WorkflowStepExecutionDescriptor;
}

export interface WorkflowRunnerDeps {
  readonly executeStep: WorkflowStepExecutor;
  readonly signal?: AbortSignal;
  /** 可由宿主指定；缺省时由运行器生成，整个运行内保持不变。 */
  readonly runId?: string;
  /** 发起本次运行的上层工具调用标识，供父流程与步骤回执反查。 */
  readonly parentOperationId?: string;
  readonly maxParallel?: number;
  /** 超时或取消后等待真实工具回执的上限；缺省 5 秒，超时后按结果未知收敛。 */
  readonly cancellationGraceMs?: number;
  readonly context?: Readonly<Record<string, unknown>>;
  /** 单次运行内固定并原样传给每个步骤的不透明上下文。 */
  readonly runContext?: unknown;
  /**
   * 副作用步骤的持久化端口。缺失、会话未保存或写入失败都会在真实分发前阻断。
   */
  readonly journal?: WorkflowJournalPort;
  readonly onStepUpdate?: (receipt: WorkflowStepReceipt) => void;
}

let fallbackRunSequence = 0;

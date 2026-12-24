import type { WorkflowDefinition } from "./workflowParser";
import type { WorkflowStepExecutor } from "./workflowRunnerTypes";
import type {
  WorkflowJournalPort,
  WorkflowPendingWorkspaceRun,
} from "./workflowJournal";
import type { WorkflowSourceFileBinding } from "./workflowLoader";

/**
 * 面板发起 Workflow 时由宿主注入的运行端口。
 * 上下文在点击运行时冻结，journal 与取消登记都绑定同一个快照。
 */
export interface WorkflowPanelRunRegistration {
  readonly runId: string;
  readonly contextKey: string;
  readonly abort: (reason: string) => void;
}

export interface CapturedWorkflowPanelRunContext {
  readonly runContext: unknown;
  readonly contextKey: string;
}

export interface WorkflowPanelRunPreparationInput {
  readonly runId: string;
  readonly script: string;
  readonly args?: Readonly<Record<string, unknown>>;
  readonly runContext: unknown;
  readonly signal: AbortSignal;
  readonly sourceFile?: WorkflowSourceFileBinding;
  readonly getCurrentScript?: () => string;
}

export type WorkflowPanelRunPreparation =
  | { readonly allowed: true }
  | {
      readonly allowed: false;
      readonly code: string;
      readonly message: string;
      readonly pendingRuns?: readonly WorkflowPendingWorkspaceRun[];
    };

export interface WorkflowPanelRuntimePort {
  prepareExecution?(definition: WorkflowDefinition, executor: WorkflowStepExecutor): {
    definition: WorkflowDefinition;
    executor: WorkflowStepExecutor;
  };
  captureRunContext(): CapturedWorkflowPanelRunContext;
  /**
   * 可选的生产接线：先走与 Agent 相同的顶层预检和审批，再返回是否允许启动。
   * 旧组件夹具可省略；真实桌面宿主必须提供，才能保证两入口审批语义一致。
   */
  prepareRun?(
    input: WorkflowPanelRunPreparationInput,
  ): Promise<WorkflowPanelRunPreparation>;
  createJournal(runContext: unknown): WorkflowJournalPort;
  registerRun(registration: WorkflowPanelRunRegistration): () => void;
  /** 运行结束或准备失败时清理运行级审批令牌。 */
  clearRunApproval?(runId: string): void;
  /** 打开并聚焦工作流核查卡片。 */
  openReview?(): void;
}

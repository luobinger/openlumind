/**
 * 人工审批展示所需的执行上下文。
 *
 * 这些类型放在 core 中，供工具循环、工作流授权和聊天 UI 共用，避免 feature
 * 之间互相依赖。它们只描述待审批动作，不授予权限，也不代替实时安全门禁。
 */

export interface ApprovalDelegationContext {
  readonly role?: string;
  readonly scope: readonly string[];
  readonly writable: boolean;
  readonly workspace?: string;
  readonly isolation?: string;
}

export type ApprovalInitiator =
  | "agent"
  | "workflow-panel"
  | "test-flow-panel";

export interface ApprovalRequestContext {
  readonly workspaceRoot: string;
  readonly writeScope: readonly string[];
  /** false 表示未声明（整工作区可写）；true 且空数组表示工作区内零可写目录。 */
  readonly writeScopeExplicit: boolean;
  readonly targets: readonly string[];
  readonly urls: readonly string[];
  /** 审批发起方；面板入口与 Agent 会话分别标记，防止弹窗误标来源。 */
  readonly initiator?: ApprovalInitiator;
  /** 显式读取路径集合，与写入范围/目标路径分开展示。 */
  readonly readTargets?: readonly string[];
  /** 本次授权覆盖边界说明（单次运行 / 单步 / 单动作）。 */
  readonly authorizationScope?: string;
  /** 实际沙箱隔离与写入边界说明。 */
  readonly sandboxSummary?: string;
  /** 实际网络访问权限说明（默认断网或仅放行所列 URL）。 */
  readonly networkSummary?: string;
  /** 拒绝或执行中断后的后果与核查说明。 */
  readonly consequenceSummary?: string;
  /** 真正交给命令门禁与执行器的命令文本，不包含审批展示用的步骤标题。 */
  readonly command?: string;
  /** 顶层审批实际覆盖的精确命令集合；用于逐步复用时避免多行命令歧义。 */
  readonly commands?: readonly string[];
  /** 供审批界面展示的完整操作说明；缺省时回退到 `command`。 */
  readonly displayCommand?: string;
  readonly delegation?: ApprovalDelegationContext;
}

export interface ApprovalRequestCorrelation {
  readonly runId: string;
  readonly parentOperationId?: string;
  readonly stepId: string;
  readonly stepOperationId: string;
  readonly attempt: number;
  /** Workflow 授权器附带的实时执行上下文，由审批队列转存到视图。 */
  readonly approvalContext?: ApprovalRequestContext;
}

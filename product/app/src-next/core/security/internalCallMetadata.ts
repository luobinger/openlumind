/**
 * 宿主内部调用元数据。
 *
 * 只通过不可由模型 JSON 生成的 Symbol 传递预检结果与网络许可，避免普通参数字段
 * 被提示注入伪造。Symbol 可枚举，以便现有对象浅拷贝链路保留元数据，但不会出现在
 * JSON.stringify、Object.keys 或模型工具参数中。
 */

import type { ApprovalRequestContext } from "./approvalContext";
import type { WorkflowRunContextSnapshot } from "./workflowRunContext";

const PREPARED_WORKFLOW_METADATA = Symbol.for(
  "openlumind.preparedWorkflowMetadata",
);
const NETWORK_APPROVED = Symbol.for("openlumind.networkApproved");

export interface PreparedWorkflowCallMetadata {
  readonly runId: string;
  readonly fingerprint: string;
  readonly approvalContext: ApprovalRequestContext;
  readonly runContext?: WorkflowRunContextSnapshot;
}

function defineInternalProperty(
  target: object,
  symbol: symbol,
  value: unknown,
): void {
  try {
    Object.defineProperty(target, symbol, {
      value,
      enumerable: true,
      configurable: true,
      writable: false,
    });
  } catch {
    // 冻结对象无法附加内部元数据时由调用方回退为重新预检，不把元数据伪装成普通字段。
  }
}

export function attachPreparedWorkflowMetadata<T extends object>(
  target: T,
  metadata: PreparedWorkflowCallMetadata,
): T {
  defineInternalProperty(target, PREPARED_WORKFLOW_METADATA, Object.freeze({ ...metadata }));
  return target;
}

export function readPreparedWorkflowMetadata(
  target: unknown,
): PreparedWorkflowCallMetadata | undefined {
  if (!target || typeof target !== "object") return undefined;
  const value = (target as Record<PropertyKey, unknown>)[
    PREPARED_WORKFLOW_METADATA
  ];
  if (!value || typeof value !== "object") return undefined;
  const metadata = value as Partial<PreparedWorkflowCallMetadata>;
  if (
    typeof metadata.runId !== "string" ||
    !metadata.runId.trim() ||
    typeof metadata.fingerprint !== "string" ||
    !metadata.approvalContext ||
    typeof metadata.approvalContext !== "object"
  ) {
    return undefined;
  }
  return value as PreparedWorkflowCallMetadata;
}

/** 仅在用户明确批准该调用包含的公网地址后由宿主标记。 */
export function markNetworkApproved<T extends object>(target: T): T {
  defineInternalProperty(target, NETWORK_APPROVED, true);
  return target;
}

export function withNetworkApproval<T extends object>(
  target: T,
  approved: boolean,
): T {
  if (!approved) return target;
  const clone = { ...target } as T;
  return markNetworkApproved(clone);
}

export function isNetworkApproved(target: unknown): boolean {
  return (
    Boolean(target) &&
    typeof target === "object" &&
    (target as Record<PropertyKey, unknown>)[NETWORK_APPROVED] === true
  );
}

/**
 * `test_flow` 人工审批通过后的只读执行快照。
 *
 * 审批前读取的流程、步骤和基准状态不能被弹窗后的磁盘改写替换。领域服务在执行前
 * 再核对一次实时状态；即使核对与执行之间发生替换，也只会运行这里冻结的已批准内容。
 */

import type {
  TestFlowAction,
  TestFlowBaselineRecord,
  TestFlowRecord,
  TestFlowStep,
} from "./testFlowModel";
import type { TestFlowListEntry } from "./testFlowStore";

export type TestFlowApprovedAction = Exclude<TestFlowAction, "list" | "show">;

export interface TestFlowExistingState {
  readonly state: "missing" | "valid" | "corrupt";
  readonly record?: TestFlowRecord;
  readonly error?: string;
}

export type TestFlowApprovedSnapshot =
  | {
      readonly kind: "save";
      readonly name: string;
      readonly description: string;
      readonly steps: readonly TestFlowStep[];
      readonly overwrite: boolean;
      readonly existing: TestFlowExistingState;
    }
  | {
      readonly kind: "run";
      readonly record: TestFlowRecord;
    }
  | {
      readonly kind: "baseline";
      readonly name: string;
      readonly stepNumber: number;
      readonly overwrite: boolean;
      readonly record: TestFlowRecord;
      readonly existing: TestFlowBaselineRecord | null;
    }
  | {
      readonly kind: "remove";
      readonly name: string;
      readonly existing: TestFlowExistingState;
    }
  | {
      readonly kind: "run_all";
      readonly flows: readonly TestFlowListEntry[];
    };

export interface TestFlowApprovedExecution {
  readonly action: TestFlowApprovedAction;
  readonly snapshot: TestFlowApprovedSnapshot;
  readonly revision: string;
  readonly approvedUrls: readonly string[];
}

function cloneAndFreeze<T>(value: T): T {
  if (Array.isArray(value)) {
    return Object.freeze(
      value.map((entry) => cloneAndFreeze(entry)),
    ) as T;
  }
  if (value && typeof value === "object") {
    const record = value as Record<string, unknown>;
    return Object.freeze(
      Object.fromEntries(
        Object.entries(record).map(([key, entry]) => [
          key,
          cloneAndFreeze(entry),
        ]),
      ),
    ) as T;
  }
  return value;
}

function canonicalValue(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(canonicalValue);
  if (value && typeof value === "object") {
    const record = value as Record<string, unknown>;
    return Object.fromEntries(
      Object.keys(record)
        .sort()
        .map((key) => [key, canonicalValue(record[key])]),
    );
  }
  return value;
}

export function testFlowApprovedRevision(
  snapshot: TestFlowApprovedSnapshot,
): string {
  return JSON.stringify(canonicalValue(snapshot));
}

/** 按与审批展示相同的规则提取步骤内公网 URL。 */
export function publicUrlTargetsOfTestFlowStep(
  step: TestFlowStep,
): string[] {
  if (step.type === "navigate") {
    const url = (step.url ?? "").trim();
    return url ? [url] : [];
  }
  if (step.type !== "shell" || !step.command) return [];
  return Array.from(
    step.command.matchAll(/https?:\/\/[^\s"'`<>)\]}]+/gi),
    (match) => match[0].replace(/[.,;:!?]+$/, ""),
  );
}

export function createTestFlowApprovedExecution(
  snapshot: TestFlowApprovedSnapshot,
  approvedUrls: readonly string[],
): TestFlowApprovedExecution {
  const frozenSnapshot = cloneAndFreeze(snapshot);
  const uniqueUrls = [
    ...new Set(
      approvedUrls
        .map((url) => url.trim())
        .filter((url) => url.length > 0),
    ),
  ];
  return Object.freeze({
    action: frozenSnapshot.kind,
    snapshot: frozenSnapshot,
    revision: testFlowApprovedRevision(frozenSnapshot),
    approvedUrls: Object.freeze(uniqueUrls),
  });
}

/** 将真实执行范围限定为审批时冻结的具体步骤和 URL。 */
export function testFlowStepHasApprovedNetwork(
  step: TestFlowStep,
  execution: TestFlowApprovedExecution,
): boolean {
  const urls = publicUrlTargetsOfTestFlowStep(step);
  return (
    urls.length > 0 &&
    urls.every((url) => execution.approvedUrls.includes(url))
  );
}

const APPROVED_TEST_FLOW_EXECUTION = Symbol.for(
  "openlumind.approvedTestFlowExecution",
);

export function attachApprovedTestFlowExecution<T extends object>(
  target: T,
  execution: TestFlowApprovedExecution,
): T {
  try {
    Object.defineProperty(target, APPROVED_TEST_FLOW_EXECUTION, {
      value: execution,
      enumerable: true,
      configurable: true,
      writable: false,
    });
  } catch {
    // 冻结调用无法附带内部快照时，执行器会按缺少固定快照失败关闭。
  }
  return target;
}

export function readApprovedTestFlowExecution(
  target: unknown,
): TestFlowApprovedExecution | undefined {
  if (!target || typeof target !== "object") return undefined;
  const value = (target as Record<PropertyKey, unknown>)[
    APPROVED_TEST_FLOW_EXECUTION
  ];
  if (!value || typeof value !== "object") return undefined;
  const execution = value as Partial<TestFlowApprovedExecution>;
  if (
    typeof execution.action !== "string" ||
    typeof execution.revision !== "string" ||
    !execution.snapshot ||
    typeof execution.snapshot !== "object" ||
    !Array.isArray(execution.approvedUrls)
  ) {
    return undefined;
  }
  return value as TestFlowApprovedExecution;
}

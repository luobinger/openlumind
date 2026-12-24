/**
 * `test_flow` 的持久化记录、步骤校验与稳定错误码。
 *
 * 模型参数不能决定存储目录，也不能把未知步骤留给执行器“碰运气”。未知字段若静默忽略，
 * 模型会以为 app/device/gif 等能力已经生效；因此这里采用允许字段表，所有未支持选项都在
 * 任何写入或执行之前拒绝。
 */

export const TEST_FLOW_ACTIONS = Object.freeze([
  "save",
  "list",
  "show",
  "run",
  "run_all",
  "baseline",
  "remove",
] as const);

export type TestFlowAction = (typeof TEST_FLOW_ACTIONS)[number];

export const TEST_FLOW_STEP_TYPES = Object.freeze([
  "wait",
  "wait_until",
  "click",
  "move",
  "type",
  "key",
  "navigate",
  "shell",
  "assert_text",
  "assert_screenshot",
] as const);

export type TestFlowStepType = (typeof TEST_FLOW_STEP_TYPES)[number];

export const TEST_FLOW_LIMITS = Object.freeze({
  maxNameLength: 120,
  minSteps: 1,
  maxSteps: 200,
  maxWaitMs: 120_000,
  maxDescriptionLength: 4_000,
  maxStringLength: 200_000,
} as const);

export interface TestFlowStep {
  readonly id?: string;
  readonly label?: string;
  readonly type: TestFlowStepType;
  readonly ms?: number;
  readonly condition?: string;
  readonly timeout_ms?: number;
  readonly text?: string;
  readonly command?: string;
  readonly url?: string;
  readonly x?: number;
  readonly y?: number;
  readonly button?: "left" | "right" | "middle";
  readonly interval_ms?: number;
  readonly key?: string;
  readonly modifiers?: readonly string[];
  readonly threshold?: number;
}

export interface TestFlowSpec {
  readonly name: string;
  readonly steps: readonly TestFlowStep[];
}

export interface TestFlowRecord extends TestFlowSpec {
  readonly version: 1;
  readonly description: string;
  readonly createdAt: string;
  readonly updatedAt: string;
}

export interface TestFlowBaselineRecord {
  readonly version: 1;
  readonly name: string;
  /** 1 基步骤序号。基准只属于同名流程中的这个步骤，不能按模型字符串覆盖其他步骤。 */
  readonly step: number;
  readonly createdAt: string;
  readonly snapshot: unknown;
}

export type TestFlowErrorCode =
  | "TEST_FLOW_INVALID_REQUEST"
  | "TEST_FLOW_INVALID_NAME"
  | "TEST_FLOW_INVALID_STEPS"
  | "TEST_FLOW_UNSUPPORTED_ARGUMENT"
  | "TEST_FLOW_NOT_FOUND"
  | "TEST_FLOW_ALREADY_EXISTS"
  | "TEST_FLOW_CORRUPT"
  | "TEST_FLOW_BASELINE_MISSING"
  | "TEST_FLOW_CANCELLED"
  | "TEST_FLOW_STORAGE_ERROR";

export class TestFlowError extends Error {
  readonly code: TestFlowErrorCode;

  constructor(code: TestFlowErrorCode, message: string) {
    super(message);
    this.name = "TestFlowError";
    this.code = code;
  }
}

function isPlainRecord(value: unknown): value is Record<string, unknown> {
  return Boolean(value) && typeof value === "object" && !Array.isArray(value);
}

function rejectExtraKeys(
  value: Record<string, unknown>,
  allowed: readonly string[],
  context: string,
): void {
  const known = new Set(allowed);
  const extra = Object.keys(value).filter((key) => !known.has(key));
  if (extra.length > 0) {
    throw new TestFlowError(
      "TEST_FLOW_UNSUPPORTED_ARGUMENT",
      `${context} 不支持字段：${extra.join(", ")}。未执行。`,
    );
  }
}

function boundedString(
  value: unknown,
  context: string,
  options: {
    readonly allowEmpty?: boolean;
    readonly max?: number;
    readonly preserveWhitespace?: boolean;
  } = {},
): string {
  if (typeof value !== "string") {
    throw new TestFlowError("TEST_FLOW_INVALID_STEPS", `${context} 必须是字符串。`);
  }
  const normalized = options.preserveWhitespace ? value : value.trim();
  if (!normalized && !options.allowEmpty) {
    throw new TestFlowError("TEST_FLOW_INVALID_STEPS", `${context} 不能为空。`);
  }
  if (normalized.length > (options.max ?? TEST_FLOW_LIMITS.maxStringLength)) {
    throw new TestFlowError(
      "TEST_FLOW_INVALID_STEPS",
      `${context} 超过 ${options.max ?? TEST_FLOW_LIMITS.maxStringLength} 字符上限。`,
    );
  }
  return normalized;
}

function finiteNumber(value: unknown, context: string): number {
  const number = typeof value === "number" ? value : Number(value);
  if (!Number.isFinite(number)) {
    throw new TestFlowError("TEST_FLOW_INVALID_STEPS", `${context} 必须是有限数值。`);
  }
  return number;
}

function optionalPositiveInteger(value: unknown, context: string): number | undefined {
  if (value === undefined) return undefined;
  const number = Number(value);
  if (!Number.isInteger(number) || number <= 0) {
    throw new TestFlowError("TEST_FLOW_INVALID_STEPS", `${context} 必须是正整数。`);
  }
  return number;
}

function normalizeStep(raw: unknown, index: number): TestFlowStep {
  const number = index + 1;
  if (!isPlainRecord(raw)) {
    throw new TestFlowError("TEST_FLOW_INVALID_STEPS", `第 ${number} 步必须是对象。`);
  }
  const type = String(raw.type ?? "").trim() as TestFlowStepType;
  if (!TEST_FLOW_STEP_TYPES.includes(type)) {
    throw new TestFlowError(
      "TEST_FLOW_INVALID_STEPS",
      `第 ${number} 步不支持 type「${type || "(空)"}」；可用类型：${TEST_FLOW_STEP_TYPES.join(" / ")}。`,
    );
  }

  const common = ["type", "id", "label"];
  const allowedByType: Record<TestFlowStepType, readonly string[]> = {
    wait: ["ms", "duration_ms"],
    wait_until: ["condition", "timeout_ms"],
    click: ["x", "y", "button"],
    move: ["x", "y"],
    type: ["text", "interval_ms"],
    key: ["key", "modifiers"],
    navigate: ["url"],
    shell: ["command"],
    assert_text: ["text", "timeout_ms"],
    assert_screenshot: ["threshold"],
  };
  rejectExtraKeys(raw, [...common, ...allowedByType[type]], `第 ${number} 步 ${type}`);

  const id = raw.id === undefined ? undefined : boundedString(raw.id, `第 ${number} 步 id`, { max: 200 });
  const label = raw.label === undefined
    ? undefined
    : boundedString(raw.label, `第 ${number} 步 label`, { max: 200 });
  const prefix = { ...(id ? { id } : {}), ...(label ? { label } : {}), type };

  switch (type) {
    case "wait": {
      const rawMs = raw.ms ?? raw.duration_ms;
      const ms = Math.round(finiteNumber(rawMs, `第 ${number} 步 wait.ms`));
      if (ms < 0 || ms > TEST_FLOW_LIMITS.maxWaitMs) {
        throw new TestFlowError(
          "TEST_FLOW_INVALID_STEPS",
          `第 ${number} 步 wait.ms 必须在 0–${TEST_FLOW_LIMITS.maxWaitMs} 之间。`,
        );
      }
      return { ...prefix, type, ms };
    }
    case "wait_until": {
      const condition = boundedString(raw.condition, `第 ${number} 步 wait_until.condition`);
      const timeout = optionalPositiveInteger(raw.timeout_ms, `第 ${number} 步 wait_until.timeout_ms`);
      if (timeout !== undefined && timeout > TEST_FLOW_LIMITS.maxWaitMs) {
        throw new TestFlowError("TEST_FLOW_INVALID_STEPS", `第 ${number} 步 wait_until.timeout_ms 超出上限。`);
      }
      return { ...prefix, type, condition, ...(timeout === undefined ? {} : { timeout_ms: timeout }) };
    }
    case "click":
    case "move": {
      const x = finiteNumber(raw.x, `第 ${number} 步 ${type}.x`);
      const y = finiteNumber(raw.y, `第 ${number} 步 ${type}.y`);
      if (type === "move") return { ...prefix, type, x, y };
      const button = raw.button === undefined ? undefined : String(raw.button).trim().toLowerCase();
      if (button !== undefined && !["left", "right", "middle"].includes(button)) {
        throw new TestFlowError("TEST_FLOW_INVALID_STEPS", `第 ${number} 步 click.button 只能是 left / right / middle。`);
      }
      return {
        ...prefix,
        type,
        x,
        y,
        ...(button === undefined ? {} : { button: button as "left" | "right" | "middle" }),
      };
    }
    case "type": {
      // 键盘输入必须保留前后空格，否则合法测试输入会被静默改写。
      const text = boundedString(raw.text, `第 ${number} 步 type.text`, {
        preserveWhitespace: true,
      });
      const interval = raw.interval_ms === undefined
        ? undefined
        : Math.round(finiteNumber(raw.interval_ms, `第 ${number} 步 type.interval_ms`));
      if (interval !== undefined && (interval < 0 || interval > TEST_FLOW_LIMITS.maxWaitMs)) {
        throw new TestFlowError("TEST_FLOW_INVALID_STEPS", `第 ${number} 步 type.interval_ms 超出范围。`);
      }
      return { ...prefix, type, text, ...(interval === undefined ? {} : { interval_ms: interval }) };
    }
    case "key": {
      const key = boundedString(raw.key, `第 ${number} 步 key.key`, { max: 200 });
      if (raw.modifiers !== undefined && !Array.isArray(raw.modifiers)) {
        throw new TestFlowError("TEST_FLOW_INVALID_STEPS", `第 ${number} 步 key.modifiers 必须是数组。`);
      }
      const modifiers = Array.isArray(raw.modifiers)
        ? raw.modifiers.map((value, modifierIndex) =>
            boundedString(value, `第 ${number} 步 key.modifiers[${modifierIndex}]`, { max: 100 }))
        : [];
      if (modifiers.length > 8) {
        throw new TestFlowError("TEST_FLOW_INVALID_STEPS", `第 ${number} 步 key.modifiers 最多 8 项。`);
      }
      return { ...prefix, type, key, ...(modifiers.length ? { modifiers } : {}) };
    }
    case "navigate":
      return { ...prefix, type, url: boundedString(raw.url, `第 ${number} 步 navigate.url`) };
    case "shell":
      return { ...prefix, type, command: boundedString(raw.command, `第 ${number} 步 shell.command`) };
    case "assert_text": {
      const text = boundedString(raw.text, `第 ${number} 步 assert_text.text`);
      const timeout = optionalPositiveInteger(raw.timeout_ms, `第 ${number} 步 assert_text.timeout_ms`);
      if (timeout !== undefined && timeout > TEST_FLOW_LIMITS.maxWaitMs) {
        throw new TestFlowError("TEST_FLOW_INVALID_STEPS", `第 ${number} 步 assert_text.timeout_ms 超出上限。`);
      }
      return { ...prefix, type, text, ...(timeout === undefined ? {} : { timeout_ms: timeout }) };
    }
    case "assert_screenshot": {
      const threshold = raw.threshold === undefined
        ? undefined
        : finiteNumber(raw.threshold, `第 ${number} 步 assert_screenshot.threshold`);
      if (threshold !== undefined && (threshold < 0 || threshold > 1)) {
        throw new TestFlowError("TEST_FLOW_INVALID_STEPS", `第 ${number} 步 assert_screenshot.threshold 必须在 0–1 之间。`);
      }
      return { ...prefix, type, ...(threshold === undefined ? {} : { threshold }) };
    }
  }
}

export function validateTestFlowName(name: unknown): string {
  const normalized = typeof name === "string" ? name.trim() : "";
  if (!normalized) {
    throw new TestFlowError("TEST_FLOW_INVALID_NAME", "test_flow name 不能为空。");
  }
  if (
    normalized.length > TEST_FLOW_LIMITS.maxNameLength ||
    normalized.startsWith(".") ||
    normalized.includes("..") ||
    normalized.includes("/") ||
    normalized.includes("\\") ||
    !/^[A-Za-z0-9][A-Za-z0-9._-]*$/.test(normalized)
  ) {
    throw new TestFlowError(
      "TEST_FLOW_INVALID_NAME",
      `无效的 test_flow name「${normalized}」：最多 ${TEST_FLOW_LIMITS.maxNameLength} 字符，只允许字母、数字、点、下划线和连字符，且不能以点开头。`,
    );
  }
  return normalized;
}

export function validateTestFlowSteps(steps: unknown): readonly TestFlowStep[] {
  if (!Array.isArray(steps)) {
    throw new TestFlowError("TEST_FLOW_INVALID_STEPS", "test_flow steps 必须是数组。");
  }
  if (steps.length < TEST_FLOW_LIMITS.minSteps || steps.length > TEST_FLOW_LIMITS.maxSteps) {
    throw new TestFlowError(
      "TEST_FLOW_INVALID_STEPS",
      `test_flow steps 数量必须在 ${TEST_FLOW_LIMITS.minSteps}–${TEST_FLOW_LIMITS.maxSteps} 之间，当前 ${steps.length}。`,
    );
  }
  return steps.map((step, index) => normalizeStep(step, index));
}

export function validateTestFlowDescription(value: unknown): string {
  if (value === undefined) return "";
  if (typeof value !== "string") {
    throw new TestFlowError("TEST_FLOW_INVALID_REQUEST", "test_flow description 必须是字符串。");
  }
  const normalized = value.trim();
  if (normalized.length > TEST_FLOW_LIMITS.maxDescriptionLength) {
    throw new TestFlowError(
      "TEST_FLOW_INVALID_REQUEST",
      `test_flow description 不能超过 ${TEST_FLOW_LIMITS.maxDescriptionLength} 字符。`,
    );
  }
  return normalized;
}

export function validateTestFlowStepNumber(
  value: unknown,
  stepsLength: number,
  context: string,
): number {
  const number = Number(value);
  if (!Number.isInteger(number) || number < 1 || number > stepsLength) {
    throw new TestFlowError(
      "TEST_FLOW_INVALID_REQUEST",
      `${context} 必须是 1–${stepsLength} 的整数步骤序号。`,
    );
  }
  return number;
}

export function parseTestFlowRecord(raw: unknown, expectedName: string): TestFlowRecord {
  if (!isPlainRecord(raw)) {
    throw new TestFlowError("TEST_FLOW_CORRUPT", "test_flow 记录损坏：根节点不是对象。");
  }
  if (raw.version !== 1) {
    throw new TestFlowError("TEST_FLOW_CORRUPT", "test_flow 记录损坏：version 必须为 1。");
  }
  let name: string;
  let steps: readonly TestFlowStep[];
  try {
    name = validateTestFlowName(raw.name);
    steps = validateTestFlowSteps(raw.steps);
  } catch (error) {
    if (error instanceof TestFlowError) {
      throw new TestFlowError("TEST_FLOW_CORRUPT", `test_flow 记录损坏：${error.message}`);
    }
    throw error;
  }
  if (name !== expectedName) {
    throw new TestFlowError(
      "TEST_FLOW_CORRUPT",
      `test_flow 记录损坏：文件名为「${expectedName}」，记录名却是「${name}」。`,
    );
  }
  if (raw.description !== undefined && typeof raw.description !== "string") {
    throw new TestFlowError("TEST_FLOW_CORRUPT", "test_flow 记录损坏：description 不是字符串。");
  }
  if (typeof raw.createdAt !== "string" || !raw.createdAt.trim()) {
    throw new TestFlowError("TEST_FLOW_CORRUPT", "test_flow 记录损坏：缺少 createdAt。");
  }
  if (typeof raw.updatedAt !== "string" || !raw.updatedAt.trim()) {
    throw new TestFlowError("TEST_FLOW_CORRUPT", "test_flow 记录损坏：缺少 updatedAt。");
  }
  return {
    version: 1,
    name,
    description: String(raw.description ?? ""),
    createdAt: raw.createdAt,
    updatedAt: raw.updatedAt,
    steps,
  };
}

export function parseTestFlowBaselineRecord(
  raw: unknown,
  expectedName: string,
  expectedStep: number,
): TestFlowBaselineRecord {
  if (!isPlainRecord(raw)) {
    throw new TestFlowError("TEST_FLOW_CORRUPT", "test_flow 基准记录损坏：根节点不是对象。");
  }
  if (raw.version !== 1 || raw.name !== expectedName || raw.step !== expectedStep) {
    throw new TestFlowError(
      "TEST_FLOW_CORRUPT",
      `test_flow 基准记录损坏：期望 ${expectedName} 第 ${expectedStep} 步。`,
    );
  }
  if (typeof raw.createdAt !== "string" || !raw.createdAt.trim()) {
    throw new TestFlowError("TEST_FLOW_CORRUPT", "test_flow 基准记录损坏：缺少 createdAt。");
  }
  if (!("snapshot" in raw)) {
    throw new TestFlowError("TEST_FLOW_CORRUPT", "test_flow 基准记录损坏：缺少 snapshot。");
  }
  return {
    version: 1,
    name: expectedName,
    step: expectedStep,
    createdAt: raw.createdAt,
    snapshot: raw.snapshot,
  };
}

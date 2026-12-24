import {
  TEST_FLOW_ACTIONS,
  testFlowActionOf,
  type AgentToolCall,
} from "./toolClassification";
import {
  TestFlowError,
  validateTestFlowSteps,
} from "../../core/testFlow/model";

export { TEST_FLOW_ACTIONS };

export type TestFlowAction = (typeof TEST_FLOW_ACTIONS)[number];

export interface TestFlowToolCommand {
  readonly action: TestFlowAction;
  readonly name?: string;
  readonly steps?: readonly Record<string, unknown>[];
  readonly description?: string;
  readonly overwrite?: boolean;
  readonly step?: number;
}

export type TestFlowArgsParseResult =
  | { readonly allowed: true; readonly command: TestFlowToolCommand }
  | { readonly allowed: false; readonly code: string; readonly message: string };

type Decision =
  | { readonly allowed: true }
  | { readonly allowed: false; readonly code: string; readonly message: string };
type Denial = Extract<Decision, { readonly allowed: false }>;

const ALLOWED_KEYS = new Set([
  "type",
  "action",
  "name",
  "steps",
  "description",
  "overwrite",
  "step",
]);
const KNOWN_UNSUPPORTED_KEYS = new Set(["app", "device", "dir", "gif"]);
const ACTIONS_REQUIRING_NAME = new Set<TestFlowAction>([
  "save",
  "show",
  "run",
  "baseline",
  "remove",
]);
const ACTIONS_WITHOUT_ARGUMENTS = new Set<TestFlowAction>(["list", "run_all"]);

function deny(code: string, message: string): Denial {
  return { allowed: false, code, message };
}

function isPlainRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function validName(value: unknown): string | undefined {
  if (typeof value !== "string") return undefined;
  const name = value.trim();
  if (
    !name ||
    name.length > 120 ||
    name.startsWith(".") ||
    name.includes("..") ||
    name.includes("/") ||
    name.includes("\\") ||
    !/^[A-Za-z0-9][A-Za-z0-9._-]*$/.test(name)
  ) {
    return undefined;
  }
  return name;
}

function isAction(value: string): value is TestFlowAction {
  return (TEST_FLOW_ACTIONS as readonly string[]).includes(value);
}

/**
 * 只接受目录里可落实的 action/name/steps/description/overwrite/step。
 * app/device/dir/gif 尚无真实宿主能力，必须在审批与任何副作用之前拒绝。
 */
export function parseTestFlowArgs(
  call: AgentToolCall | Record<string, unknown>,
): TestFlowArgsParseResult {
  if (!isPlainRecord(call)) {
    return {
      allowed: false,
      code: "INVALID_TOOL_ARGUMENTS",
      message: "test_flow 调用不是对象。未执行。",
    };
  }

  const unsupported = Object.keys(call)
    .filter((key) => KNOWN_UNSUPPORTED_KEYS.has(key))
    .sort();
  if (unsupported.length > 0) {
    return {
      allowed: false,
      code: "UNSUPPORTED_TOOL_ARGUMENT",
      message: `test_flow 的 ${unsupported.join(", ")} 尚未在 Next 接通。未执行。`,
    };
  }
  const extra = Object.keys(call)
    .filter((key) => !ALLOWED_KEYS.has(key))
    .sort();
  if (extra.length > 0) {
    return {
      allowed: false,
      code: "UNSUPPORTED_TOOL_ARGUMENT",
      message: `test_flow 不接受参数：${extra.join(", ")}。未执行。`,
    };
  }

  const actionText = testFlowActionOf(call);
  if (!isAction(actionText)) {
    return {
      allowed: false,
      code: actionText ? "UNSUPPORTED_TOOL_ACTION" : "INVALID_TOOL_ARGUMENTS",
      message: actionText
        ? `test_flow action "${actionText}" 尚未在 Next 接通；支持：${TEST_FLOW_ACTIONS.join(" / ")}。未执行。`
        : "test_flow 需要 action，未执行。",
    };
  }
  const action = actionText;

  if (ACTIONS_WITHOUT_ARGUMENTS.has(action)) {
    const unexpected = Object.keys(call)
      .filter((key) => key !== "type" && key !== "action")
      .sort();
    if (unexpected.length > 0) {
      return {
        allowed: false,
        code: "INVALID_TOOL_ARGUMENTS",
        message: `test_flow ${action} 不接受参数：${unexpected.join(", ")}。未执行。`,
      };
    }
    return { allowed: true, command: { action } };
  }

  const rawName = call.name;
  const name = rawName === undefined ? undefined : validName(rawName);
  if (ACTIONS_REQUIRING_NAME.has(action) && !name) {
    return {
      allowed: false,
      code: "INVALID_TOOL_ARGUMENTS",
        message: `test_flow ${action} 需要合法的 name（字母或数字开头，仅含字母、数字、点、下划线和连字符，最长 120 字符）。未执行。`,
    };
  }
  if (!ACTIONS_REQUIRING_NAME.has(action) && rawName !== undefined) {
    return {
      allowed: false,
      code: "INVALID_TOOL_ARGUMENTS",
      message: `test_flow ${action} 不接受 name。未执行。`,
    };
  }

  if (action === "save") {
    if (
      !Array.isArray(call.steps) ||
      call.steps.length < 1 ||
      call.steps.length > 200 ||
      call.steps.some((step) => !isPlainRecord(step))
    ) {
      return {
        allowed: false,
        code: "INVALID_TOOL_ARGUMENTS",
        message: "test_flow save 的 steps 必须是 1–200 个对象组成的数组。未执行。",
      };
    }
    try {
      validateTestFlowSteps(call.steps);
    } catch (error) {
      if (error instanceof TestFlowError) {
        return deny(
          error.code === "TEST_FLOW_UNSUPPORTED_ARGUMENT"
            ? "UNSUPPORTED_TOOL_ARGUMENT"
            : "INVALID_TOOL_ARGUMENTS",
          error.message,
        );
      }
      return deny(
        "INVALID_TOOL_ARGUMENTS",
        `test_flow save 的 steps 校验失败：${error instanceof Error ? error.message : String(error)}`,
      );
    }
    if (
      call.description !== undefined &&
      (typeof call.description !== "string" || call.description.length > 4000)
    ) {
      return {
        allowed: false,
        code: "INVALID_TOOL_ARGUMENTS",
        message: "test_flow save 的 description 必须是不超过 4000 字符的字符串。未执行。",
      };
    }
    if (call.overwrite !== undefined && typeof call.overwrite !== "boolean") {
      return {
        allowed: false,
        code: "INVALID_TOOL_ARGUMENTS",
        message: "test_flow save 的 overwrite 必须是布尔值。未执行。",
      };
    }
    if (call.step !== undefined) {
      return {
        allowed: false,
        code: "INVALID_TOOL_ARGUMENTS",
        message: "test_flow save 不接受 step。未执行。",
      };
    }
    return {
      allowed: true,
      command: {
        action,
        name: name!,
        steps: call.steps as readonly Record<string, unknown>[],
        ...(call.description !== undefined
          ? { description: call.description as string }
          : {}),
        ...(call.overwrite !== undefined
          ? { overwrite: call.overwrite as boolean }
          : {}),
      },
    };
  }

  if (
    action === "show" ||
    action === "run" ||
    action === "remove"
  ) {
    const unexpected = Object.keys(call)
      .filter((key) => key !== "type" && key !== "action" && key !== "name")
      .sort();
    if (unexpected.length > 0) {
      return {
        allowed: false,
        code: "INVALID_TOOL_ARGUMENTS",
        message: `test_flow ${action} 不接受参数：${unexpected.join(", ")}。未执行。`,
      };
    }
    return { allowed: true, command: { action, name: name! } };
  }

  // baseline：必须显式指定目标步骤；替换已有基准还需要 overwrite=true。
  const unexpected = Object.keys(call)
    .filter(
      (key) =>
        key !== "type" &&
        key !== "action" &&
        key !== "name" &&
        key !== "step" &&
        key !== "overwrite",
    )
    .sort();
  if (unexpected.length > 0) {
    return {
      allowed: false,
      code: "INVALID_TOOL_ARGUMENTS",
      message: `test_flow baseline 不接受参数：${unexpected.join(", ")}。未执行。`,
    };
  }
  if (
    typeof call.step !== "number" ||
      !Number.isSafeInteger(call.step) ||
      call.step < 1
  ) {
    return {
      allowed: false,
      code: "INVALID_TOOL_ARGUMENTS",
      message: "test_flow baseline 必须显式提供从 1 开始的整数 step。未执行。",
    };
  }
  if (call.overwrite !== undefined && typeof call.overwrite !== "boolean") {
    return {
      allowed: false,
      code: "INVALID_TOOL_ARGUMENTS",
      message: "test_flow baseline 的 overwrite 必须是布尔值。未执行。",
    };
  }
  return {
    allowed: true,
    command: {
      action,
      name: name!,
      step: call.step,
      ...(call.overwrite !== undefined
        ? { overwrite: call.overwrite as boolean }
        : {}),
    },
  };
}

/**
 * Plan、Ask 与子代理均零执行。Agent/UI 在参数通过后仍会走现有安全门禁与审批，
 * 其中 list/show 是只读，其余五动作按写操作或真实运行副作用审批。
 */
export function checkTestFlowCapability(
  call: AgentToolCall | Record<string, unknown>,
  gatewayMode: string | undefined,
): Decision {
  const mode = String(gatewayMode ?? "agent").trim().toLowerCase();
  if (mode === "plan") {
    return deny("PLAN_MODE_READ_ONLY", "Plan 不允许执行 test_flow。未执行。");
  }
  if (mode === "chat" || mode === "ask") {
    return deny("ASK_MODE_NO_TOOLS", "Ask 模式不执行 test_flow。未执行。");
  }
  if (mode !== "agent" && mode !== "ui") {
    return deny("MODE_TOOL_DISABLED", "当前模式不可调用 test_flow。未执行。");
  }
  const parsed = parseTestFlowArgs(call);
  return parsed.allowed
    ? { allowed: true }
    : deny(parsed.code, parsed.message);
}

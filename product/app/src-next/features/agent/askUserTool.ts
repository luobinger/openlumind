/**
 * ask_user 目录项的纯逻辑：参数解析、实际选择校验与回送文本。
 *
 * 目录原件包含 watch 与选项 preview，但 Next 当前只接通标准 questions：
 * - watch 会涉及命令/监听等后台等待，明确拒绝，绝不启动任何后台操作；
 * - preview 等未实现字段明确拒绝，不静默忽略后假装已经按它执行；
 * - 用户的取消/关闭只回传「未回答」，不能伪造选项，也不能被解释成命令、权限或
 *   执行方案批准（审批/Plan 确认仍走各自独立通道）。
 *
 * 依赖边界：仅纯 TS，无 React、无 IPC、无浏览器 API，供 toolContract 与分发器共用。
 */

export const ASK_USER_TOOL_NAME = "ask_user";
export const ASK_USER_MIN_QUESTIONS = 1;
export const ASK_USER_MAX_QUESTIONS = 4;
export const ASK_USER_MIN_OPTIONS = 2;
export const ASK_USER_MAX_OPTIONS = 4;

export interface AskUserOption {
  readonly label: string;
  readonly description: string;
}

export interface AskUserQuestion {
  readonly header: string;
  readonly question: string;
  readonly options: readonly AskUserOption[];
  readonly multiSelect: boolean;
}

export interface AskUserAnswer {
  readonly header: string;
  readonly question: string;
  readonly multiSelect: boolean;
  readonly selected: readonly string[];
}

/** 交互宿主接收的一次提问；sessionId/operationId 绑定原会话与原调用。 */
export interface AskUserInteractionRequest {
  readonly sessionId: string | null;
  readonly operationId: string;
  readonly questions: readonly AskUserQuestion[];
}

export type AskUserInteractionOutcome =
  | { readonly status: "answered"; readonly answers: readonly AskUserAnswer[] }
  | { readonly status: "cancelled"; readonly reason: string };

export type AskUserParseErrorCode = "INVALID_TOOL_ARGUMENTS" | "UNSUPPORTED_TOOL_ARGUMENT";

export type AskUserParseResult =
  | { readonly ok: true; readonly questions: readonly AskUserQuestion[] }
  | { readonly ok: false; readonly code: AskUserParseErrorCode; readonly message: string };

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function hasOwn(record: Record<string, unknown>, key: string): boolean {
  return Object.prototype.hasOwnProperty.call(record, key);
}

function fail(code: AskUserParseErrorCode, message: string): AskUserParseResult {
  return { ok: false, code, message };
}

function nonEmptyString(value: unknown): string | null {
  if (typeof value !== "string") return null;
  const trimmed = value.trim();
  return trimmed ? trimmed : null;
}

/**
 * 解析并校验一次 ask_user 调用。
 * 只接受目录标准 questions 里的 question/header/options(label+description)/multiSelect；
 * 任何 watch/preview 或其他未接线字段都在提问之前 fail-closed 拒绝。
 */
export function parseAskUserArgs(raw: unknown): AskUserParseResult {
  if (!isRecord(raw)) {
    return fail("INVALID_TOOL_ARGUMENTS", "ask_user 调用参数必须是对象；未询问用户，未执行。");
  }
  if (hasOwn(raw, "watch")) {
    return fail(
      "UNSUPPORTED_TOOL_ARGUMENT",
      "ask_user 的 watch（命令、监听等后台操作）尚未在 Next 接通，已拒绝；未询问用户，也未执行任何命令或后台操作。请去掉 watch 后重试。",
    );
  }
  const topLevelExtras = Object.keys(raw).filter((key) => key !== "type" && key !== "questions");
  if (topLevelExtras.length > 0) {
    return fail(
      "UNSUPPORTED_TOOL_ARGUMENT",
      `ask_user 不支持参数：${topLevelExtras.sort().join(", ")}；未询问用户，未执行。只支持标准 questions。`,
    );
  }
  if (!hasOwn(raw, "questions")) {
    return fail("INVALID_TOOL_ARGUMENTS", "ask_user 需要 questions（1–4 个结构化问题）；未询问用户，未执行。");
  }
  const rawQuestions = raw.questions;
  if (!Array.isArray(rawQuestions)) {
    return fail("INVALID_TOOL_ARGUMENTS", "ask_user 的 questions 必须是数组；未询问用户，未执行。");
  }
  if (rawQuestions.length < ASK_USER_MIN_QUESTIONS || rawQuestions.length > ASK_USER_MAX_QUESTIONS) {
    return fail(
      "INVALID_TOOL_ARGUMENTS",
      `ask_user 的 questions 需要 ${ASK_USER_MIN_QUESTIONS}–${ASK_USER_MAX_QUESTIONS} 个问题，收到 ${rawQuestions.length} 个；未询问用户，未执行。`,
    );
  }

  const questions: AskUserQuestion[] = [];
  for (let qi = 0; qi < rawQuestions.length; qi += 1) {
    const item = rawQuestions[qi];
    const index = qi + 1;
    if (!isRecord(item)) {
      return fail("INVALID_TOOL_ARGUMENTS", `ask_user 第 ${index} 个问题必须是对象；未询问用户，未执行。`);
    }
    if (hasOwn(item, "preview")) {
      return fail(
        "UNSUPPORTED_TOOL_ARGUMENT",
        `ask_user 第 ${index} 个问题的 preview 预览尚未接通，已拒绝；未询问用户，未执行。请去掉 preview 后重试。`,
      );
    }
    const questionExtras = Object.keys(item).filter(
      (key) => !["question", "header", "options", "multiSelect"].includes(key),
    );
    if (questionExtras.length > 0) {
      return fail(
        "UNSUPPORTED_TOOL_ARGUMENT",
        `ask_user 第 ${index} 个问题包含未支持字段：${questionExtras.sort().join(", ")}；未询问用户，未执行。`,
      );
    }
    const header = nonEmptyString(item.header);
    if (!header) {
      return fail("INVALID_TOOL_ARGUMENTS", `ask_user 第 ${index} 个问题需要非空的字符串 header；未询问用户，未执行。`);
    }
    const question = nonEmptyString(item.question);
    if (!question) {
      return fail("INVALID_TOOL_ARGUMENTS", `ask_user 第 ${index} 个问题需要非空的字符串 question；未询问用户，未执行。`);
    }
    if (typeof item.multiSelect !== "boolean") {
      return fail("INVALID_TOOL_ARGUMENTS", `ask_user 第 ${index} 个问题的 multiSelect 必须是布尔值；未询问用户，未执行。`);
    }
    if (!Array.isArray(item.options)) {
      return fail("INVALID_TOOL_ARGUMENTS", `ask_user 第 ${index} 个问题的 options 必须是数组；未询问用户，未执行。`);
    }
    if (item.options.length < ASK_USER_MIN_OPTIONS || item.options.length > ASK_USER_MAX_OPTIONS) {
      return fail(
        "INVALID_TOOL_ARGUMENTS",
        `ask_user 第 ${index} 个问题需要 ${ASK_USER_MIN_OPTIONS}–${ASK_USER_MAX_OPTIONS} 个选项，收到 ${item.options.length} 个；未询问用户，未执行。`,
      );
    }
    const options: AskUserOption[] = [];
    for (let oi = 0; oi < item.options.length; oi += 1) {
      const rawOption = item.options[oi];
      const optionIndex = oi + 1;
      if (!isRecord(rawOption)) {
        return fail(
          "INVALID_TOOL_ARGUMENTS",
          `ask_user 第 ${index} 个问题的第 ${optionIndex} 个选项必须是对象；未询问用户，未执行。`,
        );
      }
      if (hasOwn(rawOption, "preview")) {
        return fail(
          "UNSUPPORTED_TOOL_ARGUMENT",
          `ask_user 第 ${index} 个问题的第 ${optionIndex} 个选项使用了尚未接通的 preview 预览，已拒绝；未询问用户，未执行。请去掉 preview 后重试。`,
        );
      }
      const optionExtras = Object.keys(rawOption).filter(
        (key) => key !== "label" && key !== "description",
      );
      if (optionExtras.length > 0) {
        return fail(
          "UNSUPPORTED_TOOL_ARGUMENT",
          `ask_user 第 ${index} 个问题的第 ${optionIndex} 个选项包含未支持字段：${optionExtras.sort().join(", ")}；未询问用户，未执行。`,
        );
      }
      const label = nonEmptyString(rawOption.label);
      if (!label) {
        return fail(
          "INVALID_TOOL_ARGUMENTS",
          `ask_user 第 ${index} 个问题的第 ${optionIndex} 个选项需要非空的字符串 label；未询问用户，未执行。`,
        );
      }
      if (typeof rawOption.description !== "string") {
        return fail(
          "INVALID_TOOL_ARGUMENTS",
          `ask_user 第 ${index} 个问题的第 ${optionIndex} 个选项需要字符串 description；未询问用户，未执行。`,
        );
      }
      options.push({ label, description: rawOption.description.trim() });
    }
    questions.push({ header, question, options, multiSelect: item.multiSelect });
  }
  return { ok: true, questions };
}

/**
 * 把用户实际提交的选项标签逐题校验成回答。
 * 任一题未作答、单选多选数量不符、重复或不在原选项中的标签都返回 null，
 * 让调用方保持等待而不是伪造一个答案。
 */
export function buildAskUserAnswers(
  questions: readonly AskUserQuestion[],
  selections: readonly (readonly string[])[],
): AskUserAnswer[] | null {
  if (!Array.isArray(selections) || selections.length !== questions.length) return null;
  const answers: AskUserAnswer[] = [];
  for (let i = 0; i < questions.length; i += 1) {
    const question = questions[i];
    const rawSelection = selections[i];
    if (!question || !Array.isArray(rawSelection)) return null;
    if (rawSelection.length === 0) return null;
    if (question.multiSelect) {
      if (rawSelection.length > question.options.length) return null;
    } else if (rawSelection.length !== 1) {
      return null;
    }
    const selected: string[] = [];
    const seen = new Set<string>();
    for (const rawLabel of rawSelection) {
      if (typeof rawLabel !== "string") return null;
      const label = rawLabel.trim();
      if (!label || seen.has(label)) return null;
      if (!question.options.some((option) => option.label === label)) return null;
      seen.add(label);
      selected.push(label);
    }
    if (selected.length === 0) return null;
    answers.push({
      header: question.header,
      question: question.question,
      multiSelect: question.multiSelect,
      selected,
    });
  }
  return answers;
}

/** 回送给模型的是可解析的真实选择，不是执行指令或审批结论。 */
export function formatAskUserAnswerContent(answers: readonly AskUserAnswer[]): string {
  return JSON.stringify({
    tool: ASK_USER_TOOL_NAME,
    answers: answers.map((answer) => ({
      header: answer.header,
      question: answer.question,
      multiSelect: answer.multiSelect,
      selected: [...answer.selected],
    })),
  }, null, 2);
}

/** 取消/关闭/超范围失效时回送给模型的诚实文本：没有任何选择。 */
export function formatAskUserCancelMessage(): string {
  return "[ASK_USER_CANCELLED] 用户未回答问题或取消了提问，未提供任何选择。不要把取消或关闭视作答案、命令、权限或执行方案批准。";
}

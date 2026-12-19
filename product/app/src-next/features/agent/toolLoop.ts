/**
 * 纯 TS 多轮工具调用执行循环引擎（脱离 React、可独立测试与依赖注入）。
 * 关键特性：
 * - 注入 `securityGate`、`ledger`、工具调度器 `dispatch`、审批回调 `requestApproval` 与 `AbortSignal`；
 * - 支持同轮多工具调用、取消立即作废旧代际 `turnGeneration`（晚到结果不污染账本）；
 * - 门禁拦截与阻塞态拦截自动回传结构化 `denied` 回执（`attempted: false`）而不崩溃；
 * - 收尾自动执行 `agent_artifact_probe`（若配置）并过 `ledger.evaluateCompletionGate()`。
 */

import {
  evaluateSecurityGates,
  type ApprovalMode,
  type GateDecision,
  type SecurityGateRequest,
} from "../../core/security";
import { createAbortScope } from "../../shared/disposable";
import {
  inspectReceipt,
  isCommand,
  isDocOnlyWrite,
  isReadOnlyQueryCall,
  isWriting,
  keepsEvidence,
  mutationTargets,
  workspaceMutationFor,
  type AgentToolCall,
  type ArtifactProbeReply,
  type CompletionGateResult,
  type EvidenceLedger,
  type ReceiptLike,
  type TargetResolver,
} from "./evidenceLedger";
import {
  extractFirstActionableError,
  makeCancelledReceipt,
  makeDeniedReceipt,
  makeInvalidArgumentsReceipt,
  summarizeToolArgs,
  type ToolReceipt,
} from "./receipts";
import { isExecutionUnknown, isTermtaskStarting } from "./termtaskState";

export interface ToolLoopCall {
  readonly id: string;
  readonly name: string;
  readonly args: Record<string, unknown>;
}

export interface ModelTurnOutput {
  readonly text: string;
  readonly calls: readonly ToolLoopCall[];
}

export type ModelTurnProvider = (input: {
  readonly round: number;
  readonly generation: number;
  readonly history: readonly ToolLoopMessage[];
  readonly signal: AbortSignal;
}) => Promise<ModelTurnOutput>;

export type ToolAuthorization =
  | { readonly allowed: true }
  | { readonly allowed: false; readonly code: string; readonly message: string };

export type ToolLoopMessage =
  | { readonly role: "user"; readonly content: string }
  | { readonly role: "assistant"; readonly content: string; readonly calls?: readonly ToolLoopCall[] }
  | { readonly role: "tool"; readonly toolCallId: string; readonly toolName: string; readonly receipt: ToolReceipt };

// 网关按 assistant.tool_calls 的 id 配对后续 tool 消息。缺失声明会导致第二轮被拒或丢回执。
export function formatToolLoopMessages(
  history: readonly ToolLoopMessage[],
  systemPrompt?: string,
  initialUserContent?: unknown,
): Array<Record<string, unknown>> {
  const messages: Array<Record<string, unknown>> = [];
  if (systemPrompt?.trim()) messages.push({ role: "system", content: systemPrompt });
  for (const item of history) {
    if (item.role === "tool") {
      messages.push({
        role: "tool",
        tool_call_id: item.toolCallId,
        name: item.toolName,
        content: item.receipt.content || JSON.stringify({ ok: item.receipt.ok, status: item.receipt.status }),
      });
    } else if (item.role === "assistant" && item.calls?.length) {
      messages.push({
        role: "assistant",
        content: item.content,
        tool_calls: item.calls.map(({ id, name, args }) => ({
          id, type: "function", function: { name, arguments: JSON.stringify(args) },
        })),
      });
    } else if (item.role === "user" && initialUserContent !== undefined) {
      messages.push({ role: "user", content: initialUserContent });
      initialUserContent = undefined;
    } else {
      messages.push({ role: item.role, content: item.content });
    }
  }
  return messages;
}

export interface ToolLoopDeps {
  readonly root: string;
  readonly workspaceRoots?: readonly string[];
  readonly ledger: EvidenceLedger;
  readonly model: ModelTurnProvider;
  readonly dispatch: (call: AgentToolCall, signal: AbortSignal, operationId: string) => Promise<ReceiptLike | null | undefined>;
  /** 模式级调用前闸门；拒绝时不会进入审批或桌面分发。 */
  readonly authorizeTool?: (call: AgentToolCall) => ToolAuthorization | null | undefined;
  readonly securityGate?: (request: SecurityGateRequest) => GateDecision;
  readonly requestApproval?: (call: AgentToolCall, decision: GateDecision, signal: AbortSignal) => Promise<boolean>;
  readonly probeArtifact?: (action: "begin" | "verify" | "release", token?: string | null) => Promise<ArtifactProbeReply | null>;
  readonly resolveTargets?: TargetResolver;
  readonly mode?: ApprovalMode;
  readonly maxRounds?: number;
  readonly maxRemediationRetries?: number;
  readonly signal?: AbortSignal;
}

export interface ToolLoopResult {
  readonly outcome: "success" | "incomplete" | "cancelled";
  readonly text: string;
  readonly rounds: number;
  readonly generation: number;
  readonly gate: CompletionGateResult;
  readonly receipts: readonly ToolReceipt[];
  readonly history: readonly ToolLoopMessage[];
}

function toAgentToolCall(call: ToolLoopCall): AgentToolCall {
  return {
    ...(call.args ?? {}),
    type: call.name,
  };
}

function buildSecurityRequest(
  call: AgentToolCall,
  deps: ToolLoopDeps,
  blockedReason: string | null,
): SecurityGateRequest {
  const targets = mutationTargets(call);
  // 分发器兼容多个路径字段，门禁必须覆盖最终解析使用的字段。
  for (const key of ["file_path", "filePath", "target_file", "root", "dir", "directory", "target_dir", "search_directory", "search_path", "archivePath", "archive_path", "cwd"]) {
    const value = call[key];
    if (typeof value === "string" && value.trim() && !targets.includes(value)) targets.push(value);
  }
  const command = typeof call.command === "string" ? call.command : typeof call.cmd === "string" ? call.cmd : undefined;
  const url = typeof call.url === "string" ? call.url : undefined;
  const payload =
    typeof call.body === "string"
      ? call.body
      : typeof call.payload === "string"
        ? call.payload
        : undefined;
  const contentToCheck =
    typeof call.content === "string"
      ? call.content
      : undefined;

  return {
    toolType: call.type,
    command,
    targets,
    workspaceRoots: deps.workspaceRoots ?? [deps.root],
    url,
    payload,
    contentToCheck,
    mode: deps.mode ?? "auto",
    isWrite: isWriting(call),
    isReadOnly: isReadOnlyQueryCall(call),
    blockedReason,
  };
}

/**
 * 运行纯 TS 多轮工具调用执行循环。
 */
export async function runToolLoop(
  prompt: string,
  deps: ToolLoopDeps,
): Promise<ToolLoopResult> {
  const maxRounds = deps.maxRounds ?? 12;
  const maxRemediationRetries = deps.maxRemediationRetries ?? 2;
  const gateFn = deps.securityGate ?? evaluateSecurityGates;
  const workspaceRoots = deps.workspaceRoots ?? [deps.root];

  const scope = createAbortScope();
  const generation = 1;
  let activeGeneration = generation;

  const onExternalAbort = () => {
    activeGeneration += 1;
    scope.abort(deps.signal?.reason ?? "CANCELLED");
  };
  if (deps.signal) {
    if (deps.signal.aborted) {
      onExternalAbort();
    } else {
      deps.signal.addEventListener("abort", onExternalAbort, { once: true });
    }
  }

  const isStaleOrAborted = (): boolean =>
    scope.signal.aborted || activeGeneration !== generation;

  const history: ToolLoopMessage[] = [{ role: "user", content: prompt }];
  const receipts: ToolReceipt[] = [];
  let artifactToken: string | null = null;
  let baselineStarted = false;
  let remediationCount = 0;
  let lastText = "";
  let rounds = 0;

  async function ensureArtifactBaseline(): Promise<void> {
    if (!deps.probeArtifact || baselineStarted || workspaceRoots.length !== 1) {
      return;
    }
    baselineStarted = true;
    try {
      const reply = await deps.probeArtifact("begin", null);
      if (reply?.token) {
        artifactToken = reply.token;
      }
    } catch {
      // Probe unavailable; ledger handles fallback.
    }
  }

  async function verifyArtifactsIfNeeded(): Promise<void> {
    if (!deps.probeArtifact || !artifactToken || deps.ledger.rev() <= 0) {
      return;
    }
    const ticket = deps.ledger.start();
    try {
      const reply = await deps.probeArtifact("verify", artifactToken);
      if (!isStaleOrAborted()) {
        deps.ledger.replaceArtifact(ticket, reply);
      }
    } catch {
      // Ignore transient probe error; completion gate will inspect verdict.
    }
  }

  try {
    for (let round = 0; round < maxRounds; round += 1) {
      if (isStaleOrAborted()) {
        return {
          outcome: "cancelled",
          text: lastText,
          rounds,
          generation,
          gate: deps.ledger.evaluateCompletionGate(),
          receipts,
          history,
        };
      }

      rounds = round + 1;
      const turn = await deps.model({
        round,
        generation,
        history,
        signal: scope.signal,
      });

      if (isStaleOrAborted()) {
        return {
          outcome: "cancelled",
          text: lastText,
          rounds,
          generation,
          gate: deps.ledger.evaluateCompletionGate(),
          receipts,
          history,
        };
      }

      lastText = turn.text;

      if (turn.calls.length === 0) {
        await verifyArtifactsIfNeeded();
        const gate = deps.ledger.evaluateCompletionGate();
        if (gate.allow) {
          return {
            outcome: "success",
            text: lastText,
            rounds,
            generation,
            gate,
            receipts,
            history,
          };
        }

        const retryable =
          gate.status === "CHECK_MISSING" ||
          gate.status === "CHECK_STALE" ||
          gate.status === "TEST_FAILED" ||
          gate.status === "BUILD_FAILED" ||
          gate.status === "EMPTY_SUITE";

        if (retryable && remediationCount < maxRemediationRetries && round + 1 < maxRounds) {
          remediationCount += 1;
          history.push({ role: "assistant", content: turn.text });
          history.push({
            role: "user",
            content: `[${gate.status}] Verification required before completion. Missing: ${gate.missingChecks.join(", ") || "workspace verification"}.`,
          });
          continue;
        }

        return {
          outcome: "incomplete",
          text: lastText,
          rounds,
          generation,
          gate,
          receipts,
          history,
        };
      }

      history.push({ role: "assistant", content: turn.text, calls: turn.calls });

      for (const rawCall of turn.calls) {
        if (isStaleOrAborted()) {
          const cancelledReceipt = makeCancelledReceipt(
            rawCall.id,
            rawCall.name,
            rawCall.args,
            false,
          );
          receipts.push(cancelledReceipt);
          return {
            outcome: "cancelled",
            text: lastText,
            rounds,
            generation,
            gate: deps.ledger.evaluateCompletionGate(),
            receipts,
            history,
          };
        }

        if (!rawCall.id || !rawCall.name || typeof rawCall.args !== "object" || Array.isArray(rawCall.args)) {
          const invalid = makeInvalidArgumentsReceipt(
            rawCall.id || "invalid",
            rawCall.name || "unknown",
            rawCall.args,
          );
          receipts.push(invalid);
          history.push({
            role: "tool",
            toolCallId: rawCall.id || "invalid",
            toolName: rawCall.name || "unknown",
            receipt: invalid,
          });
          continue;
        }

        const call = toAgentToolCall(rawCall);
        const authorization = deps.authorizeTool?.(call);
        if (authorization && authorization.allowed === false) {
          const denied = makeDeniedReceipt(
            rawCall.id,
            rawCall.name,
            rawCall.args,
            authorization.code,
            authorization.message,
          );
          receipts.push(denied);
          history.push({
            role: "tool",
            toolCallId: rawCall.id,
            toolName: rawCall.name,
            receipt: denied,
          });
          continue;
        }

        const blockedReason = deps.ledger.blockedReason();
        const readOnly = isReadOnlyQueryCall(call);

        // 阻塞态 fail-closed 拦截写入/命令/脚本，放行只读查询。
        if (blockedReason && !readOnly) {
          const denied = makeDeniedReceipt(
            rawCall.id,
            rawCall.name,
            rawCall.args,
            blockedReason,
            `Execution blocked by ${blockedReason}; only read-only queries are permitted.`,
          );
          receipts.push(denied);
          history.push({
            role: "tool",
            toolCallId: rawCall.id,
            toolName: rawCall.name,
            receipt: denied,
          });
          continue;
        }

        const gateDecision = gateFn(buildSecurityRequest(call, deps, blockedReason));
        if (gateDecision.action === "deny") {
          const denied = makeDeniedReceipt(
            rawCall.id,
            rawCall.name,
            rawCall.args,
            gateDecision.reason,
            `Security gate (${gateDecision.gate}) denied: ${gateDecision.reason}`,
          );
          receipts.push(denied);
          history.push({
            role: "tool",
            toolCallId: rawCall.id,
            toolName: rawCall.name,
            receipt: denied,
          });
          continue;
        }

        if (gateDecision.action === "require_approval") {
          const approved = deps.requestApproval
            ? await deps.requestApproval(call, gateDecision, scope.signal)
            : false;
          if (isStaleOrAborted()) {
            const cancelled = makeCancelledReceipt(rawCall.id, rawCall.name, rawCall.args, false);
            receipts.push(cancelled);
            return {
              outcome: "cancelled",
              text: lastText,
              rounds,
              generation,
              gate: deps.ledger.evaluateCompletionGate(),
              receipts,
              history,
            };
          }
          if (!approved) {
            const denied = makeDeniedReceipt(
              rawCall.id,
              rawCall.name,
              rawCall.args,
              "USER_DENIED",
              `Approval denied for ${gateDecision.approvalKey ?? rawCall.name}`,
            );
            receipts.push(denied);
            history.push({
              role: "tool",
              toolCallId: rawCall.id,
              toolName: rawCall.name,
              receipt: denied,
            });
            continue;
          }
        }

        const write = isWriting(call);
        const command = isCommand(call);
        const contentWrite = write && !keepsEvidence(call);
        if (contentWrite || command || call.type === "workflow") {
          await ensureArtifactBaseline();
        }

        const ticket = deps.ledger.start();
        let rawReply: ReceiptLike | null | undefined;
        try {
          rawReply = await deps.dispatch(call, scope.signal, rawCall.id);
        } catch (error) {
          if (isStaleOrAborted()) {
            const cancelled = makeCancelledReceipt(rawCall.id, rawCall.name, rawCall.args, true);
            receipts.push(cancelled);
            return {
              outcome: "cancelled",
              text: lastText,
              rounds,
              generation,
              gate: deps.ledger.evaluateCompletionGate(),
              receipts,
              history,
            };
          }
          if (write || command) {
            deps.ledger.changed();
            deps.ledger.block("RESULT_UNKNOWN");
          }
          const errMsg = error instanceof Error ? error.message : String(error);
          const failedReceipt: ToolReceipt = {
            operationId: rawCall.id,
            toolName: rawCall.name,
            status: "failed",
            attempted: true,
            ok: false,
            mutated: false,
            argsSummary: summarizeToolArgs(rawCall.args),
            firstError: extractFirstActionableError(errMsg),
            content: errMsg,
            failure: { attempted: true, code: "EXECUTION_ERROR", message: errMsg },
          };
          receipts.push(failedReceipt);
          history.push({
            role: "tool",
            toolCallId: rawCall.id,
            toolName: rawCall.name,
            receipt: failedReceipt,
          });
          continue;
        }

        if (isStaleOrAborted()) {
          // 旧代际取消后晚到的结果不得污染账本。
          const cancelled = makeCancelledReceipt(rawCall.id, rawCall.name, rawCall.args, true);
          receipts.push(cancelled);
          return {
            outcome: "cancelled",
            text: lastText,
            rounds,
            generation,
            gate: deps.ledger.evaluateCompletionGate(),
            receipts,
            history,
          };
        }

        const effect = write || command || call.type === "workflow";
        const background = command && rawReply?.running === true;
        const starting = command && isTermtaskStarting(rawReply);

        if (effect && !background && isExecutionUnknown(rawReply)) {
          deps.ledger.changed();
          deps.ledger.block("RESULT_UNKNOWN");
          const unknownReceipt: ToolReceipt = {
            operationId: rawCall.id,
            toolName: rawCall.name,
            status: "failed",
            attempted: true,
            ok: false,
            mutated: rawReply?.mutated === true || Number(rawReply?.changedFiles) > 0,
            argsSummary: summarizeToolArgs(rawCall.args),
            firstError: "RESULT_UNKNOWN",
            content: String(rawReply?.content ?? "[RESULT_UNKNOWN] Execution result unknown."),
            failure: { attempted: true, code: "RESULT_UNKNOWN" },
            shellExited: rawReply?.shellExited,
          };
          receipts.push(unknownReceipt);
          history.push({
            role: "tool",
            toolCallId: rawCall.id,
            toolName: rawCall.name,
            receipt: unknownReceipt,
          });
          continue;
        }

        if (starting) {
          deps.ledger.pendingStart();
        }

        const targets = mutationTargets(call);
        const check = inspectReceipt(call, rawReply, deps.root);
        let ok = !starting && rawReply?.ok !== false && !rawReply?.failure && !check?.reason;
        const recheckRequired = rawReply?.recheckRequired === true;
        let mutated =
          rawReply?.mutated === true ||
          Number(rawReply?.changedFiles) > 0 ||
          (ok && contentWrite && rawReply?.mutated !== false) ||
          recheckRequired;

        if (ok && check?.key && !check.reason && !recheckRequired && deps.ledger.rev() === ticket.rev) {
          mutated = false;
        }

        const docOnly = mutated && isDocOnlyWrite(call, targets);
        const workspaceMutated =
          mutated &&
          (recheckRequired ||
            (await workspaceMutationFor(call, mutated, {
              roots: workspaceRoots,
              resolveTargets: deps.resolveTargets,
            })));

        if (mutated && !workspaceMutated && targets.length > 0) {
          deps.ledger.recordExternalMutation(targets);
        }

        deps.ledger.record(ticket, check, workspaceMutated, recheckRequired, { docOnly });

        const content = String(rawReply?.content ?? rawReply?.stdout ?? "");
        const rawFailure = rawReply?.failure;
        const dispatchFailure = check?.reason
          ? { attempted: true, code: check.reason }
          : rawFailure
            ? {
                attempted: rawFailure.attempted !== false,
                code: String(rawFailure.code || "EXECUTION_ERROR"),
                ...(rawFailure.message ? { message: rawFailure.message } : {}),
              }
            : undefined;
        const rawStatus = String(rawReply?.status ?? "");
        const receiptStatus: ToolReceipt["status"] = ok
          ? "executed"
          : rawReply?.cancelled === true
            ? "cancelled"
            : rawStatus === "denied" ||
                rawStatus === "invalid_arguments" ||
                rawStatus === "failed" ||
                rawStatus === "cancelled"
              ? rawStatus
              : dispatchFailure?.attempted === false && dispatchFailure.code === "TOOL_CALL_ARGUMENTS_INVALID"
                ? "invalid_arguments"
                : "failed";
        const attempted =
          rawReply?.attempted !== false && rawFailure?.attempted !== false;
        const receipt: ToolReceipt = {
          operationId: rawCall.id,
          toolName: rawCall.name,
          status: receiptStatus,
          attempted,
          ok,
          mutated,
          argsSummary: summarizeToolArgs(rawCall.args),
          exitCode: rawReply?.exitCode ?? rawReply?.code ?? null,
          passedTests: check?.passed,
          firstError: ok
            ? null
            : extractFirstActionableError(content || dispatchFailure?.message || check?.reason),
          content,
          termtaskStarting: starting,
          shellExited: rawReply?.shellExited,
          running: rawReply?.running,
          completed: rawReply?.completed,
          truncated: rawReply?.truncated,
          recheckRequired,
          ...(dispatchFailure ? { failure: dispatchFailure } : {}),
          raw: rawReply,
        };
        receipts.push(receipt);
        history.push({
          role: "tool",
          toolCallId: rawCall.id,
          toolName: rawCall.name,
          receipt,
        });
      }
    }

    return {
      outcome: "incomplete",
      text: lastText,
      rounds,
      generation,
      gate: deps.ledger.evaluateCompletionGate(),
      receipts,
      history,
    };
  } finally {
    if (artifactToken && deps.probeArtifact) {
      try {
        await deps.probeArtifact("release", artifactToken);
      } catch {
        // Best effort release.
      }
    }
    if (deps.signal) {
      deps.signal.removeEventListener("abort", onExternalAbort);
    }
    scope.dispose();
  }
}

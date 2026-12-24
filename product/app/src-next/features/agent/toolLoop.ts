/**
 * 纯 TS 多轮工具调用执行循环引擎（脱离 React、可独立测试与依赖注入）。
 * 关键特性：
 * - 注入 `securityGate`、`ledger`、工具调度器 `dispatch`、审批回调 `requestApproval` 与 `AbortSignal`；
 * - 支持同轮多工具调用、取消立即作废旧代际 `turnGeneration`（晚到结果不污染账本）；
 * - 门禁拦截与阻塞态拦截自动回传结构化 `denied` 回执（`attempted: false`）而不崩溃；
 * - 收尾自动执行 `agent_artifact_probe`（若配置）并过 `ledger.evaluateCompletionGate()`。
 */

import {
  applyApprovalContextToSecurityRequest,
  evaluateEgressGate,
  evaluateSecurityGates,
  type SecurityGateRequest,
} from "../../core/security";
import { createAbortScope } from "../../shared/disposable";
import {
  inspectReceipt,
  isCommand,
  isDocOnlyWrite,
  isWriting,
  keepsEvidence,
  makeUnknownResultReceipt,
  mutationTargets,
  workspaceMutationFor,
  type AgentToolCall,
  type ReceiptLike,
} from "./evidenceLedger";
import { createTurnApprovalDenialGuard } from "./approvalDenialGuard";
import {
  extractFirstActionableError,
  makeCancelledReceipt,
  makeDeniedReceipt,
  makeInvalidArgumentsReceipt,
  summarizeToolArgs,
  toolReceiptWireContent,
  type ToolReceipt,
} from "./receipts";
import { isExecutionUnknown, isTermtaskStarting } from "./termtaskState";
import { profileToolCall, type CallGateProfile } from "./toolCallProfile";
import {
  PROJECT_SEARCH_TOOLS,
  TEXT_READ_TOOL_TYPES,
  isWorkspaceReadTool,
  normalizeAgentToolCall,
} from "./toolClassification";
import type {
  ApprovalRequestContext,
  ApprovalRequestCorrelation,
} from "../../core/security/approvalContext";
import {
  readPreparedWorkflowMetadata,
  withNetworkApproval,
} from "../../core/security/internalCallMetadata";
import type {
  ToolApprovalPreparation,
  ToolAuthorization,
  ToolLoopCall,
  ToolLoopDeps,
  ToolLoopMessage,
  ToolLoopResult,
} from "./toolLoopTypes";

export type {
  ModelTurnOutput,
  ModelTurnProvider,
  ToolApprovalPreparation,
  ToolAuthorization,
  ToolLoopCall,
  ToolLoopDeps,
  ToolLoopMessage,
  ToolLoopResult,
} from "./toolLoopTypes";

// Python / Rust 都会从 assistant 声明取指南，回执文字不参与判定。仅在发往网关的
// 副本里清空未受理的参数，避免 id 或旧别名触发附加。原历史、调用名和回执原样保留。
function acceptedGuideCalls(
  history: readonly ToolLoopMessage[],
  index: number,
  calls: readonly ToolLoopCall[],
): Set<string> {
  const accepted = new Set<string>();
  if (!calls.some((call) => call.name === "load_guide")) return accepted;

  // 只匹配紧随本轮的结果。跨轮可能复用调用号，轮内重复声明或回执则无法唯一配对。
  const pending = new Map<string, ToolLoopCall>();
  const seen = new Set<string>();
  for (const call of calls) {
    if (seen.has(call.id)) pending.delete(call.id);
    else if (call.name === "load_guide" && call.id?.trim()) pending.set(call.id, call);
    seen.add(call.id);
  }
  for (let i = index + 1; i < history.length; i++) {
    const result = history[i];
    if (result?.role !== "tool") break;
    const { toolCallId, toolName, receipt } = result;
    const call = pending.get(toolCallId);
    if (!call) {
      accepted.delete(toolCallId);
      continue;
    }
    pending.delete(toolCallId);
    if (
      toolName === call.name &&
      receipt.operationId === toolCallId && receipt.toolName === call.name &&
      receipt.status === "executed" && receipt.ok === true && receipt.attempted === true && !receipt.failure &&
      typeof call.args?.id === "string" && call.args.id.trim() && Object.keys(call.args).length === 1
    ) {
      accepted.add(toolCallId);
    }
  }
  return accepted;
}

// Wave3 的内部类型和旧别名都是 skill。只在序列化时恢复目录名，避免污染内部回执或下轮模型的工具列表。
function wireToolName(name: string): string {
  return name === "skill" ? "read_skill" : name;
}

// 网关按 assistant.tool_calls 的 id 配对后续 tool 消息。缺失声明会导致第二轮被拒或丢回执。
export function formatToolLoopMessages(
  history: readonly ToolLoopMessage[],
  systemPrompt?: string,
  initialUserContent?: unknown,
): Array<Record<string, unknown>> {
  const messages: Array<Record<string, unknown>> = [];
  if (systemPrompt?.trim()) messages.push({ role: "system", content: systemPrompt });
  for (const [index, item] of history.entries()) {
    if (item.role === "tool") {
      messages.push({
        role: "tool",
        tool_call_id: item.toolCallId,
        name: wireToolName(item.toolName),
        content: toolReceiptWireContent(item.toolName, item.receipt),
      });
    } else if (item.role === "assistant" && item.calls?.length) {
      const accepted = acceptedGuideCalls(history, index, item.calls);
      messages.push({
        role: "assistant",
        content: item.content,
        tool_calls: item.calls.map(({ id, name, args }) => ({
          id,
          type: "function",
          function: {
            name: wireToolName(name),
            arguments: JSON.stringify(name === "load_guide" && !accepted.has(id) ? {} : args),
          },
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

function toAgentToolCall(
  call: ToolLoopCall,
  deps?: Partial<Pick<ToolLoopDeps, "trustedMcpReadOnly">>,
): AgentToolCall {
  const args =
    call.args && typeof call.args === "object" && !Array.isArray(call.args) ? call.args : {};
  const sanitized: Record<string, unknown> = { ...args };
  // 模型参数可以把任意字段塞进 args；mcpReadOnly/mcpAutoApprove 属于本地可信声明，
  // 只能由宿主注入，绝不能从模型输出直接透传到分类器（否则一句 mcpReadOnly:true 就能当只读放行）。
  delete sanitized.mcpReadOnly;
  delete sanitized.mcpAutoApprove;
  const agentCall: AgentToolCall = {
    ...sanitized,
    type: call.name,
  };
  if (deps?.trustedMcpReadOnly) {
    try {
      if (deps.trustedMcpReadOnly(agentCall) === true) {
        return { ...agentCall, mcpReadOnly: true };
      }
    } catch {
      // 本地声明读取失败时按非只读处理，不能因异常放宽门禁。
    }
  }
  return agentCall;
}

function buildSecurityRequest(
  call: AgentToolCall,
  deps: ToolLoopDeps,
  blockedReason: string | null,
  profile: CallGateProfile = profileToolCall(call),
  approvalContext?: ApprovalRequestContext,
): SecurityGateRequest {
  return applyApprovalContextToSecurityRequest({
    toolType: call.type,
    command: profile.command,
    targets: [...profile.targets],
    workspaceRoots: deps.workspaceRoots ?? [deps.root],
    url: profile.urls[0],
    urls: [...profile.urls],
    payload: profile.payload,
    contentToCheck: profile.contentToCheck,
    // 缺省必须保守：未显式传入模式时按 default 逐次审批，不能退回 auto 静默放行。
    mode: deps.mode ?? "default",
    isWrite: profile.isWrite,
    isReadOnly: profile.isReadOnly,
    blockedReason,
    // 非本机出网按既有设计进入审批回调；本机/私网由 egress gate 自行裁决。
    requireEgressApproval: true,
  }, approvalContext);
}

function hasPublicNetworkTarget(request: SecurityGateRequest): boolean {
  const urls = [
    request.url,
    ...(request.urls ?? []),
  ].filter(
    (value): value is string =>
      typeof value === "string" && value.trim().length > 0,
  );
  return urls.some((url) => {
    const decision = evaluateEgressGate({
      url,
      payload: request.payload,
      requireEgressApproval: true,
    });
    return (
      decision.reason === "NON_LOCAL_EGRESS_REQUIRES_APPROVAL" ||
      decision.reason === "NON_LOCAL_EGRESS_ALLOWED"
    );
  });
}

function replyWasAttempted(reply: ReceiptLike | null | undefined): boolean | undefined {
  if (!reply) return undefined;
  if (reply.mutated === true || Number(reply.changedFiles) > 0 || reply.recheckRequired === true) return true;
  return reply.attempted !== false && reply.failure?.attempted !== false;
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
  const maxRiskBlocks = Math.max(0, deps.riskReviewMaxBlocks ?? 3);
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
  let riskBlockCount = 0;
  let autoDeniedRounds = 0;
  let lastText = "";
  let rounds = 0;
  const denialGuard = createTurnApprovalDenialGuard({
    root: deps.root,
    maxConsecutiveDenials: deps.maxUserDenialsPerTurn,
  });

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

        const stoppedAfterDenial = gate.changeRev === 0 && receipts.some(r => r.status === "denied" && r.attempted === false) && !receipts.some(r => r.mutated || (r.status === "executed" && r.exitCode !== undefined));
        if (retryable && !stoppedAfterDenial && remediationCount < maxRemediationRetries && round + 1 < maxRounds) {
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
      let roundAutoDeniedCount = 0;
      let roundActiveProgress = false;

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

        const call = normalizeAgentToolCall(toAgentToolCall(rawCall, deps));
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

        // 先应用实时模式收紧（包括同批 enter_plan_mode），再按原调用号回传输入错误。
        if (rawCall.argumentError) {
          const invalid = makeInvalidArgumentsReceipt(rawCall.id, rawCall.name, rawCall.args, rawCall.argumentError);
          receipts.push(invalid);
          history.push({ role: "tool", toolCallId: rawCall.id, toolName: rawCall.name, receipt: invalid });
          continue;
        }
        let capability = deps.capabilityGate?.(call);
        // toAgentToolCall 会覆盖 type、剥离 MCP 声明。不能让这些额外参数因此变成合法请求。
        const isSearch = PROJECT_SEARCH_TOOLS.has(call.type);
        if ((isSearch || call.type === "enter_plan_mode" || call.type === "exit_plan_mode") &&
            capability?.allowed !== false && Object.keys(rawCall.args).some(key =>
              key === "type" || key === "mcpReadOnly" || key === "mcpAutoApprove")) {
          capability = {
            allowed: false,
            code: "UNSUPPORTED_TOOL_ARGUMENT",
            message: `${isSearch ? "搜索" : "规划"}工具含未声明的控制字段，未执行。`,
          };
        }
        if ((call.type === "load_guide" || call.type === "search_tools") && capability?.allowed !== false) {
          const field = call.type === "load_guide" ? "id" : "query";
          const extra = Object.keys(rawCall.args).filter((key) => key !== field);
          if (extra.length) {
            capability = {
              allowed: false,
              code: "UNSUPPORTED_TOOL_ARGUMENT",
              message: `${call.type} 只接受 ${field} 参数，收到多余参数：${extra.join(", ")}。未执行。`,
            };
          }
        }
        if (capability && capability.allowed === false) {
          const denied = makeDeniedReceipt(
            rawCall.id,
            rawCall.name,
            rawCall.args,
            capability.code,
            capability.message,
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
        const baseProfile = profileToolCall(call);

        // 阻塞态 fail-closed 拦截写入/命令/脚本，放行只读查询。
        if (blockedReason && !baseProfile.isReadOnly) {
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

        // 预检必须早于安全门禁：已保存流程的 shell 命令和 URL 不在顶层参数里。
        // 同一结果还会传给后续审批与确认后复核，避免重复读取或确认对象漂移。
        let approvalPreparation: ToolApprovalPreparation | null | undefined;
        if (deps.prepareApproval) {
          try {
            approvalPreparation = await deps.prepareApproval(
              call,
              scope.signal,
            );
          } catch {
            approvalPreparation = {
              allowed: false,
              code: "APPROVAL_PREPARATION_FAILED",
              message: "执行前校验失败，未执行该操作。",
            };
          }
          if (isStaleOrAborted()) {
            const cancelled = makeCancelledReceipt(
              rawCall.id,
              rawCall.name,
              rawCall.args,
              false,
            );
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
          if (approvalPreparation && !approvalPreparation.allowed) {
            const denied = makeDeniedReceipt(
              rawCall.id,
              rawCall.name,
              rawCall.args,
              approvalPreparation.code,
              approvalPreparation.message,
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
        const approvalContext =
          approvalPreparation?.allowed
            ? approvalPreparation.approvalContext
            : undefined;
        const preparedWorkflow = readPreparedWorkflowMetadata(call);
        const preparedRunId =
          preparedWorkflow?.runId ??
          (approvalPreparation?.allowed &&
          typeof approvalPreparation.runId === "string" &&
          approvalPreparation.runId.trim()
            ? approvalPreparation.runId.trim()
            : undefined);
        const preparedStepId =
          String(call.type ?? "").trim().toLowerCase() || "tool";
        const approvalCorrelation: ApprovalRequestCorrelation | undefined =
          preparedRunId
            ? {
                runId: preparedRunId,
                stepId: preparedStepId,
                stepOperationId: `${preparedRunId}:${preparedStepId}:attempt:1`,
                attempt: 1,
              }
            : undefined;
        const securityRequest = buildSecurityRequest(
          call,
          deps,
          blockedReason,
          baseProfile,
          approvalContext,
        );
        const gateProfile: CallGateProfile = {
          ...baseProfile,
          ...(securityRequest.command !== undefined
            ? { command: securityRequest.command }
            : {}),
          targets: securityRequest.targets ?? baseProfile.targets,
          urls: securityRequest.urls ?? baseProfile.urls,
          isWrite: securityRequest.isWrite === true,
          isReadOnly: securityRequest.isReadOnly === true,
        };
        // 预检可能把表面只读的调用展开成命令、外网或写入；再次执行阻塞态检查。
        if (blockedReason && !gateProfile.isReadOnly) {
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
        let gateDecision = gateFn(securityRequest);
        if (gateDecision.action !== "deny" && deps.policyGate) {
          try {
            gateDecision = deps.policyGate(call, securityRequest, gateDecision);
          } catch {
            // 策略读取失败不能放宽判定：保留核心门禁的原结果。
          }
        }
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

        if (gateDecision.action === "allow" && deps.riskReview) {
          let verdict: { readonly risky: boolean; readonly reason: string } | null = null;
          try {
            verdict = await deps.riskReview(call, securityRequest, gateDecision, scope.signal);
          } catch {
            verdict = null;
          }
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
          if (verdict?.risky === true && riskBlockCount < maxRiskBlocks) {
            riskBlockCount += 1;
            const denied = makeDeniedReceipt(
              rawCall.id,
              rawCall.name,
              rawCall.args,
              "RISK_REVIEW_BLOCKED",
              `风险预审拦截（第 ${riskBlockCount}/${maxRiskBlocks} 次）：${verdict.reason || "这一步可能有风险，请换一种更安全的方式。"}`,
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
          if (verdict && !verdict.risky) {
            riskBlockCount = 0;
          }
        }

        let approvedForDispatch = false;
        if (gateDecision.action === "require_approval") {
          const autoBlocked = denialGuard.checkBlocked(call, gateDecision, gateProfile);
          if (autoBlocked.blocked) {
            const denied = makeDeniedReceipt(
              rawCall.id,
              rawCall.name,
              rawCall.args,
              "USER_DENIED",
              autoBlocked.reason ?? `Approval denied for ${gateDecision.approvalKey ?? rawCall.name}`,
            );
            receipts.push(denied);
            history.push({
              role: "tool",
              toolCallId: rawCall.id,
              toolName: rawCall.name,
              receipt: denied,
            });
            roundAutoDeniedCount += 1;
            continue;
          }
          const approved = deps.requestApproval
            ? await deps.requestApproval(
                call,
                gateDecision,
                scope.signal,
                approvalCorrelation,
                approvalContext,
              )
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
            const denyMessage = denialGuard.recordDenied(
              call,
              gateDecision,
              gateProfile,
              Boolean(deps.requestApproval),
            );
            const denied = makeDeniedReceipt(
              rawCall.id,
              rawCall.name,
              rawCall.args,
              "USER_DENIED",
              denyMessage,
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
          denialGuard.recordApproved();
          approvedForDispatch = true;
        }

        // 即使门禁自动放行，也要在真实分发前确认预检对象未漂移，关闭 auto 模式 TOCTOU。
        if (
          approvalPreparation?.allowed &&
          approvalPreparation.beforeDispatch
        ) {
          let recheck: ToolAuthorization;
          try {
            recheck = await approvalPreparation.beforeDispatch(
              scope.signal,
              approvedForDispatch,
            );
          } catch {
            recheck = {
              allowed: false,
              code: "APPROVAL_CONTEXT_CHANGED",
              message: "执行前无法复核操作内容，旧确认已失效，未执行。",
            };
          }
          if (isStaleOrAborted()) {
            const cancelled = makeCancelledReceipt(
              rawCall.id,
              rawCall.name,
              rawCall.args,
              false,
            );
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
          if (!recheck.allowed) {
            const denied = makeDeniedReceipt(
              rawCall.id,
              rawCall.name,
              rawCall.args,
              recheck.code,
              recheck.message,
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
        roundActiveProgress = true;
        const write = isWriting(call);
        riskBlockCount = 0;
        const command = isCommand(call);
        const effect = !gateProfile.isReadOnly;
        const contentWrite = write && !keepsEvidence(call);
        if (contentWrite || command || call.type === "workflow") {
          await ensureArtifactBaseline();
        }

        const ticket = deps.ledger.start();
        const dispatchCall =
          approvedForDispatch && hasPublicNetworkTarget(securityRequest)
            ? withNetworkApproval(call, true)
            : call;
        let rawReply: ReceiptLike | null | undefined;
        try {
          rawReply = await deps.dispatch(dispatchCall, scope.signal, rawCall.id);
        } catch (error) {
          const errMsg = error instanceof Error ? error.message : String(error);
          if (isStaleOrAborted()) {
            if (effect && !deps.isSupersededTurn?.()) {
              deps.ledger.changed();
              deps.ledger.block("RESULT_UNKNOWN");
              const cancelled = makeUnknownResultReceipt(
                rawCall.id,
                rawCall.name,
                rawCall.args,
                {
                  attempted: true,
                  mutated: true,
                  cancelled: true,
                  ok: false,
                  content: errMsg,
                  failure: {
                    attempted: true,
                    code: "EXECUTION_ERROR",
                    message: errMsg,
                  },
                },
                { cancelled: true, raw: error },
              );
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
            const cancelled = makeCancelledReceipt(
              rawCall.id,
              rawCall.name,
              rawCall.args,
              true,
              errMsg,
              { raw: error },
            );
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
          if (effect) {
            deps.ledger.changed();
            deps.ledger.block("RESULT_UNKNOWN");
            const unknownReceipt = makeUnknownResultReceipt(
              rawCall.id,
              rawCall.name,
              rawCall.args,
              {
                attempted: true,
                mutated: true,
                ok: false,
                content: errMsg,
                failure: {
                  attempted: true,
                  code: "EXECUTION_ERROR",
                  message: errMsg,
                },
              },
              { mutated: true, raw: error },
            );
            receipts.push(unknownReceipt);
            history.push({
              role: "tool",
              toolCallId: rawCall.id,
              toolName: rawCall.name,
              receipt: unknownReceipt,
            });
            continue;
          }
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
            raw: error,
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
          const replyAttempted = replyWasAttempted(rawReply) ?? true;
          const reportedMutation =
            rawReply?.mutated === true || Number(rawReply?.changedFiles) > 0;
          if (effect && !deps.isSupersededTurn?.() && (replyAttempted || reportedMutation)) {
            deps.ledger.changed();
            deps.ledger.block("RESULT_UNKNOWN");
            const cancelled = makeUnknownResultReceipt(
              rawCall.id,
              rawCall.name,
              rawCall.args,
              rawReply,
              { attempted: true, mutated: true, cancelled: true },
            );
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
          const cancelled = makeCancelledReceipt(
            rawCall.id,
            rawCall.name,
            rawCall.args,
            replyAttempted,
            String(
              rawReply?.content ??
                rawReply?.combined ??
                rawReply?.stdout ??
                rawReply?.stderr ??
                "",
            ),
            {
              mutated: reportedMutation,
              recheckRequired: rawReply?.recheckRequired === true,
              ...(rawReply?.changedFiles !== undefined
                ? { changedFiles: rawReply.changedFiles }
                : {}),
              ...(rawReply?.mutatedPaths?.length
                ? { mutatedPaths: [...rawReply.mutatedPaths] }
                : {}),
              ...(rawReply?.fileSummary ? { fileSummary: rawReply.fileSummary } : {}),
              ...(rawReply ? { raw: rawReply } : {}),
            },
          );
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

        const background = command && rawReply?.running === true;
        const starting = command && isTermtaskStarting(rawReply);
        const replyAttempted = replyWasAttempted(rawReply) ?? true;
        // 明确的回退回执已给出恢复结果和待重验范围，属于可核查的已知变更；
        // 不能与“已分发但结果失联”的通用 recheckRequired 混为一谈。
        const explicitRollback = rawReply?.rolledBack === true;
        const executionIsUnknown =
          !explicitRollback &&
          (rawReply?.recheckRequired === true ||
            (!background && isExecutionUnknown(rawReply)));

        if (effect && replyAttempted && executionIsUnknown) {
          deps.ledger.changed();
          deps.ledger.block("RESULT_UNKNOWN");
          const unknownReceipt = makeUnknownResultReceipt(
            rawCall.id,
            rawCall.name,
            rawCall.args,
            rawReply,
          );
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
        let ok =
          !starting &&
          replyAttempted &&
          rawReply?.ok !== false &&
          !rawReply?.failure &&
          !check?.reason;
        // 宿主可能只给出 status 或 cancelled。拒绝、未执行和取消优先于稀疏回执中的默认成功。
        const workspaceRead = isSearch || isWorkspaceReadTool(call.type);
        if (workspaceRead) {
          ok = ok && !!rawReply && !rawReply.cancelled && rawReply.attempted !== false &&
            (rawReply.status === undefined || rawReply.status === "executed");
        }
        // 通用工具允许省略状态；会影响下一轮装配的检索和指南必须明确受理。
        if (call.type === "load_guide" || call.type === "search_tools") {
          ok = ok && rawReply?.ok === true && rawReply.status === "executed" &&
            rawReply.attempted === true && !rawReply.cancelled;
        }
        const reportedRecheckRequired = rawReply?.recheckRequired === true;
        const recheckRequired = replyAttempted && reportedRecheckRequired;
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
          rawReply?.attempted !== false && rawFailure?.attempted !== false &&
          !(workspaceRead && (receiptStatus === "denied" || receiptStatus === "invalid_arguments"));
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
          ...(ok && TEXT_READ_TOOL_TYPES.has(call.type) && rawReply?.readPage ? { readPage: rawReply.readPage } : {}),
          recheckRequired: reportedRecheckRequired,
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

      denialGuard.finishRound();
      const plan = deps.finalPlan?.(receipts);
      if (plan) {
        await verifyArtifactsIfNeeded();
        const gate = deps.ledger.evaluateCompletionGate();
        return {
          outcome: isStaleOrAborted() ? "cancelled" : gate.allow ? "success" : "incomplete",
          text: plan, rounds, generation, gate, receipts, history,
        };
      }

      if (turn.calls.length > 0 && roundAutoDeniedCount === turn.calls.length && !roundActiveProgress) {
        autoDeniedRounds += 1;
        if (autoDeniedRounds >= 2) {
          break;
        }
      } else {
        autoDeniedRounds = 0;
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

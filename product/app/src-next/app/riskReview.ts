/**
 * “直接改时先判风险”的纯逻辑：哪些调用需要预审、提示词怎么拼、模型回复怎么解析。
 *
 * 边界：
 * - 只在核心安全门禁与策略门禁之后、且判定为 allow 时调用；已经要人工审批的路径不重复审；
 * - 模型不可用 / 回复无法解析时返回 null，由调用方保持原判定，不伪造“已审查通过”；
 * - 连续拦截达到上限后放行，避免模型反复重试同一步卡死（上限由 toolLoop 维护）。
 */

import type { GateDecision, SecurityGateRequest } from "../core/security";
import type { AgentToolCall } from "../features/agent/toolClassification";
import { gitActionOf } from "../features/agent/toolClassification";

export interface RiskReviewDecision {
  readonly risky: boolean;
  readonly reason: string;
}

const DELETE_LIKE_TYPES = new Set(["delete", "remove", "move", "trash"]);

function normalizePath(value: string): string {
  return value.replace(/\\/g, "/").replace(/\/+$/, "");
}

function isAbsoluteLike(value: string): boolean {
  const text = value.trim();
  return text.startsWith("/") || text.startsWith("~") || /^[A-Za-z]:[\\/]/.test(text);
}

function pathInsideRoots(target: string, roots: readonly string[]): boolean {
  const normalized = normalizePath(target);
  const caseInsensitive = /^[A-Za-z]:\//.test(normalized);
  const candidate = caseInsensitive ? normalized.toLowerCase() : normalized;
  return roots.some((root) => {
    const base = normalizePath(root);
    if (!base) return false;
    const normalizedBase = caseInsensitive ? base.toLowerCase() : base;
    return candidate === normalizedBase || candidate.startsWith(`${normalizedBase}/`);
  });
}

/**
 * 只需预审的四类步骤：跑命令、删除/移动、git push、碰项目外面的绝对路径。
 * 项目内普通写文件不预审（避免每写一个文件都多花一次模型调用）。
 */
export function shouldReviewRisk(call: AgentToolCall, request: SecurityGateRequest): boolean {
  if (typeof request.command === "string" && request.command.trim().length > 0) {
    return true;
  }
  const type = String(call.type ?? "").trim().toLowerCase();
  const raw = call as Record<string, unknown>;
  const action = String(raw.action ?? raw.op ?? "").trim().toLowerCase();
  if (DELETE_LIKE_TYPES.has(type)) return true;
  if (type === "fs" && (action === "delete" || action === "move")) return true;
  if (type === "git" && gitActionOf(call) === "push") return true;
  const roots = (request.workspaceRoots ?? []).filter((root) => typeof root === "string" && root.trim());
  if (roots.length > 0) {
    for (const target of request.targets ?? []) {
      if (typeof target !== "string" || !target.trim()) continue;
      if (!isAbsoluteLike(target)) continue;
      if (!pathInsideRoots(target, roots)) return true;
    }
  }
  return false;
}

export function buildRiskReviewMessages(
  call: AgentToolCall,
  request: SecurityGateRequest,
): Array<{ role: "system" | "user"; content: string }> {
  let argsText = "";
  try {
    argsText = JSON.stringify(call, null, 2);
  } catch {
    argsText = String(call.type ?? "");
  }
  const clipped = argsText.length > 6000 ? `${argsText.slice(0, 6000)}\n…(截断)` : argsText;
  const system = [
    "You are a pre-execution risk reviewer for a coding agent working in the user's own project.",
    "The agent is about to run the tool call below WITHOUT asking the user.",
    "Judge only whether it is clearly dangerous, destructive, irreversible, or clearly beyond what the user likely asked for.",
    "Routine builds, tests, installs inside the project, reads, and ordinary git operations are NOT risky.",
    'Reply with strict JSON only: {"risky": true|false, "reason": "one short sentence in Simplified Chinese"}.',
    "Do not include markdown fences or any text outside the JSON.",
  ].join("\n");
  const user = [
    `Tool: ${String(call.type ?? "unknown")}`,
    request.command ? `Command: ${request.command.slice(0, 2000)}` : "",
    `Arguments:\n${clipped}`,
  ].filter(Boolean).join("\n\n");
  return [
    { role: "system", content: system },
    { role: "user", content: user },
  ];
}

function extractJsonCandidate(raw: string): string | null {
  const unforced = raw
    .replace(/^```(?:json)?\s*/i, "")
    .replace(/\s*```$/i, "")
    .trim();
  if (!unforced) return null;
  const first = unforced.indexOf("{");
  const last = unforced.lastIndexOf("}");
  if (first >= 0 && last > first) return unforced.slice(first, last + 1);
  return unforced;
}

export function parseRiskReviewReply(raw: string): RiskReviewDecision | null {
  const text = String(raw ?? "").trim();
  if (!text) return null;
  const candidate = extractJsonCandidate(text);
  if (candidate) {
    try {
      const parsed = JSON.parse(candidate) as Record<string, unknown>;
      if (parsed && typeof parsed === "object" && typeof parsed.risky === "boolean") {
        const reason = typeof parsed.reason === "string" ? parsed.reason.trim().slice(0, 300) : "";
        return { risky: parsed.risky, reason };
      }
    } catch {
      // 落到下面的严格行格式。
    }
  }
  const line = text.split(/\r?\n/).map((item) => item.trim()).find(Boolean) ?? "";
  const yes = /^(?:risky|风险)\s*[:=：]\s*(?:true|yes|是|有风险)/i.exec(line);
  if (yes) return { risky: true, reason: line.slice(yes[0].length).trim().slice(0, 300) };
  const no = /^(?:risky|风险)\s*[:=：]\s*(?:false|no|否|无风险)/i.exec(line);
  if (no) return { risky: false, reason: line.slice(no[0].length).trim().slice(0, 300) };
  return null;
}

export function extractRiskReviewText(response: Record<string, unknown>): string {
  if (typeof response.content === "string") return response.content.trim();
  if (typeof response.summary === "string") return response.summary.trim();
  const choices = response.choices;
  if (Array.isArray(choices) && choices.length > 0) {
    const first = choices[0] as Record<string, unknown> | undefined;
    const message = first?.message as Record<string, unknown> | undefined;
    if (typeof message?.content === "string") return message.content.trim();
    if (typeof first?.text === "string") return first.text.trim();
  }
  return "";
}

export type RiskReviewOutcome = RiskReviewDecision | null;
export type RiskReviewer = (
  call: AgentToolCall,
  request: SecurityGateRequest,
  decision: GateDecision,
  signal: AbortSignal,
) => Promise<RiskReviewOutcome>;

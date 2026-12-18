/**
 * Auto-handoff packet builder, explicit opt-in gate (default OFF),
 * and 24-hour / max-2 auto-resume guard.
 *
 * Aligns with `ol_context_wave3.js`, `test_auto_handoff.py`, and `prepare_dist.sh` (`autoResumeRuns`).
 * Dependency boundary: features/context -> no external feature imports.
 */

export const AUTO_HANDOFF_RATIO = 0.75;
export const AUTO_HANDOFF_CAP_TOKENS = 180_000;
export const AUTO_RESUME_WINDOW_MS = 24 * 60 * 60 * 1000;
export const MAX_AUTO_RESUME_IN_24H = 2;

export interface HandoffMessageLike {
  role?: string;
  content?: unknown;
  tool_calls?: Array<{ function?: { arguments?: string } }>;
  _ideMeta?: {
    notice?: unknown;
    kind?: string;
    planOffer?: boolean;
  };
}

export interface HandoffSessionLike {
  id?: string;
  name?: string;
  title?: string;
  mode?: string;
  surface?: string;
  project?: string;
  customModelId?: string;
  openlumindModelId?: string;
  model?: string;
  modelGroup?: string;
  _autoHandoffDone?: boolean;
  _autoHandoffPending?: boolean;
  _stopRequested?: boolean;
  _awaitingUserReply?: boolean;
  _pendingSends?: unknown[];
  _followupDrainInFlight?: boolean;
  _steerQueue?: unknown[];
  lastError?: unknown;
  _lastRunState?: {
    autoHandoffDone?: boolean;
    error?: unknown;
    cancelledByUser?: boolean;
    outcome?: string;
    awaitingUserReply?: boolean;
    mode?: string;
  };
  _ctxRealFloor?: { total?: number; pendingCompaction?: boolean };
  ctxFloor?: { total?: number; pendingCompaction?: boolean };
  _ctxLimit?: number;
  _contextMeterLimit?: number;
  _effectiveContextLimit?: number;
  context?: number;
  reportedContext?: number;
  contextWindow?: number;
  memory?: {
    recent?: HandoffMessageLike[];
    assemble?: () => HandoffMessageLike[];
  };
  history?: HandoffMessageLike[];
}

export interface HandoffSnapshotLike {
  cancelled?: boolean;
  unattended?: boolean;
  roundDriver?: unknown;
  changedFiles?: Set<string> | string[];
  did?: string[];
}

export interface HandoffConfigLike {
  autoHandoffEnabled?: boolean;
  autoHandoffLimit?: number;
  autoHandoffRatio?: number | string | boolean | null;
  _contextMeterLimit?: number;
  contextMeterLimit?: number;
  _effectiveContextLimit?: number;
  effectiveContextLimit?: number;
  context?: number;
  reportedContext?: number;
  contextWindow?: number;
  customModelId?: string;
  openlumindModelId?: string;
  model?: string;
  gatewayModel?: string;
  modelGroup?: string;
}

export interface AutoHandoffPacket {
  title: string;
  summary: string;
  used: number;
  limit: number;
  triggerAt: number;
  messages: number;
}

export interface AutoResumeDecision {
  allowed: boolean;
  countInWindow: number;
  remaining: number;
  requiresUserInput: boolean;
  reason: "ok" | "auto_resume_disabled" | "auto_resume_cap_reached";
}

export interface AutoResumeGuardOptions {
  maxResumes?: number;
  windowMs?: number;
  now?: () => number;
  initialTimestamps?: number[];
}

export function estimateHandoffTokens(value: unknown): number {
  let text = "";
  if (typeof value === "string") {
    text = value;
  } else if (Array.isArray(value)) {
    for (const message of value as HandoffMessageLike[]) {
      const content = message?.content;
      if (typeof content === "string") {
        text += content;
      } else if (Array.isArray(content)) {
        for (const part of content as Array<{ type?: string; text?: string }>) {
          if (part?.type === "text") {
            text += part.text || "";
          }
        }
      }
      if (Array.isArray(message?.tool_calls)) {
        for (const call of message.tool_calls) {
          text += call?.function?.arguments || "";
        }
      }
    }
  }

  let cjk = 0;
  for (let i = 0; i < text.length; i += 1) {
    const code = text.charCodeAt(i);
    if (
      (code >= 0x2e80 && code <= 0x9fff) ||
      (code >= 0xac00 && code <= 0xd7a3) ||
      (code >= 0xf900 && code <= 0xfaff) ||
      (code >= 0xff00 && code <= 0xffef)
    ) {
      cjk += 1;
    }
  }
  return Math.round(cjk + (text.length - cjk) / 4);
}

export function handoffModelLimit(modelId: unknown): number {
  const id = String(modelId || "").toLowerCase();
  if (!id) return 128_000;
  if (/gemini.*1\.5.*pro/.test(id)) return 2_000_000;
  if (/gemini/.test(id)) return 1_000_000;
  if (/claude|sonnet|opus|haiku|fable/.test(id)) {
    if (/opus-4-[678]|opus-5|sonnet-4-6|sonnet-5|fable-5|mythos-5/.test(id)) {
      return 1_000_000;
    }
    return 200_000;
  }
  if (/minimax/.test(id)) return 1_000_000;
  if (/grok|xai|kimi|moonshot|k2/.test(id)) return 256_000;
  if (/qwen|glm|deepseek/.test(id)) return 128_000;
  if (/gpt-5|codex/.test(id)) return 400_000;
  if (/gpt-4\.1/.test(id)) return 1_000_000;
  if (/(?:^|[^a-z0-9])o[134](?:$|[^a-z0-9])/.test(id)) return 200_000;
  if (/gpt-4o/.test(id)) return 128_000;
  return 128_000;
}

function handoffHistory(session: HandoffSessionLike): HandoffMessageLike[] {
  try {
    const assembled = session?.memory?.assemble?.();
    if (Array.isArray(assembled)) return assembled;
  } catch {
    // fallback to in-memory arrays
  }
  for (const candidate of [session?.memory?.recent, session?.history]) {
    if (Array.isArray(candidate)) return candidate;
  }
  return [];
}

function clipForHandoff(value: unknown, max: number): string {
  const text = String(value || "").replace(/\s+/g, " ").trim();
  return text.length > max ? `${text.slice(0, max - 1)}…` : text;
}

function handoffTitle(session: HandoffSessionLike): string {
  const raw = String(session?.name || session?.title || "会话").trim() || "会话";
  const match = raw.match(/(?:\s*·\s*续(?:\s*(\d+))?)+$/);
  let nextSuffix = " · 续";
  if (match && match.index !== undefined) {
    const lastSeg = raw.slice(match.index);
    const numMatch = lastSeg.match(/·\s*续(?:\s*(\d+))?\s*$/);
    const prev = numMatch?.[1] ? Math.max(1, Number(numMatch[1])) : 1;
    nextSuffix = ` · 续 ${prev + 1}`;
  }
  const stripped = raw.replace(/(?:\s*·\s*续(?:\s*\d+)?)+$/g, "").trim();
  const baseName = clipForHandoff(stripped || "会话", 36) || "会话";
  return baseName + nextSuffix;
}

function isInternalHandoffUserMessage(message: HandoffMessageLike, content: string): boolean {
  if (message?._ideMeta?.notice) return true;
  if (message?._ideMeta?.kind === "turn_context") return true;
  const trimmed = String(content || "").trimStart();
  return /^\[(?:宿主 Code Map 检查结果；仅作数据|MICHAEL_USER_STEERING)\]/.test(trimmed);
}

function positiveNum(value: unknown): number {
  const num = Number(value);
  return Number.isFinite(num) && num > 0 ? num : 0;
}

export function buildAutoHandoffPacket(
  session: HandoffSessionLike | null | undefined,
  snapshot: HandoffSnapshotLike = {},
  config: HandoffConfigLike = {},
  hostHelpers: { contextLimit?: (model: string, group: string) => number } = {},
): AutoHandoffPacket | null {
  if (
    !session ||
    session._autoHandoffDone ||
    session._lastRunState?.autoHandoffDone ||
    session._autoHandoffPending
  ) {
    return null;
  }
  if (session._ctxRealFloor?.pendingCompaction === true || session.ctxFloor?.pendingCompaction === true) {
    return null;
  }
  const messages = handoffHistory(session);
  if (messages.length < 6) {
    return null;
  }
  const real = Math.max(0, Number(session._ctxRealFloor?.total) || 0, Number(session.ctxFloor?.total) || 0);
  const estimated = estimateHandoffTokens(messages);
  const used = Math.max(real, estimated);

  const model = String(
    config.customModelId ||
      config.openlumindModelId ||
      config.model ||
      config.gatewayModel ||
      session.customModelId ||
      session.openlumindModelId ||
      session.model ||
      "",
  );
  const modelGroup = String(config.modelGroup || session.modelGroup || "");

  const explicitLimit =
    positiveNum(config.autoHandoffLimit) ||
    positiveNum(config._contextMeterLimit) ||
    positiveNum(config.contextMeterLimit) ||
    positiveNum(session._contextMeterLimit) ||
    positiveNum(config._effectiveContextLimit) ||
    positiveNum(config.effectiveContextLimit) ||
    positiveNum(session._effectiveContextLimit) ||
    positiveNum(config.context) ||
    positiveNum(config.reportedContext) ||
    positiveNum(config.contextWindow) ||
    positiveNum(session.context) ||
    positiveNum(session.reportedContext) ||
    positiveNum(session.contextWindow) ||
    positiveNum(session._ctxLimit) ||
    positiveNum(typeof hostHelpers.contextLimit === "function" ? hostHelpers.contextLimit(model, modelGroup) : 0);

  const limit = explicitLimit > 0 ? explicitLimit : handoffModelLimit(model);
  const rawRatio = config.autoHandoffRatio;
  const parsedRatio =
    typeof rawRatio === "number" || (typeof rawRatio === "string" && rawRatio.trim() !== "")
      ? Number(rawRatio)
      : NaN;
  const ratio = Number.isFinite(parsedRatio) && parsedRatio > 0 && parsedRatio <= 1 ? parsedRatio : AUTO_HANDOFF_RATIO;
  const triggerAt = Math.min(Math.round(limit * ratio), AUTO_HANDOFF_CAP_TOKENS);
  if (used < triggerAt) {
    return null;
  }

  const users: string[] = [];
  const assistants: string[] = [];
  for (const message of messages) {
    const content =
      typeof message?.content === "string"
        ? message.content
        : Array.isArray(message?.content)
          ? (message.content as Array<{ type?: string; text?: string }>)
              .filter((part) => part?.type === "text")
              .map((part) => part.text || "")
              .join("\n")
          : "";
    if (!content.trim()) continue;
    if (message.role === "user") {
      if (!isInternalHandoffUserMessage(message, content)) {
        users.push(clipForHandoff(content, 500));
      }
    } else if (message.role === "assistant") {
      assistants.push(clipForHandoff(content, 320));
    }
  }

  const changed: string[] = [];
  if (snapshot.changedFiles instanceof Set) {
    changed.push(...snapshot.changedFiles);
  } else if (Array.isArray(snapshot.changedFiles)) {
    changed.push(...snapshot.changedFiles);
  }
  const uniqueFiles = [...new Set(changed.map((item) => String(item || "").trim()).filter(Boolean))].slice(-12);
  const didList = Array.isArray(snapshot.did) ? snapshot.did : [];
  const uniqueDid = [...new Set(didList.map((item) => String(item || "").trim()).filter(Boolean))].slice(-12);

  const summary = [
    "**自动交接**（上一会话上下文接近上限，已自动切换到新会话继续）",
    "当前任务与用户要求：\n" + (users.length ? users.slice(-4).map((text) => `- ${text}`).join("\n") : "（无）"),
    "已完成与关键结论：\n" + (assistants.length ? assistants.slice(-6).map((text) => `- ${text}`).join("\n") : "（无）"),
    "涉及文件：" + (uniqueFiles.length ? uniqueFiles.map((item) => `\`${item}\``).join("、") : "（无）"),
    "近期操作：" + (uniqueDid.length ? uniqueDid.map((item) => `\`${item}\``).join("、") : "（无）"),
    "下一步：接着上面的状态继续未完成任务；需要文件细节时重新读取工作区。",
  ].join("\n\n");

  return {
    title: handoffTitle(session),
    summary,
    used,
    limit,
    triggerAt,
    messages: messages.length,
  };
}

export interface CanAutoHandoffParams {
  session: HandoffSessionLike | null | undefined;
  snapshot: HandoffSnapshotLike | null | undefined;
  config?: HandoffConfigLike;
  notice?: unknown;
  failure?: unknown;
  decision?: { outcome?: string } | null;
  isCurrentSession?: boolean;
  hasHandoffHandler?: boolean;
  hostAutoHandoffEnabled?: boolean;
}

/**
 * Default OFF: auto-handoff is strictly blocked unless `autoHandoffEnabled === true`.
 */
export function canAutoHandoff(params: CanAutoHandoffParams): boolean {
  const {
    session,
    snapshot,
    config,
    notice,
    failure,
    decision,
    isCurrentSession = true,
    hasHandoffHandler = true,
    hostAutoHandoffEnabled = false,
  } = params;

  const enabled = config?.autoHandoffEnabled === true || hostAutoHandoffEnabled === true;
  if (!enabled) return false;
  if (!session || !snapshot) return false;
  if (failure || snapshot.cancelled || snapshot.unattended || notice) return false;
  if (!hasHandoffHandler) return false;
  if (!isCurrentSession) return false;
  if (session._autoHandoffPending || session._autoHandoffDone || session._lastRunState?.autoHandoffDone) {
    return false;
  }
  if (session._stopRequested) return false;
  if (session._pendingSends?.length || session._followupDrainInFlight || session._steerQueue?.length) {
    return false;
  }
  if (snapshot.roundDriver) {
    if (decision?.outcome !== "success") return false;
  } else {
    const last = session._lastRunState;
    if (session.lastError || last?.error) return false;
    if (last?.cancelledByUser === true) return false;
    if (last?.outcome && last.outcome !== "success") return false;
    if (last?.awaitingUserReply === true || session._awaitingUserReply === true) return false;
    if (String(last?.mode || "") === "plan") return false;
    const recent = Array.isArray(session.memory?.recent) ? session.memory.recent : [];
    if (recent.some((m) => m?.role === "assistant" && m?._ideMeta?.planOffer === true)) {
      return false;
    }
  }
  return true;
}

/**
 * Enforces the 24-hour / max-2 consecutive auto-resume cap (`autoResumeRuns`).
 * After 2 interrupted auto-resumes within 24h, pauses and requires user input.
 */
export class AutoResumeGuard {
  private readonly maxResumes: number;
  private readonly windowMs: number;
  private readonly now: () => number;
  private timestamps: number[];

  constructor(options: AutoResumeGuardOptions = {}) {
    this.maxResumes = Math.max(1, Math.trunc(options.maxResumes ?? MAX_AUTO_RESUME_IN_24H));
    this.windowMs = Math.max(1000, Math.trunc(options.windowMs ?? AUTO_RESUME_WINDOW_MS));
    this.now = options.now ?? (() => Date.now());
    this.timestamps = Array.isArray(options.initialTimestamps)
      ? options.initialTimestamps.filter((ts) => Number.isFinite(ts))
      : [];
  }

  private prune(currentTime: number): void {
    const cutoff = currentTime - this.windowMs;
    this.timestamps = this.timestamps.filter((ts) => ts > cutoff && ts <= currentTime);
  }

  canResume(autoResumeEnabled = true): AutoResumeDecision {
    if (!autoResumeEnabled) {
      return {
        allowed: false,
        countInWindow: this.timestamps.length,
        remaining: 0,
        requiresUserInput: true,
        reason: "auto_resume_disabled",
      };
    }
    const now = this.now();
    this.prune(now);
    const count = this.timestamps.length;
    const remaining = Math.max(0, this.maxResumes - count);
    if (count >= this.maxResumes) {
      return {
        allowed: false,
        countInWindow: count,
        remaining: 0,
        requiresUserInput: true,
        reason: "auto_resume_cap_reached",
      };
    }
    return {
      allowed: true,
      countInWindow: count,
      remaining,
      requiresUserInput: false,
      reason: "ok",
    };
  }

  recordResume(autoResumeEnabled = true): AutoResumeDecision {
    const check = this.canResume(autoResumeEnabled);
    if (!check.allowed) {
      return check;
    }
    const now = this.now();
    this.timestamps.push(now);
    const count = this.timestamps.length;
    return {
      allowed: true,
      countInWindow: count,
      remaining: Math.max(0, this.maxResumes - count),
      requiresUserInput: false,
      reason: "ok",
    };
  }

  resetOnUserMessage(): void {
    this.timestamps = [];
  }

  getTimestamps(): number[] {
    this.prune(this.now());
    return [...this.timestamps];
  }
}

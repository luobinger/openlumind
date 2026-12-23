/**
 * Pure helpers & default real IPC persistence wiring for `app/chatOrchestrator.ts`.
 * Dependency boundary: pure TS, no `@/shared` top-level JSX barrel imports.
 */

import { ipc, type JsonObject, type JsonValue } from "../core/ipc";
import type { ToolReceipt } from "../features/agent";
import { readFileSummary } from "../features/agent/readFilePage";
import type { ToolLoopMessage } from "../features/agent/toolLoopTypes";
import type {
  ChatMessageAttachment,
  ChatMessageRecord,
  ChatStore,
  PendingStreamDraft,
} from "../features/chat/engine";

const GATE_RETRY_LABELS: Record<string, string> = {
  CHECK_MISSING: "缺少验证",
  CHECK_STALE: "改动后待复测",
  TEST_FAILED: "测试失败待修复",
  BUILD_FAILED: "构建失败待修复",
  EMPTY_SUITE: "未发现可执行测试",
};

const GATE_RETRY_PROMPT_RE =
  /^\[(CHECK_MISSING|CHECK_STALE|TEST_FAILED|BUILD_FAILED|EMPTY_SUITE)\]\s+Verification required\b/;

/**
 * 追溯自上一条含文本的 assistant 消息之后是否存在完成门禁自动续跑提示。
 * 这样即便中间夹了一轮无文本的工具调用（如 bash 复测），后续总结轮仍能识别。
 */
export function findPendingGateRetryCode(history: readonly ToolLoopMessage[]): string | null {
  for (let i = history.length - 1; i >= 0; i -= 1) {
    const entry = history[i];
    if (entry?.role === "assistant" && entry.content.trim().length > 0) {
      break;
    }
    if (entry?.role === "user") {
      const match = GATE_RETRY_PROMPT_RE.exec(entry.content);
      if (match?.[1]) return match[1];
    }
  }
  return null;
}

/**
 * 在同一 assistantMessageId 跨轮输出文本时计算分隔符，避免“未复测”与复测通过说明无缝连写。
 */
export function formatTurnContinuationSeparator(
  existingContent: string,
  history: readonly ToolLoopMessage[],
): string {
  if (!existingContent.trim()) return "";
  const breakPrefix = existingContent.endsWith("\n\n")
    ? ""
    : existingContent.endsWith("\n")
      ? "\n"
      : "\n\n";
  const retryCode = findPendingGateRetryCode(history);
  if (!retryCode) return breakPrefix;
  const label = GATE_RETRY_LABELS[retryCode] ?? retryCode;
  return `${breakPrefix}---\n\n> 已触发自动补测（${label}），以下为复测后结果：\n\n`;
}

const MAX_AUTO_TITLE_LENGTH = 28;

const LEADING_FILLER_RE = /^(?:请问|请帮我|帮我|麻烦|能不能|可以|请|我想|想要|帮忙)[:：，,\s]*/;

export interface SessionsPersistPort {
  readonly appendTranscriptEvent: (
    sessionId: string,
    message: Record<string, unknown>,
    sequence: number,
  ) => Promise<void>;
  /** preservePlan 要求截断与追加一条 plan_read_only 系统事件在同一事务提交。 */
  readonly truncateTranscript?: (sessionId: string, length: number, expectedLength?: number, preservePlan?: boolean) => Promise<void>;
  readonly appendDraft?: (
    sessionId: string,
    gen: number,
    text: string,
    reasoning: string,
  ) => Promise<void>;
  readonly readAllDrafts?: () => Promise<PendingStreamDraft[]>;
  readonly clearDraft?: (sessionId: string) => Promise<void>;
}

/**
 * 将 `stream_draft_read_all` 返回的松散 JSON 数组归一化为强类型 `PendingStreamDraft[]`。
 * 对齐 `src-tauri/src/stream_draft.rs` 输出结构：`[{ sessionId, gen, text, reasoning, html, htmlAt }]`。
 */
export function normalizePendingStreamDrafts(raw: unknown): PendingStreamDraft[] {
  if (!Array.isArray(raw)) {
    return [];
  }
  const results: PendingStreamDraft[] = [];
  for (const item of raw) {
    if (!item || typeof item !== "object" || Array.isArray(item)) {
      continue;
    }
    const rec = item as Record<string, unknown>;
    const sessionId = typeof rec.sessionId === "string" ? rec.sessionId.trim() : "";
    if (!sessionId) continue;

    const gen = typeof rec.gen === "number" && Number.isFinite(rec.gen) ? rec.gen : 0;
    const text = typeof rec.text === "string" ? rec.text : "";
    const reasoning = typeof rec.reasoning === "string" ? rec.reasoning : "";
    const html = typeof rec.html === "string" && rec.html.length > 0 ? rec.html : undefined;
    const htmlAt =
      typeof rec.htmlAt === "number" && Number.isFinite(rec.htmlAt) ? rec.htmlAt : undefined;

    if (!text.trim() && !reasoning.trim() && !html) {
      continue;
    }
    results.push({
      sessionId,
      gen,
      text,
      reasoning,
      ...(html !== undefined ? { html } : {}),
      ...(htmlAt !== undefined ? { htmlAt } : {}),
    });
  }
  return results;
}

/**
 * 基于首条用户消息（及可选附件）清洗并截断生成会话标题。
 */
export function extractAutoTitle(
  text: string,
  attachments?: readonly ChatMessageAttachment[],
  maxLength = MAX_AUTO_TITLE_LENGTH,
): string {
  const cleaned = text
    .replace(/```[\s\S]*?```/g, " ")
    .replace(/`([^`]*)`/g, "$1")
    .replace(/!\[[^\]]*\]\([^)]*\)/g, " ")
    .replace(/\[([^\]]+)\]\([^)]*\)/g, "$1")
    .replace(/https?:\/\/\S+/g, " ")
    .replace(/^[#>\-*+\d.)\s]+/gm, "")
    .replace(/\s+/g, " ")
    .trim()
    .replace(LEADING_FILLER_RE, "")
    .replace(/[。！!？?，,；;：:]+$/, "")
    .trim();

  if (cleaned) {
    if (cleaned.length <= maxLength) {
      return cleaned;
    }
    return `${cleaned.slice(0, maxLength - 1).trimEnd()}…`;
  }

  const firstAtt = attachments?.[0];
  if (firstAtt?.name) {
    const label = firstAtt.kind === "image" ? `图片: ${firstAtt.name}` : `附件: ${firstAtt.name}`;
    return label.length <= maxLength ? label : `${label.slice(0, maxLength - 1)}…`;
  }

  return "新会话";
}

// Rust 的 append 会整条 upsert 会话元数据，只传 id 会抹掉项目、标题和记忆字段。
// 截断和追加前都要比对事件数，避免用过期的界面覆盖另一个窗口刚写入的尾部。
async function loadSessionForWrite(sessionId: string, expectedLength: number): Promise<JsonObject> {
  const loaded = await ipc.conversationStore.sessionLoad({ sessionId });
  const session = (loaded ?? { id: sessionId, created: Date.now() }) as JsonObject;
  const checkpoint = (session.memory as JsonObject | undefined)?.transcriptCheckpoint ?? 0;
  if (session.id !== sessionId || checkpoint !== expectedLength) {
    throw new Error("会话历史已变更，请重新加载后再发送。");
  }
  return session;
}

/**
 * 创建真实对接 `core/ipc` (`conversation_transcript_*` / `stream_draft_*`) 的持久化端口。
 */
export function createDefaultSessionsPersist(onFirstAppend?: () => void): SessionsPersistPort {
  return {
    async appendTranscriptEvent(sessionId, message, sequence) {
      const session = await loadSessionForWrite(sessionId, sequence);
      await ipc.conversationStore.transcriptAppend({
        session: { ...session, updatedAt: Date.now() },
        message: message as JsonValue,
        sequence,
        appendOnly: true,
      });
      // 首条消息已进入 SQLite。模型未配置或中途取消时不会生成标题，列表也要能找回输入。
      if (sequence === 0) onFirstAppend?.();
    },
    async truncateTranscript(sessionId, length, expectedLength, preservePlan) {
      if (expectedLength !== undefined) await loadSessionForWrite(sessionId, expectedLength);
      const result = await ipc.conversationStore.transcriptTruncate({
        sessionId,
        length: Math.max(0, Math.trunc(length)),
        expectedLength,
        preservePlan,
      });
      if (preservePlan && (result.sessionId !== sessionId || result.length !== length + 1)) {
        throw new Error("未能在重试时保留 Plan 只读状态。");
      }
    },
    async appendDraft(sessionId, gen, text, reasoning) {
      await ipc.streamDraft.append({
        sessionId,
        gen,
        text,
        reasoning,
      });
    },
    async readAllDrafts() {
      const raw = await ipc.streamDraft.readAll();
      return normalizePendingStreamDrafts(raw);
    },
    async clearDraft(sessionId) {
      await ipc.streamDraft.clear({ sessionId });
    },
  };
}

export function serializeReceiptForCard(receipt: ToolReceipt, gateReason?: string): string {
  return JSON.stringify({
    __olReceipt: true,
    status: receipt.status,
    gateReason: gateReason ?? (receipt.status === "denied" ? receipt.firstError : undefined),
    exitCode: receipt.exitCode ?? null,
    firstError: receipt.firstError,
    argsSummary: receipt.argsSummary,
    readSummary: receipt.readPage && readFileSummary(receipt.readPage),
    content: receipt.content,
  });
}

export function parseToolArgs(raw: string): Record<string, unknown> {
  const trimmed = raw.trim();
  if (!trimmed) return {};
  try {
    const parsed = JSON.parse(trimmed) as unknown;
    return parsed && typeof parsed === "object" && !Array.isArray(parsed)
      ? (parsed as Record<string, unknown>)
      : {};
  } catch {
    return {};
  }
}

export function extractCompactSummaryText(resp: Record<string, unknown>): string {
  if (typeof resp.summary === "string" && resp.summary.trim()) {
    return resp.summary.trim();
  }
  if (typeof resp.content === "string" && resp.content.trim()) {
    return resp.content.trim();
  }
  const choices = resp.choices;
  if (Array.isArray(choices) && choices.length > 0) {
    const first = choices[0] as Record<string, unknown> | undefined;
    const msg = first?.message as Record<string, unknown> | undefined;
    if (typeof msg?.content === "string" && msg.content.trim()) {
      return msg.content.trim();
    }
    if (typeof first?.text === "string" && first.text.trim()) {
      return first.text.trim();
    }
  }
  return "已完成轻量对话压缩。";
}

export function estimateStoreTokens(messages: readonly ChatMessageRecord[]): number {
  let chars = 0;
  for (const msg of messages) {
    chars += msg.content.length + msg.thinking.length;
    for (const tc of msg.toolCalls) {
      chars += tc.argumentsText.length + (tc.output?.length ?? 0);
    }
  }
  return Math.max(0, Math.ceil(chars / 2.5));
}

export const DEMO_CHUNKS: readonly string[] = [
  "### 流式排版与 8 类信息卡片实时验收\n\n",
  "正在通过同一个 `ChatStore` + `MarkdownView` 管线逐帧推送未闭合→闭合卡片：\n\n",
  "```ol-summary\ntitle: Phase 2D 微内核对话流\nmeta: Live · 8787 SSE + 安全门禁\ndesc: 8787 SSE 流式吐字、五项安全门禁与 8 类防闪烁卡片已全部接入。\ntags: 微内核, 流式排版, 防闪烁\nicon: sparkle\n```\n\n",
  "```ol-kpi\n架构边界违规 | 0 | AST 门禁通过 | good | shield\n信息卡片类型 | 8 类 | 插件化注册 | accent | layers\n```\n\n",
  "```ol-steps\nwarn | 安全门禁拦截高危命令 | 已拦截 | rm -rf / 被拦截 (attempted: false)\ndone | 只读硬件探针执行 | 已执行 | machine(overview) 路由至 machine_probe_command\n```\n\n",
  "> [!TIP] 提示\n> 即使在流式未闭合阶段，半截围栏也会先按静态代码块缓冲，闭合瞬间原地升级为富交互卡片，零 DOM 闪烁。\n",
];

export function syncReceiptsToStore(
  store: ChatStore,
  assistantMessageId: string,
  receipts: readonly ToolReceipt[],
  denialReason = (receipt: ToolReceipt) => receipt.failure?.code ?? receipt.firstError ?? "安全门禁拦截",
): void {
  const existing = store
    .getSnapshot()
    .messages.find((m) => m.id === assistantMessageId)?.toolCalls;

  for (const receipt of receipts) {
    const gateReason = receipt.status === "denied"
      ? denialReason(receipt)
      : undefined;
    const already = existing?.find((tc) => tc.id === receipt.operationId);
    if (!already) {
      store.setToolRunning(assistantMessageId, {
        id: receipt.operationId,
        name: receipt.toolName,
        argumentsText: receipt.argsSummary,
      });
    }
    store.setToolResult(
      assistantMessageId,
      receipt.operationId,
      serializeReceiptForCard(receipt, gateReason),
      receipt.ok,
    );
  }
}

/**
 * 会话持久化领域类型定义与 IPC 注入端口（纯 TS，脱离 React）。
 *
 * 依赖边界：仅依赖 `core/ipc` 类型。
 */

import type {
  ChecklistStep,
  ChecklistWrite,
  ConversationIndexRow,
  ConversationRenderedRun,
  ConversationSearchHit,
  ConversationSearchResult,
  ConversationSessionDelete,
  ConversationSessionFork,
  ConversationSnapshot,
  ConversationSnapshotSave,
  ConversationTranscriptAppend,
  ConversationTranscriptAppendBatch,
  ConversationTranscriptEventInput,
  ConversationTranscriptLoad,
  ConversationTranscriptWindow,
  JsonValue,
} from "../../core/ipc";

export type {
  ChecklistStep,
  ChecklistWrite,
  ConversationRenderedRun,
  ConversationTranscriptAppendBatch,
  ConversationTranscriptEventInput,
  ConversationTranscriptLoad,
};

/**
 * 清单步骤确认回执状态（与 Rust `conversation_checklist_confirm` 校验一致）。
 */
export type ChecklistConfirmOutcome = "confirmed" | "failed" | "unknown";

/**
 * 写入单条会话任务清单步骤的可选参数。
 */
export interface ChecklistWriteOptions {
  version?: number | null;
  userOverride?: boolean | null;
  lastOperationId?: string | null;
  operationState?: string | null;
}

/**
 * 批量保存会话任务清单步骤的输入项。
 */
export interface ChecklistSaveItem extends ChecklistWriteOptions {
  stepId: string;
  status: string;
}

/**
 * 确认会话任务清单步骤的参数。
 */
export interface ChecklistConfirmOptions {
  status?: string | null;
}

/**
 * 写入渲染缓存的参数。
 */
export interface RenderedCachePutInput {
  firstSequence: number;
  lastSequence: number;
  html: string;
  probe?: string | null;
}

/**
 * 侧栏与会话列表使用的标准化会话摘要。
 */
export interface SessionSummary {
  id: string;
  title: string;
  name: string;
  project: string;
  mode: string;
  created: number;
  closedAt: number;
  updatedAt: number;
  isClosed: boolean;
  totalTurns: number;
  preview: string;
  ageText?: string;
}

/**
 * SQLite 全文检索命中项。
 */
export type SessionSearchHit = ConversationSearchHit;

/**
 * 会话全文检索命中跳转锚点（供侧栏点击命中后切换会话并滚至对应历史消息附近）。
 */
export interface SessionJumpTarget {
  sessionId: string;
  messageSeq?: number;
  snippet?: string;
}

/**
 * 分页加载的对话转录窗口。
 */
export type TranscriptWindow = ConversationTranscriptWindow;

/**
 * 流式断流草稿恢复记录（对应 `stream_draft_read_all` 返回结构）。
 */
export interface StreamDraftRecord {
  sessionId: string;
  gen: number;
  text: string;
  reasoning: string;
  html?: string;
  htmlAt?: number;
}

/**
 * 创建新会话的可选参数。
 */
export interface CreateSessionOptions {
  id?: string;
  title?: string;
  project?: string;
  mode?: string;
}

/**
 * 分叉会话的可选参数。
 */
export interface ForkSessionOptions {
  id?: string;
  title?: string;
}

/**
 * SessionsStore 的不可变状态快照（兼容 `useSyncExternalStore`）。
 */
export interface SessionsStoreState {
  sessions: readonly SessionSummary[];
  deletedSessionIds: readonly string[];
  activeSessionId: string | null;
  loading: boolean;
  searching: boolean;
  error: string | null;
  searchQuery: string;
  searchHits: readonly SessionSearchHit[];
  jumpTarget: SessionJumpTarget | null;
  pendingDrafts: readonly StreamDraftRecord[];
  transcriptWindow: TranscriptWindow | null;
  checklistsBySession: Readonly<Record<string, readonly ChecklistStep[]>>;
  renderedCacheBySession: Readonly<Record<string, readonly ConversationRenderedRun[]>>;
  fullTranscriptBySession: Readonly<Record<string, ConversationTranscriptLoad>>;
}

/**
 * 会话持久化 IPC 端口（全量依赖注入，便于 Node 单测与桌面运行解耦）。
 */
export interface SessionsIpcPort {
  sessionsIndex(): Promise<ConversationIndexRow[]>;
  deletedSessions?(): Promise<string[]>;
  sessionLoad(args: { sessionId: string }): Promise<JsonValue | null>;
  snapshotLoad(): Promise<ConversationSnapshot | null>;
  snapshotSave(args: {
    snapshot: JsonValue;
    immediate?: boolean | null;
  }): Promise<ConversationSnapshotSave>;
  sessionDelete(args: { sessionId: string }): Promise<ConversationSessionDelete>;
  sessionFork(args: {
    sourceId: string;
    session: JsonValue;
  }): Promise<ConversationSessionFork>;
  transcriptWindow(args: {
    sessionId: string;
    start: number;
    limit: number;
  }): Promise<ConversationTranscriptWindow>;
  transcriptLoad?(args: { sessionId: string }): Promise<ConversationTranscriptLoad>;
  transcriptAppend(args: {
    session: JsonValue;
    message: JsonValue;
    sequence: number;
  }): Promise<ConversationTranscriptAppend>;
  transcriptAppendBatch?(args: {
    session: JsonValue;
    events: ConversationTranscriptEventInput[];
  }): Promise<ConversationTranscriptAppendBatch>;
  renderedLoad?(args: {
    sessionId: string;
    fromSequence: number;
    toSequence: number;
  }): Promise<ConversationRenderedRun[]>;
  renderedPut?(args: {
    sessionId: string;
    firstSequence: number;
    lastSequence: number;
    html: string;
    probe?: string | null;
  }): Promise<void>;
  checklistRead?(args: { sessionId: string }): Promise<ChecklistStep[]>;
  checklistWrite?(args: {
    sessionId: string;
    stepId: string;
    status: string;
    version?: number | null;
    userOverride?: boolean | null;
    lastOperationId?: string | null;
    operationState?: string | null;
  }): Promise<ChecklistWrite>;
  checklistConfirm?(args: {
    sessionId: string;
    stepId: string;
    operationId: string;
    outcome: string;
    status?: string | null;
  }): Promise<ChecklistWrite>;
  search(args: {
    query: string;
    limit?: number | null;
  }): Promise<ConversationSearchResult>;
  streamDraftAppend(args: {
    sessionId: string;
    gen: number;
    text: string;
    reasoning: string;
  }): Promise<void>;
  streamDraftReadAll(): Promise<JsonValue[]>;
  streamDraftSnapshot(args: {
    sessionId: string;
    gen: number;
    at: number;
    html: string;
  }): Promise<void>;
  streamDraftClear(args: { sessionId: string }): Promise<void>;
}

export interface SessionsStoreOptions {
  port?: SessionsIpcPort;
  searchDebounceMs?: number;
  searchLimit?: number;
  now?: () => number;
}

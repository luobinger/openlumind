/**
 * 会话持久化领域类型定义与 IPC 注入端口（纯 TS，脱离 React）。
 *
 * 依赖边界：仅依赖 `core/ipc` 类型。
 */

import type {
  ConversationIndexRow,
  ConversationSearchHit,
  ConversationSearchResult,
  ConversationSessionDelete,
  ConversationSessionFork,
  ConversationSnapshot,
  ConversationSnapshotSave,
  ConversationTranscriptAppend,
  ConversationTranscriptWindow,
  JsonValue,
} from "../../core/ipc";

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
  activeSessionId: string | null;
  loading: boolean;
  searching: boolean;
  error: string | null;
  searchQuery: string;
  searchHits: readonly SessionSearchHit[];
  jumpTarget: SessionJumpTarget | null;
  pendingDrafts: readonly StreamDraftRecord[];
  transcriptWindow: TranscriptWindow | null;
}

/**
 * 会话持久化 IPC 端口（全量依赖注入，便于 Node 单测与桌面运行解耦）。
 */
export interface SessionsIpcPort {
  sessionsIndex(): Promise<ConversationIndexRow[]>;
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
  transcriptAppend(args: {
    session: JsonValue;
    message: JsonValue;
    sequence: number;
  }): Promise<ConversationTranscriptAppend>;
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

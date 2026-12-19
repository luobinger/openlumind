/**
 * Public entry point for `features/chat/engine`.
 * Thin re-export barrel: compaction, snapshotless replay, and streaming chat store.
 */

export {
  AUTO_COMPACT_RATIO,
  AUTO_COMPACT_WINDOW_MAX,
  AUTO_COMPACT_WINDOW_MIN,
  COMPACT_TRANSCRIPT_DEFAULT_BUDGET,
  COMPACT_TRANSCRIPT_PER_MESSAGE_MAX,
  POST_COMPACT_FILE_MAX_TOKENS,
  POST_COMPACT_FILE_RATIO,
  POST_COMPACT_TOTAL_MAX_TOKENS,
  POST_COMPACT_TOTAL_RATIO,
  buildCompactionTranscript,
  computeAutoCompactWindow,
  computePostCompactFileBudget,
  resolveEffectiveContextWindow,
  runCompaction,
  type CompactTranscriptMessage,
  type CompactWindowConfigLike,
  type CompactWindowSessionLike,
  type CompactionTranscriptResult,
  type CustomModelContextEntry,
  type PostCompactFileBudget,
  type RunCompactionOptions,
  type RunCompactionResult,
} from "./compactionEngine";

export {
  recoverTranscriptWindow,
  replayTranscriptToMessages,
  type ReplayRecoverOptions,
  type ReplayWindowEntry,
  type ReplayedMessage,
  type ReplayedToolCall,
  type TranscriptEvent,
  type TranscriptToolCall,
} from "./replayEngine";

export {
  ChatStore,
  type ChatMessageAttachment,
  type ChatMessageRecord,
  type ChatStoreOptions,
  type ChatStoreState,
  type ChatToolCallState,
  type ChatTurnStatus,
  type FlushScheduler,
  type PendingStreamDraft,
} from "./chatStore";

export {
  CHAT_EXECUTION_OPTIONS,
  PLAN_EXECUTION_PROMPT_PREFIX,
  resolveActivePlanOffer,
  type ChatExecutionMode,
} from "./executionMode";

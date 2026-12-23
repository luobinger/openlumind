/**
 * 真实 SQLite 会话持久化状态容器（脱离 React，支持 `useSyncExternalStore` + `DisposableStore`）。
 *
 * 铁律：
 * - 严禁返回写死的假会话列表；加载失败必须显式写入 `error` 状态；
 * - 兼容旧版 `conversations.sqlite3` 数据结构，严禁破坏性覆盖写；
 * - 依赖边界：仅依赖 `core/ipc` 与 `shared/disposable`。
 */

import { ipc, type ConversationIndexRow, type JsonObject, type JsonValue } from "../../core/ipc";
import { DisposableStore, toDisposable } from "../../shared/disposable";
import type {
  ChecklistConfirmOutcome,
  ChecklistSaveItem,
  ChecklistStep,
  ChecklistWrite,
  ConversationRenderedRun,
  ConversationTranscriptAppendBatch,
  ConversationTranscriptEventInput,
  ConversationTranscriptLoad,
  CreateSessionOptions,
  ForkSessionOptions,
  RenderedCachePutInput,
  SessionJumpTarget,
  SessionSearchHit,
  SessionsIpcPort,
  SessionsStoreOptions,
  SessionsStoreState,
  SessionSummary,
  StreamDraftRecord,
  TranscriptWindow,
} from "./types";

const DEFAULT_SEARCH_DEBOUNCE_MS = 180;
const DEFAULT_SEARCH_LIMIT = 50;
const DEFAULT_SESSION_TITLE = "新会话";

function toErrorMessage(err: unknown): string {
  if (err instanceof Error) {
    return err.message;
  }
  return String(err);
}

function isJsonObject(value: unknown): value is JsonObject {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

export function generateSessionId(nowMs: number): string {
  if (typeof globalThis.crypto !== "undefined" && typeof globalThis.crypto.randomUUID === "function") {
    return `sess_${globalThis.crypto.randomUUID()}`;
  }
  return `sess_${nowMs}_${Math.random().toString(36).slice(2, 10)}`;
}

/**
 * 将 Rust `ConversationIndexRow` 映射为标准化 `SessionSummary`。
 */
export function mapIndexRowToSummary(row: ConversationIndexRow): SessionSummary {
  const rawName = (row.name ?? "").trim();
  const preview = (row.preview ?? "").trim();
  const title = rawName || preview || row.sessionId;
  return {
    id: row.sessionId,
    title,
    name: rawName,
    project: row.project ?? "",
    mode: row.mode ?? "chat",
    created: Number(row.created) || 0,
    closedAt: Number(row.closedAt) || 0,
    updatedAt: Number(row.updatedAt) || 0,
    isClosed: Boolean(row.isClosed),
    totalTurns: Number(row.totalTurns) || 0,
    preview,
  };
}

/**
 * 将 `stream_draft_read_all` 返回的松散 JSON 规范化为 `StreamDraftRecord`。
 */
export function parseStreamDraftRecord(raw: JsonValue): StreamDraftRecord | null {
  if (!isJsonObject(raw)) {
    return null;
  }
  const sessionId = typeof raw.sessionId === "string" ? raw.sessionId.trim() : "";
  if (!sessionId) {
    return null;
  }
  const gen = typeof raw.gen === "number" && Number.isFinite(raw.gen) ? raw.gen : 0;
  const text = typeof raw.text === "string" ? raw.text : "";
  const reasoning = typeof raw.reasoning === "string" ? raw.reasoning : "";
  const html = typeof raw.html === "string" && raw.html.length > 0 ? raw.html : undefined;
  const htmlAt =
    typeof raw.htmlAt === "number" && Number.isFinite(raw.htmlAt) ? raw.htmlAt : undefined;

  return {
    sessionId,
    gen,
    text,
    reasoning,
    ...(html !== undefined ? { html } : {}),
    ...(htmlAt !== undefined ? { htmlAt } : {}),
  };
}

/**
 * 创建真实对接 `core/ipc` 的默认会话持久化端口。
 */
export function createDefaultSessionsIpcPort(): SessionsIpcPort {
  return {
    sessionsIndex: () => ipc.conversationStore.sessionsIndex(),
    deletedSessions: () => ipc.conversationStore.deletedSessions(),
    sessionLoad: (args) => ipc.conversationStore.sessionLoad(args),
    snapshotLoad: () => ipc.conversationStore.snapshotLoad(),
    snapshotSave: (args) => ipc.conversationStore.snapshotSave(args),
    sessionDelete: (args) => ipc.conversationStore.sessionDelete(args),
    sessionFork: (args) => ipc.conversationStore.sessionFork(args),
    transcriptWindow: (args) => ipc.conversationStore.transcriptWindow(args),
    transcriptLoad: (args) => ipc.conversationStore.transcriptLoad(args),
    transcriptAppend: (args) => ipc.conversationStore.transcriptAppend(args),
    transcriptAppendBatch: (args) => ipc.conversationStore.transcriptAppendBatch(args),
    renderedLoad: (args) => ipc.conversationStore.renderedLoad(args),
    renderedPut: (args) => ipc.conversationStore.renderedPut(args),
    checklistRead: (args) => ipc.conversationStore.checklistRead(args),
    checklistWrite: (args) => ipc.conversationStore.checklistWrite(args),
    checklistConfirm: (args) => ipc.conversationStore.checklistConfirm(args),
    search: (args) => ipc.conversationStore.search(args),
    streamDraftAppend: (args) => ipc.streamDraft.append(args),
    streamDraftReadAll: () => ipc.streamDraft.readAll(),
    streamDraftSnapshot: (args) => ipc.streamDraft.snapshot(args),
    streamDraftClear: (args) => ipc.streamDraft.clear(args),
  };
}

function buildNewSessionPayload(
  id: string,
  title: string,
  project: string,
  mode: string,
  nowMs: number,
): JsonObject {
  return {
    id,
    name: title,
    project,
    mode,
    created: nowMs,
    updatedAt: nowMs,
    memory: {
      totalTurns: 0,
      recent: [],
      transcript: [],
      transcriptCheckpoint: 0,
    },
  };
}

/**
 * 非破坏性合并更新快照中的单个会话：保留既有快照全部字段与其他会话，绝不覆盖丢失历史数据。
 */
function mergeSessionIntoSnapshot(
  existingSnapshot: JsonValue | null | undefined,
  sessionPayload: JsonObject,
  initialSession = false,
): JsonObject {
  const base: JsonObject = isJsonObject(existingSnapshot) ? { ...existingSnapshot } : {};
  const targetId = String(sessionPayload.id ?? "");

  const currentSessions = Array.isArray(base.sessions) ? [...base.sessions] : [];
  const currentClosed = Array.isArray(base.closedSessions) ? [...base.closedSessions] : [];

  // Rust 会把已追加转录、尚未写入快照的 ID 回填到 closedSessions。
  // 只允许本次启动生成的 ID 在首次命名时移回开放列表，普通改名不改变所在列表。
  const matches = (item: JsonValue) => isJsonObject(item) && item.id === targetId;
  const isClosed = sessionPayload.closedAt != null ||
    (!initialSession && !currentSessions.some(matches) && currentClosed.some(matches));

  const upsertInList = (list: JsonValue[], entry: JsonObject): JsonValue[] => {
    const idx = list.findIndex(matches);
    if (idx >= 0) {
      const next = [...list];
      next[idx] = entry;
      return next;
    }
    return [entry, ...list];
  };

  if (isClosed) {
    base.closedSessions = upsertInList(currentClosed, sessionPayload);
    base.sessions = currentSessions.filter(item => !matches(item));
  } else {
    base.sessions = upsertInList(currentSessions, sessionPayload);
    if (Array.isArray(base.closedSessions)) {
      base.closedSessions = currentClosed.filter(item => !matches(item));
    }
  }

  return base;
}

export class SessionsStore {
  private readonly port: SessionsIpcPort;
  private readonly disposables = new DisposableStore();
  private readonly listeners = new Set<() => void>();
  private readonly searchDebounceMs: number;
  private readonly searchLimit: number;
  private readonly now: () => number;

  private cancelSearch?: () => void;
  private searchSeq = 0;

  private state: SessionsStoreState = {
    sessions: [],
    deletedSessionIds: [],
    activeSessionId: null,
    loading: false,
    searching: false,
    error: null,
    searchQuery: "",
    searchHits: [],
    jumpTarget: null,
    pendingDrafts: [],
    transcriptWindow: null,
    checklistsBySession: {},
    renderedCacheBySession: {},
    fullTranscriptBySession: {},
  };

  constructor(options: SessionsStoreOptions = {}) {
    this.port = options.port ?? createDefaultSessionsIpcPort();
    this.searchDebounceMs = options.searchDebounceMs ?? DEFAULT_SEARCH_DEBOUNCE_MS;
    this.searchLimit = options.searchLimit ?? DEFAULT_SEARCH_LIMIT;
    this.now = options.now ?? (() => Date.now());

    this.disposables.add(
      toDisposable(() => {
        this.cancelSearch?.();
        this.cancelSearch = undefined;
        this.listeners.clear();
      }),
    );
  }

  getSnapshot = (): SessionsStoreState => {
    return this.state;
  };

  subscribe = (listener: () => void): (() => void) => {
    if (this.disposables.isDisposed) {
      return () => {};
    }
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  };

  private setState(patch: Partial<SessionsStoreState>): void {
    this.state = {
      ...this.state,
      ...patch,
    };
    for (const listener of Array.from(this.listeners)) {
      listener();
    }
  }

  setActiveSession(sessionId: string | null): void {
    if (this.state.activeSessionId === sessionId && !this.state.jumpTarget) {
      return;
    }
    this.setState({ activeSessionId: sessionId, jumpTarget: null });
  }

  /**
   * 记录全文检索命中的跳转锚点并切换当前激活会话，供会话视图定位对应消息附近。
   */
  requestJumpToHit(
    hit: Pick<SessionSearchHit, "sessionId"> & {
      index?: number;
      messageSeq?: number;
      snippet?: string;
    },
  ): void {
    const sessionId = hit.sessionId.trim();
    if (!sessionId) {
      return;
    }
    const messageSeq =
      typeof hit.messageSeq === "number" && Number.isFinite(hit.messageSeq)
        ? hit.messageSeq
        : typeof hit.index === "number" && Number.isFinite(hit.index)
          ? hit.index
          : undefined;
    const snippet =
      typeof hit.snippet === "string" && hit.snippet.length > 0 ? hit.snippet : undefined;
    const jumpTarget: SessionJumpTarget = {
      sessionId,
      ...(messageSeq !== undefined ? { messageSeq } : {}),
      ...(snippet !== undefined ? { snippet } : {}),
    };
    this.setState({
      activeSessionId: sessionId,
      jumpTarget,
    });
  }

  /**
   * 清除已消费的跳转锚点。
   */
  clearJumpTarget(): void {
    if (this.state.jumpTarget === null) {
      return;
    }
    this.setState({ jumpTarget: null });
  }

  /**
   * 获取当前查询词对应的融合会话列表（本地实时过滤 + SQLite 全文检索命中融合）。
   */
  getVisibleSessions(): readonly SessionSummary[] {
    const q = this.state.searchQuery.trim().toLowerCase();
    if (!q) {
      return this.state.sessions;
    }
    const localMatches = this.state.sessions.filter(
      (item) =>
        item.title.toLowerCase().includes(q) ||
        item.project.toLowerCase().includes(q) ||
        item.preview.toLowerCase().includes(q),
    );
    if (this.state.searchHits.length === 0) {
      return localMatches;
    }

    const byId = new Map<string, SessionSummary>();
    for (const item of localMatches) {
      byId.set(item.id, item);
    }
    const allById = new Map(this.state.sessions.map((s) => [s.id, s]));
    const deletedSet = new Set(this.state.deletedSessionIds);
    for (const hit of this.state.searchHits) {
      if (deletedSet.has(hit.sessionId) || byId.has(hit.sessionId)) {
        continue;
      }
      const existing = allById.get(hit.sessionId);
      if (existing) {
        byId.set(hit.sessionId, {
          ...existing,
          preview: hit.snippet || existing.preview,
        });
      } else {
        byId.set(hit.sessionId, {
          id: hit.sessionId,
          title: hit.name?.trim() || hit.snippet?.trim() || hit.sessionId,
          name: hit.name ?? "",
          project: hit.project ?? "",
          mode: "chat",
          created: 0,
          closedAt: 0,
          updatedAt: hit.updatedAt ?? 0,
          isClosed: Boolean(hit.closed),
          totalTurns: 0,
          preview: hit.snippet ?? "",
        });
      }
    }

    return Array.from(byId.values()).sort((a, b) => b.updatedAt - a.updatedAt);
  }

  /**
   * 从 SQLite 加载真实会话索引并同步墓碑表（`conversation_deleted_sessions`）过滤已删 ID；
   * 失败时写入 `error`，绝不回退假数据或放行旧快照复活。
   */
  async loadSessions(): Promise<readonly SessionSummary[]> {
    this.setState({ loading: true, error: null });
    try {
      const [rowsResult, deletedResult] = await Promise.allSettled([
        this.port.sessionsIndex(),
        this.port.deletedSessions ? this.port.deletedSessions() : Promise.resolve(null),
      ]);
      if (rowsResult.status === "rejected") {
        throw rowsResult.reason;
      }

      let nextDeletedIds = this.state.deletedSessionIds;
      let tombstoneError: string | null = null;
      if (deletedResult.status === "fulfilled" && Array.isArray(deletedResult.value)) {
        const deduped = new Set<string>();
        for (const rawId of deletedResult.value) {
          if (typeof rawId === "string") {
            const trimmed = rawId.trim();
            if (trimmed) deduped.add(trimmed);
          }
        }
        nextDeletedIds = Array.from(deduped);
      } else if (deletedResult.status === "rejected") {
        tombstoneError = toErrorMessage(deletedResult.reason);
      }

      const deletedSet = new Set(nextDeletedIds);
      const sorted = rowsResult.value
        .map(mapIndexRowToSummary)
        .filter((item) => !deletedSet.has(item.id))
        .sort((a, b) => b.updatedAt - a.updatedAt);

      this.setState({
        sessions: sorted,
        deletedSessionIds: nextDeletedIds,
        loading: false,
        error: tombstoneError,
      });
      return sorted;
    } catch (err) {
      this.setState({
        loading: false,
        error: toErrorMessage(err),
      });
      return this.state.sessions;
    }
  }

  /**
   * 搜索会话：空 query 走本地实时过滤；非空时防抖调用 `conversation_search` 并融合结果。
   */
  searchSessions(query: string): Promise<readonly SessionSearchHit[]> {
    const trimmed = query.trim();
    if (this.disposables.isDisposed) return Promise.resolve([]);
    this.cancelSearch?.();
    this.cancelSearch = undefined;
    this.searchSeq += 1;
    const seq = this.searchSeq;

    if (!trimmed) {
      this.setState({
        searchQuery: query,
        searchHits: [],
        searching: false,
      });
      return Promise.resolve([]);
    }

    this.setState({
      searchQuery: query,
      searchHits: [],
      searching: true,
      error: null,
    });

    return new Promise((resolve) => {
      // 取消防抖或等待中的 IPC 都要结束旧 Promise。迟到的结果只属于原查询。
      let timer: ReturnType<typeof setTimeout> | undefined;
      this.cancelSearch = () => {
        if (timer !== undefined) clearTimeout(timer);
        resolve([]);
      };
      const runSearch = async () => {
        try {
          const result = await this.port.search({
            query: trimmed,
            limit: this.searchLimit,
          });
          if (seq !== this.searchSeq || this.disposables.isDisposed) {
            resolve([]);
            return;
          }
          this.setState({
            searchHits: result.hits ?? [],
            searching: false,
          });
          resolve(result.hits ?? []);
        } catch (err) {
          if (seq !== this.searchSeq || this.disposables.isDisposed) {
            resolve([]);
            return;
          }
          this.setState({
            searching: false,
            error: toErrorMessage(err),
          });
          resolve([]);
        } finally {
          if (seq === this.searchSeq) this.cancelSearch = undefined;
        }
      };

      if (this.searchDebounceMs <= 0) {
        void runSearch();
      } else {
        timer = setTimeout(() => {
          void runSearch();
        }, this.searchDebounceMs);
      }
    });
  }

  /**
   * 分页加载大对话转录窗口，避免全量灌入 WebView。
   */
  async loadTranscriptWindow(
    sessionId: string,
    start: number,
    limit: number,
  ): Promise<TranscriptWindow> {
    const result = await this.port.transcriptWindow({
      sessionId,
      start,
      limit,
    });
    this.setState({ transcriptWindow: result });
    return result;
  }

  /**
   * 创建新会话并真实落盘 SQLite，随后刷新会话列表并激活新会话。
   */
  async createSession(opts: CreateSessionOptions = {}): Promise<SessionSummary> {
    const nowMs = this.now();
    const id = opts.id?.trim() || generateSessionId(nowMs);
    const title = opts.title?.trim() || DEFAULT_SESSION_TITLE;
    const project = opts.project ?? "";
    const mode = opts.mode ?? "chat";

    const sessionPayload = buildNewSessionPayload(id, title, project, mode, nowMs);
    const existingSnap = await this.port.snapshotLoad();
    const nextSnapshot = mergeSessionIntoSnapshot(existingSnap?.snapshot, sessionPayload);
    await this.port.snapshotSave({
      snapshot: nextSnapshot,
      immediate: true,
    });

    const refreshed = await this.loadSessions();
    this.setActiveSession(id);
    const found = refreshed.find((s) => s.id === id);
    if (found) {
      return found;
    }
    return {
      id,
      title,
      name: title,
      project,
      mode,
      created: nowMs,
      closedAt: 0,
      updatedAt: nowMs,
      isClosed: false,
      totalTurns: 0,
      preview: "",
    };
  }

  /**
   * 重命名会话并真实持久化到 SQLite，保持旧会话其余字段完整无损。
   */
  async renameSession(id: string, title: string, options?: { initialProject: string }): Promise<void> {
    const nextTitle = title.trim();
    if (!nextTitle) {
      throw new Error("会话标题不能为空");
    }
    const nowMs = this.now();
    const [loadedSession, existingSnap] = await Promise.all([
      this.port.sessionLoad({ sessionId: id }),
      this.port.snapshotLoad(),
    ]);

    const summary = this.state.sessions.find((s) => s.id === id);
    const baseSession: JsonObject = isJsonObject(loadedSession)
      ? { ...loadedSession }
      : {
          id,
          project: summary?.project ?? "",
          mode: summary?.mode ?? "chat",
          created: summary?.created ?? nowMs,
          memory: {
            totalTurns: summary?.totalTurns ?? 0,
            recent: [],
          },
        };

    baseSession.id = id;
    baseSession.name = nextTitle;
    baseSession.updatedAt = nowMs;

    if (options && !baseSession.project) baseSession.project = options.initialProject;
    const nextSnapshot = mergeSessionIntoSnapshot(existingSnap?.snapshot, baseSession, Boolean(options));
    await this.port.snapshotSave({
      snapshot: nextSnapshot,
      immediate: true,
    });

    await this.loadSessions();
  }

  /**
   * 从 SQLite 彻底删除会话（含墓碑与在途草稿清理），并刷新列表。
   */
  async deleteSession(id: string): Promise<boolean> {
    const res = await this.port.sessionDelete({ sessionId: id });
    const nextDrafts = this.state.pendingDrafts.filter((d) => d.sessionId !== id);
    const shouldClearActive = this.state.activeSessionId === id;
    const shouldClearJump = this.state.jumpTarget?.sessionId === id;
    const nextDeletedIds = this.state.deletedSessionIds.includes(id)
      ? this.state.deletedSessionIds
      : [...this.state.deletedSessionIds, id];
    const nextChecklists = { ...this.state.checklistsBySession };
    delete nextChecklists[id];
    const nextRendered = { ...this.state.renderedCacheBySession };
    delete nextRendered[id];
    const nextFullTranscript = { ...this.state.fullTranscriptBySession };
    delete nextFullTranscript[id];
    this.setState({
      ...(shouldClearActive ? { activeSessionId: null } : {}),
      ...(shouldClearJump ? { jumpTarget: null } : {}),
      deletedSessionIds: nextDeletedIds,
      pendingDrafts: nextDrafts,
      checklistsBySession: nextChecklists,
      renderedCacheBySession: nextRendered,
      fullTranscriptBySession: nextFullTranscript,
    });
    await this.loadSessions();
    return Boolean(res.deleted);
  }

  /**
   * 分叉会话：在 SQLite 中复制转录事件与渲染缓存，刷新列表并切换至新分叉会话。
   */
  async forkSession(id: string, opts: ForkSessionOptions = {}): Promise<string> {
    const nowMs = this.now();
    const newId = opts.id?.trim() || generateSessionId(nowMs);
    const sourceSummary = this.state.sessions.find((s) => s.id === id);
    const loadedSource = await this.port.sessionLoad({ sessionId: id });
    const sourceObj = isJsonObject(loadedSource) ? loadedSource : null;

    const baseName =
      (typeof sourceObj?.name === "string" && sourceObj.name.trim()) ||
      sourceSummary?.title ||
      id;
    const forkTitle = opts.title?.trim() || `${baseName} (分支)`;

    const forkPayload: JsonObject = {
      ...(sourceObj ?? {}),
      id: newId,
      name: forkTitle,
      project:
        (typeof sourceObj?.project === "string" ? sourceObj.project : undefined) ??
        sourceSummary?.project ??
        "",
      mode:
        (typeof sourceObj?.mode === "string" ? sourceObj.mode : undefined) ??
        sourceSummary?.mode ??
        "chat",
      created: nowMs,
      updatedAt: nowMs,
    };

    const forked = await this.port.sessionFork({
      sourceId: id,
      session: forkPayload,
    });
    await this.loadSessions();
    this.setActiveSession(forked.sessionId);
    return forked.sessionId;
  }

  /**
   * 追加单条转录事件到 SQLite 并刷新会话摘要。
   */
  async appendTranscriptEvent(
    sessionId: string,
    message: JsonValue,
    sequence: number,
  ): Promise<void> {
    const nowMs = this.now();
    const summary = this.state.sessions.find((s) => s.id === sessionId);
    const loaded = await this.port.sessionLoad({ sessionId });
    const sessionPayload: JsonObject = isJsonObject(loaded)
      ? { ...loaded, updatedAt: nowMs }
      : buildNewSessionPayload(
          sessionId,
          summary?.title || DEFAULT_SESSION_TITLE,
          summary?.project ?? "",
          summary?.mode ?? "chat",
          nowMs,
        );

    await this.port.transcriptAppend({
      session: sessionPayload,
      message,
      sequence,
    });
    await this.loadSessions();
  }

  /**
   * 读取所有未清理的流式断电草稿（`stream_draft_read_all`）。
   */
  async loadPendingDrafts(): Promise<readonly StreamDraftRecord[]> {
    const rawList = await this.port.streamDraftReadAll();
    const drafts: StreamDraftRecord[] = [];
    for (const item of rawList) {
      const parsed = parseStreamDraftRecord(item);
      if (parsed) {
        drafts.push(parsed);
      }
    }
    this.setState({ pendingDrafts: drafts });
    return drafts;
  }

  /**
   * 追加流式 delta 到断电草稿日志（`stream_draft_append`）。
   */
  async appendDraft(
    sessionId: string,
    gen: number,
    text: string,
    reasoning: string,
  ): Promise<void> {
    await this.port.streamDraftAppend({
      sessionId,
      gen,
      text,
      reasoning,
    });
  }

  /**
   * 清理指定会话的流式草稿（`stream_draft_clear`）。
   */
  async clearDraft(sessionId: string): Promise<void> {
    await this.port.streamDraftClear({ sessionId });
    const nextDrafts = this.state.pendingDrafts.filter((d) => d.sessionId !== sessionId);
    this.setState({ pendingDrafts: nextDrafts });
  }

  private mergeChecklistStep(sessionId: string, step: ChecklistStep): void {
    const current = this.state.checklistsBySession[sessionId] ?? [];
    const idx = current.findIndex((item) => item.stepId === step.stepId);
    const next = idx >= 0
      ? current.map((item, i) => (i === idx ? step : item))
      : [...current, step];
    this.setState({
      checklistsBySession: {
        ...this.state.checklistsBySession,
        [sessionId]: next,
      },
    });
  }

  private async resolveSessionPayloadForWrite(sessionId: string, nowMs: number): Promise<JsonObject> {
    const summary = this.state.sessions.find((s) => s.id === sessionId);
    const loaded = await this.port.sessionLoad({ sessionId });
    return isJsonObject(loaded)
      ? { ...loaded, updatedAt: nowMs }
      : buildNewSessionPayload(
          sessionId,
          summary?.title || DEFAULT_SESSION_TITLE,
          summary?.project ?? "",
          summary?.mode ?? "chat",
          nowMs,
        );
  }

  /**
   * 读取会话任务清单（`conversation_checklist_read`）。
   */
  async loadChecklist(sessionId: string): Promise<readonly ChecklistStep[]> {
    if (!this.port.checklistRead) {
      throw new Error("会话 IPC 端口缺少 checklistRead（conversation_checklist_read）");
    }
    const steps = await this.port.checklistRead({ sessionId });
    this.setState({
      checklistsBySession: {
        ...this.state.checklistsBySession,
        [sessionId]: steps,
      },
    });
    return steps;
  }

  /**
   * 写入会话任务清单步骤（`conversation_checklist_write`），按序逐项落盘并同步本地状态。
   */
  async saveChecklist(
    sessionId: string,
    items: readonly ChecklistSaveItem[],
  ): Promise<readonly ChecklistWrite[]> {
    if (!this.port.checklistWrite) {
      throw new Error("会话 IPC 端口缺少 checklistWrite（conversation_checklist_write）");
    }
    const results: ChecklistWrite[] = [];
    for (const item of items) {
      const res = await this.port.checklistWrite({
        sessionId,
        stepId: item.stepId,
        status: item.status,
        ...(item.version !== undefined ? { version: item.version } : {}),
        ...(item.userOverride !== undefined ? { userOverride: item.userOverride } : {}),
        ...(item.lastOperationId !== undefined ? { lastOperationId: item.lastOperationId } : {}),
        ...(item.operationState !== undefined ? { operationState: item.operationState } : {}),
      });
      this.mergeChecklistStep(sessionId, res.step);
      results.push(res);
    }
    return results;
  }

  /**
   * 确认会话任务清单步骤的真实操作回执（`conversation_checklist_confirm`）。
   */
  async confirmChecklist(
    sessionId: string,
    stepId: string,
    operationId: string,
    outcome: ChecklistConfirmOutcome,
    status?: string | null,
  ): Promise<ChecklistWrite> {
    if (!this.port.checklistConfirm) {
      throw new Error("会话 IPC 端口缺少 checklistConfirm（conversation_checklist_confirm）");
    }
    const res = await this.port.checklistConfirm({
      sessionId,
      stepId,
      operationId,
      outcome,
      ...(status !== undefined ? { status } : {}),
    });
    this.mergeChecklistStep(sessionId, res.step);
    return res;
  }

  /**
   * 读取会话已渲染消息 HTML 缓存（`conversation_rendered_load`）。
   */
  async loadRenderedCache(
    sessionId: string,
    fromSequence = 0,
    toSequence = Number.MAX_SAFE_INTEGER,
  ): Promise<readonly ConversationRenderedRun[]> {
    if (!this.port.renderedLoad) {
      throw new Error("会话 IPC 端口缺少 renderedLoad（conversation_rendered_load）");
    }
    const runs = await this.port.renderedLoad({ sessionId, fromSequence, toSequence });
    this.setState({
      renderedCacheBySession: {
        ...this.state.renderedCacheBySession,
        [sessionId]: runs,
      },
    });
    return runs;
  }

  /**
   * 写入会话已渲染消息 HTML 缓存（`conversation_rendered_put`），并与 Rust 重叠区间淘汰语义对齐。
   */
  async putRenderedCache(sessionId: string, run: RenderedCachePutInput): Promise<void> {
    if (!this.port.renderedPut) {
      throw new Error("会话 IPC 端口缺少 renderedPut（conversation_rendered_put）");
    }
    await this.port.renderedPut({
      sessionId,
      firstSequence: run.firstSequence,
      lastSequence: run.lastSequence,
      html: run.html,
      probe: run.probe ?? null,
    });
    const existing = this.state.renderedCacheBySession[sessionId] ?? [];
    const nextRun: ConversationRenderedRun = {
      firstSequence: run.firstSequence,
      lastSequence: run.lastSequence,
      html: run.html,
      probe: run.probe ?? "",
    };
    const merged = [
      ...existing.filter(
        (item) => item.firstSequence > run.lastSequence || item.lastSequence < run.firstSequence,
      ),
      nextRun,
    ].sort((a, b) => a.firstSequence - b.firstSequence);
    this.setState({
      renderedCacheBySession: {
        ...this.state.renderedCacheBySession,
        [sessionId]: merged,
      },
    });
  }

  /**
   * 加载会话完整转录记录（`conversation_transcript_load`）。
   */
  async loadFullTranscript(sessionId: string): Promise<ConversationTranscriptLoad> {
    if (!this.port.transcriptLoad) {
      throw new Error("会话 IPC 端口缺少 transcriptLoad（conversation_transcript_load）");
    }
    const transcript = await this.port.transcriptLoad({ sessionId });
    this.setState({
      fullTranscriptBySession: {
        ...this.state.fullTranscriptBySession,
        [sessionId]: transcript,
      },
    });
    return transcript;
  }

  /**
   * 批量追加转录事件（`conversation_transcript_append_batch`），并刷新会话索引。
   */
  async appendTranscriptBatch(
    sessionId: string,
    events: readonly ConversationTranscriptEventInput[],
  ): Promise<ConversationTranscriptAppendBatch> {
    if (!this.port.transcriptAppendBatch) {
      throw new Error("会话 IPC 端口缺少 transcriptAppendBatch（conversation_transcript_append_batch）");
    }
    const sessionPayload = await this.resolveSessionPayloadForWrite(sessionId, this.now());
    const result = await this.port.transcriptAppendBatch({
      session: sessionPayload,
      events: [...events],
    });
    await this.loadSessions();
    return result;
  }

  dispose(): void {
    this.disposables.dispose();
  }
}

export function createSessionsStore(options: SessionsStoreOptions = {}): SessionsStore {
  return new SessionsStore(options);
}

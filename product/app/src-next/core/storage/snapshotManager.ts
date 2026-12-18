/**
 * Snapshot reliability, checkpoint race protection, incomplete-archive guard,
 * and stream-draft slimming manager.
 *
 * Aligns with `patch_snapshot_reliability.py` and `ol_chat_storage.js`.
 * Dependency boundary: core/storage -> shared/disposable only.
 */

import { DisposableStore, type Disposable } from "../../shared/disposable";

export type SnapshotTier = "active" | "dormant" | "closed";

export interface TranscriptPendingOp {
  sequence?: number;
  cut?: number | null;
}

export interface SnapshotMessageLike {
  role?: string;
  content?: unknown;
  reasoning?: unknown;
  _ideMeta?: unknown;
  [key: string]: unknown;
}

export interface SnapshotFileHistoryEntry {
  files?: Array<Record<string, unknown>>;
  [key: string]: unknown;
}

export interface SnapshotMemoryLike {
  transcriptCheckpoint?: number;
  recent?: SnapshotMessageLike[];
  archive?: Array<Record<string, unknown>>;
  summaryHistory?: unknown[];
  summaries?: Array<Record<string, unknown>>;
  invokedSkills?: unknown[];
  deadThinking?: unknown;
  fileEvidence?: unknown[];
  userLedger?: unknown[];
  corrections?: unknown[];
  [key: string]: unknown;
}

export interface SnapshotSessionLike {
  id?: string;
  updatedAt?: number;
  html?: unknown;
  recoveredMsgHtml?: unknown;
  fileHistory?: SnapshotFileHistoryEntry[];
  ctxFloor?: Record<string, unknown>;
  lastRun?: Record<string, unknown>;
  memory?: SnapshotMemoryLike;
  _transcriptUnsaved?: {
    ops?: TranscriptPendingOp[];
    io?: unknown;
  };
  [key: string]: unknown;
}

export interface SnapshotPayloadLike {
  sessions?: SnapshotSessionLike[];
  closedSessions?: SnapshotSessionLike[];
  activeIdx?: number;
  revision?: number;
  [key: string]: unknown;
}

export interface SnapshotStoragePort {
  saveSnapshot(payload: SnapshotPayloadLike): Promise<void>;
  loadSnapshot?(): Promise<SnapshotPayloadLike | null | undefined>;
  writeMirror?(payload: string): Promise<void>;
  readMirror?(): Promise<string | null>;
  appendStreamDraft?(sessionId: string, chunk: string): Promise<void>;
  snapshotStreamDraft?(sessionId: string, payload: string): Promise<void>;
  clearStreamDraft?(sessionId: string): Promise<void>;
}

export interface SaveSnapshotOptions {
  archiveIncomplete?: boolean;
  force?: boolean;
  revision?: number;
  liveOpenSessions?: SnapshotSessionLike[];
  liveClosedSessions?: SnapshotSessionLike[];
  trackedSessions?: SnapshotSessionLike[];
}

export interface SaveCheckpointOptions {
  sessionId: string;
  revision: number;
  checkpoint: Record<string, unknown>;
  persist: (checkpoint: Record<string, unknown>) => Promise<void>;
}

export interface SaveResult {
  saved: boolean;
  reason?: "archive_incomplete" | "stale_revision" | "disposed";
  revision?: number;
  latestRevision?: number;
}

export interface StreamDraftSlimOptions {
  maxToolOutputChars?: number;
  maxBase64Chars?: number;
  maxDraftBytes?: number;
}

const DEFAULT_MAX_TOOL_OUTPUT_CHARS = 16_384;
const DEFAULT_MAX_BASE64_CHARS = 16_384;
const DEFAULT_MAX_DRAFT_BYTES = 256 * 1024;
const DATA_IMAGE_BASE64_RE = /data:image\/[a-z0-9.+-]+;base64,[A-Za-z0-9+/=]+/gi;
const DATA_ANY_BASE64_RE = /data:[a-z0-9.+/-]+;base64,[A-Za-z0-9+/=]+/gi;

function truncateString(value: unknown, maxLen: number): unknown {
  if (typeof value !== "string" || value.length <= maxLen) {
    return value;
  }
  return `${value.slice(0, maxLen)}…`;
}

export function compactMessageForSnapshot(
  msg: SnapshotMessageLike,
  maxLen: number,
  stripMeta: boolean,
): SnapshotMessageLike {
  if (!msg || typeof msg !== "object") {
    return msg;
  }
  const out: SnapshotMessageLike = { ...msg };
  if (stripMeta && Object.prototype.hasOwnProperty.call(out, "_ideMeta")) {
    delete out._ideMeta;
  }
  if (typeof out.content === "string") {
    if (out.content.includes("data:image/") && out.content.length > DEFAULT_MAX_BASE64_CHARS) {
      out.content = "[image omitted from snapshot]";
    } else if (out.content.length > maxLen) {
      out.content = truncateString(out.content, maxLen);
    }
  }
  if (typeof out.reasoning === "string" && out.reasoning.length > maxLen) {
    out.reasoning = truncateString(out.reasoning, maxLen);
  }
  return out;
}

export function compactFileHistory(
  fileHistory: SnapshotFileHistoryEntry[] | undefined,
  maxEntries: number,
  maxFiles: number,
  maxBytes: number,
): SnapshotFileHistoryEntry[] | undefined {
  if (!Array.isArray(fileHistory) || fileHistory.length === 0) {
    return undefined;
  }
  let list = fileHistory.slice(-maxEntries).map((entry) => {
    if (!entry || typeof entry !== "object") {
      return entry;
    }
    const files = Array.isArray(entry.files) ? entry.files.slice(0, maxFiles) : [];
    return { ...entry, files };
  });

  let rawLen = 0;
  try {
    rawLen = JSON.stringify(list).length;
  } catch {
    rawLen = 0;
  }

  if (rawLen > maxBytes) {
    list = list.map((entry) => {
      if (!entry || typeof entry !== "object" || !Array.isArray(entry.files)) {
        return entry;
      }
      return {
        ...entry,
        files: entry.files.map((file) => {
          if (!file || typeof file !== "object") {
            return file;
          }
          const next = { ...file };
          if (typeof next.backup === "string" && next.backup.length > 2048) {
            delete next.backup;
            next.big = 1;
          }
          if (typeof next.last === "string" && next.last.length > 2048) {
            delete next.last;
          }
          return next;
        }),
      };
    });

    while (list.length > 1) {
      try {
        if (JSON.stringify(list).length <= maxBytes) {
          break;
        }
      } catch {
        break;
      }
      list.shift();
    }

    if (list.length === 1 && list[0] && Array.isArray(list[0].files)) {
      try {
        if (JSON.stringify(list).length > maxBytes) {
          list[0] = {
            ...list[0],
            files: list[0].files.slice(0, Math.max(8, Math.floor(maxFiles / 4))),
          };
        }
      } catch {
        // Ignore serialization failure on exotic objects
      }
    }
  }

  return list.length > 0 ? list : undefined;
}

export function minPendingTranscriptSeq(liveSession: SnapshotSessionLike | null | undefined): number | null {
  const ops = liveSession?._transcriptUnsaved?.ops;
  if (!Array.isArray(ops) || ops.length === 0) {
    return null;
  }
  let minSeq = Infinity;
  for (const op of ops) {
    if (!op) {
      continue;
    }
    if (op.cut != null && Number.isFinite(op.cut)) {
      minSeq = Math.min(minSeq, Math.max(0, Math.trunc(op.cut)));
    } else if (op.sequence != null && Number.isFinite(op.sequence)) {
      minSeq = Math.min(minSeq, Math.max(0, Math.trunc(op.sequence)));
    }
  }
  return Number.isFinite(minSeq) ? minSeq : null;
}

export function compactSessionForSnapshot(
  session: SnapshotSessionLike,
  mode: SnapshotTier,
  totalOpen: number,
  pendingById: ReadonlyMap<string, number>,
): SnapshotSessionLike {
  if (!session || typeof session !== "object") {
    return session;
  }
  const out: SnapshotSessionLike = { ...session };
  delete out.html;
  delete out.recoveredMsgHtml;

  const mem: SnapshotMemoryLike | null =
    out.memory && typeof out.memory === "object" ? { ...out.memory } : null;
  const pendingSeq = out.id ? pendingById.get(out.id) : undefined;
  if (mem && typeof mem.transcriptCheckpoint === "number" && Number.isFinite(mem.transcriptCheckpoint) && pendingSeq !== undefined) {
    mem.transcriptCheckpoint = Math.min(Math.max(0, Math.trunc(mem.transcriptCheckpoint)), pendingSeq);
  }

  if (mode === "closed") {
    delete out.fileHistory;
    delete out.ctxFloor;
    delete out.lastRun;
    if (mem) {
      delete mem.archive;
      delete mem.summaryHistory;
      delete mem.invokedSkills;
      delete mem.deadThinking;
      if (typeof mem.transcriptCheckpoint === "number" && Number.isFinite(mem.transcriptCheckpoint) && Array.isArray(mem.recent) && mem.recent.length > 2) {
        mem.recent = mem.recent.slice(-2).map((m) => compactMessageForSnapshot(m, 2048, true));
      }
      if (Array.isArray(mem.summaries)) {
        mem.summaries = mem.summaries.slice(-2).map((s) =>
          s && typeof s === "object" && typeof s.text === "string"
            ? { ...s, text: truncateString(s.text, 4096) }
            : s,
        );
      }
      if (Array.isArray(mem.fileEvidence)) {
        mem.fileEvidence = mem.fileEvidence.slice(-8);
      }
      if (Array.isArray(mem.userLedger)) {
        mem.userLedger = mem.userLedger.slice(-8);
      }
      if (Array.isArray(mem.corrections)) {
        mem.corrections = mem.corrections.slice(-16);
      }
      out.memory = mem;
    }
    return out;
  }

  if (mode === "active") {
    if (out.fileHistory) {
      const compacted = compactFileHistory(out.fileHistory, 8, 64, 65536);
      if (compacted) {
        out.fileHistory = compacted;
      } else {
        delete out.fileHistory;
      }
    }
    if (
      out.ctxFloor &&
      typeof out.ctxFloor === "object" &&
      out.ctxFloor.cycle &&
      typeof out.ctxFloor.cycle === "object" &&
      Array.isArray((out.ctxFloor.cycle as Record<string, unknown>).requests)
    ) {
      const cycle = out.ctxFloor.cycle as Record<string, unknown>;
      out.ctxFloor = {
        ...out.ctxFloor,
        cycle: { ...cycle, requests: (cycle.requests as unknown[]).slice(-8) },
      };
    }
    if (mem) {
      if (Array.isArray(mem.recent)) {
        mem.recent = mem.recent.map((m) => compactMessageForSnapshot(m, 49152, false));
      }
      if (Array.isArray(mem.archive)) {
        mem.archive = mem.archive.slice(-80).map((a) =>
          a && typeof a === "object" && typeof a.text === "string"
            ? { ...a, text: truncateString(a.text, 800) }
            : a,
        );
      }
      if (Array.isArray(mem.summaryHistory)) {
        mem.summaryHistory = mem.summaryHistory.slice(-2);
      }
      if (Array.isArray(mem.summaries)) {
        mem.summaries = mem.summaries.slice(-4);
      }
      if (Array.isArray(mem.invokedSkills)) {
        mem.invokedSkills = mem.invokedSkills.slice(-12);
      }
      out.memory = mem;
    }
    return out;
  }

  if (totalOpen <= 4) {
    if (out.fileHistory) {
      const compacted = compactFileHistory(out.fileHistory, 8, 64, 65536);
      if (compacted) {
        out.fileHistory = compacted;
      } else {
        delete out.fileHistory;
      }
    }
    if (mem) {
      out.memory = mem;
    }
    return out;
  }

  if (out.fileHistory) {
    const compacted = compactFileHistory(out.fileHistory, 2, 16, 8192);
    if (compacted) {
      out.fileHistory = compacted;
    } else {
      delete out.fileHistory;
    }
  }
  if (out.ctxFloor && typeof out.ctxFloor === "object" && Object.prototype.hasOwnProperty.call(out.ctxFloor, "cycle")) {
    const cf = { ...out.ctxFloor };
    delete cf.cycle;
    out.ctxFloor = cf;
  }
  if (out.lastRun && typeof out.lastRun === "object" && typeof out.lastRun.result === "string" && out.lastRun.result.length > 512) {
    out.lastRun = { ...out.lastRun, result: truncateString(out.lastRun.result, 512) };
  }
  if (mem) {
    if (typeof mem.transcriptCheckpoint === "number" && Number.isFinite(mem.transcriptCheckpoint) && Array.isArray(mem.recent)) {
      mem.recent = mem.recent.slice(-20).map((m) => compactMessageForSnapshot(m, 4096, true));
    }
    if (totalOpen > 16) {
      delete mem.archive;
    } else if (Array.isArray(mem.archive)) {
      mem.archive = mem.archive.slice(-20).map((a) =>
        a && typeof a === "object" && typeof a.text === "string"
          ? { ...a, text: truncateString(a.text, 400) }
          : a,
      );
    }
    delete mem.summaryHistory;
    delete mem.invokedSkills;
    delete mem.deadThinking;
    if (Array.isArray(mem.summaries)) {
      mem.summaries = mem.summaries.slice(-2);
    }
    out.memory = mem;
  }
  return out;
}

export function prepareSnapshotForSave(
  snapshot: SnapshotPayloadLike,
  openList: SnapshotSessionLike[] = [],
  closedList: SnapshotSessionLike[] = [],
  trackedList: SnapshotSessionLike[] = [],
): SnapshotPayloadLike {
  if (!snapshot || typeof snapshot !== "object") {
    return snapshot;
  }
  const pendingById = new Map<string, number>();
  for (const live of [...openList, ...closedList, ...trackedList]) {
    if (!live || !live.id) {
      continue;
    }
    const seq = minPendingTranscriptSeq(live);
    if (seq !== null) {
      const prev = pendingById.get(live.id);
      pendingById.set(live.id, prev === undefined ? seq : Math.min(prev, seq));
    }
  }
  const sessions = Array.isArray(snapshot.sessions) ? snapshot.sessions : [];
  const closed = Array.isArray(snapshot.closedSessions) ? snapshot.closedSessions : [];
  const activeIdx =
    typeof snapshot.activeIdx === "number" && Number.isFinite(snapshot.activeIdx)
      ? Math.max(0, Math.trunc(snapshot.activeIdx))
      : 0;

  return {
    ...snapshot,
    sessions: sessions.map((s, idx) =>
      compactSessionForSnapshot(s, idx === activeIdx ? "active" : "dormant", sessions.length, pendingById),
    ),
    closedSessions: closed.map((s) =>
      compactSessionForSnapshot(s, "closed", sessions.length, pendingById),
    ),
  };
}

/**
 * Slims a stream draft payload before persistence:
 * - Strips oversized base64 data URIs
 * - Truncates oversized tool outputs / text fields
 * - Bounds total serialized size with head+tail summary
 */
export function slimStreamDraftPayload(
  rawPayload: string | Record<string, unknown>,
  options: StreamDraftSlimOptions = {},
): string {
  const maxToolOutputChars = Math.max(512, options.maxToolOutputChars ?? DEFAULT_MAX_TOOL_OUTPUT_CHARS);
  const maxBase64Chars = Math.max(1024, options.maxBase64Chars ?? DEFAULT_MAX_BASE64_CHARS);
  const maxDraftBytes = Math.max(4096, options.maxDraftBytes ?? DEFAULT_MAX_DRAFT_BYTES);

  const scrubString = (text: string): string => {
    let out = text.replace(DATA_IMAGE_BASE64_RE, (m) =>
      m.length >= maxBase64Chars ? "[image omitted from stream draft]" : m,
    );
    out = out.replace(DATA_ANY_BASE64_RE, (m) =>
      m.length >= maxBase64Chars ? "[binary payload omitted from stream draft]" : m,
    );
    if (out.length > maxToolOutputChars) {
      const headLen = Math.floor(maxToolOutputChars * 0.4);
      const tailLen = Math.floor(maxToolOutputChars * 0.4);
      const omitted = out.length - headLen - tailLen;
      out = `${out.slice(0, headLen)}\n...[truncated ${omitted} chars in stream draft]...\n${out.slice(-tailLen)}`;
    }
    return out;
  };

  let serialized: string;
  if (typeof rawPayload === "string") {
    try {
      const parsed = JSON.parse(rawPayload) as unknown;
      serialized = JSON.stringify(slimValue(parsed, scrubString));
    } catch {
      serialized = scrubString(rawPayload);
    }
  } else {
    serialized = JSON.stringify(slimValue(rawPayload, scrubString));
  }

  if (serialized.length > maxDraftBytes) {
    const keepHead = Math.floor(maxDraftBytes * 0.35);
    const keepTail = Math.floor(maxDraftBytes * 0.5);
    return JSON.stringify({
      truncated: true,
      originalLength: serialized.length,
      head: serialized.slice(0, keepHead),
      tail: serialized.slice(-keepTail),
    });
  }
  return serialized;
}

function slimValue(value: unknown, scrubString: (s: string) => string): unknown {
  if (typeof value === "string") {
    return scrubString(value);
  }
  if (Array.isArray(value)) {
    return value.map((item) => slimValue(item, scrubString));
  }
  if (value && typeof value === "object") {
    const obj = value as Record<string, unknown>;
    const next: Record<string, unknown> = {};
    for (const [key, val] of Object.entries(obj)) {
      if (key === "html" || key === "recoveredMsgHtml") {
        continue;
      }
      next[key] = slimValue(val, scrubString);
    }
    return next;
  }
  return value;
}

export class SnapshotManager implements Disposable {
  private readonly disposables = new DisposableStore();
  private readonly latestRevisions = new Map<string, number>();
  private readonly queues = new Map<string, Promise<unknown>>();
  private snapshotRevision = 0;

  constructor(private readonly port: SnapshotStoragePort) {}

  get isDisposed(): boolean {
    return this.disposables.isDisposed;
  }

  getLatestRevision(scopeKey: string): number {
    return this.latestRevisions.get(scopeKey) ?? 0;
  }

  /**
   * Saves a per-session checkpoint with monotonic revision guard and serialized queue
   * so stale async writes can never overwrite newer state.
   */
  saveCheckpoint(options: SaveCheckpointOptions): Promise<SaveResult> {
    if (this.disposables.isDisposed) {
      return Promise.resolve({ saved: false, reason: "disposed" });
    }
    const { sessionId, revision, checkpoint, persist } = options;
    const prevKnown = this.latestRevisions.get(sessionId) ?? 0;
    if (revision < prevKnown) {
      return Promise.resolve({
        saved: false,
        reason: "stale_revision",
        revision,
        latestRevision: prevKnown,
      });
    }
    this.latestRevisions.set(sessionId, revision);

    return this.enqueue(sessionId, async () => {
      if (this.disposables.isDisposed) {
        return { saved: false, reason: "disposed" };
      }
      const currentLatest = this.latestRevisions.get(sessionId) ?? 0;
      if (revision < currentLatest) {
        return {
          saved: false,
          reason: "stale_revision",
          revision,
          latestRevision: currentLatest,
        };
      }
      await persist(checkpoint);
      return { saved: true, revision, latestRevision: currentLatest };
    });
  }

  /**
   * Saves the primary SQLite snapshot with:
   * 1. Incomplete archive pre-write guard (refuses overwrite when archiveIncomplete && !force)
   * 2. Monotonic snapshot revision guard
   * 3. Tiered session slimming & transcriptCheckpoint clamping
   */
  savePrimarySnapshot(
    snapshot: SnapshotPayloadLike,
    options: SaveSnapshotOptions = {},
  ): Promise<SaveResult> {
    if (this.disposables.isDisposed) {
      return Promise.resolve({ saved: false, reason: "disposed" });
    }
    if (options.archiveIncomplete === true && options.force !== true) {
      return Promise.resolve({ saved: false, reason: "archive_incomplete" });
    }

    const revision = options.revision ?? snapshot.revision ?? this.snapshotRevision + 1;
    if (revision < this.snapshotRevision) {
      return Promise.resolve({
        saved: false,
        reason: "stale_revision",
        revision,
        latestRevision: this.snapshotRevision,
      });
    }
    this.snapshotRevision = revision;

    return this.enqueue("__primary_snapshot__", async () => {
      if (this.disposables.isDisposed) {
        return { saved: false, reason: "disposed" };
      }
      if (options.archiveIncomplete === true && options.force !== true) {
        return { saved: false, reason: "archive_incomplete" };
      }
      if (revision < this.snapshotRevision) {
        return {
          saved: false,
          reason: "stale_revision",
          revision,
          latestRevision: this.snapshotRevision,
        };
      }
      const prepared = prepareSnapshotForSave(
        { ...snapshot, revision },
        options.liveOpenSessions,
        options.liveClosedSessions,
        options.trackedSessions,
      );
      await this.port.saveSnapshot(prepared);
      return { saved: true, revision, latestRevision: this.snapshotRevision };
    });
  }

  async saveStreamDraft(
    sessionId: string,
    payload: string | Record<string, unknown>,
    options: StreamDraftSlimOptions = {},
  ): Promise<string> {
    const slimmed = slimStreamDraftPayload(payload, options);
    if (!this.disposables.isDisposed && this.port.snapshotStreamDraft) {
      await this.enqueue(`draft:${sessionId}`, async () => {
        await this.port.snapshotStreamDraft?.(sessionId, slimmed);
        return slimmed;
      });
    }
    return slimmed;
  }

  private enqueue<T>(key: string, task: () => Promise<T>): Promise<T> {
    const prev = this.queues.get(key) ?? Promise.resolve();
    const next = prev.catch(() => undefined).then(task);
    const tail = next.catch(() => undefined);
    this.queues.set(key, tail);
    void tail.finally(() => {
      if (this.queues.get(key) === tail) {
        this.queues.delete(key);
      }
    });
    return next;
  }

  dispose(): void {
    this.disposables.dispose();
    this.queues.clear();
  }
}

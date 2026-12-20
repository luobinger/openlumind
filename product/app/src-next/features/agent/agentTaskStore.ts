/**
 * Agent 跟踪任务（task_create / task_get / task_list / task_update）的持久化与作用域。
 *
 * 三种“任务”不是一回事，不能混用存储：
 * - Rust `tasks.rs` / `task_run_capture` 跟踪的是终端命令捕获；
 * - `update_plan` 落的是会话步骤清单（conversation_checklist_steps）；
 * - 本模块是 Agent 自己登记的跟踪任务（subject/description/status 与依赖关系）。
 * 旧 `app/src/main.js` 的 task 分支把任务全局塞进 `localStorage["ol_tasks"]`，并且在写失败
 * 时退回内存仍返回成功——重启后任务静默消失。Next 不读取也不迁移旧键。
 *
 * 持久化沿用 Next 既有 core/storage `StorageLike` 应用存储层，但键按宿主身份隔离：
 * 运行时 profile（release/next）+ 宿主会话 ID（由宿主绑定，不读取模型参数）。
 * 任何读异常、JSON 损坏、结构非法、存储不可用或写入失败都抛出显式错误，由调用方生成
 * 失败回执；绝不回落内存、不覆盖损坏数据、不谎报成功。
 *
 * 依赖边界：仅依赖 core/storage、core/gateway/runtimeProfile 与同域任务模块。
 */

import { resolveBrowserStorage, type StorageLike } from "../../core/storage";
import { readRuntimeProfile } from "../../core/gateway/runtimeProfile";
import { patchDependencies, projectDependencies, type DependencyPatch } from "./agentTaskDependencies";
import { AGENT_TASK_TOOL_NAMES } from "./toolClassification";

export const AGENT_TASK_STORAGE_PREFIX = "openlumind.agentTasks.v1" as const;
export const AGENT_TASK_STORAGE_VERSION = 1 as const;
const DEPENDENCY_HEADER = { version: 2, format: "agent-tasks/blocks" } as const;
const FIELD_HEADER = { version: 3, format: "agent-tasks/fields" } as const;
export const AGENT_TASK_STATUSES = Object.freeze([
  "pending",
  "in_progress",
  "completed",
  "deleted",
] as const);
export type AgentTaskStatus = (typeof AGENT_TASK_STATUSES)[number];

// activeForm/owner 是短标签，metadata 是给工单号、分组等小型结构化注解用的 JSON 对象，
// 不是第二个描述字段。上限防止单个任务把整份会话信封撑爆存储配额，也避免深嵌套拖住校验。
export const AGENT_TASK_LIMITS = Object.freeze({
  taskLabelMaxLength: 200,
  metadataMaxBytes: 4096,
  metadataMaxDepth: 8,
  metadataMaxNodes: 256,
  metadataMaxKeyLength: 128,
  metadataMaxStringLength: 1024,
} as const);

const CONTROL_CHARS = /[\u0000-\u001f\u007f]/;
const FORBIDDEN_METADATA_KEYS = new Set(["__proto__", "constructor", "prototype"]);

export type AgentTaskMetadataValue =
  | null
  | boolean
  | number
  | string
  | readonly AgentTaskMetadataValue[]
  | { readonly [key: string]: AgentTaskMetadataValue };
export type AgentTaskMetadata = { readonly [key: string]: AgentTaskMetadataValue };

export interface AgentTaskRecord {
  readonly id: string;
  readonly subject: string;
  readonly description: string;
  readonly status: AgentTaskStatus;
  readonly activeForm?: string;
  readonly owner?: string;
  readonly metadata?: AgentTaskMetadata;
  readonly blocks: readonly string[];
  readonly blockedBy: readonly string[];
  readonly createdAt: number;
  readonly updatedAt: number;
}

export type AgentTaskErrorCode =
  | "NO_SESSION"
  | "CANCELLED"
  | "AGENT_TASK_LOCK_UNAVAILABLE"
  | "AGENT_TASK_STORAGE_UNAVAILABLE"
  | "AGENT_TASK_STORE_READ_FAILED"
  | "AGENT_TASK_STORE_WRITE_FAILED"
  | "AGENT_TASK_STORE_CORRUPT"
  | "AGENT_TASK_INVALID_DEPENDENCY"
  | "AGENT_TASK_NOT_FOUND";

export class AgentTaskStoreError extends Error {
  readonly code: AgentTaskErrorCode;

  constructor(code: AgentTaskErrorCode, message: string) {
    super(message);
    this.name = "AgentTaskStoreError";
    this.code = code;
  }
}

/**
 * 同步读写端口（与 localStorage `StorageLike` 同形）。同步只保证本窗口不让出执行权。
 * 跨窗口的读、修改、写入及回读确认必须始终在同一把独占锁内完成。
 */
export interface AgentTaskStoragePort {
  read(key: string): string | null;
  write(key: string, value: string): void;
}

function describeStorageError(error: unknown): string {
  if (error && typeof error === "object" && "name" in error) {
    const name = String((error as { name: unknown }).name);
    if (name === "QuotaExceededError" || name === "NS_ERROR_DOM_QUOTA_REACHED") {
      return "存储配额已满";
    }
    if (name === "SecurityError") {
      return "当前环境拒绝访问本地存储";
    }
  }
  if (error instanceof Error && error.message) {
    return error.message;
  }
  return String(error || "未知错误");
}

/**
 * 把已有 `StorageLike` 适配成任务端口：读写失败显式抛错，绝不回落内存。
 * 写后用 getItem 回读核对，防止少数 WebView 在配额/权限异常时静默不落盘。
 */
export function createStorageAgentTaskPort(
  resolveStorage: () => StorageLike | null,
): AgentTaskStoragePort {
  return {
    read(key: string): string | null {
      const storage = resolveStorage();
      if (!storage) {
        throw new AgentTaskStoreError(
          "AGENT_TASK_STORAGE_UNAVAILABLE",
          "当前环境没有可用的应用本地存储，无法读取任务列表。",
        );
      }
      try {
        return storage.getItem(key);
      } catch (error) {
        throw new AgentTaskStoreError(
          "AGENT_TASK_STORE_READ_FAILED",
          `读取任务存储失败：${describeStorageError(error)}。未修改任何任务。`,
        );
      }
    },
    write(key: string, value: string): void {
      const storage = resolveStorage();
      if (!storage) {
        throw new AgentTaskStoreError(
          "AGENT_TASK_STORAGE_UNAVAILABLE",
          "当前环境没有可用的应用本地存储，任务未保存。",
        );
      }
      try {
        storage.setItem(key, value);
      } catch (error) {
        throw new AgentTaskStoreError(
          "AGENT_TASK_STORE_WRITE_FAILED",
          `写入任务存储失败：${describeStorageError(error)}。任务未保存。`,
        );
      }
      let persisted: string | null;
      try {
        persisted = storage.getItem(key);
      } catch (error) {
        throw new AgentTaskStoreError(
          "AGENT_TASK_STORE_WRITE_FAILED",
          `任务写入后无法回读确认：${describeStorageError(error)}。任务未确认保存。`,
        );
      }
      if (persisted !== value) {
        throw new AgentTaskStoreError(
          "AGENT_TASK_STORE_WRITE_FAILED",
          "任务存储写入后回读不一致，未确认保存。",
        );
      }
    },
  };
}

/** 生产默认端口：每次读写时解析当前 WebView 的 localStorage（按 profile 隔离）。 */
export function createDefaultAgentTaskStoragePort(): AgentTaskStoragePort {
  return createStorageAgentTaskPort(() => resolveBrowserStorage());
}

function validateHostSessionId(sessionId: unknown): string {
  const value = typeof sessionId === "string" ? sessionId.trim() : "";
  if (!value) {
    throw new AgentTaskStoreError(
      "NO_SESSION",
      "缺少宿主会话 ID，无法确定跟踪任务的作用域；未执行。",
    );
  }
  if (value.length > 200 || /[\u0000-\u001f\u007f]/.test(value)) {
    throw new AgentTaskStoreError("NO_SESSION", "宿主会话 ID 非法，无法确定跟踪任务的作用域；未执行。");
  }
  return value;
}

/** 宿主身份 → 存储键。模型参数里的会话/项目/工作区字段不参与这里。 */
export function agentTaskScopeKey(
  sessionId: unknown,
  profile: string = readRuntimeProfile(),
): string {
  const sid = validateHostSessionId(sessionId);
  const normalizedProfile = profile === "next" ? "next" : "release";
  return `${AGENT_TASK_STORAGE_PREFIX}:${normalizedProfile}:${encodeURIComponent(sid)}`;
}

function corrupt(message: string): AgentTaskStoreError {
  return new AgentTaskStoreError(
    "AGENT_TASK_STORE_CORRUPT",
    `任务存储数据损坏，已拒绝读取与覆盖（${message}）。`,
  );
}

function isPlainRecord(value: unknown): value is Record<string, unknown> {
  return Boolean(value) && typeof value === "object" && !Array.isArray(value);
}

function isPlainMetadataObject(value: unknown): value is Record<string, unknown> {
  if (!isPlainRecord(value)) return false;
  const proto = Object.getPrototypeOf(value);
  return proto === Object.prototype || proto === null;
}

class MetadataError extends Error {}

function normalizeMetadata(raw: unknown): AgentTaskMetadata {
  if (!isPlainMetadataObject(raw)) {
    throw new MetadataError("metadata 必须是 JSON 对象（不能是数组、null 或非普通对象）");
  }
  const limits = AGENT_TASK_LIMITS;
  const ancestors = new WeakSet<object>();
  let nodes = 0;

  const visit = (value: unknown, depth: number, path: string): AgentTaskMetadataValue => {
    nodes += 1;
    if (nodes > limits.metadataMaxNodes) {
      throw new MetadataError(`metadata 节点数超过上限 ${limits.metadataMaxNodes}`);
    }
    if (value === null || typeof value === "boolean") return value;
    if (typeof value === "number") {
      if (!Number.isFinite(value)) throw new MetadataError(`metadata 在 ${path} 包含非有限数字`);
      return value === 0 ? 0 : value;
    }
    if (typeof value === "string") {
      if (value.length > limits.metadataMaxStringLength) {
        throw new MetadataError(`metadata 在 ${path} 的字符串超过 ${limits.metadataMaxStringLength} 字符上限`);
      }
      return value;
    }
    if (Array.isArray(value)) {
      if (depth > limits.metadataMaxDepth) {
        throw new MetadataError(`metadata 嵌套深度超过上限 ${limits.metadataMaxDepth}`);
      }
      if (Object.getPrototypeOf(value) !== Array.prototype) {
        throw new MetadataError(`metadata 在 ${path} 使用了非普通数组`);
      }
      if (ancestors.has(value)) throw new MetadataError(`metadata 在 ${path} 存在循环引用`);
      ancestors.add(value);
      const out: AgentTaskMetadataValue[] = [];
      for (let index = 0; index < value.length; index += 1) {
        const descriptor = Object.getOwnPropertyDescriptor(value, index);
        if (!descriptor || !("value" in descriptor)) {
          throw new MetadataError(`metadata 在 ${path}[${index}] 含空位或访问器`);
        }
        out.push(visit(descriptor.value, depth + 1, `${path}[${index}]`));
      }
      ancestors.delete(value);
      return out;
    }
    if (isPlainMetadataObject(value)) {
      if (depth > limits.metadataMaxDepth) {
        throw new MetadataError(`metadata 嵌套深度超过上限 ${limits.metadataMaxDepth}`);
      }
      if (Object.getOwnPropertySymbols(value).length) {
        throw new MetadataError(`metadata 在 ${path} 含 Symbol 键`);
      }
      if (ancestors.has(value)) throw new MetadataError(`metadata 在 ${path} 存在循环引用`);
      ancestors.add(value);
      const out: Record<string, AgentTaskMetadataValue> = {};
      for (const key of Object.keys(value)) {
        if (!key.trim() || key.length > limits.metadataMaxKeyLength || CONTROL_CHARS.test(key)) {
          throw new MetadataError(`metadata 在 ${path} 含非法键名`);
        }
        if (FORBIDDEN_METADATA_KEYS.has(key)) {
          throw new MetadataError(`metadata 在 ${path} 含禁用键 ${key}`);
        }
        const descriptor = Object.getOwnPropertyDescriptor(value, key);
        if (!descriptor || !("value" in descriptor)) {
          throw new MetadataError(`metadata 在 ${path}.${key} 使用了访问器属性`);
        }
        Object.defineProperty(out, key, {
          value: visit(descriptor.value, depth + 1, `${path}.${key}`),
          enumerable: true,
          writable: true,
          configurable: true,
        });
      }
      ancestors.delete(value);
      return out;
    }
    throw new MetadataError(`metadata 在 ${path} 含非 JSON 值`);
  };

  const normalized = visit(raw, 1, "metadata") as AgentTaskMetadata;
  const bytes = new TextEncoder().encode(JSON.stringify(normalized)).length;
  if (bytes > limits.metadataMaxBytes) {
    throw new MetadataError(`metadata 序列化后 ${bytes} 字节，超过 ${limits.metadataMaxBytes} 字节上限`);
  }
  return normalized;
}

function cloneMetadata(value: AgentTaskMetadata): AgentTaskMetadata {
  const out: Record<string, AgentTaskMetadataValue> = {};
  for (const key of Object.keys(value)) {
    const child = value[key];
    if (child === undefined) continue;
    Object.defineProperty(out, key, {
      value: cloneMetadataValue(child),
      enumerable: true,
      writable: true,
      configurable: true,
    });
  }
  return out;
}

function cloneMetadataValue(value: AgentTaskMetadataValue): AgentTaskMetadataValue {
  if (Array.isArray(value)) return value.map((item) => cloneMetadataValue(item));
  if (value !== null && typeof value === "object") return cloneMetadata(value as AgentTaskMetadata);
  return value;
}

function cloneTask(task: AgentTaskRecord): AgentTaskRecord {
  return {
    ...task,
    blocks: [...task.blocks],
    blockedBy: [...task.blockedBy],
    ...(task.metadata !== undefined ? { metadata: cloneMetadata(task.metadata) } : {}),
  };
}

function parseStoredLabel(value: unknown, field: "activeForm" | "owner"): string {
  if (
    typeof value !== "string" ||
    !value ||
    value !== value.trim() ||
    value.length > AGENT_TASK_LIMITS.taskLabelMaxLength ||
    CONTROL_CHARS.test(value)
  ) {
    throw corrupt(`${field} 字段非法`);
  }
  return value;
}

function parseStoredMetadata(value: unknown): AgentTaskMetadata {
  try {
    return normalizeMetadata(value);
  } catch (error) {
    throw corrupt(`metadata 字段非法：${error instanceof MetadataError ? error.message : "格式错误"}`);
  }
}

interface TaskEnvelope {
  readonly tasks: AgentTaskRecord[];
  readonly protectDependencies: boolean;
  readonly protectFields: boolean;
}

function parseTaskEnvelope(raw: string | null): TaskEnvelope {
  if (raw === null) {
    return { tasks: [], protectDependencies: false, protectFields: false };
  }
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    throw corrupt("不是合法 JSON");
  }
  if (!isPlainRecord(parsed) || !Array.isArray(parsed.tasks)) {
    throw corrupt("信封版本或 tasks 数组缺失");
  }
  const legacy = parsed.version === AGENT_TASK_STORAGE_VERSION && !("format" in parsed);
  const protectedDependencies = parsed.version === DEPENDENCY_HEADER.version && parsed.format === DEPENDENCY_HEADER.format;
  const protectedFields = parsed.version === FIELD_HEADER.version && parsed.format === FIELD_HEADER.format;
  if (!legacy && !protectedDependencies && !protectedFields) throw corrupt("无法识别的信封版本或格式");
  const seen = new Set<string>();
  const tasks: Omit<AgentTaskRecord, "blockedBy">[] = [];
  for (const item of parsed.tasks) {
    if (!isPlainRecord(item)) {
      throw corrupt("任务项不是对象");
    }
    const {
      id,
      subject,
      description,
      status,
      createdAt,
      updatedAt,
      blocks = [],
      activeForm,
      owner,
      metadata,
    } = item;
    if (!Array.isArray(blocks) || blocks.some(value => typeof value !== "string" || !value.trim()) ||
        "blockedBy" in item) {
      throw corrupt("依赖字段非法");
    }
    if (
      typeof id !== "string" ||
      !id.trim() ||
      seen.has(id) ||
      typeof subject !== "string" ||
      typeof description !== "string" ||
      typeof status !== "string" ||
      !(AGENT_TASK_STATUSES as readonly string[]).includes(status) ||
      typeof createdAt !== "number" ||
      !Number.isFinite(createdAt) ||
      typeof updatedAt !== "number" ||
      !Number.isFinite(updatedAt)
    ) {
      throw corrupt("任务项字段非法或 ID 重复");
    }
    seen.add(id);
    const active = activeForm !== undefined ? parseStoredLabel(activeForm, "activeForm") : undefined;
    const taskOwner = owner !== undefined ? parseStoredLabel(owner, "owner") : undefined;
    const taskMetadata = metadata !== undefined ? parseStoredMetadata(metadata) : undefined;
    tasks.push({
      id,
      subject,
      description,
      status: status as AgentTaskStatus,
      ...(active !== undefined ? { activeForm: active } : {}),
      ...(taskOwner !== undefined ? { owner: taskOwner } : {}),
      ...(taskMetadata !== undefined ? { metadata: taskMetadata } : {}),
      blocks,
      createdAt,
      updatedAt,
    });
  }
  // 临时 v1 也曾保存 blocks。只读不改写，下一次获准保存即使删除最后一条边也要保留保护。
  return {
    tasks: projectDependencies(tasks, corrupt),
    protectDependencies: protectedDependencies || tasks.some(task => task.blocks.length > 0),
    protectFields: protectedFields,
  };
}

function serializeTaskEnvelope(
  tasks: readonly AgentTaskRecord[],
  protectDependencies: boolean,
  protectFields: boolean,
): string {
  // 旧写者即使持锁也会丢弃不认识的字段。沿用同一键和锁，用版本让它在重读时拒绝覆盖。
  // v3 同时承载并保护 blocks 与 activeForm/owner/metadata；没有新字段时继续写 v1/v2。
  const hasFields = tasks.some(task =>
    task.activeForm !== undefined || task.owner !== undefined || task.metadata !== undefined);
  const header = hasFields || protectFields
    ? FIELD_HEADER
    : (protectDependencies || tasks.some(task => task.blocks.length > 0)
      ? DEPENDENCY_HEADER : { version: AGENT_TASK_STORAGE_VERSION });
  // 旧 v1 无关系的记录保持原字段；空关系也用缺省表示。
  const stored = tasks.map(({ blocks, blockedBy: _derived, ...task }) =>
    blocks.length ? { ...task, blocks } : task);
  return JSON.stringify({ ...header, tasks: stored });
}

function randomSuffix(): string {
  const cryptoObj = (globalThis as {
    crypto?: { getRandomValues?: (arr: Uint32Array) => Uint32Array };
  }).crypto;
  if (cryptoObj && typeof cryptoObj.getRandomValues === "function") {
    const arr = new Uint32Array(1);
    cryptoObj.getRandomValues(arr);
    return (arr[0]! >>> 0).toString(36).padStart(6, "0").slice(-6);
  }
  return Math.random().toString(36).slice(2, 8).padEnd(6, "0");
}

export interface AgentTaskPatch extends DependencyPatch {
  readonly subject?: string;
  readonly description?: string;
  readonly status?: AgentTaskStatus;
  readonly activeForm?: string;
  readonly owner?: string;
  readonly metadata?: AgentTaskMetadata;
}

export interface AgentTaskRepository {
  create(input: {
    readonly subject: string;
    readonly description: string;
    readonly activeForm?: string;
    readonly metadata?: AgentTaskMetadata;
  }): Promise<AgentTaskRecord>;
  get(taskId: string): AgentTaskRecord;
  list(): readonly AgentTaskRecord[];
  update(
    taskId: string,
    patch: AgentTaskPatch,
  ): Promise<{ readonly task: AgentTaskRecord; readonly previous: AgentTaskRecord }>;
}

/**
 * 两个窗口都能成功回读自己的写入，随后却由旧快照覆盖新任务。锁名直接复用
 * v1 键；只有共享同一存储分区和 Web Locks 的上下文才可协作。WebView 未提供
 * 锁时拒绝写入，不能降级到本窗口队列。只读查询仍直接读取完整信封。
 */
export function createAgentTaskRepository(
  port: AgentTaskStoragePort,
  scopeKey: string,
  now: () => number = Date.now,
  guard?: { readonly signal: AbortSignal; readonly beforeWrite: () => void },
): AgentTaskRepository {
  const checkCancelled = (): void => {
    if (guard?.signal.aborted) {
      throw new AgentTaskStoreError("CANCELLED", "跟踪任务写入已取消。");
    }
  };
  const checkWrite = (): void => {
    checkCancelled();
    guard?.beforeWrite();
  };

  async function withWriteLock<T>(commit: () => T): Promise<T> {
    let acquired = false;
    try {
      const locks = globalThis.navigator?.locks;
      if (!locks?.request) throw new Error("Web Locks API unavailable");
      // Node 26.13 在回调同步抛错后可能仍持锁。async 让异常走 Promise 拒绝路径，
      // 回调内不 await，保持从复核到写后确认的同步临界区。
      return await locks.request(scopeKey, { mode: "exclusive", signal: guard?.signal }, async (lock) => {
        if (!lock) throw new Error("Web Lock unavailable");
        acquired = true;
        // 会话可能在排队时切换，读旧会话之前就要拒绝。提交前还会复核一次。
        checkWrite();
        return commit();
      });
    } catch (error) {
      // 只转换申请锁失败。进入回调后的存储错误（包括回读未确认）须保留原语义。
      if (acquired) throw error;
      checkCancelled();
      throw new AgentTaskStoreError(
        "AGENT_TASK_LOCK_UNAVAILABLE",
        "无法取得跨窗口任务写锁，未修改任务。请检查当前环境是否支持 Web Locks。",
      );
    }
  }

  const readAll = (): TaskEnvelope => parseTaskEnvelope(port.read(scopeKey));
  const writeAll = (
    tasks: readonly AgentTaskRecord[],
    protectDependencies: boolean,
    protectFields: boolean,
  ): void => {
    const value = serializeTaskEnvelope(tasks, protectDependencies, protectFields);
    checkWrite();
    port.write(scopeKey, value);
  };
  const requireTaskId = (taskId: unknown): string => {
    const value = typeof taskId === "string" ? taskId.trim() : "";
    if (!value) {
      throw new AgentTaskStoreError("AGENT_TASK_NOT_FOUND", "缺少任务 ID，无法定位任务。");
    }
    return value;
  };

  return {
    create: (input) => withWriteLock(() => {
      const { tasks, protectDependencies, protectFields } = readAll();
      const timestamp = Math.max(0, Math.floor(now()));
      let id = "";
      do {
        id = `task-${timestamp.toString(36)}-${randomSuffix()}`;
      } while (tasks.some((task) => task.id === id));
      const task: AgentTaskRecord = {
        id,
        subject: input.subject,
        description: input.description,
        status: "pending",
        ...(input.activeForm !== undefined ? { activeForm: input.activeForm } : {}),
        ...(input.metadata !== undefined ? { metadata: cloneMetadata(input.metadata) } : {}),
        blocks: [],
        blockedBy: [],
        createdAt: timestamp,
        updatedAt: timestamp,
      };
      writeAll([...tasks, task], protectDependencies, protectFields);
      return cloneTask(task);
    }),

    get(taskId) {
      const id = requireTaskId(taskId);
      const hit = readAll().tasks.find((task) => task.id === id);
      if (!hit) {
        throw new AgentTaskStoreError(
          "AGENT_TASK_NOT_FOUND",
          `没有 id 为 ${id} 的任务。先 task_list 看现有 id。`,
        );
      }
      return cloneTask(hit);
    },

    list() {
      return readAll().tasks.map(cloneTask);
    },

    update: (taskId, patch) => withWriteLock(() => {
      const id = requireTaskId(taskId);
      const { tasks, protectDependencies, protectFields } = readAll();
      const index = tasks.findIndex((task) => task.id === id);
      if (index < 0) {
        throw new AgentTaskStoreError(
          "AGENT_TASK_NOT_FOUND",
          `没有 id 为 ${id} 的任务。先 task_list 看现有 id。`,
        );
      }
      // 对锁内最新记录做部分更新。同字段按持锁顺序生效，previous 反映前一次提交。
      const previous = cloneTask(tasks[index]!);
      const next: AgentTaskRecord = {
        ...previous,
        ...(patch.subject !== undefined ? { subject: patch.subject } : {}),
        ...(patch.description !== undefined ? { description: patch.description } : {}),
        ...(patch.status !== undefined ? { status: patch.status } : {}),
        ...(patch.activeForm !== undefined ? { activeForm: patch.activeForm } : {}),
        ...(patch.owner !== undefined ? { owner: patch.owner } : {}),
        ...(patch.metadata !== undefined ? { metadata: cloneMetadata(patch.metadata) } : {}),
        updatedAt: Math.max(0, Math.floor(now())),
      };
      const list = patchDependencies(tasks, previous, next, patch, message =>
        new AgentTaskStoreError("AGENT_TASK_INVALID_DEPENDENCY", message + "。未修改任务。"));
      writeAll(list, protectDependencies, protectFields);
      return { task: cloneTask(list[index]!), previous };
    }),
  };
}

// ---------------------------------------------------------------------------
// 参数校验（能力门禁与处理器共用，确保门禁检查的与执行的是同一组参数）
// ---------------------------------------------------------------------------

const IDENTITY_ARG_KEYS = new Set([
  "sessionId",
  "session_id",
  "workspaceRoot",
  "workspace_root",
  "project",
  "profile",
]);

const TASK_UNSUPPORTED_ARG_KEYS: Readonly<Record<string, readonly string[]>> = Object.freeze({
  task_create: ["scope"],
  task_get: [],
  task_list: [],
  task_update: [],
});

const TASK_ALLOWED_ARG_KEYS: Readonly<Record<string, readonly string[]>> = Object.freeze({
  task_create: ["subject", "description", "activeForm", "metadata"],
  task_get: ["taskId", "id"],
  task_list: [],
  task_update: [
    "taskId", "id", "subject", "description", "status", "addBlocks", "addBlockedBy",
    "activeForm", "owner", "metadata",
  ],
});

export type AgentTaskArgsValidation =
  | {
      readonly ok: true;
      readonly action: "create";
      readonly subject: string;
      readonly description: string;
      readonly activeForm?: string;
      readonly metadata?: AgentTaskMetadata;
    }
  | { readonly ok: true; readonly action: "get"; readonly taskId: string }
  | { readonly ok: true; readonly action: "list" }
  | {
      readonly ok: true;
      readonly action: "update";
      readonly taskId: string;
      readonly patch: AgentTaskPatch;
    }
  | { readonly ok: false; readonly code: "INVALID_TOOL_ARGUMENTS" | "UNSUPPORTED_TOOL_ARGUMENT" | "UNSUPPORTED_TOOL"; readonly message: string };

function invalid(message: string): AgentTaskArgsValidation {
  return { ok: false, code: "INVALID_TOOL_ARGUMENTS", message };
}

function unsupported(message: string): AgentTaskArgsValidation {
  return { ok: false, code: "UNSUPPORTED_TOOL_ARGUMENT", message };
}

function parseTaskLabelInput(
  raw: unknown,
  field: "activeForm" | "owner",
): { readonly ok: true; readonly value: string } | { readonly ok: false; readonly message: string } {
  if (typeof raw !== "string") {
    return { ok: false, message: `${field} 必须是字符串。未执行。` };
  }
  const value = raw.trim();
  if (!value) {
    return { ok: false, message: `${field} 不能为空字符串。未执行。` };
  }
  if (value.length > AGENT_TASK_LIMITS.taskLabelMaxLength) {
    return {
      ok: false,
      message: `${field} 不能超过 ${AGENT_TASK_LIMITS.taskLabelMaxLength} 个字符。未执行。`,
    };
  }
  if (CONTROL_CHARS.test(value)) {
    return { ok: false, message: `${field} 不能包含控制字符。未执行。` };
  }
  return { ok: true, value };
}

function parseMetadataInput(
  raw: unknown,
): { readonly ok: true; readonly value: AgentTaskMetadata } | { readonly ok: false; readonly message: string } {
  try {
    return { ok: true, value: normalizeMetadata(raw) };
  } catch (error) {
    const reason = error instanceof MetadataError ? error.message : "metadata 格式非法";
    return { ok: false, message: `${reason}。未执行。` };
  }
}

export function validateAgentTaskArgs(
  toolName: string,
  raw: Record<string, unknown>,
): AgentTaskArgsValidation {
  const name = String(toolName ?? "").trim();
  if (!(AGENT_TASK_TOOL_NAMES as ReadonlySet<string>).has(name)) {
    return { ok: false, code: "UNSUPPORTED_TOOL", message: `工具 "${name || "unknown"}" 不是跟踪任务工具。未执行。` };
  }
  const unsupportedKeys = TASK_UNSUPPORTED_ARG_KEYS[name] ?? [];
  for (const key of unsupportedKeys) {
    if (raw[key] !== undefined) {
      if (name === "task_create" && key === "scope") {
        return unsupported(
          "task_create 的 scope（first_task/continuation/new_task）在旧版与 Next 中都没有既有业务语义，" +
            "需要产品决策后再接通；未执行。",
        );
      }
      return unsupported(`${name} 参数 ${key} 尚未在 Next 接通；未执行。`);
    }
  }
  const allowed = new Set(TASK_ALLOWED_ARG_KEYS[name] ?? []);
  for (const key of Object.keys(raw)) {
    if (key === "type" || IDENTITY_ARG_KEYS.has(key) || allowed.has(key) || unsupportedKeys.includes(key)) {
      continue;
    }
    return invalid(`${name} 不接受参数 ${key}。未执行。`);
  }

  if (name === "task_list") {
    return { ok: true, action: "list" };
  }

  if (name === "task_create") {
    if (typeof raw.subject !== "string" || !raw.subject.trim()) {
      return invalid("task_create 需要非空字符串 subject。未执行。");
    }
    if (typeof raw.description !== "string") {
      return invalid("task_create 需要字符串 description。未执行。");
    }
    let activeForm: string | undefined;
    if (raw.activeForm !== undefined) {
      const parsed = parseTaskLabelInput(raw.activeForm, "activeForm");
      if (!parsed.ok) return invalid(parsed.message);
      activeForm = parsed.value;
    }
    let metadata: AgentTaskMetadata | undefined;
    if (raw.metadata !== undefined) {
      const parsed = parseMetadataInput(raw.metadata);
      if (!parsed.ok) return invalid(parsed.message);
      metadata = parsed.value;
    }
    return {
      ok: true,
      action: "create",
      subject: raw.subject,
      description: raw.description,
      ...(activeForm !== undefined ? { activeForm } : {}),
      ...(metadata !== undefined ? { metadata } : {}),
    };
  }

  if (raw.taskId !== undefined && typeof raw.taskId !== "string") {
    return invalid(`${name} 的 taskId 必须是字符串。未执行。`);
  }
  if (raw.id !== undefined && typeof raw.id !== "string") {
    return invalid(`${name} 的 id 必须是字符串。未执行。`);
  }
  const rawTaskId = raw.taskId !== undefined ? raw.taskId : raw.id;
  if (typeof rawTaskId !== "string" || !rawTaskId.trim()) {
    return invalid(`${name} 需要非空字符串 taskId。未执行。`);
  }
  const taskId = rawTaskId.trim();

  if (name === "task_get") {
    return { ok: true, action: "get", taskId };
  }

  for (const key of ["subject", "description"] as const) {
    if (raw[key] !== undefined && typeof raw[key] !== "string") {
      return invalid(`task_update 的 ${key} 必须是字符串。未执行。`);
    }
  }
  let status: AgentTaskStatus | undefined;
  if (raw.status !== undefined) {
    if (typeof raw.status !== "string") {
      return invalid("task_update 的 status 必须是字符串。未执行。");
    }
    const normalized = raw.status.trim().toLowerCase();
    if (!(AGENT_TASK_STATUSES as readonly string[]).includes(normalized)) {
      return invalid(`task_update 的 status 必须是 ${AGENT_TASK_STATUSES.join(" / ")} 之一。未执行。`);
    }
    status = normalized as AgentTaskStatus;
  }
  const patch: { -readonly [K in keyof AgentTaskPatch]: AgentTaskPatch[K] } = {};
  for (const key of ["addBlocks", "addBlockedBy"] as const) {
    const value = raw[key];
    if (value === undefined) continue;
    if (!Array.isArray(value)) return invalid(`task_update 的 ${key} 必须是任务 ID 数组。未执行。`);
    const ids = new Set<string>();
    for (const item of value) {
      if (typeof item !== "string" || !item.trim() || item.trim() === taskId) {
        return invalid(`task_update 的 ${key} 必须引用其他任务的非空字符串 ID。未执行。`);
      }
      ids.add(item.trim());
    }
    if (status === "deleted" && ids.size) return invalid("删除任务时不能同时添加依赖。未执行。");
    patch[key] = [...ids];
  }
  if (typeof raw.subject === "string") patch.subject = raw.subject;
  if (typeof raw.description === "string") patch.description = raw.description;
  if (status !== undefined) patch.status = status;
  for (const key of ["activeForm", "owner"] as const) {
    const value = raw[key];
    if (value === undefined) continue;
    const parsed = parseTaskLabelInput(value, key);
    if (!parsed.ok) return invalid(parsed.message);
    patch[key] = parsed.value;
  }
  if (raw.metadata !== undefined) {
    const parsed = parseMetadataInput(raw.metadata);
    if (!parsed.ok) return invalid(parsed.message);
    patch.metadata = parsed.value;
  }
  return { ok: true, action: "update", taskId, patch };
}

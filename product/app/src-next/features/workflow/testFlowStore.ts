/**
 * 按项目隔离的 `test_flow` 存储。
 *
 * 所有路径都从绑定的 projectRoot 推导，模型参数里的 dir/root 不参与寻址，避免 A 项目读取或
 * 覆盖 B 项目同名流程。remove 只走宿主 trash 端口，文件系统 IPC 的 delete_path 是永久删除，
 * 不适合作为这里的“可恢复处置”。
 */

import {
  TestFlowError,
  parseTestFlowBaselineRecord,
  parseTestFlowRecord,
  validateTestFlowDescription,
  validateTestFlowName,
  validateTestFlowSteps,
  type TestFlowBaselineRecord,
  type TestFlowRecord,
  type TestFlowStep,
} from "./testFlowModel";

export interface TestFlowStorageEntry {
  readonly name: string;
  readonly path: string;
  readonly isDirectory: boolean;
}

export interface TestFlowStoragePort {
  inspect(path: string): Promise<{ readonly exists: boolean; readonly isDirectory?: boolean }>;
  listDir(path: string): Promise<readonly TestFlowStorageEntry[]>;
  readText(path: string): Promise<string>;
  readBaselineText?(path: string): Promise<string>;
  /** 宿主必须保证整文件替换：失败时保留旧文件，不能让半份 JSON 覆盖原件。 */
  writeText(path: string, content: string): Promise<void>;
  trash(path: string): Promise<{ readonly gone: boolean; readonly restoreFrom?: string | null }>;
}

export type TestFlowListEntry =
  | {
      readonly valid: true;
      readonly name: string;
      readonly path: string;
      readonly record: TestFlowRecord;
    }
  | {
      readonly valid: false;
      readonly name: string;
      readonly path: string;
      readonly code: string;
      readonly error: string;
    };

export interface TestFlowListSnapshot {
  readonly directory: string;
  readonly exists: boolean;
  readonly flows: readonly TestFlowListEntry[];
  readonly corruptCount: number;
}

export interface TestFlowSaveInput {
  readonly name: string;
  readonly description?: string;
  readonly steps: readonly TestFlowStep[];
}

export interface TestFlowSaveResult {
  readonly created: boolean;
  readonly path: string;
  readonly record: TestFlowRecord;
}

export interface TestFlowRemoveResult {
  readonly name: string;
  readonly path: string;
  readonly restoreFrom: string | null;
}

export interface TestFlowRemoveOptions {
  readonly signal?: AbortSignal;
  /** 底层 trash 不可中断；进入调用前的同步通知用于精确记录真实副作用。 */
  readonly onTrashStart?: () => void;
}

export interface TestFlowStore {
  readonly projectRoot: string;
  readonly directory: string;
  list(): Promise<TestFlowListSnapshot>;
  show(name: string): Promise<{ readonly path: string; readonly record: TestFlowRecord }>;
  save(input: TestFlowSaveInput, overwrite?: boolean): Promise<TestFlowSaveResult>;
  remove(name: string, options?: TestFlowRemoveOptions): Promise<TestFlowRemoveResult>;
  readBaseline(name: string, step: number): Promise<TestFlowBaselineRecord | null>;
  writeBaseline(
    input: { readonly name: string; readonly step: number; readonly snapshot: unknown },
    overwrite?: boolean,
  ): Promise<{ readonly path: string; readonly record: TestFlowBaselineRecord }>;
}

export interface CreateTestFlowStoreOptions {
  readonly projectRoot: string;
  readonly port: TestFlowStoragePort;
  readonly now?: () => string;
}

function describeError(error: unknown): string {
  return error instanceof Error && error.message ? error.message : String(error);
}

function throwIfCancelled(signal: AbortSignal | undefined, message: string): void {
  if (signal?.aborted) {
    throw new TestFlowError("TEST_FLOW_CANCELLED", message);
  }
}

function normalizeProjectRoot(raw: string): string {
  const normalized = String(raw || "").trim().replace(/\\/g, "/");
  if (!normalized || /[\u0000-\u001f\u007f]/.test(normalized)) {
    throw new TestFlowError("TEST_FLOW_INVALID_REQUEST", "缺少合法项目根目录，无法隔离 test_flow。");
  }
  const absolute = normalized.startsWith("/") || /^[A-Za-z]:\//.test(normalized);
  if (!absolute) {
    throw new TestFlowError("TEST_FLOW_INVALID_REQUEST", "项目根目录必须是绝对路径，未执行。");
  }
  if (normalized.split("/").some((segment) => segment === "..")) {
    throw new TestFlowError("TEST_FLOW_INVALID_REQUEST", "项目根目录不能包含 .. 路径段，未执行。");
  }
  if (normalized === "/") return normalized;
  return normalized.replace(/\/+$/, "");
}

function joinPath(root: string, ...segments: string[]): string {
  return [root === "/" ? "" : root, ...segments].join("/").replace(/\/+/g, "/");
}

export function testFlowDirectory(projectRoot: string): string {
  return joinPath(normalizeProjectRoot(projectRoot), ".openlumind", "flows");
}

export function testFlowFilePath(projectRoot: string, name: string): string {
  return joinPath(testFlowDirectory(projectRoot), `${validateTestFlowName(name)}.json`);
}

export function testFlowBaselinePath(projectRoot: string, name: string, step: number): string {
  if (!Number.isInteger(step) || step < 1) {
    throw new TestFlowError("TEST_FLOW_INVALID_REQUEST", "基准步骤必须是正整数。");
  }
  return joinPath(
    testFlowDirectory(projectRoot),
    ".baselines",
    validateTestFlowName(name),
    `step-${step}.json`,
  );
}

async function callStorage<T>(
  action: string,
  operation: () => Promise<T>,
): Promise<T> {
  try {
    return await operation();
  } catch (error) {
    if (error instanceof TestFlowError) throw error;
    throw new TestFlowError(
      "TEST_FLOW_STORAGE_ERROR",
      `${action}失败：${describeError(error)}。未确认任何变更已生效。`,
    );
  }
}

function serializeJson(value: unknown, context: string): string {
  let text: string;
  try {
    text = JSON.stringify(value, null, 2);
  } catch (error) {
    throw new TestFlowError("TEST_FLOW_INVALID_REQUEST", `${context} 无法序列化：${describeError(error)}。`);
  }
  if (typeof text !== "string") {
    throw new TestFlowError("TEST_FLOW_INVALID_REQUEST", `${context} 不是可序列化的 JSON 数据。`);
  }
  return `${text}\n`;
}

function parseJson(text: string, context: string): unknown {
  try {
    return JSON.parse(text);
  } catch (error) {
    throw new TestFlowError("TEST_FLOW_CORRUPT", `${context} JSON 格式损坏：${describeError(error)}。`);
  }
}

function filenameStem(entry: TestFlowStorageEntry): string {
  const fromName = entry.name.replace(/\.json$/i, "");
  if (fromName) return fromName;
  const base = entry.path.replace(/\\/g, "/").split("/").pop() || "";
  return base.replace(/\.json$/i, "");
}

export function createTestFlowStore(options: CreateTestFlowStoreOptions): TestFlowStore {
  const projectRoot = normalizeProjectRoot(options.projectRoot);
  const directory = testFlowDirectory(projectRoot);
  const port = options.port;
  const readBaselineText = (path: string) =>
    port.readBaselineText ? port.readBaselineText(path) : port.readText(path);
  const now = options.now ?? (() => new Date().toISOString());

  async function inspect(path: string) {
    return callStorage(`检查 ${path}`, () => port.inspect(path));
  }

  async function readRecord(name: string): Promise<{
    readonly path: string;
    readonly record: TestFlowRecord;
  }> {
    const safeName = validateTestFlowName(name);
    const path = testFlowFilePath(projectRoot, safeName);
    const info = await inspect(path);
    if (!info.exists) {
      throw new TestFlowError(
        "TEST_FLOW_NOT_FOUND",
        `找不到 test_flow「${safeName}」，未执行。`,
      );
    }
    if (info.isDirectory) {
      throw new TestFlowError("TEST_FLOW_CORRUPT", `test_flow 路径是目录而不是记录文件：${path}。`);
    }
    const text = await callStorage(`读取 ${path}`, () => port.readText(path));
    const record = parseTestFlowRecord(parseJson(text, `test_flow「${safeName}」`), safeName);
    return { path, record };
  }

  return {
    projectRoot,
    directory,

    async list(): Promise<TestFlowListSnapshot> {
      const info = await inspect(directory);
      if (!info.exists) {
        return { directory, exists: false, flows: [], corruptCount: 0 };
      }
      if (!info.isDirectory) {
        throw new TestFlowError("TEST_FLOW_CORRUPT", `test_flow 目录路径不是目录：${directory}。`);
      }
      const entries = await callStorage(`列出 ${directory}`, () => port.listDir(directory));
      const candidates = entries
        .filter((entry) => !entry.isDirectory && !entry.name.startsWith(".") && /\.json$/i.test(entry.name))
        .slice()
        .sort((left, right) => left.name.localeCompare(right.name));
      const flows: TestFlowListEntry[] = [];
      for (const entry of candidates) {
        const name = filenameStem(entry);
        try {
          validateTestFlowName(name);
          const text = await callStorage(`读取 ${entry.path}`, () => port.readText(entry.path));
          const record = parseTestFlowRecord(parseJson(text, `test_flow「${name}」`), name);
          flows.push({ valid: true, name, path: entry.path, record });
        } catch (error) {
          const code = error instanceof TestFlowError ? error.code : "TEST_FLOW_STORAGE_ERROR";
          flows.push({
            valid: false,
            name,
            path: entry.path,
            code,
            error: describeError(error),
          });
        }
      }
      return {
        directory,
        exists: true,
        flows,
        corruptCount: flows.filter((entry) => !entry.valid).length,
      };
    },

    show(name: string) {
      return readRecord(name);
    },

    async save(input: TestFlowSaveInput, overwrite = false): Promise<TestFlowSaveResult> {
      const name = validateTestFlowName(input.name);
      const description = validateTestFlowDescription(input.description);
      const steps = validateTestFlowSteps(input.steps);
      const path = testFlowFilePath(projectRoot, name);
      const info = await inspect(path);
      let createdAt = now();
      let created = true;
      if (info.exists) {
        if (info.isDirectory) {
          throw new TestFlowError("TEST_FLOW_CORRUPT", `test_flow 路径是目录而不是记录文件：${path}。`);
        }
        const existing = await readRecord(name);
        if (!overwrite) {
          throw new TestFlowError(
            "TEST_FLOW_ALREADY_EXISTS",
            `test_flow「${name}」已存在；需要覆盖时必须显式传 overwrite=true。未修改原件。`,
          );
        }
        // 损坏记录必须先由用户明确移除；overwrite 不能把无法解析的原件静默替换掉。
        createdAt = existing.record.createdAt;
        created = false;
      }
      const updatedAt = now();
      const record: TestFlowRecord = {
        version: 1,
        name,
        description,
        createdAt,
        updatedAt,
        steps,
      };
      await callStorage(`写入 ${path}`, () =>
        port.writeText(path, serializeJson(record, `test_flow「${name}」`)));
      // 写后回读只确认落盘内容，不把它当授权或执行证据。
      const persisted = await readRecord(name);
      if (JSON.stringify(persisted.record) !== JSON.stringify(record)) {
        throw new TestFlowError("TEST_FLOW_STORAGE_ERROR", `写入 ${path} 后回读内容不一致，未确认保存。`);
      }
      return { created, path, record: persisted.record };
    },

    async remove(
      name: string,
      removeOptions: TestFlowRemoveOptions = {},
    ): Promise<TestFlowRemoveResult> {
      throwIfCancelled(removeOptions.signal, "test_flow 移除前已取消，未移入回收站。");
      const safeName = validateTestFlowName(name);
      const path = testFlowFilePath(projectRoot, safeName);
      const info = await inspect(path);
      throwIfCancelled(
        removeOptions.signal,
        `test_flow「${safeName}」移入回收站前已取消，未修改流程文件。`,
      );
      if (!info.exists) {
        throw new TestFlowError("TEST_FLOW_NOT_FOUND", `找不到 test_flow「${safeName}」，未执行删除。`);
      }
      if (info.isDirectory) {
        throw new TestFlowError(
          "TEST_FLOW_CORRUPT",
          `test_flow 路径是目录而不是记录文件，拒绝按流程删除：${path}。`,
        );
      }
      // 从这里开始底层 trash 无法中途撤销；调用方必须把实际完成结果如实返回。
      removeOptions.onTrashStart?.();
      const result = await callStorage(`移入回收站 ${path}`, () => port.trash(path));
      if (!result.gone) {
        throw new TestFlowError("TEST_FLOW_STORAGE_ERROR", `test_flow「${safeName}」未移入回收站，未确认删除。`);
      }
      return { name: safeName, path, restoreFrom: result.restoreFrom ?? null };
    },

    async readBaseline(name: string, step: number): Promise<TestFlowBaselineRecord | null> {
      const safeName = validateTestFlowName(name);
      const path = testFlowBaselinePath(projectRoot, safeName, step);
      const info = await inspect(path);
      if (!info.exists) return null;
      if (info.isDirectory) {
        throw new TestFlowError("TEST_FLOW_CORRUPT", `test_flow 基准路径是目录：${path}。`);
      }
      const text = await callStorage(`读取 ${path}`, () => readBaselineText(path));
      return parseTestFlowBaselineRecord(
        parseJson(text, `test_flow「${safeName}」第 ${step} 步基准`),
        safeName,
        step,
      );
    },

    async writeBaseline(
      input: { readonly name: string; readonly step: number; readonly snapshot: unknown },
      overwrite = false,
    ): Promise<{ readonly path: string; readonly record: TestFlowBaselineRecord }> {
      const name = validateTestFlowName(input.name);
      if (!Number.isInteger(input.step) || input.step < 1) {
        throw new TestFlowError("TEST_FLOW_INVALID_REQUEST", "基准步骤必须是正整数。");
      }
      if (input.snapshot === undefined) {
        throw new TestFlowError("TEST_FLOW_INVALID_REQUEST", "基准快照缺失，未写入。");
      }
      const path = testFlowBaselinePath(projectRoot, name, input.step);
      const info = await inspect(path);
      if (info.exists) {
        if (info.isDirectory) {
          throw new TestFlowError(
            "TEST_FLOW_CORRUPT",
            `test_flow 基准路径是目录而不是记录文件：${path}。`,
          );
        }
        if (!overwrite) {
          throw new TestFlowError(
            "TEST_FLOW_ALREADY_EXISTS",
            `test_flow「${name}」第 ${input.step} 步基准已存在；替换必须显式传 overwrite=true。未修改原件。`,
          );
        }
        // 损坏基准同样不能借 overwrite 静默覆盖；读取并校验后由用户先处理原件。
        const existingText = await callStorage(`读取 ${path}`, () => readBaselineText(path));
        parseTestFlowBaselineRecord(
          parseJson(existingText, `test_flow「${name}」第 ${input.step} 步基准`),
          name,
          input.step,
        );
      }
      const record: TestFlowBaselineRecord = {
        version: 1,
        name,
        step: input.step,
        createdAt: now(),
        snapshot: input.snapshot,
      };
      const content = serializeJson(record, `test_flow「${name}」第 ${input.step} 步基准`);
      // 桌面 read_file_bytes 上限为 64 MiB。按序列化后的 UTF-8 字节数拦截，避免覆盖后无法回读。
      if (new TextEncoder().encode(content).byteLength > 64 * 1024 * 1024) {
        throw new TestFlowError("TEST_FLOW_STORAGE_ERROR", "基准记录超过 64 MiB，未写入。请缩小截图范围。");
      }
      await callStorage(`写入 ${path}`, () => port.writeText(path, content));
      const persisted = await callStorage(`读取 ${path}`, () => readBaselineText(path));
      const persistedRecord = parseTestFlowBaselineRecord(
        parseJson(persisted, `test_flow「${name}」第 ${input.step} 步基准`),
        name,
        input.step,
      );
      if (JSON.stringify(persistedRecord.snapshot) !== JSON.stringify(record.snapshot)) {
        throw new TestFlowError("TEST_FLOW_STORAGE_ERROR", `写入 ${path} 后基准快照回读不一致，未确认保存。`);
      }
      return { path, record };
    },
  };
}

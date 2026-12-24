/**
 * 从真实工具回执中提取文件变更证据。
 *
 * 只读取调用方已经返回的结构化字段，不根据步骤 kind 猜测是否发生写入。
 * 该模块保持零依赖，供 runner 与桌面执行器共用。
 */

export interface WorkflowMutationEvidence {
  readonly mutated?: boolean;
  readonly changedFiles?: number;
  readonly mutatedPaths?: readonly string[];
  readonly fileSummary?: string;
}

const PATH_LIST_KEYS = [
  "mutatedPaths",
  "mutated_paths",
  "changedPaths",
  "changed_paths",
  "changedFiles",
  "changed_files",
  "filesChanged",
  "files_changed",
] as const;

const SINGLE_PATH_KEYS = [
  "path",
  "filePath",
  "file_path",
  "target",
  "targetPath",
  "target_path",
  "from",
  "to",
  "dest",
  "destination",
  "createdPath",
  "created_path",
  "resolvedPath",
  "resolved_path",
] as const;

const SUMMARY_KEYS = [
  "fileSummary",
  "file_summary",
  "changedFileSummary",
  "changed_file_summary",
  "changeSummary",
  "change_summary",
  "filesSummary",
  "files_summary",
] as const;

const NESTED_KEYS = [
  "raw",
  "result",
  "details",
  "data",
  "receipt",
  "report",
  "reports",
] as const;

function asRecord(value: unknown): Record<string, unknown> | undefined {
  return value !== null && typeof value === "object" && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : undefined;
}

function pushPath(out: string[], value: unknown): void {
  if (typeof value !== "string") return;
  const clean = value.trim();
  if (clean && clean.length <= 1024 && !out.includes(clean)) {
    out.push(clean);
  }
}

function collectPaths(
  value: unknown,
  out: string[],
  depth: number,
  seen: WeakSet<object>,
): void {
  if (typeof value === "string") {
    pushPath(out, value);
    return;
  }
  if (!Array.isArray(value)) {
    const record = asRecord(value);
    if (!record || depth <= 0 || seen.has(record)) return;
    seen.add(record);
    for (const key of SINGLE_PATH_KEYS) {
      pushPath(out, record[key]);
    }
    for (const key of PATH_LIST_KEYS) {
      if (record[key] !== value) {
        collectPaths(record[key], out, depth - 1, seen);
      }
    }
    return;
  }
  for (const item of value.slice(0, 128)) {
    collectPaths(item, out, Math.max(0, depth - 1), seen);
  }
}

function readNumber(value: unknown): number | undefined {
  return typeof value === "number" && Number.isFinite(value) && value >= 0
    ? Math.floor(value)
    : undefined;
}

function collectEvidence(
  value: unknown,
  depth: number,
  seen: WeakSet<object>,
  mutationHint: boolean,
): WorkflowMutationEvidence {
  if (!value || typeof value !== "object" || depth < 0) {
    return {};
  }
  if (Array.isArray(value)) {
    if (seen.has(value)) return {};
    seen.add(value);
    const merged = value
      .slice(0, 64)
      .map((item) => collectEvidence(item, depth - 1, seen, mutationHint));
    return mergeWorkflowMutationEvidence(...merged);
  }
  const record = value as Record<string, unknown>;
  if (seen.has(record)) return {};
  seen.add(record);

  const explicitMutated =
    typeof record.mutated === "boolean" ? record.mutated : undefined;
  const rawChangedFiles = record.changedFiles ?? record.changed_files;
  const numericChangedFiles = readNumber(rawChangedFiles);
  const paths: string[] = [];
  let listChanged = false;
  for (const key of PATH_LIST_KEYS) {
    const field = record[key];
    if (field === undefined || field === null) continue;
    if (Array.isArray(field)) {
      const before = paths.length;
      collectPaths(field, paths, 3, seen);
      if (paths.length > before) listChanged = true;
      if (key === "changedFiles" || key === "changed_files") {
        // `changedFiles` 也可能是数组；数组长度只作兜底，优先显式数字。
      }
    } else if (key !== "changedFiles" && key !== "changed_files") {
      const before = paths.length;
      collectPaths(field, paths, 2, seen);
      if (paths.length > before) listChanged = true;
    }
  }

  let fileSummary: string | undefined;
  for (const key of SUMMARY_KEYS) {
    const candidate = record[key];
    if (typeof candidate === "string" && candidate.trim()) {
      fileSummary = candidate.trim().slice(0, 1024);
      break;
    }
  }

  const positive =
    explicitMutated === true ||
    (numericChangedFiles ?? 0) > 0 ||
    paths.length > 0 ||
    listChanged;
  if (positive || mutationHint) {
    for (const key of SINGLE_PATH_KEYS) {
      pushPath(paths, record[key]);
    }
  }

  let changedFiles = numericChangedFiles;
  if (changedFiles === undefined && paths.length > 0) {
    changedFiles = paths.length;
  }

  let nested = mergeWorkflowMutationEvidence();
  for (const key of NESTED_KEYS) {
    const child = record[key];
    if (child !== undefined) {
      nested = mergeWorkflowMutationEvidence(
        nested,
        collectEvidence(child, depth - 1, seen, mutationHint || positive),
      );
    }
  }

  const local: WorkflowMutationEvidence = {
    ...(explicitMutated !== undefined ? { mutated: explicitMutated } : {}),
    ...(changedFiles !== undefined ? { changedFiles } : {}),
    ...(paths.length > 0 ? { mutatedPaths: paths } : {}),
    ...(fileSummary ? { fileSummary } : {}),
  };
  return mergeWorkflowMutationEvidence(local, nested);
}

export function mergeWorkflowMutationEvidence(
  ...items: readonly (WorkflowMutationEvidence | undefined)[]
): WorkflowMutationEvidence {
  let mutated: boolean | undefined;
  let changedFiles: number | undefined;
  const paths: string[] = [];
  let fileSummary: string | undefined;

  for (const item of items) {
    if (!item) continue;
    if (item.mutated === true) {
      mutated = true;
    } else if (item.mutated === false && mutated === undefined) {
      mutated = false;
    }
    if (changedFiles === undefined && item.changedFiles !== undefined) {
      changedFiles = item.changedFiles;
    }
    for (const path of item.mutatedPaths ?? []) {
      pushPath(paths, path);
    }
    if (!fileSummary && item.fileSummary) {
      fileSummary = item.fileSummary;
    }
  }

  if (mutated === undefined) {
    if ((changedFiles ?? 0) > 0 || paths.length > 0) mutated = true;
    else if (changedFiles === 0) mutated = false;
  }
  if (changedFiles === undefined && paths.length > 0) {
    changedFiles = paths.length;
  }
  if (!fileSummary) {
    fileSummary = summarizeWorkflowMutation({
      ...(mutated !== undefined ? { mutated } : {}),
      ...(changedFiles !== undefined ? { changedFiles } : {}),
      ...(paths.length > 0 ? { mutatedPaths: paths } : {}),
    });
  }

  return {
    ...(mutated !== undefined ? { mutated } : {}),
    ...(changedFiles !== undefined ? { changedFiles } : {}),
    ...(paths.length > 0 ? { mutatedPaths: paths } : {}),
    ...(fileSummary ? { fileSummary } : {}),
  };
}

export function extractWorkflowMutationEvidence(
  ...values: readonly unknown[]
): WorkflowMutationEvidence {
  return mergeWorkflowMutationEvidence(
    ...values.map((value) =>
      collectEvidence(value, 4, new WeakSet<object>(), false),
    ),
  );
}

export function summarizeWorkflowMutation(
  evidence: WorkflowMutationEvidence,
): string | undefined {
  if (evidence.fileSummary) return evidence.fileSummary;
  const paths = evidence.mutatedPaths ?? [];
  if (paths.length > 0) {
    const shown = paths.slice(0, 8).join(", ");
    const more = paths.length > 8 ? ` 等 ${paths.length} 个` : "";
    return `变更文件（${paths.length}）：${shown}${more}`;
  }
  if ((evidence.changedFiles ?? 0) > 0) {
    return `工具报告 ${evidence.changedFiles} 个文件发生变化，未提供路径。`;
  }
  if (evidence.changedFiles === 0 || evidence.mutated === false) {
    return "工具报告未发生文件变更。";
  }
  return undefined;
}

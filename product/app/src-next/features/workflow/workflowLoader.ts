/**
 * 工作区声明式 Workflow 文件加载器（纯 TS，脱离 React）。
 * 通过注入的 `WorkflowFilePort` 真实扫描 `.openlumind/workflows/*.yaml` 与 `workflows/*.yaml`。
 * 依赖边界：仅导入 `core/ipc` 与同域 `workflowParser`，零假数据。
 */

import { ipc, type IpcCommandArgs, type ProjectFileList } from "../../core/ipc";
import { parseWorkflowDefinition, type WorkflowDefinition } from "./workflowParser";

export const WORKFLOW_SCAN_DIRS = [".openlumind/workflows", "workflows"] as const;

export interface WorkflowFilePort {
  listProjectFiles(args: IpcCommandArgs<"list_project_files">): Promise<ProjectFileList>;
  readTextFile(args: IpcCommandArgs<"read_text_file">): Promise<string>;
  writeTextFile?(args: IpcCommandArgs<"write_text_file">): Promise<void>;
  createFile?(args: IpcCommandArgs<"create_file">): Promise<void>;
}

export interface LoadedWorkflowEntry {
  readonly path: string;
  readonly rel: string;
  readonly name: string;
  readonly source: string;
  readonly definition: WorkflowDefinition | null;
  readonly parseError: string | null;
}

export interface LoadWorkspaceWorkflowsResult {
  readonly workflows: readonly LoadedWorkflowEntry[];
  readonly truncated: boolean;
  readonly errors: readonly string[];
}

export interface WorkflowSourceFileBinding {
  readonly path: string;
  readonly rel?: string;
  readonly expectedContent: string;
  readonly readCurrentContent: () => Promise<string>;
}

export type WorkflowSourceFileCheckResult =
  | { readonly valid: true }
  | {
      readonly valid: false;
      readonly code: "WORKFLOW_SOURCE_CHANGED";
      readonly reason: "modified" | "unreadable";
      readonly path: string;
      readonly message: string;
    };

/**
 * 审批前与分发前逐字节核对磁盘 YAML 是否仍与加载时的内存快照一致。
 * 任一修改、删除或读取失败都作废旧确认与内存快照，禁止静默执行未批准的新内容。
 */
export async function verifyWorkflowSourceFile(
  sourceFile: WorkflowSourceFileBinding,
): Promise<WorkflowSourceFileCheckResult> {
  const label = sourceFile.rel?.trim() || sourceFile.path;
  let currentContent: string;
  try {
    currentContent = await sourceFile.readCurrentContent();
  } catch (err) {
    return {
      valid: false,
      code: "WORKFLOW_SOURCE_CHANGED",
      reason: "unreadable",
      path: sourceFile.path,
      message: `工作流文件「${label}」已删除或无法读取（${formatError(err)}），旧确认与内存快照已作废，未执行。请重新加载后再操作。`,
    };
  }
  if (currentContent !== sourceFile.expectedContent) {
    return {
      valid: false,
      code: "WORKFLOW_SOURCE_CHANGED",
      reason: "modified",
      path: sourceFile.path,
      message: `磁盘工作流文件「${label}」已修改，旧确认与内存快照已作废，未执行。请重新加载后再运行。`,
    };
  }
  return { valid: true };
}

export function createDefaultWorkflowFilePort(): WorkflowFilePort {
  return {
    listProjectFiles: (args) => ipc.files.listProjectFiles(args),
    readTextFile: (args) => ipc.files.readTextFile(args),
    writeTextFile: (args) => ipc.files.writeTextFile(args),
    createFile: (args) => ipc.files.createFile(args),
  };
}

export function isWorkflowYamlPath(relPath: string): boolean {
  const normalized = relPath.replace(/\\/g, "/").replace(/^\.\//, "");
  if (!/\.(?:ya?ml)$/i.test(normalized)) {
    return false;
  }
  return WORKFLOW_SCAN_DIRS.some((dir) => normalized.startsWith(`${dir}/`));
}

function fileStem(relPath: string): string {
  const normalized = relPath.replace(/\\/g, "/");
  const base = normalized.slice(normalized.lastIndexOf("/") + 1);
  return base.replace(/\.(?:ya?ml)$/i, "");
}

function formatError(err: unknown): string {
  if (err instanceof Error && err.message) {
    return err.message;
  }
  return String(err);
}

/**
 * 扫描并读取工作区内 `.openlumind/workflows/*.yaml` 与 `workflows/*.yaml`。
 */
export async function loadWorkspaceWorkflows(
  port: WorkflowFilePort,
  workspaceRoot: string,
  options?: { readonly limit?: number },
): Promise<LoadWorkspaceWorkflowsResult> {
  const root = workspaceRoot.trim().replace(/\/+$/, "");
  if (!root) {
    return {
      workflows: [],
      truncated: false,
      errors: ["未打开工作区，无法扫描 Workflow 文件。"],
    };
  }

  const listed = await port.listProjectFiles({
    root,
    limit: options?.limit ?? 5000,
  });

  const candidates = listed.files
    .map((file) => {
      const rel = (file.rel || file.path).replace(/\\/g, "/");
      const normalizedRel = rel.startsWith(`${root}/`) ? rel.slice(root.length + 1) : rel;
      return { path: file.path, rel: normalizedRel };
    })
    .filter((file) => isWorkflowYamlPath(file.rel))
    .sort((a, b) => a.rel.localeCompare(b.rel));

  const workflows: LoadedWorkflowEntry[] = [];
  const errors: string[] = [];

  for (const item of candidates) {
    try {
      const source = await port.readTextFile({ path: item.path });
      let definition: WorkflowDefinition | null = null;
      let parseError: string | null = null;
      try {
        definition = parseWorkflowDefinition(source);
      } catch (err) {
        parseError = formatError(err);
      }
      workflows.push({
        path: item.path,
        rel: item.rel,
        name: definition?.name || fileStem(item.rel),
        source,
        definition,
        parseError,
      });
    } catch (err) {
      errors.push(`读取 ${item.rel} 失败：${formatError(err)}`);
    }
  }

  return {
    workflows,
    truncated: listed.truncated,
    errors,
  };
}

/**
 * 生成用户显式点击「新建 Workflow 文件」时的空白模板（非默认假数据）。
 */
export function buildBlankWorkflowTemplate(rawName = "new-workflow"): string {
  const safeName = rawName
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9_-]+/g, "-")
    .replace(/^-+|-+$/g, "") || "new-workflow";
  return [
    `name: ${safeName}`,
    "description: 请填写此工作流目标",
    "writeScope: []",
    "steps:",
    "  - id: step-1",
    "    name: 请填写步骤名称",
    "    kind: run",
    '    command: "echo replace-with-real-command"',
  ].join("\n");
}

/**
 * 将新 Workflow YAML 写入 `.openlumind/workflows/<name>.yaml`。
 */
export async function createWorkflowFile(
  port: WorkflowFilePort,
  workspaceRoot: string,
  fileName: string,
  content: string,
): Promise<string> {
  const root = workspaceRoot.trim().replace(/\/+$/, "");
  if (!root) {
    throw new Error("未打开工作区，无法创建 Workflow 文件。");
  }
  const cleanName = fileName
    .trim()
    .replace(/\\/g, "/")
    .replace(/^.*\//, "")
    .replace(/[^A-Za-z0-9._-]/g, "-");
  if (!cleanName) {
    throw new Error("Workflow 文件名不能为空。");
  }
  const finalName = /\.(?:ya?ml)$/i.test(cleanName) ? cleanName : `${cleanName}.yaml`;
  const targetPath = `${root}/.openlumind/workflows/${finalName}`;

  if (port.writeTextFile) {
    await port.writeTextFile({ path: targetPath, content });
    return targetPath;
  }
  throw new Error("当前 WorkflowFilePort 未提供 writeTextFile 写入能力，无法创建文件。");
}

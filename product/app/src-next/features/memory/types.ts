/**
 * 记忆与规则管理领域类型定义与 IPC 注入端口（纯 TS，脱离 React）。
 *
 * 所有命令签名严格对齐 `core/ipc/manifest.generated.ts` 与 `src-tauri/src/mcp.rs`：
 * - `user_rules_read` / `user_rules_save` (`kind?: "rules" | "habits"`)
 * - `global_memory_read` / `global_memory_save`
 * - `personal_memory_dir` / `auto_memory_dir`
 * - `session_memory_read` / `session_memory_write` / `session_memory_delete`
 * - `read_dir` / `read_text_file` / `write_text_file_if_unchanged` / `delete_path` / `register_workspace_root`
 *
 * 依赖边界：仅依赖 `core/ipc` 类型。
 */

import type { DirEntry, JsonValue } from "../../core/ipc";

export type MemoryScope = "global" | "project" | "session";
export type MemoryScopeFilter = "all" | "global" | "project";
export type RuleScope = "global" | "project";
export type UserRuleKind = "rules" | "habits";
export type MemoryRulesTab = "memories" | "rules";

export interface MemoryEntry {
  readonly id: string;
  readonly name: string;
  readonly title: string;
  readonly scope: MemoryScope;
  readonly filePath: string;
  readonly content: string;
  readonly bytes: number;
  readonly isIndex: boolean;
  readonly readonly: boolean;
  readonly updatedAt?: number;
}

export interface RuleDocument {
  readonly id: string;
  readonly name: string;
  readonly relativePath: string;
  readonly scope: RuleScope;
  readonly kind?: UserRuleKind;
  readonly filePath: string;
  readonly content: string;
  readonly bytes: number;
  readonly exists: boolean;
  readonly readonly: boolean;
}

export interface MemoryCredentialScanResult {
  readonly blocked: boolean;
  readonly category: string | null;
  readonly reason: string | null;
}

export interface MemoryStoreState {
  readonly workspaceRoot: string;
  readonly personalMemoryDir: string;
  readonly projectMemoryDir: string;
  readonly memories: readonly MemoryEntry[];
  readonly rules: readonly RuleDocument[];
  readonly activeTab: MemoryRulesTab;
  readonly scopeFilter: MemoryScopeFilter;
  readonly searchQuery: string;
  readonly selectedMemoryId: string | null;
  readonly selectedRuleId: string | null;
  readonly loading: boolean;
  readonly saving: boolean;
  readonly error: string | null;
  readonly notice: string | null;
  readonly lastCredentialBlock: MemoryCredentialScanResult | null;
  readonly lastLoadedAt: number | null;
}

export interface CreateMemoryInput {
  readonly scope: "global" | "project";
  readonly filename: string;
  readonly content: string;
}

/**
 * 记忆与规则管理 IPC 端口（全量依赖注入，便于 Node 单测与桌面运行解耦）。
 */
export interface MemoryIpcPort {
  readonly unavailableReason?: string;
  userRulesRead(args?: { kind?: string | null }): Promise<JsonValue>;
  userRulesSave(args: { text: string; kind?: string | null; expectedContent: string }): Promise<string>;
  globalMemoryRead(): Promise<JsonValue>;
  globalMemorySave(args: { text: string; expectedContent: string }): Promise<string>;
  personalMemoryDir(): Promise<string>;
  autoMemoryDir(args: { project: string }): Promise<string>;
  sessionMemoryRead?(args: { project: string; sessionId: string }): Promise<string | null>;
  sessionMemoryWrite?(args: { project: string; sessionId: string; markdown: string }): Promise<void>;
  sessionMemoryDelete?(args: { project: string; sessionId: string }): Promise<void>;
  readDir(args: { path: string }): Promise<DirEntry[]>;
  readTextFile(args: { path: string }): Promise<string>;
  writeTextFile(args: { path: string; content: string; expectedContent: string | null }): Promise<void>;
  deletePath(args: { path: string }): Promise<void>;
  registerWorkspaceRoot?(args: { path: string }): Promise<void>;
}

export interface MemoryStoreOptions {
  readonly port?: MemoryIpcPort;
  readonly workspaceRoot?: string;
  readonly scanCredential?: (text: unknown) => MemoryCredentialScanResult;
}

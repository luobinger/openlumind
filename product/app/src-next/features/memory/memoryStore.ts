/**
 * 真实记忆与规则管理状态容器（纯 TS，脱离 React）。
 *
 * 兼容 `useSyncExternalStore` + `DisposableStore`，通过 `MemoryIpcPort` 依赖注入对接真实 Rust IPC：
 * - 全局记忆索引：`global_memory_read` / `global_memory_save`（`~/.openlumind/memory/MEMORY.md`）
 * - 全局记忆目录：`personal_memory_dir` + `read_dir` / `read_text_file` / `write_text_file_if_unchanged` / `delete_path`
 * - 项目自动记忆目录：`auto_memory_dir({ project })` + `read_dir` / `read_text_file` / `write_text_file_if_unchanged` / `delete_path`
 * - 会话记忆：`session_memory_read` / `session_memory_write` / `session_memory_delete`
 * - 用户规则/习惯：`user_rules_read({ kind })` / `user_rules_save({ kind, text })`
 * - 项目规则文件：工作区下 `AGENTS.md` / `CLAUDE.md` / `.cursorrules` / `.github/copilot-instructions.md`
 *
 * 安全铁律：
 * - 写入前强制执行 `scanMemoryCredential`，命中明文密钥（`sk-`、`ghp_`、PEM 等）一律拒绝写入；
 * - 严禁返回假记忆条目或假规则内容，IPC 失败必须显式写入 `error`。
 *
 * 依赖边界：仅依赖 `core/ipc` 与 `shared/disposable`。
 */

import { ipc, type DirEntry, type JsonObject, type JsonValue } from "../../core/ipc";
import { DisposableStore, toDisposable, type Disposable } from "../../shared/disposable";
import { scanMemoryCredential } from "./credentialGuard";
import type {
  CreateMemoryInput,
  MemoryCredentialScanResult,
  MemoryEntry,
  MemoryIpcPort,
  MemoryRulesTab,
  MemoryScope,
  MemoryScopeFilter,
  MemoryStoreOptions,
  MemoryStoreState,
  RuleDocument,
  UserRuleKind,
} from "./types";

export const MAX_MEMORY_BYTES = 64 * 1024;
export const MAX_RULES_BYTES = 64 * 1024;
export const GLOBAL_MEMORY_INDEX_ID = "global:MEMORY.md";

/**
 * 与 `src-tauri/src/mcp.rs:3436` 对齐的项目规则文件白名单。
 */
export const PROJECT_RULE_CANDIDATES: ReadonlyArray<{
  readonly relativePath: string;
  readonly name: string;
}> = [
  { relativePath: "AGENTS.md", name: "AGENTS.md" },
  { relativePath: "CLAUDE.md", name: "CLAUDE.md" },
  { relativePath: ".cursorrules", name: ".cursorrules" },
  {
    relativePath: ".github/copilot-instructions.md",
    name: "copilot-instructions.md",
  },
];

const USER_RULE_DOCS: ReadonlyArray<{
  readonly kind: UserRuleKind;
  readonly name: string;
  readonly relativePath: string;
}> = [
  { kind: "rules", name: "全局规则 (rules.md)", relativePath: "rules.md" },
  { kind: "habits", name: "用户习惯 (habits.md)", relativePath: "habits.md" },
];

const ALLOWED_PROJECT_RULE_PATHS = new Set(
  PROJECT_RULE_CANDIDATES.map((item) => item.relativePath),
);

function byteLength(text: string): number {
  return new TextEncoder().encode(text).byteLength;
}

function isJsonObject(value: unknown): value is JsonObject {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function normalizeDir(dir: string): string {
  return dir.replace(/\\/g, "/").replace(/\/+$/, "");
}

function joinPath(base: string, seg: string): string {
  const cleanBase = normalizeDir(base);
  const cleanSeg = seg.replace(/\\/g, "/").replace(/^\/+/, "");
  return cleanBase ? `${cleanBase}/${cleanSeg}` : cleanSeg;
}

function toErrorMessage(error: unknown): string {
  if (error instanceof Error && error.message.trim()) {
    return error.message;
  }
  return String(error || "未知错误");
}

function extractTitleFromMarkdown(markdown: string, fallback: string): string {
  const lines = String(markdown ?? "").split(/\r?\n/);
  for (const raw of lines) {
    const line = raw.trim();
    if (!line || line === "---") {
      continue;
    }
    const heading = line.match(/^#{1,3}\s+(.+)$/);
    if (heading?.[1]) {
      return heading[1].trim();
    }
  }
  return fallback.replace(/\.md$/i, "");
}

function parseDocPayload(raw: JsonValue): { path: string; text: string } {
  if (!isJsonObject(raw) || typeof raw.path !== "string" || !raw.path.trim() || typeof raw.text !== "string") {
    throw new Error("宿主未返回有效的文档路径和正文。");
  }
  return { path: raw.path, text: raw.text };
}

/**
 * 校验记忆文件名：与 Rust `files.rs::is_safe_md_filename` 对齐，只收安全单段 `.md` 文件名。
 */
export function validateMemoryFilename(rawName: string): string | null {
  const trimmed = rawName.trim();
  if (!trimmed) {
    return "记忆文件名不能为空。";
  }
  if (trimmed === "." || trimmed === "..") {
    return "记忆文件名不能为 . 或 ..。";
  }
  if (trimmed.startsWith(".")) {
    return "记忆文件名不能以 . 开头。";
  }
  if (/[\\/\0]/.test(trimmed)) {
    return "记忆文件名不能包含路径分隔符或控制字符。";
  }
  if (!/\.md$/i.test(trimmed)) {
    return "记忆文件必须以 .md 结尾。";
  }
  if (trimmed.length > 120) {
    return "记忆文件名过长（上限 120 字符）。";
  }
  return null;
}

/**
 * 创建真实对接 `core/ipc` 的默认记忆与规则端口。
 */
export function createDefaultMemoryIpcPort(): MemoryIpcPort {
  return {
    userRulesRead: (args) => ipc.mcp.userRulesRead(args),
    userRulesSave: (args) => ipc.mcp.userRulesSave(args),
    globalMemoryRead: () => ipc.mcp.globalMemoryRead(),
    globalMemorySave: (args) => ipc.mcp.globalMemorySave(args),
    personalMemoryDir: () => ipc.mcp.personalMemoryDir(),
    autoMemoryDir: (args) => ipc.mcp.autoMemoryDir(args),
    sessionMemoryRead: (args) => ipc.mcp.sessionMemoryRead(args),
    sessionMemoryWrite: (args) => ipc.mcp.sessionMemoryWrite(args),
    sessionMemoryDelete: (args) => ipc.mcp.sessionMemoryDelete(args),
    readDir: (args) => ipc.files.readDir(args),
    readTextFile: (args) => ipc.files.readTextFile(args),
    // 列表可能漏掉不可读的文件。null 必须直达 Rust 的 atomic_create_text。
    writeTextFile: (args) => ipc.files.writeTextFileIfUnchanged(args),
    deletePath: (args) => ipc.files.deletePath(args),
    registerWorkspaceRoot: (args) => ipc.files.registerWorkspaceRoot(args),
  };
}

export function createUnavailableMemoryIpcPort(): MemoryIpcPort {
  const unavailableReason = "记忆与规则需要 OpenLumind 桌面端。网页预览无法读取或修改本机文件。";
  const unavailable = async (): Promise<never> => { throw new Error(unavailableReason); };
  return {
    unavailableReason,
    userRulesRead: unavailable,
    userRulesSave: unavailable,
    globalMemoryRead: unavailable,
    globalMemorySave: unavailable,
    personalMemoryDir: unavailable,
    autoMemoryDir: unavailable,
    readDir: unavailable,
    readTextFile: unavailable,
    writeTextFile: unavailable,
    deletePath: unavailable,
  };
}

function createInitialState(workspaceRoot: string): MemoryStoreState {
  return {
    workspaceRoot,
    personalMemoryDir: "",
    projectMemoryDir: "",
    memories: [],
    rules: [],
    activeTab: "memories",
    scopeFilter: "all",
    searchQuery: "",
    selectedMemoryId: null,
    selectedRuleId: null,
    loading: false,
    saving: false,
    error: null,
    notice: null,
    lastCredentialBlock: null,
    lastLoadedAt: null,
  };
}

export class MemoryStore implements Disposable {
  private readonly port: MemoryIpcPort;
  private readonly scanFn: (text: unknown) => MemoryCredentialScanResult;
  private readonly listeners = new Set<() => void>();
  private readonly disposables = new DisposableStore();
  private state: MemoryStoreState;
  private generation = 0;

  get unavailableReason(): string | undefined {
    return this.port.unavailableReason;
  }

  constructor(options: MemoryStoreOptions = {}) {
    this.port = options.port ?? createDefaultMemoryIpcPort();
    this.scanFn = options.scanCredential ?? scanMemoryCredential;
    this.state = createInitialState(normalizeDir(options.workspaceRoot ?? ""));

    this.disposables.add(
      toDisposable(() => {
        this.listeners.clear();
      }),
    );
  }

  dispose(): void {
    this.generation++;
    this.disposables.dispose();
  }

  readonly getSnapshot = (): MemoryStoreState => this.state;

  readonly subscribe = (listener: () => void): (() => void) => {
    if (this.disposables.isDisposed) {
      return () => {};
    }
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  };

  private emit(patch: Partial<MemoryStoreState>): void {
    this.state = { ...this.state, ...patch };
    for (const listener of Array.from(this.listeners)) {
      listener();
    }
  }

  setWorkspaceRoot(root: string): void {
    const next = normalizeDir(root.trim());
    if (next === this.state.workspaceRoot) {
      return;
    }
    // Project entries reuse ids such as project:AGENTS.md. Invalidate even A → B → A
    // so neither the editor nor a late write acknowledgement can cross roots.
    this.generation++;
    this.emit({ ...createInitialState(next), activeTab: this.state.activeTab });
  }

  setActiveTab(tab: MemoryRulesTab): void {
    if (tab === this.state.activeTab) {
      return;
    }
    this.emit({ activeTab: tab, error: null, notice: null });
  }

  setScopeFilter(filter: MemoryScopeFilter): void {
    if (filter === this.state.scopeFilter) {
      return;
    }
    this.emit({ scopeFilter: filter });
  }

  setSearchQuery(query: string): void {
    if (query === this.state.searchQuery) {
      return;
    }
    this.emit({ searchQuery: query });
  }

  selectMemory(id: string | null): void {
    if (id === this.state.selectedMemoryId) {
      return;
    }
    this.emit({ selectedMemoryId: id, error: null, notice: null, lastCredentialBlock: null });
  }

  selectRule(id: string | null): void {
    if (id === this.state.selectedRuleId) {
      return;
    }
    this.emit({ selectedRuleId: id, error: null, notice: null, lastCredentialBlock: null });
  }

  clearMessages(): void {
    this.emit({ error: null, notice: null, lastCredentialBlock: null });
  }

  scanCredentials(text: unknown): MemoryCredentialScanResult {
    return this.scanFn(text);
  }

  getFilteredMemories(): readonly MemoryEntry[] {
    const q = this.state.searchQuery.trim().toLowerCase();
    return this.state.memories.filter((item) => {
      if (this.state.scopeFilter !== "all" && item.scope !== this.state.scopeFilter) {
        return false;
      }
      if (!q) {
        return true;
      }
      return (
        item.name.toLowerCase().includes(q) ||
        item.title.toLowerCase().includes(q) ||
        item.content.toLowerCase().includes(q)
      );
    });
  }

  getFilteredRules(): readonly RuleDocument[] {
    const q = this.state.searchQuery.trim().toLowerCase();
    return this.state.rules.filter((item) => {
      if (this.state.scopeFilter !== "all" && item.scope !== this.state.scopeFilter) {
        return false;
      }
      if (!q) {
        return true;
      }
      return (
        item.name.toLowerCase().includes(q) ||
        item.relativePath.toLowerCase().includes(q) ||
        item.content.toLowerCase().includes(q)
      );
    });
  }

  private rejectIfCredentialDetected(text: string): boolean {
    const scan = this.scanFn(text);
    if (!scan.blocked) {
      return false;
    }
    this.emit({
      error: scan.reason ?? "检测到疑似凭据，已拒绝写入。",
      notice: null,
      lastCredentialBlock: scan,
    });
    return true;
  }

  private async scanMemoryDirectory(
    dirPath: string,
    scope: "global" | "project",
  ): Promise<{ entries: MemoryEntry[]; error: string | null }> {
    const cleanDir = normalizeDir(dirPath);
    if (!cleanDir) {
      return { entries: [], error: null };
    }

    let dirItems: DirEntry[];
    try {
      dirItems = await this.port.readDir({ path: cleanDir });
    } catch (error) {
      return { entries: [], error: toErrorMessage(error) };
    }

    const entries: MemoryEntry[] = [];
    const errors: string[] = [];
    for (const item of dirItems) {
      if (item.is_dir || item.name.startsWith(".") || !/\.md$/i.test(item.name)) {
        continue;
      }
      // 大小写不敏感的文件系统可能返回 Memory.MD。专用读取失败时也不能让
      // 同一索引经普通扫描再次变成可编辑、可删除的条目。
      if (scope === "global" && item.name.toUpperCase() === "MEMORY.MD") {
        continue;
      }
      const filePath = item.path || joinPath(cleanDir, item.name);
      try {
        const content = await this.port.readTextFile({ path: filePath });
        entries.push({
          id: `${scope}:${item.name}`,
          name: item.name,
          title: extractTitleFromMarkdown(content, item.name),
          scope,
          filePath,
          content,
          bytes: byteLength(content),
          isIndex: item.name.toUpperCase() === "MEMORY.MD",
          readonly: false,
        });
      } catch (error) {
        errors.push(item.name + "：" + toErrorMessage(error));
      }
    }

    entries.sort((a, b) => {
      if (a.isIndex !== b.isIndex) {
        return a.isIndex ? -1 : 1;
      }
      return a.name.localeCompare(b.name);
    });
    return { entries, error: errors.join("；") || null };
  }

  /**
   * 真实加载全局记忆索引、个人记忆目录、项目自动记忆目录与用户/项目规则文件。
   */
  async loadAll(): Promise<void> {
    if (this.disposables.isDisposed || this.state.saving) return;
    if (this.unavailableReason) {
      this.emit({ error: this.unavailableReason });
      return;
    }
    const generation = ++this.generation;
    const { workspaceRoot } = this.state;
    this.emit({ loading: true, error: null });

    const errors: string[] = [];
    const memories: MemoryEntry[] = [];
    const rules: RuleDocument[] = [];
    let personalMemoryDir = "";
    let projectMemoryDir = "";

    // 1. 全局常驻记忆索引 MEMORY.md
    try {
      const globalRaw = await this.port.globalMemoryRead();
      const parsed = parseDocPayload(globalRaw);
      memories.push({
        id: GLOBAL_MEMORY_INDEX_ID,
        name: "MEMORY.md",
        title: extractTitleFromMarkdown(parsed.text, "全局记忆索引"),
        scope: "global",
        filePath: parsed.path,
        content: parsed.text,
        bytes: byteLength(parsed.text),
        isIndex: true,
        readonly: false,
      });
    } catch (error) {
      errors.push(`读取全局记忆索引失败：${toErrorMessage(error)}`);
    }

    // 2. 个人记忆目录 ~/.openlumind/memory/*.md
    try {
      personalMemoryDir = normalizeDir(String(await this.port.personalMemoryDir()));
      if (personalMemoryDir) {
        const scanned = await this.scanMemoryDirectory(personalMemoryDir, "global");
        memories.push(...scanned.entries);
        if (scanned.error) {
          errors.push(`扫描全局记忆目录失败：${scanned.error}`);
        }
      }
    } catch (error) {
      errors.push(`获取个人记忆目录失败：${toErrorMessage(error)}`);
    }

    // 3. 项目自动记忆目录 ~/.openlumind/projects/<slug>/memory/*.md
    if (generation !== this.generation) return;
    if (workspaceRoot) {
      try {
        projectMemoryDir = normalizeDir(
          String(await this.port.autoMemoryDir({ project: workspaceRoot })),
        );
        if (projectMemoryDir) {
          const scanned = await this.scanMemoryDirectory(projectMemoryDir, "project");
          memories.push(...scanned.entries);
          if (scanned.error) {
            errors.push(`扫描项目记忆目录失败：${scanned.error}`);
          }
        }
      } catch (error) {
        errors.push(`获取项目记忆目录失败：${toErrorMessage(error)}`);
      }
    }

    // 4. 用户级规则与习惯（~/.openlumind/rules.md & habits.md）
    for (const spec of USER_RULE_DOCS) {
      try {
        const raw = await this.port.userRulesRead({ kind: spec.kind });
        const parsed = parseDocPayload(raw);
        rules.push({
          id: `user:${spec.kind}`,
          name: spec.name,
          relativePath: spec.relativePath,
          scope: "global",
          kind: spec.kind,
          filePath: parsed.path,
          content: parsed.text,
          bytes: byteLength(parsed.text),
          exists: true,
          readonly: false,
        });
      } catch (error) {
        errors.push(`读取 ${spec.relativePath} 失败：${toErrorMessage(error)}`);
      }
    }

    // 5. 项目级规则文件（只读探测真实存在的文件，绝不伪造）
    if (generation !== this.generation) return;
    if (workspaceRoot) {
      for (const spec of PROJECT_RULE_CANDIDATES) {
        const filePath = joinPath(workspaceRoot, spec.relativePath);
        try {
          const content = await this.port.readTextFile({ path: filePath });
          rules.push({
            id: `project:${spec.relativePath}`,
            name: spec.name,
            relativePath: spec.relativePath,
            scope: "project",
            filePath,
            content,
            bytes: byteLength(content),
            exists: true,
            readonly: false,
          });
        } catch (error) {
          const reason = toErrorMessage(error);
          if (!/^(文件不存在：|ENOENT\b)/.test(reason)) {
            errors.push("读取 " + spec.relativePath + " 失败：" + reason);
          }
        }
      }
    }

    if (generation !== this.generation) return;
    const nextSelectedMemoryId =
      this.state.selectedMemoryId && memories.some((m) => m.id === this.state.selectedMemoryId)
        ? this.state.selectedMemoryId
        : (memories[0]?.id ?? null);
    const nextSelectedRuleId =
      this.state.selectedRuleId && rules.some((r) => r.id === this.state.selectedRuleId)
        ? this.state.selectedRuleId
        : (rules[0]?.id ?? null);

    this.emit({
      personalMemoryDir,
      projectMemoryDir,
      memories,
      rules,
      selectedMemoryId: nextSelectedMemoryId,
      selectedRuleId: nextSelectedRuleId,
      loading: false,
      error: errors.length > 0 ? errors.join("；") : null,
      lastLoadedAt: Date.now(),
    });
  }

  /**
   * 新建记忆 `.md` 文件（写前强校验文件名 + 凭据扫描 + 64KB 字节上限）。
   */
  async createMemory(input: CreateMemoryInput): Promise<boolean> {
    const rawName = input.filename.trim();
    const normalizedName = rawName && !/\.md$/i.test(rawName) ? `${rawName}.md` : rawName;
    const nameError = validateMemoryFilename(normalizedName);
    if (nameError) {
      this.emit({ error: nameError, notice: null });
      return false;
    }

    if (input.scope === "global" && normalizedName.toUpperCase() === "MEMORY.MD") {
      this.emit({ error: "MEMORY.md 是全局记忆索引，请刷新后在索引中编辑。", notice: null });
      return false;
    }
    if (this.rejectIfCredentialDetected(input.content)) {
      return false;
    }

    const size = byteLength(input.content);
    if (size > MAX_MEMORY_BYTES) {
      this.emit({
        error: `记忆内容过大（${size} 字节，上限 ${MAX_MEMORY_BYTES} 字节）。`,
        notice: null,
      });
      return false;
    }

    const targetDir =
      input.scope === "project" ? this.state.projectMemoryDir : this.state.personalMemoryDir;
    if (!targetDir) {
      this.emit({
        error:
          input.scope === "project"
            ? "未配置项目工作区，无法确定项目记忆目录。"
            : "无法确定个人记忆目录，请先刷新加载。",
        notice: null,
      });
      return false;
    }

    const newId = `${input.scope}:${normalizedName}`;
    if (this.state.memories.some((m) => m.id === newId)) {
      this.emit({
        error: `记忆文件「${normalizedName}」已存在，请直接编辑或换一个文件名。`,
        notice: null,
      });
      return false;
    }

    const filePath = joinPath(targetDir, normalizedName);
    if (this.state.saving || this.state.loading || this.disposables.isDisposed) return false;
    const generation = this.generation;
    this.emit({ saving: true, error: null, notice: null, lastCredentialBlock: null });
    try {
      await this.port.writeTextFile({ path: filePath, content: input.content, expectedContent: null });
      if (generation !== this.generation) return false;
      const createdEntry: MemoryEntry = {
        id: newId,
        name: normalizedName,
        title: extractTitleFromMarkdown(input.content, normalizedName),
        scope: input.scope,
        filePath,
        content: input.content,
        bytes: size,
        isIndex: normalizedName.toUpperCase() === "MEMORY.MD",
        readonly: false,
      };
      this.emit({
        saving: false,
        memories: [...this.state.memories, createdEntry],
        selectedMemoryId: newId,
        notice: `已创建记忆「${normalizedName}」。`,
      });
      return true;
    } catch (error) {
      if (generation !== this.generation) return false;
      this.emit({
        saving: false,
        error: `创建记忆失败：${toErrorMessage(error)}`,
      });
      return false;
    }
  }

  /**
   * 保存已有记忆条目（写前强制凭据扫描与体积限制）。
   */
  async saveMemory(id: string, content: string): Promise<boolean> {
    const target = this.state.memories.find((m) => m.id === id);
    if (!target) {
      this.emit({ error: `未找到记忆条目：${id}`, notice: null });
      return false;
    }
    if (target.readonly) {
      this.emit({ error: `记忆条目「${target.name}」为只读，无法修改。`, notice: null });
      return false;
    }

    if (this.rejectIfCredentialDetected(content)) {
      return false;
    }

    const size = byteLength(content);
    if (size > MAX_MEMORY_BYTES) {
      this.emit({
        error: `记忆内容过大（${size} 字节，上限 ${MAX_MEMORY_BYTES} 字节）。`,
        notice: null,
      });
      return false;
    }

    if (this.state.saving || this.state.loading || this.disposables.isDisposed) return false;
    const generation = this.generation;
    this.emit({ saving: true, error: null, notice: null, lastCredentialBlock: null });
    try {
      if (target.id === GLOBAL_MEMORY_INDEX_ID) {
        await this.port.globalMemorySave({ text: content, expectedContent: target.content });
      } else {
        await this.port.writeTextFile({ path: target.filePath, content, expectedContent: target.content });
      }
      if (generation !== this.generation) return false;
      const nextMemories = this.state.memories.map((m) =>
        m.id === id
          ? {
              ...m,
              content,
              bytes: size,
              title: target.isIndex ? m.title : extractTitleFromMarkdown(content, m.name),
            }
          : m,
      );
      this.emit({
        saving: false,
        memories: nextMemories,
        notice: `已保存记忆「${target.name}」。`,
      });
      return true;
    } catch (error) {
      if (generation !== this.generation) return false;
      this.emit({
        saving: false,
        error: `保存记忆失败：${toErrorMessage(error)}`,
      });
      return false;
    }
  }

  /**
   * 删除记忆文件；核心索引 `MEMORY.md` 按 Rust 约定禁止删除（请清空保存）。
   */
  async deleteMemory(id: string): Promise<boolean> {
    const target = this.state.memories.find((m) => m.id === id);
    if (!target) {
      this.emit({ error: `未找到记忆条目：${id}`, notice: null });
      return false;
    }
    if (target.id === GLOBAL_MEMORY_INDEX_ID) {
      this.emit({
        error: "全局常驻索引 MEMORY.md 不可删除，如需重置请清空内容后保存。",
        notice: null,
      });
      return false;
    }

    if (this.state.saving || this.state.loading || this.disposables.isDisposed) return false;
    const generation = this.generation;
    this.emit({ saving: true, error: null, notice: null });
    try {
      await this.port.deletePath({ path: target.filePath });
      if (generation !== this.generation) return false;
      const nextMemories = this.state.memories.filter((m) => m.id !== id);
      const nextSelected =
        this.state.selectedMemoryId === id ? (nextMemories[0]?.id ?? null) : this.state.selectedMemoryId;
      this.emit({
        saving: false,
        memories: nextMemories,
        selectedMemoryId: nextSelected,
        notice: `已删除记忆「${target.name}」。`,
      });
      return true;
    } catch (error) {
      if (generation !== this.generation) return false;
      this.emit({
        saving: false,
        error: `删除记忆失败：${toErrorMessage(error)}`,
      });
      return false;
    }
  }

  /**
   * 保存规则文件（用户级走 `user_rules_save`，项目级走 `write_text_file_if_unchanged`；写前强制凭据扫描）。
   */
  async saveRule(id: string, content: string): Promise<boolean> {
    const target = this.state.rules.find((r) => r.id === id);
    if (!target) {
      this.emit({ error: `未找到规则文件：${id}`, notice: null });
      return false;
    }
    if (target.readonly) {
      this.emit({ error: `规则文件「${target.name}」为只读。`, notice: null });
      return false;
    }

    if (this.rejectIfCredentialDetected(content)) {
      return false;
    }

    const size = byteLength(content);
    if (size > MAX_RULES_BYTES) {
      this.emit({
        error: `规则内容过大（${size} 字节，上限 ${MAX_RULES_BYTES} 字节）。`,
        notice: null,
      });
      return false;
    }

    if (this.state.saving || this.state.loading || this.disposables.isDisposed) return false;
    const generation = this.generation;
    this.emit({ saving: true, error: null, notice: null, lastCredentialBlock: null });
    try {
      if (target.scope === "global" && target.kind) {
        await this.port.userRulesSave({ kind: target.kind, text: content, expectedContent: target.content });
      } else {
        await this.port.writeTextFile({ path: target.filePath, content, expectedContent: target.content });
      }
      if (generation !== this.generation) return false;
      const nextRules = this.state.rules.map((r) =>
        r.id === id ? { ...r, content, bytes: size, exists: true } : r,
      );
      this.emit({
        saving: false,
        rules: nextRules,
        notice: `已保存规则「${target.relativePath}」。`,
      });
      return true;
    } catch (error) {
      if (generation !== this.generation) return false;
      this.emit({
        saving: false,
        error: `保存规则失败：${toErrorMessage(error)}`,
      });
      return false;
    }
  }

  /**
   * 创建受白名单约束的项目级规则文件（如 `AGENTS.md` / `CLAUDE.md` / `.cursorrules`）。
   */
  async createProjectRule(relativePath: string, content: string): Promise<boolean> {
    if (!this.state.workspaceRoot) {
      this.emit({ error: "未打开项目工作区，无法创建项目规则文件。", notice: null });
      return false;
    }
    if (!ALLOWED_PROJECT_RULE_PATHS.has(relativePath)) {
      this.emit({
        error: `不支持的项目规则路径：${relativePath}`,
        notice: null,
      });
      return false;
    }
    if (this.rejectIfCredentialDetected(content)) {
      return false;
    }
    const size = byteLength(content);
    if (size > MAX_RULES_BYTES) {
      this.emit({
        error: `规则内容过大（${size} 字节，上限 ${MAX_RULES_BYTES} 字节）。`,
        notice: null,
      });
      return false;
    }

    const filePath = joinPath(this.state.workspaceRoot, relativePath);
    const id = `project:${relativePath}`;
    const spec = PROJECT_RULE_CANDIDATES.find((item) => item.relativePath === relativePath);

    if (this.state.saving || this.state.loading || this.disposables.isDisposed) return false;
    const generation = this.generation;
    this.emit({ saving: true, error: null, notice: null, lastCredentialBlock: null });
    try {
      await this.port.writeTextFile({ path: filePath, content, expectedContent: null });
      if (generation !== this.generation) return false;
      const doc: RuleDocument = {
        id,
        name: spec?.name ?? relativePath,
        relativePath,
        scope: "project",
        filePath,
        content,
        bytes: size,
        exists: true,
        readonly: false,
      };
      const existingIdx = this.state.rules.findIndex((r) => r.id === id);
      if (generation !== this.generation) return false;
      const nextRules =
        existingIdx >= 0
          ? this.state.rules.map((r, idx) => (idx === existingIdx ? doc : r))
          : [...this.state.rules, doc];
      this.emit({
        saving: false,
        rules: nextRules,
        selectedRuleId: id,
        activeTab: "rules",
        notice: `已保存项目规则「${relativePath}」。`,
      });
      return true;
    } catch (error) {
      if (generation !== this.generation) return false;
      this.emit({
        saving: false,
        error: `创建项目规则失败：${toErrorMessage(error)}`,
      });
      return false;
    }
  }

  /**
   * 写入单会话记忆（同样受凭据扫描门控拦截）。
   */
  async writeSessionMemory(project: string, sessionId: string, markdown: string): Promise<boolean> {
    if (!this.port.sessionMemoryWrite) {
      this.emit({ error: "当前端口未提供 session_memory_write。", notice: null });
      return false;
    }
    if (this.rejectIfCredentialDetected(markdown)) {
      return false;
    }
    try {
      await this.port.sessionMemoryWrite({ project, sessionId, markdown });
      this.emit({ notice: `已保存会话 ${sessionId} 的记忆。`, error: null });
      return true;
    } catch (error) {
      this.emit({ error: `保存会话记忆失败：${toErrorMessage(error)}`, notice: null });
      return false;
    }
  }

  async readSessionMemory(project: string, sessionId: string): Promise<string | null> {
    if (!this.port.sessionMemoryRead) {
      return null;
    }
    return await this.port.sessionMemoryRead({ project, sessionId });
  }

  async deleteSessionMemory(project: string, sessionId: string): Promise<boolean> {
    if (!this.port.sessionMemoryDelete) {
      this.emit({ error: "当前端口未提供 session_memory_delete。", notice: null });
      return false;
    }
    try {
      await this.port.sessionMemoryDelete({ project, sessionId });
      this.emit({ notice: `已删除会话 ${sessionId} 的记忆。`, error: null });
      return true;
    } catch (error) {
      this.emit({ error: `删除会话记忆失败：${toErrorMessage(error)}`, notice: null });
      return false;
    }
  }

  getScopeLabel(scope: MemoryScope): string {
    if (scope === "global") return "全局";
    if (scope === "project") return "项目";
    return "会话";
  }
}

export function createMemoryStore(options: MemoryStoreOptions = {}): MemoryStore {
  return new MemoryStore(options);
}

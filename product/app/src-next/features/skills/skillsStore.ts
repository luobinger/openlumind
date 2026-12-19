/**
 * Skills 技能中心状态存储（纯 TS，脱离 React）。
 * 兼容 `useSyncExternalStore`，通过 `SkillsIpcPort` 依赖注入对接 `core/ipc`。
 * 依赖边界：仅依赖 `core/ipc` 与 `shared/disposable`；禁止依赖 React 或其他 `features/*`。
 */

import { ipc } from "../../core/ipc";
import type { DirEntry, PluginUserConfigSnapshot } from "../../core/ipc";
import { DisposableStore, type Disposable } from "../../shared/disposable";

export type SkillScope = "user" | "project";

export interface SkillEntry {
  readonly id: string;
  readonly name: string;
  readonly displayName: string;
  readonly description: string;
  readonly scope: SkillScope;
  readonly dirPath: string;
  readonly filePath: string;
  readonly rel: string;
  readonly readonly: boolean;
}

export interface SkillsStoreState {
  readonly skillsDir: string;
  readonly workspaceRoot: string;
  readonly skills: readonly SkillEntry[];
  readonly selectedId: string | null;
  readonly content: string;
  readonly contentLoading: boolean;
  readonly scanning: boolean;
  readonly saving: boolean;
  readonly error: string | null;
  readonly notice: string | null;
  readonly lastScannedAt: number | null;
}

export interface SkillsIpcPort {
  skillsDir(): Promise<string>;
  readDir(args: { path: string }): Promise<DirEntry[]>;
  readTextFile(args: { path: string }): Promise<string>;
  writeFile(args: { name: string; rel: string; text: string }): Promise<string>;
  deleteSkill(args: { name: string }): Promise<string>;
  registerWorkspaceRoot?(args: { path: string }): Promise<void>;
  pluginUserConfigRead?(): Promise<PluginUserConfigSnapshot>;
}

export function createDefaultSkillsIpcPort(): SkillsIpcPort {
  return {
    skillsDir: () => ipc.mcp.skillsDir(),
    readDir: (args) => ipc.files.readDir(args),
    readTextFile: (args) => ipc.files.readTextFile(args),
    writeFile: (args) => ipc.mcp.skillsWriteFile(args),
    deleteSkill: (args) => ipc.mcp.skillsDelete(args),
    registerWorkspaceRoot: (args) => ipc.files.registerWorkspaceRoot(args),
    pluginUserConfigRead: () => ipc.mcp.pluginUserConfigRead(),
  };
}

function joinPath(base: string, seg: string): string {
  const cleanBase = base.replace(/\\/g, "/").replace(/\/+$/, "");
  const cleanSeg = seg.replace(/\\/g, "/").replace(/^\/+/, "");
  return cleanBase ? `${cleanBase}/${cleanSeg}` : cleanSeg;
}

function toErrorMessage(error: unknown): string {
  if (error instanceof Error && error.message.trim()) {
    return error.message;
  }
  return String(error || "未知错误");
}

/**
 * 校验 Skill 目录名（与 Rust `mcp.rs::skill_segment` 一致：只收单段安全名）。
 */
export function validateSkillName(name: string): string | null {
  const trimmed = name.trim();
  if (!trimmed) {
    return "Skill 名称不能为空。";
  }
  if (trimmed === "." || trimmed === "..") {
    return "Skill 名称不能为 . 或 ..。";
  }
  if (trimmed.startsWith(".")) {
    return "Skill 名称不能以 . 开头。";
  }
  if (/[\\/\0]/.test(trimmed)) {
    return "Skill 名称不能包含斜杠或控制字符。";
  }
  if (/\s/.test(trimmed)) {
    return "Skill 名称建议使用小写字母、数字和连字符（不含空格）。";
  }
  return null;
}

/**
 * 从 SKILL.md YAML frontmatter 提取 name 与 description（零外部依赖）。
 */
export function parseSkillFrontmatter(markdown: string): {
  name: string;
  description: string;
} {
  const text = String(markdown ?? "");
  const match = text.match(/^---\r?\n([\s\S]*?)\r?\n---/);
  if (!match) {
    return { name: "", description: "" };
  }
  const block = match[1] ?? "";
  let name = "";
  let description = "";

  for (const line of block.split(/\r?\n/)) {
    const kv = line.match(/^([A-Za-z0-9_-]+)\s*:\s*(.*)$/);
    if (!kv) {
      continue;
    }
    const key = kv[1]?.toLowerCase();
    const rawVal = (kv[2] ?? "").trim().replace(/^["']|["']$/g, "");
    if (key === "name" && !name) {
      name = rawVal;
    } else if (key === "description" && !description) {
      description = rawVal;
    }
  }

  return { name, description };
}

export function buildDefaultSkillTemplate(name: string, description = ""): string {
  const desc = description.trim() || `${name.trim()} 技能说明与使用场景。`;
  return `---\nname: ${name.trim()}\ndescription: ${desc}\n---\n\n# ${name.trim()}\n\n在此编写该 Skill 的操作规范、触发条件与验证步骤。\n`;
}

function createInitialState(workspaceRoot: string): SkillsStoreState {
  return {
    skillsDir: "",
    workspaceRoot,
    skills: [],
    selectedId: null,
    content: "",
    contentLoading: false,
    scanning: false,
    saving: false,
    error: null,
    notice: null,
    lastScannedAt: null,
  };
}

export class SkillsStore implements Disposable {
  private readonly port: SkillsIpcPort;
  private readonly listeners = new Set<() => void>();
  private readonly disposables = new DisposableStore();
  private state: SkillsStoreState;

  constructor(options: { port?: SkillsIpcPort; workspaceRoot?: string } = {}) {
    this.port = options.port ?? createDefaultSkillsIpcPort();
    this.state = createInitialState(options.workspaceRoot ?? "");
    this.disposables.add({
      dispose: () => {
        this.listeners.clear();
      },
    });
  }

  dispose(): void {
    this.disposables.dispose();
  }

  readonly getSnapshot = (): SkillsStoreState => this.state;

  readonly subscribe = (listener: () => void): (() => void) => {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  };

  private emit(patch: Partial<SkillsStoreState>): void {
    this.state = { ...this.state, ...patch };
    for (const listener of Array.from(this.listeners)) {
      listener();
    }
  }

  setWorkspaceRoot(root: string): void {
    const next = root.trim();
    if (next === this.state.workspaceRoot) {
      return;
    }
    this.emit({ workspaceRoot: next });
  }

  clearMessages(): void {
    this.emit({ error: null, notice: null });
  }

  private async scanRoot(
    rootDir: string,
    scope: SkillScope,
  ): Promise<{ entries: SkillEntry[]; error: string | null }> {
    const cleanRoot = rootDir.replace(/\\/g, "/").replace(/\/+$/, "");
    if (!cleanRoot) {
      return { entries: [], error: null };
    }

    if (scope === "user" && this.port.registerWorkspaceRoot) {
      try {
        await this.port.registerWorkspaceRoot({ path: cleanRoot });
      } catch {
        // 注册失败仍继续尝试读取（兼容未实现或只读环境）
      }
    }

    let dirEntries: DirEntry[];
    try {
      dirEntries = await this.port.readDir({ path: cleanRoot });
    } catch (error) {
      // 项目目录不存在属正常情况，静默跳过
      if (scope === "project") {
        return { entries: [], error: null };
      }
      return { entries: [], error: toErrorMessage(error) };
    }

    const entries: SkillEntry[] = [];
    for (const item of dirEntries) {
      if (!item.is_dir || item.name.startsWith(".")) {
        continue;
      }
      const dirPath = item.path || joinPath(cleanRoot, item.name);
      const filePath = joinPath(dirPath, "SKILL.md");
      let meta = { name: "", description: "" };
      try {
        const text = await this.port.readTextFile({ path: filePath });
        meta = parseSkillFrontmatter(text);
      } catch {
        // 目录存在但无 SKILL.md 时仍忽略或作为无描述目录跳过
        continue;
      }
      entries.push({
        id: `${scope}:${item.name}`,
        name: item.name,
        displayName: meta.name || item.name,
        description: meta.description,
        scope,
        dirPath,
        filePath,
        rel: "SKILL.md",
        readonly: scope === "project",
      });
    }

    entries.sort((a, b) => a.name.localeCompare(b.name));
    return { entries, error: null };
  }

  async scanSkills(): Promise<void> {
    this.emit({ scanning: true, error: null });
    let skillsDir = this.state.skillsDir;
    const collected: SkillEntry[] = [];
    const seenIds = new Set<string>();
    let scanError: string | null = null;

    try {
      skillsDir = String(await this.port.skillsDir()).replace(/\\/g, "/").replace(/\/+$/, "");
      if (skillsDir) {
        const userResult = await this.scanRoot(skillsDir, "user");
        for (const entry of userResult.entries) {
          if (!seenIds.has(entry.id)) {
            seenIds.add(entry.id);
            collected.push(entry);
          }
        }
        if (userResult.error) {
          scanError = `扫描用户技能目录失败：${userResult.error}`;
        }
      }
    } catch (error) {
      scanError = `获取技能目录失败：${toErrorMessage(error)}`;
    }

    if (this.state.workspaceRoot) {
      const projectCandidates = [
        joinPath(this.state.workspaceRoot, ".openlumind/skills"),
        joinPath(this.state.workspaceRoot, ".agents/skills"),
      ];
      for (const candidate of projectCandidates) {
        const projResult = await this.scanRoot(candidate, "project");
        for (const entry of projResult.entries) {
          if (!seenIds.has(entry.id)) {
            seenIds.add(entry.id);
            collected.push(entry);
          }
        }
      }
    }

    const nextSelectedId =
      this.state.selectedId && collected.some((e) => e.id === this.state.selectedId)
        ? this.state.selectedId
        : null;

    this.emit({
      skillsDir,
      skills: collected,
      selectedId: nextSelectedId,
      content: nextSelectedId ? this.state.content : "",
      scanning: false,
      error: scanError,
      lastScannedAt: Date.now(),
    });
  }

  async selectSkill(id: string | null): Promise<string | null> {
    if (!id) {
      this.emit({ selectedId: null, content: "", contentLoading: false });
      return null;
    }
    const target = this.state.skills.find((e) => e.id === id);
    if (!target) {
      return null;
    }

    this.emit({ selectedId: id, contentLoading: true, error: null });
    try {
      const text = await this.port.readTextFile({ path: target.filePath });
      this.emit({ content: text, contentLoading: false });
      return text;
    } catch (error) {
      this.emit({
        contentLoading: false,
        error: `读取 Skill「${target.name}」失败：${toErrorMessage(error)}`,
      });
      return null;
    }
  }

  async createSkill(input: {
    name: string;
    description?: string;
    content?: string;
  }): Promise<boolean> {
    const validationError = validateSkillName(input.name);
    if (validationError) {
      this.emit({ error: validationError });
      return false;
    }

    const name = input.name.trim();
    if (this.state.skills.some((e) => e.scope === "user" && e.name === name)) {
      this.emit({ error: `用户技能「${name}」已存在。` });
      return false;
    }

    const text =
      input.content && input.content.trim()
        ? input.content
        : buildDefaultSkillTemplate(name, input.description);

    this.emit({ saving: true, error: null, notice: null });
    try {
      await this.port.writeFile({ name, rel: "SKILL.md", text });
      this.emit({
        saving: false,
        selectedId: `user:${name}`,
        content: text,
        notice: `已创建 Skill「${name}」。`,
      });
      await this.scanSkills();
      return true;
    } catch (error) {
      this.emit({
        saving: false,
        error: `创建 Skill 失败：${toErrorMessage(error)}`,
      });
      return false;
    }
  }

  async saveSkill(name: string, content: string, rel = "SKILL.md"): Promise<boolean> {
    const validationError = validateSkillName(name);
    if (validationError) {
      this.emit({ error: validationError });
      return false;
    }

    this.emit({ saving: true, error: null, notice: null });
    try {
      await this.port.writeFile({ name: name.trim(), rel, text: content });
      this.emit({
        saving: false,
        content,
        notice: `已保存 Skill「${name.trim()}」。`,
      });
      await this.scanSkills();
      return true;
    } catch (error) {
      this.emit({
        saving: false,
        error: `保存 Skill 失败：${toErrorMessage(error)}`,
      });
      return false;
    }
  }

  async deleteSkill(name: string): Promise<boolean> {
    const validationError = validateSkillName(name);
    if (validationError) {
      this.emit({ error: validationError });
      return false;
    }

    const cleanName = name.trim();
    this.emit({ saving: true, error: null, notice: null });
    try {
      await this.port.deleteSkill({ name: cleanName });
      const wasSelected = this.state.selectedId === `user:${cleanName}`;
      this.emit({
        saving: false,
        selectedId: wasSelected ? null : this.state.selectedId,
        content: wasSelected ? "" : this.state.content,
        notice: `已删除 Skill「${cleanName}」。`,
      });
      await this.scanSkills();
      return true;
    } catch (error) {
      this.emit({
        saving: false,
        error: `删除 Skill 失败：${toErrorMessage(error)}`,
      });
      return false;
    }
  }
}

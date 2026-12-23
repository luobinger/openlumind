/**
 * 多标签代码编辑器状态引擎（脱离 React，兼容 useSyncExternalStore + Disposable）。
 * 依赖边界：仅依赖 core/ipc 与 shared/disposable，严禁导入 react 或 monaco-editor。
 */

import { ipc } from "../../core/ipc";
import { DisposableStore, toDisposable, type Disposable } from "../../shared/disposable";

export interface EditorFilePort {
  readTextFile(path: string): Promise<string>;
  writeTextFileIfUnchangedHashed(args: {
    path: string;
    expectedSha256?: string | null;
    content: string;
  }): Promise<string>;
  writeTextFile?(args: { path: string; content: string }): Promise<void>;
}

export interface EditorRevealTarget {
  readonly path: string;
  readonly line: number;
  readonly column: number;
  readonly nonce: number;
}

export interface EditorConflictInfo {
  readonly detectedAt: number;
  readonly message: string;
}

export interface EditorTabState {
  readonly id: string;
  readonly path: string;
  readonly title: string;
  readonly language: string;
  readonly content: string;
  readonly savedContent: string;
  readonly baselineSha256: string | null;
  readonly dirty: boolean;
  readonly cursorLine: number;
  readonly cursorColumn: number;
  readonly conflict: EditorConflictInfo | null;
  readonly lastSavedAt: number | null;
}

export interface EditorStoreSnapshot {
  readonly tabs: readonly EditorTabState[];
  readonly activeTabId: string | null;
  readonly activeTab: EditorTabState | null;
  readonly revealTarget: EditorRevealTarget | null;
}

export type SaveTabResult =
  | { readonly status: "clean"; readonly tab: EditorTabState }
  | { readonly status: "saved"; readonly sha256: string; readonly tab: EditorTabState }
  | { readonly status: "conflict"; readonly message: string; readonly tab: EditorTabState }
  | { readonly status: "not_found" };

export interface OpenFileOptions {
  readonly reload?: boolean;
  readonly language?: string;
}

export interface SaveTabOptions {
  readonly force?: boolean;
  readonly overwrite?: boolean;
}

export interface CreateEditorStoreOptions {
  readonly filePort?: EditorFilePort;
}

export interface EditorStore extends Disposable {
  getSnapshot(): EditorStoreSnapshot;
  subscribe(listener: () => void): Disposable;
  openFile(path: string, options?: OpenFileOptions): Promise<EditorTabState>;
  activateTab(tabId: string): boolean;
  closeTab(tabId: string): boolean;
  closeOtherTabs(tabId: string): boolean;
  closeAllTabs(): void;
  pruneWorkspaceTabs(previousRoot: string, nextRoot?: string | null): number;
  reorderTab(sourceTabId: string, targetTabId: string): boolean;
  syncPathRenamed(fromPath: string, toPath: string): number;
  syncPathDeleted(targetPath: string): number;
  reloadCleanTabs(paths?: readonly string[]): Promise<number>;
  updateContent(tabId: string, content: string): boolean;
  setCursor(tabId: string, line: number, column: number): void;
  saveTab(tabId: string, options?: SaveTabOptions): Promise<SaveTabResult>;
  reloadTab(tabId: string): Promise<EditorTabState | null>;
  reloadFile(path: string): Promise<EditorTabState | null>;
  revealLocation(path: string, line: number, column?: number): Promise<EditorTabState>;
  clearRevealTarget(nonce?: number): void;
  dismissConflict(tabId: string): void;
  listenerCount(): number;
}

const EXTENSION_LANGUAGE_MAP: Readonly<Record<string, string>> = Object.freeze({
  ts: "typescript",
  mts: "typescript",
  cts: "typescript",
  tsx: "typescript",
  js: "javascript",
  mjs: "javascript",
  cjs: "javascript",
  jsx: "javascript",
  json: "json",
  jsonc: "json",
  css: "css",
  scss: "scss",
  less: "less",
  html: "html",
  htm: "html",
  md: "markdown",
  markdown: "markdown",
  rs: "rust",
  py: "python",
  go: "go",
  c: "c",
  h: "c",
  cpp: "cpp",
  cc: "cpp",
  cxx: "cpp",
  hpp: "cpp",
  java: "java",
  kt: "kotlin",
  swift: "swift",
  rb: "ruby",
  php: "php",
  lua: "lua",
  sh: "shell",
  bash: "shell",
  zsh: "shell",
  yaml: "yaml",
  yml: "yaml",
  toml: "ini",
  ini: "ini",
  sql: "sql",
  xml: "xml",
  svg: "xml",
  graphql: "graphql",
  gql: "graphql",
  dockerfile: "dockerfile",
});

export function inferLanguageFromPath(filePath: string): string {
  const normalized = filePath.replace(/\\/g, "/");
  const baseName = normalized.split("/").pop() ?? "";
  const lowerBase = baseName.toLowerCase();
  if (lowerBase === "dockerfile" || lowerBase.startsWith("dockerfile.")) {
    return "dockerfile";
  }
  const dotIdx = lowerBase.lastIndexOf(".");
  if (dotIdx <= 0 || dotIdx === lowerBase.length - 1) {
    return "plaintext";
  }
  const ext = lowerBase.slice(dotIdx + 1);
  return EXTENSION_LANGUAGE_MAP[ext] ?? "plaintext";
}

export function normalizeEditorPath(filePath: string): string {
  return filePath.replace(/\\/g, "/").replace(/\/+$/, "") || "/";
}

export function isPathInsideRoot(filePath: string, rootPath: string): boolean {
  const normalizedFile = normalizeEditorPath(filePath);
  const normalizedRoot = normalizeEditorPath(rootPath);
  if (normalizedRoot === "/") {
    return normalizedFile.startsWith("/");
  }
  return normalizedFile === normalizedRoot || normalizedFile.startsWith(`${normalizedRoot}/`);
}

function extractFileTitle(filePath: string): string {
  const normalized = normalizeEditorPath(filePath);
  const idx = normalized.lastIndexOf("/");
  return idx >= 0 ? normalized.slice(idx + 1) || normalized : normalized;
}

export async function computeSha256Hex(content: string): Promise<string> {
  const subtle = globalThis.crypto?.subtle;
  if (!subtle) {
    throw new Error("crypto.subtle is unavailable for SHA-256 hashing");
  }
  const bytes = new TextEncoder().encode(content);
  const digest = await subtle.digest("SHA-256", bytes);
  const view = new Uint8Array(digest);
  let hex = "";
  for (let i = 0; i < view.length; i += 1) {
    hex += (view[i] ?? 0).toString(16).padStart(2, "0");
  }
  return hex;
}

function isConflictError(err: unknown): boolean {
  if (err && typeof err === "object" && "code" in err) {
    const code = String((err as { code?: unknown }).code ?? "");
    if (code.toUpperCase() === "CONFLICT") {
      return true;
    }
  }
  const message = err instanceof Error ? err.message : String(err ?? "");
  return /\[CONFLICT\]|changed after it was read|deleted after it was read/i.test(message);
}

function createDefaultFilePort(): EditorFilePort {
  return {
    readTextFile: (path) => ipc.files.readTextFile({ path }),
    writeTextFileIfUnchangedHashed: (args) =>
      ipc.files.writeTextFileIfUnchangedHashed(args),
    writeTextFile: (args) => ipc.files.writeTextFile(args),
  };
}

function freezeTab(tab: EditorTabState): EditorTabState {
  return Object.freeze({
    ...tab,
    conflict: tab.conflict ? Object.freeze({ ...tab.conflict }) : null,
  });
}

function buildSnapshot(
  tabs: readonly EditorTabState[],
  activeTabId: string | null,
  revealTarget: EditorRevealTarget | null,
): EditorStoreSnapshot {
  const frozenTabs = Object.freeze(tabs.map(freezeTab));
  const activeTab =
    activeTabId !== null
      ? frozenTabs.find((tab) => tab.id === activeTabId) ?? null
      : null;
  return Object.freeze({
    tabs: frozenTabs,
    activeTabId: activeTab ? activeTab.id : null,
    activeTab,
    revealTarget: revealTarget ? Object.freeze({ ...revealTarget }) : null,
  });
}

export function createEditorStore(options: CreateEditorStoreOptions = {}): EditorStore {
  const filePort = options.filePort ?? createDefaultFilePort();
  const disposables = new DisposableStore();
  const listeners = new Set<() => void>();

  let tabs: EditorTabState[] = [];
  let activeTabId: string | null = null;
  let revealTarget: EditorRevealTarget | null = null;
  let revealSeq = 0;
  let snapshot: EditorStoreSnapshot = buildSnapshot(tabs, activeTabId, revealTarget);

  function commit(): void {
    snapshot = buildSnapshot(tabs, activeTabId, revealTarget);
    for (const listener of Array.from(listeners)) {
      listener();
    }
  }

  function findTabIndex(tabId: string): number {
    return tabs.findIndex((tab) => tab.id === tabId);
  }

  const store: EditorStore = {
    getSnapshot(): EditorStoreSnapshot {
      return snapshot;
    },

    subscribe(listener: () => void): Disposable {
      if (disposables.isDisposed) {
        return toDisposable(() => {});
      }
      listeners.add(listener);
      return toDisposable(() => {
        listeners.delete(listener);
      });
    },

    async openFile(rawPath: string, openOptions?: OpenFileOptions): Promise<EditorTabState> {
      const normalizedPath = normalizeEditorPath(rawPath);
      const existing = tabs.find((tab) => tab.path === normalizedPath);
      if (existing && !openOptions?.reload) {
        if (activeTabId !== existing.id) {
          activeTabId = existing.id;
          commit();
        }
        return snapshot.tabs.find((tab) => tab.id === existing.id) ?? existing;
      }

      const content = await filePort.readTextFile(normalizedPath);
      const baselineSha256 = await computeSha256Hex(content);
      const language = openOptions?.language ?? inferLanguageFromPath(normalizedPath);

      const nextTab: EditorTabState = freezeTab({
        id: normalizedPath,
        path: normalizedPath,
        title: extractFileTitle(normalizedPath),
        language,
        content,
        savedContent: content,
        baselineSha256,
        dirty: false,
        cursorLine: existing?.cursorLine ?? 1,
        cursorColumn: existing?.cursorColumn ?? 1,
        conflict: null,
        lastSavedAt: existing?.lastSavedAt ?? null,
      });

      if (existing) {
        tabs = tabs.map((tab) => (tab.id === existing.id ? nextTab : tab));
      } else {
        tabs = [...tabs, nextTab];
      }
      activeTabId = nextTab.id;
      commit();
      return snapshot.tabs.find((tab) => tab.id === nextTab.id) ?? nextTab;
    },

    activateTab(tabId: string): boolean {
      const idx = findTabIndex(tabId);
      if (idx === -1) {
        return false;
      }
      if (activeTabId !== tabId) {
        activeTabId = tabId;
        commit();
      }
      return true;
    },

    closeTab(tabId: string): boolean {
      const idx = findTabIndex(tabId);
      if (idx === -1) {
        return false;
      }
      const nextTabs = tabs.filter((tab) => tab.id !== tabId);
      if (activeTabId === tabId) {
        const fallback = nextTabs[idx] ?? nextTabs[idx - 1] ?? null;
        activeTabId = fallback ? fallback.id : null;
      }
      tabs = nextTabs;
      commit();
      return true;
    },

    closeOtherTabs(tabId: string): boolean {
      const target = tabs.find((tab) => tab.id === tabId);
      if (!target) {
        return false;
      }
      tabs = [target];
      activeTabId = target.id;
      commit();
      return true;
    },

    closeAllTabs(): void {
      if (tabs.length === 0 && activeTabId === null) {
        return;
      }
      tabs = [];
      activeTabId = null;
      commit();
    },

    pruneWorkspaceTabs(previousRoot: string, nextRoot?: string | null): number {
      const prev = previousRoot.trim() ? normalizeEditorPath(previousRoot) : "";
      const next = nextRoot && nextRoot.trim() ? normalizeEditorPath(nextRoot) : "";
      if (!prev || prev === next || tabs.length === 0) {
        return 0;
      }
      const removedPaths = new Set<string>();
      const keptTabs = tabs.filter((tab) => {
        const shouldRemove =
          !tab.dirty &&
          isPathInsideRoot(tab.path, prev) &&
          !(next && isPathInsideRoot(tab.path, next));
        if (shouldRemove) {
          removedPaths.add(tab.path);
          return false;
        }
        return true;
      });
      if (removedPaths.size === 0) {
        return 0;
      }
      tabs = keptTabs;
      if (activeTabId !== null && !tabs.some((tab) => tab.id === activeTabId)) {
        activeTabId = tabs[0]?.id ?? null;
      }
      if (revealTarget && removedPaths.has(revealTarget.path)) {
        revealTarget = null;
      }
      commit();
      return removedPaths.size;
    },

    reorderTab(sourceTabId: string, targetTabId: string): boolean {
      if (sourceTabId === targetTabId) {
        return false;
      }
      const fromIdx = findTabIndex(sourceTabId);
      const toIdx = findTabIndex(targetTabId);
      if (fromIdx === -1 || toIdx === -1) {
        return false;
      }
      const nextTabs = [...tabs];
      const [moved] = nextTabs.splice(fromIdx, 1);
      if (!moved) {
        return false;
      }
      nextTabs.splice(toIdx, 0, moved);
      tabs = nextTabs;
      commit();
      return true;
    },

    syncPathRenamed(fromPath: string, toPath: string): number {
      const from = fromPath.trim() ? normalizeEditorPath(fromPath) : "";
      const to = toPath.trim() ? normalizeEditorPath(toPath) : "";
      if (!from || !to || from === to || tabs.length === 0) {
        return 0;
      }
      const occupied = new Set(tabs.map((tab) => tab.path));
      let changedCount = 0;
      let nextActiveTabId = activeTabId;
      let nextRevealTarget = revealTarget;

      const nextTabs = tabs.map((tab) => {
        if (!isPathInsideRoot(tab.path, from)) {
          return tab;
        }
        const nextPath =
          tab.path === from ? to : `${to}${tab.path.slice(from.length)}`;
        if (nextPath === tab.path) {
          return tab;
        }
        // 目标路径已被另一不同标签占用时跳过，避免覆盖既有标签状态。
        if (occupied.has(nextPath)) {
          return tab;
        }
        occupied.delete(tab.path);
        occupied.add(nextPath);
        changedCount += 1;
        if (nextActiveTabId === tab.id) {
          nextActiveTabId = nextPath;
        }
        if (nextRevealTarget && nextRevealTarget.path === tab.path) {
          nextRevealTarget = { ...nextRevealTarget, path: nextPath };
        }
        return freezeTab({
          ...tab,
          id: nextPath,
          path: nextPath,
          title: extractFileTitle(nextPath),
          language: inferLanguageFromPath(nextPath),
        });
      });

      if (changedCount === 0) {
        return 0;
      }
      tabs = nextTabs;
      activeTabId = nextActiveTabId;
      revealTarget = nextRevealTarget;
      commit();
      return changedCount;
    },

    syncPathDeleted(targetPath: string): number {
      const target = targetPath.trim() ? normalizeEditorPath(targetPath) : "";
      if (!target || tabs.length === 0) {
        return 0;
      }
      const removedPaths = new Set<string>();
      const keptTabs = tabs.filter((tab) => {
        // 严格保留未保存脏标签，防止外部或文件树删改导致用户草稿丢失。
        if (!tab.dirty && isPathInsideRoot(tab.path, target)) {
          removedPaths.add(tab.path);
          return false;
        }
        return true;
      });
      if (removedPaths.size === 0) {
        return 0;
      }
      tabs = keptTabs;
      if (activeTabId !== null && !tabs.some((tab) => tab.id === activeTabId)) {
        activeTabId = tabs[0]?.id ?? null;
      }
      if (revealTarget && removedPaths.has(revealTarget.path)) {
        revealTarget = null;
      }
      commit();
      return removedPaths.size;
    },

    async reloadCleanTabs(paths?: readonly string[]): Promise<number> {
      const filterSet =
        paths && paths.length > 0
          ? new Set(paths.filter((p) => p.trim()).map((p) => normalizeEditorPath(p)))
          : null;
      const targets = tabs
        .filter((tab) => !tab.dirty && (!filterSet || filterSet.has(tab.path)))
        .map((tab) => tab.id);
      let reloaded = 0;
      for (const tabId of targets) {
        try {
          const result = await store.reloadTab(tabId);
          if (result) {
            reloaded += 1;
          }
        } catch {
          // 单个文件读取失败不中断其余干净标签重载。
        }
      }
      return reloaded;
    },

    updateContent(tabId: string, content: string): boolean {
      const idx = findTabIndex(tabId);
      if (idx === -1) {
        return false;
      }
      const current = tabs[idx];
      if (!current || current.content === content) {
        return false;
      }
      const dirty = content !== current.savedContent;
      const updated = freezeTab({
        ...current,
        content,
        dirty,
      });
      tabs = tabs.map((tab, i) => (i === idx ? updated : tab));
      commit();
      return true;
    },

    setCursor(tabId: string, line: number, column: number): void {
      const idx = findTabIndex(tabId);
      if (idx === -1) {
        return;
      }
      const current = tabs[idx];
      if (!current) {
        return;
      }
      const safeLine = Math.max(1, Math.trunc(line));
      const safeCol = Math.max(1, Math.trunc(column));
      if (current.cursorLine === safeLine && current.cursorColumn === safeCol) {
        return;
      }
      const updated = freezeTab({
        ...current,
        cursorLine: safeLine,
        cursorColumn: safeCol,
      });
      tabs = tabs.map((tab, i) => (i === idx ? updated : tab));
      commit();
    },

    async saveTab(tabId: string, saveOptions?: SaveTabOptions): Promise<SaveTabResult> {
      const current = tabs.find((tab) => tab.id === tabId);
      if (!current) {
        return { status: "not_found" };
      }
      if (!current.dirty && !saveOptions?.force && !saveOptions?.overwrite) {
        return { status: "clean", tab: current };
      }

      try {
        let nextSha256: string;
        if (saveOptions?.overwrite) {
          if (!filePort.writeTextFile) {
            throw new Error("当前环境不支持强制覆盖写入 (write_text_file)");
          }
          await filePort.writeTextFile({
            path: current.path,
            content: current.content,
          });
          nextSha256 = await computeSha256Hex(current.content);
        } else {
          const returnedSha = await filePort.writeTextFileIfUnchangedHashed({
            path: current.path,
            expectedSha256: current.baselineSha256,
            content: current.content,
          });
          nextSha256 = returnedSha || (await computeSha256Hex(current.content));
        }
        const savedTab = freezeTab({
          ...current,
          savedContent: current.content,
          baselineSha256: nextSha256,
          dirty: false,
          conflict: null,
          lastSavedAt: Date.now(),
        });
        tabs = tabs.map((tab) => (tab.id === tabId ? savedTab : tab));
        commit();
        return { status: "saved", sha256: nextSha256, tab: savedTab };
      } catch (err) {
        if (!saveOptions?.overwrite && isConflictError(err)) {
          const message =
            err instanceof Error ? err.message : "File was modified externally";
          const conflictedTab = freezeTab({
            ...current,
            conflict: {
              detectedAt: Date.now(),
              message,
            },
          });
          tabs = tabs.map((tab) => (tab.id === tabId ? conflictedTab : tab));
          commit();
          return { status: "conflict", message, tab: conflictedTab };
        }
        throw err;
      }
    },

    async reloadTab(tabId: string): Promise<EditorTabState | null> {
      const current = tabs.find((tab) => tab.id === tabId);
      if (!current) {
        return null;
      }
      return store.openFile(current.path, { reload: true, language: current.language });
    },

    async reloadFile(rawPath: string): Promise<EditorTabState | null> {
      const normalizedPath = normalizeEditorPath(rawPath);
      const current = tabs.find((tab) => tab.path === normalizedPath);
      if (!current) {
        return null;
      }
      return store.openFile(normalizedPath, { reload: true, language: current.language });
    },

    async revealLocation(rawPath: string, line: number, column = 1): Promise<EditorTabState> {
      const normalizedPath = normalizeEditorPath(rawPath);
      const tab = await store.openFile(normalizedPath);
      const safeLine = Number.isFinite(line) ? Math.max(1, Math.trunc(line)) : 1;
      const safeCol = Number.isFinite(column) ? Math.max(1, Math.trunc(column)) : 1;
      store.setCursor(tab.id, safeLine, safeCol);
      revealSeq += 1;
      revealTarget = {
        path: normalizedPath,
        line: safeLine,
        column: safeCol,
        nonce: revealSeq,
      };
      commit();
      return snapshot.tabs.find((item) => item.id === tab.id) ?? tab;
    },

    clearRevealTarget(nonce?: number): void {
      if (!revealTarget) {
        return;
      }
      if (nonce !== undefined && revealTarget.nonce !== nonce) {
        return;
      }
      revealTarget = null;
      commit();
    },

    dismissConflict(tabId: string): void {
      const idx = findTabIndex(tabId);
      if (idx === -1) {
        return;
      }
      const current = tabs[idx];
      if (!current || !current.conflict) {
        return;
      }
      const updated = freezeTab({
        ...current,
        conflict: null,
      });
      tabs = tabs.map((tab, i) => (i === idx ? updated : tab));
      commit();
    },

    listenerCount(): number {
      return listeners.size;
    },

    dispose(): void {
      listeners.clear();
      tabs = [];
      activeTabId = null;
      revealTarget = null;
      snapshot = buildSnapshot(tabs, activeTabId, revealTarget);
      disposables.dispose();
    },
  };

  disposables.add(
    toDisposable(() => {
      listeners.clear();
    }),
  );

  return store;
}

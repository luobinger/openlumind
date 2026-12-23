/**
 * 全局文本搜索/替换与 Cmd+P 文件快搜状态机（纯 TS，脱离 React）。
 * 遵循 `DisposableStore` + `useSyncExternalStore` 兼容快照 + 全量依赖注入 `SearchIpcPort`。
 * 依赖边界：仅导入 `core/ipc` 与 `shared/disposable`（严禁从 `@/shared` 顶层 JSX 桶导入）。
 */

import { ipc } from "../../core/ipc";
import { DisposableStore, toDisposable, type Disposable } from "../../shared/disposable";
import type {
  QuickOpenFileItem,
  RankedQuickOpenItem,
  ReplaceSummary,
  SearchIpcPort,
  SearchMatchMode,
  SearchResultFile,
  SearchState,
  SearchStoreOptions,
} from "./types";

const DEFAULT_DEBOUNCE_MS = 180;
const DEFAULT_MAX_INDEX_FILES = 10_000;
const DEFAULT_MAX_QUICK_OPEN_RESULTS = 80;

export function createDefaultSearchIpcPort(): SearchIpcPort {
  return {
    searchInProject: (args) => ipc.files.searchInProject(args),
    replaceInProject: (args) => ipc.files.replaceInProject(args),
    replaceInFile: (args) => ipc.files.replaceInFile(args),
    listProjectFiles: (args) => ipc.files.listProjectFiles(args),
    findFilesScan: (args) => ipc.files.findFilesScan(args),
  };
}

function toErrorMessage(err: unknown): string {
  if (err instanceof Error && err.message) {
    return err.message;
  }
  if (typeof err === "string" && err.trim()) {
    return err.trim();
  }
  if (err && typeof err === "object" && "message" in err) {
    return String((err as { message: unknown }).message);
  }
  return "搜索请求失败";
}

function escapeRegExp(literal: string): string {
  return literal.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

function toPosixRel(path: string, root: string): string {
  const normalizedPath = path.replace(/\\/g, "/");
  const normalizedRoot = root.replace(/\\/g, "/").replace(/\/+$/, "");
  if (normalizedRoot && normalizedPath.startsWith(`${normalizedRoot}/`)) {
    return normalizedPath.slice(normalizedRoot.length + 1);
  }
  return normalizedPath;
}

function extractName(relOrPath: string): string {
  const normalized = relOrPath.replace(/\\/g, "/").replace(/\/+$/, "");
  const idx = normalized.lastIndexOf("/");
  return idx >= 0 ? normalized.slice(idx + 1) : normalized;
}

function extractDir(rel: string): string {
  const normalized = rel.replace(/\\/g, "/");
  const idx = normalized.lastIndexOf("/");
  return idx >= 0 ? normalized.slice(0, idx) : "";
}

/**
 * 将逗号分隔的 glob 模式列表编译为正则数组。
 * 支持 `*`（单层）、`**`（跨目录）、`?`（单字符）。
 */
export function compileGlobPatterns(rawGlobs: string): readonly RegExp[] {
  const tokens = rawGlobs
    .split(/[,;]/)
    .map((part) => part.trim().replace(/\\/g, "/").replace(/^\.\//, ""))
    .filter(Boolean);

  return tokens.map((glob) => {
    let re = "";
    for (let i = 0; i < glob.length; i += 1) {
      const ch = glob[i]!;
      if (ch === "*") {
        if (glob[i + 1] === "*") {
          i += 1;
          if (glob[i + 1] === "/") {
            i += 1;
            re += "(?:.*/)?";
          } else {
            re += ".*";
          }
        } else {
          re += "[^/]*";
        }
      } else if (ch === "?") {
        re += "[^/]";
      } else if (/[.+^${}()|[\]\\]/.test(ch)) {
        re += `\\${ch}`;
      } else {
        re += ch;
      }
    }
    const anchored = glob.includes("/") ? `^${re}$` : `(?:^|/)${re}$`;
    return new RegExp(anchored, "i");
  });
}

export function matchesGlobFilter(
  relPath: string,
  includeGlob: string,
  excludeGlob: string,
): boolean {
  const normalized = relPath.replace(/\\/g, "/").replace(/^\.\//, "");
  const includes = compileGlobPatterns(includeGlob);
  if (includes.length > 0 && !includes.some((re) => re.test(normalized))) {
    return false;
  }
  const excludes = compileGlobPatterns(excludeGlob);
  if (excludes.length > 0 && excludes.some((re) => re.test(normalized))) {
    return false;
  }
  return true;
}

/**
 * 将用户搜索词与模式转为后端 `search_in_project` 参数。
 * Rust 后端仅识别 `mode: "regex"` 或默认字面量 `null`；整词模式自动转义为 `\b...\b` 正则。
 */
export function buildBackendSearchParams(
  query: string,
  mode: SearchMatchMode,
): { readonly query: string; readonly mode: string | null } {
  if (mode === "regex") {
    return { query, mode: "regex" };
  }
  if (mode === "word") {
    return { query: `\\b${escapeRegExp(query)}\\b`, mode: "regex" };
  }
  return { query, mode: null };
}

function fuzzyScoreString(
  queryLower: string,
  target: string,
): { readonly score: number; readonly indices: readonly number[] } | null {
  if (!queryLower) {
    return { score: 0, indices: [] };
  }
  const targetLower = target.toLowerCase();
  const indices: number[] = [];
  let qIdx = 0;
  let score = 0;
  let prevMatch = -2;

  for (let tIdx = 0; tIdx < targetLower.length && qIdx < queryLower.length; tIdx += 1) {
    if (targetLower[tIdx] !== queryLower[qIdx]) {
      continue;
    }
    indices.push(tIdx);
    let charScore = 10;

    if (tIdx === 0) {
      charScore += 22;
    } else {
      const prev = target[tIdx - 1]!;
      const curr = target[tIdx]!;
      if (prev === "/" || prev === "-" || prev === "_" || prev === "." || prev === " ") {
        charScore += 18;
      } else if (prev === prev.toLowerCase() && curr === curr.toUpperCase() && curr !== curr.toLowerCase()) {
        charScore += 14;
      }
    }

    if (tIdx === prevMatch + 1) {
      charScore += 16;
    }

    if (target[tIdx] === target[tIdx]!.toLowerCase() ? queryLower[qIdx] === target[tIdx] : false) {
      charScore += 1;
    }

    score += charScore;
    prevMatch = tIdx;
    qIdx += 1;
  }

  if (qIdx < queryLower.length) {
    return null;
  }

  if (targetLower === queryLower) {
    score += 120;
  } else if (targetLower.startsWith(queryLower)) {
    score += 65;
  } else if (targetLower.includes(queryLower)) {
    score += 32;
  }

  // 略微惩罚过长路径，保持短路径优先
  score -= Math.min(25, Math.floor(target.length / 4));
  return { score, indices };
}

/**
 * 对单个文件路径做模糊匹配评分，返回 `null` 表示未命中。
 */
export function fuzzyScorePath(
  rawQuery: string,
  item: QuickOpenFileItem,
): RankedQuickOpenItem | null {
  const query = rawQuery.trim();
  if (!query) {
    return { item, score: 0, nameMatchedIndices: [], relMatchedIndices: [] };
  }
  const queryLower = query.toLowerCase();
  const nameHit = fuzzyScoreString(queryLower, item.name);
  const relHit = fuzzyScoreString(queryLower, item.rel);

  if (!nameHit && !relHit) {
    return null;
  }

  if (nameHit && (!relHit || nameHit.score + 40 >= relHit.score)) {
    return {
      item,
      score: nameHit.score + 40,
      nameMatchedIndices: nameHit.indices,
      relMatchedIndices: [],
    };
  }

  return {
    item,
    score: relHit!.score,
    nameMatchedIndices: nameHit?.indices ?? [],
    relMatchedIndices: relHit!.indices,
  };
}

/**
 * 对文件索引执行模糊匹配并按相关性降序排列。
 */
export function rankQuickOpenFiles(
  items: readonly QuickOpenFileItem[],
  query: string,
  limit = DEFAULT_MAX_QUICK_OPEN_RESULTS,
): readonly RankedQuickOpenItem[] {
  const trimmed = query.trim();
  if (!trimmed) {
    return items.slice(0, limit).map((item) => ({
      item,
      score: 0,
      nameMatchedIndices: [],
      relMatchedIndices: [],
    }));
  }

  const ranked: RankedQuickOpenItem[] = [];
  for (const item of items) {
    const scored = fuzzyScorePath(trimmed, item);
    if (scored) {
      ranked.push(scored);
    }
  }
  ranked.sort((a, b) => {
    if (b.score !== a.score) return b.score - a.score;
    if (a.item.name.length !== b.item.name.length) return a.item.name.length - b.item.name.length;
    return a.item.rel.localeCompare(b.item.rel);
  });
  return ranked.slice(0, limit);
}

export function createSearchStore(options: SearchStoreOptions = {}) {
  const disposables = new DisposableStore();
  const listeners = new Set<() => void>();
  const port = options.ipc ?? createDefaultSearchIpcPort();
  const debounceMs = options.debounceMs ?? DEFAULT_DEBOUNCE_MS;
  const maxIndexFiles = options.maxIndexFiles ?? DEFAULT_MAX_INDEX_FILES;
  const maxQuickOpenResults = options.maxQuickOpenResults ?? DEFAULT_MAX_QUICK_OPEN_RESULTS;
  const skipDirs = options.skipDirs ? [...options.skipDirs] : null;

  let searchTimer: ReturnType<typeof setTimeout> | null = null;
  let searchGen = 0;
  let indexGen = 0;
  let disposed = false;

  const initialRoot = options.initialWorkspaceRoot?.trim() || null;

  let state: SearchState = {
    workspaceRoot: initialRoot,
    query: "",
    replaceText: "",
    caseSensitive: false,
    mode: "plain",
    includeGlob: "",
    excludeGlob: "",
    searching: false,
    replacing: false,
    hasSearched: false,
    files: [],
    totalMatches: 0,
    scannedFiles: 0,
    truncated: false,
    sizeSkipped: 0,
    error: null,
    lastReplace: null,
    quickOpenOpen: false,
    quickOpenQuery: "",
    quickOpenSelectedIndex: 0,
    fileIndexLoading: false,
    fileIndexLoaded: false,
    fileIndexTruncated: false,
    fileIndexError: null,
    indexedFiles: [],
    quickOpenResults: [],
  };

  function cancelPendingTimer() {
    if (searchTimer !== null) {
      clearTimeout(searchTimer);
      searchTimer = null;
    }
  }

  function emit(patch: Partial<SearchState>) {
    if (disposed) return;
    state = { ...state, ...patch };
    for (const listener of listeners) {
      listener();
    }
  }

  disposables.add(
    toDisposable(() => {
      disposed = true;
      cancelPendingTimer();
      searchGen += 1;
      indexGen += 1;
      listeners.clear();
    }),
  );

  function setWorkspaceRoot(root: string | null) {
    const normalized = root?.trim() || null;
    if (normalized === state.workspaceRoot) {
      return;
    }
    cancelPendingTimer();
    searchGen += 1;
    indexGen += 1;
    emit({
      workspaceRoot: normalized,
      searching: false,
      replacing: false,
      hasSearched: false,
      files: [],
      totalMatches: 0,
      scannedFiles: 0,
      truncated: false,
      sizeSkipped: 0,
      error: null,
      lastReplace: null,
      fileIndexLoading: false,
      fileIndexLoaded: false,
      fileIndexTruncated: false,
      fileIndexError: null,
      indexedFiles: [],
      quickOpenResults: [],
      quickOpenSelectedIndex: 0,
    });
  }

  async function runSearch(): Promise<SearchState> {
    cancelPendingTimer();
    const root = state.workspaceRoot;
    const query = state.query;

    if (!query) {
      searchGen += 1;
      emit({
        searching: false,
        hasSearched: false,
        files: [],
        totalMatches: 0,
        scannedFiles: 0,
        truncated: false,
        sizeSkipped: 0,
        error: null,
      });
      return state;
    }

    if (!root) {
      searchGen += 1;
      emit({
        searching: false,
        hasSearched: false,
        files: [],
        totalMatches: 0,
        error: "未打开工作区，无法执行全局搜索。",
      });
      return state;
    }

    const gen = ++searchGen;
    const { caseSensitive, mode, includeGlob, excludeGlob } = state;
    const backendParams = buildBackendSearchParams(query, mode);

    emit({ searching: true, error: null, lastReplace: null });

    try {
      const response = await port.searchInProject({
        root,
        query: backendParams.query,
        caseSensitive,
        mode: backendParams.mode,
      });

      if (disposed || gen !== searchGen) {
        return state;
      }

      const filteredFiles: SearchResultFile[] = [];
      let totalMatches = 0;

      for (const file of response.files) {
        const rel = file.rel || toPosixRel(file.path, root);
        if (!matchesGlobFilter(rel, includeGlob, excludeGlob)) {
          continue;
        }
        filteredFiles.push({
          path: file.path,
          name: file.name || extractName(rel),
          rel,
          matches: file.matches,
          expanded: true,
        });
        totalMatches += file.matches.length;
      }

      emit({
        searching: false,
        hasSearched: true,
        files: filteredFiles,
        totalMatches,
        scannedFiles: response.scanned_files,
        truncated: response.truncated,
        sizeSkipped: response.size_skipped,
        error: null,
      });
    } catch (err) {
      if (disposed || gen !== searchGen) {
        return state;
      }
      emit({
        searching: false,
        hasSearched: true,
        files: [],
        totalMatches: 0,
        error: toErrorMessage(err),
      });
    }

    return state;
  }

  function scheduleSearch() {
    cancelPendingTimer();
    if (!state.query) {
      searchGen += 1;
      emit({
        searching: false,
        hasSearched: false,
        files: [],
        totalMatches: 0,
        scannedFiles: 0,
        truncated: false,
        sizeSkipped: 0,
        error: null,
      });
      return;
    }
    if (debounceMs <= 0) {
      void runSearch();
      return;
    }
    searchTimer = setTimeout(() => {
      searchTimer = null;
      void runSearch();
    }, debounceMs);
  }

  function setQuery(query: string, opts?: { readonly immediate?: boolean }) {
    emit({ query, error: null, lastReplace: null });
    if (opts?.immediate) {
      void runSearch();
    } else {
      scheduleSearch();
    }
  }

  function setReplaceText(replaceText: string) {
    emit({ replaceText, lastReplace: null });
  }

  function setCaseSensitive(caseSensitive: boolean, opts?: { readonly immediate?: boolean }) {
    emit({ caseSensitive, lastReplace: null });
    if (state.query) {
      if (opts?.immediate) void runSearch();
      else scheduleSearch();
    }
  }

  function setMode(mode: SearchMatchMode, opts?: { readonly immediate?: boolean }) {
    emit({ mode, lastReplace: null });
    if (state.query) {
      if (opts?.immediate) void runSearch();
      else scheduleSearch();
    }
  }

  function setIncludeGlob(includeGlob: string, opts?: { readonly immediate?: boolean }) {
    emit({ includeGlob, lastReplace: null });
    if (state.query) {
      if (opts?.immediate) void runSearch();
      else scheduleSearch();
    }
  }

  function setExcludeGlob(excludeGlob: string, opts?: { readonly immediate?: boolean }) {
    emit({ excludeGlob, lastReplace: null });
    if (state.query) {
      if (opts?.immediate) void runSearch();
      else scheduleSearch();
    }
  }

  function clearSearch() {
    cancelPendingTimer();
    searchGen += 1;
    emit({
      query: "",
      searching: false,
      hasSearched: false,
      files: [],
      totalMatches: 0,
      scannedFiles: 0,
      truncated: false,
      sizeSkipped: 0,
      error: null,
      lastReplace: null,
    });
  }

  function toggleFileExpanded(filePath: string) {
    emit({
      files: state.files.map((file) =>
        file.path === filePath ? { ...file, expanded: !file.expanded } : file,
      ),
    });
  }

  function setAllFilesExpanded(expanded: boolean) {
    emit({
      files: state.files.map((file) => ({ ...file, expanded })),
    });
  }

  async function replaceAll(): Promise<ReplaceSummary | null> {
    const root = state.workspaceRoot;
    const query = state.query;
    const replacement = state.replaceText;
    const caseSensitive = state.caseSensitive;
    const hasGlobFilter = Boolean(state.includeGlob.trim() || state.excludeGlob.trim());

    if (!root) {
      cancelPendingTimer();
      searchGen += 1;
      emit({ searching: false, error: "未打开工作区，无法执行批量替换。" });
      return null;
    }
    if (!query) {
      cancelPendingTimer();
      searchGen += 1;
      emit({ searching: false, error: "请先输入搜索关键字。" });
      return null;
    }
    if (state.mode !== "plain") {
      cancelPendingTimer();
      searchGen += 1;
      emit({
        searching: false,
        error: "当前后端批量替换仅支持纯文本模式（plain），请关闭正则/整词匹配后再执行替换。",
      });
      return null;
    }

    cancelPendingTimer();
    searchGen += 1;
    emit({ searching: false, replacing: true, error: null, lastReplace: null });

    try {
      let summary: ReplaceSummary;
      let changedPaths: string[] | undefined;
      if (hasGlobFilter) {
        if (!state.hasSearched) {
          await runSearch();
        }
        let filesChanged = 0;
        let replacements = 0;
        changedPaths = [];
        for (const file of state.files) {
          const count = await port.replaceInFile({
            filePath: file.path,
            query,
            replacement,
            caseSensitive,
          });
          if (count > 0) {
            filesChanged += 1;
            replacements += count;
            changedPaths.push(file.path);
          }
        }
        summary = {
          filesChanged,
          replacements,
          query,
          replacement,
          scope: "filtered_files",
        };
      } else {
        const res = await port.replaceInProject({
          root,
          query,
          replacement,
          caseSensitive,
        });
        summary = {
          filesChanged: res.files_changed,
          replacements: res.replacements,
          query,
          replacement,
          scope: "project",
        };
      }

      emit({ replacing: false, lastReplace: summary, error: null });
      try {
        options.onFilesReplaced?.(summary, changedPaths);
      } catch {
        // 联动回调异常不影响替换结果反馈。
      }
      await runSearch();
      emit({ lastReplace: summary });
      return summary;
    } catch (err) {
      emit({ replacing: false, error: toErrorMessage(err) });
      return null;
    }
  }

  async function loadFileIndex(opts?: { readonly force?: boolean; readonly strategy?: "list" | "scan" }): Promise<readonly QuickOpenFileItem[]> {
    const root = state.workspaceRoot;
    if (!root) {
      indexGen += 1;
      emit({
        fileIndexLoading: false,
        fileIndexLoaded: false,
        fileIndexTruncated: false,
        fileIndexError: "未打开工作区，无法索引文件。",
        indexedFiles: [],
        quickOpenResults: [],
        quickOpenSelectedIndex: 0,
      });
      return [];
    }

    if (state.fileIndexLoaded && !opts?.force) {
      return state.indexedFiles;
    }

    const gen = ++indexGen;
    emit({ fileIndexLoading: true, fileIndexError: null });

    const dedupeItems = (rawItems: readonly QuickOpenFileItem[]): QuickOpenFileItem[] => {
      const seen = new Set<string>();
      const out: QuickOpenFileItem[] = [];
      for (const item of rawItems) {
        if (!item.path || seen.has(item.path)) continue;
        seen.add(item.path);
        out.push(item);
      }
      return out;
    };

    try {
      let rawItems: QuickOpenFileItem[] = [];
      let truncated = false;

      if (opts?.strategy === "scan") {
        const scanned = await port.findFilesScan({
          root,
          skip: skipDirs,
          maxScan: maxIndexFiles,
        });
        truncated = scanned.truncated;
        rawItems = scanned.files.map((absPath) => {
          const rel = toPosixRel(absPath, root);
          return {
            path: absPath,
            rel,
            name: extractName(rel),
            dir: extractDir(rel),
          };
        });
      } else {
        try {
          const listed = await port.listProjectFiles({
            root,
            limit: maxIndexFiles,
          });
          truncated = listed.truncated;
          rawItems = listed.files.map((f) => {
            const rel = f.rel || toPosixRel(f.path, root);
            return {
              path: f.path,
              rel,
              name: f.name || extractName(rel),
              dir: extractDir(rel),
            };
          });
        } catch {
          const scanned = await port.findFilesScan({
            root,
            skip: skipDirs,
            maxScan: maxIndexFiles,
          });
          truncated = scanned.truncated;
          rawItems = scanned.files.map((absPath) => {
            const rel = toPosixRel(absPath, root);
            return {
              path: absPath,
              rel,
              name: extractName(rel),
              dir: extractDir(rel),
            };
          });
        }
      }

      if (disposed || gen !== indexGen) {
        return state.indexedFiles;
      }

      const unique = dedupeItems(rawItems);
      const ranked = rankQuickOpenFiles(unique, state.quickOpenQuery, maxQuickOpenResults);
      emit({
        fileIndexLoading: false,
        fileIndexLoaded: true,
        fileIndexTruncated: truncated,
        fileIndexError: null,
        indexedFiles: unique,
        quickOpenResults: ranked,
        quickOpenSelectedIndex: 0,
      });
      return unique;
    } catch (err) {
      if (disposed || gen !== indexGen) {
        return state.indexedFiles;
      }
      emit({
        fileIndexLoading: false,
        fileIndexLoaded: false,
        fileIndexError: toErrorMessage(err),
        indexedFiles: [],
        quickOpenResults: [],
        quickOpenSelectedIndex: 0,
      });
      return [];
    }
  }

  function setQuickOpenOpen(open: boolean) {
    emit({
      quickOpenOpen: open,
      quickOpenSelectedIndex: 0,
      quickOpenQuery: open ? state.quickOpenQuery : "",
      quickOpenResults: open
        ? rankQuickOpenFiles(state.indexedFiles, state.quickOpenQuery, maxQuickOpenResults)
        : rankQuickOpenFiles(state.indexedFiles, "", maxQuickOpenResults),
    });
    if (open && state.workspaceRoot && !state.fileIndexLoaded && !state.fileIndexLoading) {
      void loadFileIndex();
    }
  }

  function setQuickOpenQuery(quickOpenQuery: string) {
    const ranked = rankQuickOpenFiles(state.indexedFiles, quickOpenQuery, maxQuickOpenResults);
    emit({
      quickOpenQuery,
      quickOpenResults: ranked,
      quickOpenSelectedIndex: 0,
    });
  }

  function moveQuickOpenSelection(delta: number) {
    const count = state.quickOpenResults.length;
    if (count === 0) {
      return;
    }
    const next = (state.quickOpenSelectedIndex + delta + count) % count;
    emit({ quickOpenSelectedIndex: next });
  }

  function getSelectedQuickOpenItem(): QuickOpenFileItem | null {
    return state.quickOpenResults[state.quickOpenSelectedIndex]?.item ?? null;
  }

  return {
    subscribe(listener: () => void): () => void {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
    getSnapshot(): SearchState {
      return state;
    },
    setWorkspaceRoot,
    setQuery,
    setReplaceText,
    setCaseSensitive,
    setMode,
    setIncludeGlob,
    setExcludeGlob,
    runSearch,
    clearSearch,
    toggleFileExpanded,
    setAllFilesExpanded,
    replaceAll,
    loadFileIndex,
    setQuickOpenOpen,
    setQuickOpenQuery,
    moveQuickOpenSelection,
    getSelectedQuickOpenItem,
    dispose(): void {
      disposables.dispose();
    },
  } satisfies Disposable & Record<string, unknown>;
}

export type SearchStore = ReturnType<typeof createSearchStore>;

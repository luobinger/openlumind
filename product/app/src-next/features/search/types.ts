/**
 * 全局搜索/替换与文件快搜模块类型定义（纯 TS，脱离 React）。
 * 所有 IPC 签名严格对齐 `core/ipc/manifest.generated.ts`。
 */

import type {
  FindFilesScanResult,
  IpcCommandArgs,
  ProjectFile,
  ProjectFileList,
  ReplaceResult,
  SearchMatch,
  SearchResponse,
} from "../../core/ipc";

export type SearchMatchMode = "plain" | "regex" | "word";

export interface SearchIpcPort {
  searchInProject(args: IpcCommandArgs<"search_in_project">): Promise<SearchResponse>;
  replaceInProject(args: IpcCommandArgs<"replace_in_project">): Promise<ReplaceResult>;
  replaceInFile(args: IpcCommandArgs<"replace_in_file">): Promise<number>;
  listProjectFiles(args: IpcCommandArgs<"list_project_files">): Promise<ProjectFileList>;
  findFilesScan(args: IpcCommandArgs<"find_files_scan">): Promise<FindFilesScanResult>;
}

export interface SearchResultFile {
  readonly path: string;
  readonly name: string;
  readonly rel: string;
  readonly matches: readonly SearchMatch[];
  readonly expanded: boolean;
}

export interface ReplaceSummary {
  readonly filesChanged: number;
  readonly replacements: number;
  readonly query: string;
  readonly replacement: string;
  readonly scope: "project" | "filtered_files";
}

export interface QuickOpenFileItem extends ProjectFile {
  readonly dir: string;
}

export interface RankedQuickOpenItem {
  readonly item: QuickOpenFileItem;
  readonly score: number;
  readonly nameMatchedIndices: readonly number[];
  readonly relMatchedIndices: readonly number[];
}

export interface SearchState {
  readonly workspaceRoot: string | null;
  readonly query: string;
  readonly replaceText: string;
  readonly caseSensitive: boolean;
  readonly mode: SearchMatchMode;
  readonly includeGlob: string;
  readonly excludeGlob: string;
  readonly searching: boolean;
  readonly replacing: boolean;
  readonly hasSearched: boolean;
  readonly files: readonly SearchResultFile[];
  readonly totalMatches: number;
  readonly scannedFiles: number;
  readonly truncated: boolean;
  readonly sizeSkipped: number;
  readonly error: string | null;
  readonly lastReplace: ReplaceSummary | null;
  readonly quickOpenOpen: boolean;
  readonly quickOpenQuery: string;
  readonly quickOpenSelectedIndex: number;
  readonly fileIndexLoading: boolean;
  readonly fileIndexLoaded: boolean;
  readonly fileIndexTruncated: boolean;
  readonly fileIndexError: string | null;
  readonly indexedFiles: readonly QuickOpenFileItem[];
  readonly quickOpenResults: readonly RankedQuickOpenItem[];
}

export interface SearchStoreOptions {
  readonly ipc?: SearchIpcPort;
  readonly initialWorkspaceRoot?: string | null;
  readonly debounceMs?: number;
  readonly maxIndexFiles?: number;
  readonly maxQuickOpenResults?: number;
  readonly skipDirs?: readonly string[];
  readonly onFilesReplaced?: (
    summary: ReplaceSummary,
    changedPaths?: readonly string[],
  ) => void;
}

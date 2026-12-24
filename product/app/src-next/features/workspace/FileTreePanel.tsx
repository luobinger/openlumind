/**
 * 真实工作区文件树面板（React）。
 * - 未打开项目时展示空态引导（「打开文件夹」+ 最近项目列表），绝不展示假文件树；
 * - 支持懒加载展开目录、新建文件/文件夹、内联重命名、移入回收站确认与真实错误提示；
 * - 全部颜色消费 `--ol-*` 语义 CSS 变量（零硬编码十六进制色值）。
 */

import { useCallback, useEffect, useMemo, useState, useSyncExternalStore, type MouseEvent } from "react";
import {
  AlertCircle,
  Check,
  ChevronDown,
  ChevronRight,
  Copy,
  File as FileIcon,
  FilePlus,
  FolderPlus,
  Pencil,
  RefreshCw,
  Trash2,
  X,
} from "lucide-react";
import { ErrorBoundary } from "../../shared/ErrorBoundary";
import { SolarIcon } from "../../shared/icons/solarIcons";
import { useI18n } from "../../shared/i18n";
import { isImeComposing } from "../../shared/keyboard";
import { WorkbenchIcon } from "../../shared/icons/WorkbenchIcon";
import { cn } from "../../shared/ui";
import { ContextMenu, type ContextMenuEntry } from "../../shared/ui/ContextMenu";
import type { FileTreeNode } from "./types";
import { createWorkspaceStore, type WorkspaceStore } from "./workspaceStore";

export interface FileTreePanelProps {
  readonly store?: WorkspaceStore;
  readonly onOpenFolder?: () => void;
  readonly onOpenFile?: (absPath: string) => void;
  readonly createFileRequest?: number;
  readonly className?: string;
}

function FolderGlyph({ open }: { open?: boolean }) {
  return (
    <svg className="wb-tree-folder" viewBox="0 0 16 16" width="16" height="16" aria-hidden="true">
      {open ? (
        <>
          <path
            fill="currentColor"
            opacity="0.72"
            d="M1.5 3.5A1.5 1.5 0 0 1 3 2h3.17a1.5 1.5 0 0 1 1.06.44l.94.94c.14.14.33.22.53.22H13A1.5 1.5 0 0 1 14.5 5.1v.9H2.5L1.5 9V3.5Z"
          />
          <path
            fill="currentColor"
            d="M2.2 6.8h12.1a.9.9 0 0 1 .86 1.16l-1.35 4.4A1.5 1.5 0 0 1 12.38 13.5H2.8a1.3 1.3 0 0 1-1.26-1.62l1.15-4.3a1 1 0 0 1 .96-.78Z"
          />
        </>
      ) : (
        <path
          fill="currentColor"
          d="M1.5 4A1.5 1.5 0 0 1 3 2.5h3.17a1.5 1.5 0 0 1 1.06.44l.94.94c.14.14.33.22.53.22H13A1.5 1.5 0 0 1 14.5 5.6V12A1.5 1.5 0 0 1 13 13.5H3A1.5 1.5 0 0 1 1.5 12V4Z"
        />
      )}
    </svg>
  );
}

function FileGlyph({ name }: { name: string }) {
  const lower = name.toLowerCase();
  if (lower === ".gitignore" || lower === ".gitattributes" || lower === ".gitmodules") {
    return (
      <svg className="wb-fi wb-fi-git" viewBox="0 0 16 16" width="14" height="14" aria-hidden="true">
        <path
          fill="currentColor"
          d="M14.6 7.4 8.6 1.4a.85.85 0 0 0-1.2 0L6.1 2.7l1.55 1.55a1 1 0 0 1 1.26 1.27l1.5 1.5a1 1 0 1 1-.62.58L8.4 6.2v3.68a1 1 0 1 1-.82-.03V6.12a1 1 0 0 1-.54-1.31L5.5 3.28 1.4 7.4a.85.85 0 0 0 0 1.2l6 6a.85.85 0 0 0 1.2 0l6-6a.85.85 0 0 0 0-1.2Z"
        />
      </svg>
    );
  }
  const dotIdx = lower.lastIndexOf(".");
  const ext = dotIdx > 0 ? lower.slice(dotIdx + 1) : "";
  if (ext === "md" || ext === "mdx" || ext === "markdown") {
    return (
      <svg className="wb-fi wb-fi-md" viewBox="0 0 16 16" width="15" height="14" aria-hidden="true">
        <path
          fill="currentColor"
          d="M1 4.2h1.9l1.85 2.45L6.6 4.2h1.9v7.6H6.7V7.3l-1.95 2.45L2.8 7.3v4.5H1V4.2Zm10.8 0v4.1h1.7L11 11.9 8.5 8.3h1.7V4.2h1.6Z"
        />
      </svg>
    );
  }
  if (ext === "ts" || ext === "tsx" || ext === "mts" || ext === "cts") {
    return (
      <svg className="wb-fi wb-fi-ts" viewBox="0 0 16 16" width="14" height="14" aria-hidden="true">
        <rect x="1.2" y="1.2" width="13.6" height="13.6" rx="2.2" fill="currentColor" />
        <text x="8" y="11.2" textAnchor="middle" fontSize="7.2" fontWeight="700" className="wb-fi-label">TS</text>
      </svg>
    );
  }
  if (ext === "js" || ext === "mjs" || ext === "cjs" || ext === "jsx") {
    return (
      <svg className="wb-fi wb-fi-js" viewBox="0 0 16 16" width="14" height="14" aria-hidden="true">
        <rect x="1.2" y="1.2" width="13.6" height="13.6" rx="2.2" fill="currentColor" />
        <text x="8" y="11.2" textAnchor="middle" fontSize="7.2" fontWeight="700" className="wb-fi-label">JS</text>
      </svg>
    );
  }
  if (ext === "py") {
    return (
      <svg className="wb-fi wb-fi-py" viewBox="0 0 16 16" width="14" height="14" aria-hidden="true">
        <path
          fill="currentColor"
          d="M7.9 1.6c-2.9 0-2.7 1.25-2.7 1.25V4.6h2.8v.6H4.1S2 4.95 2 7.9s1.85 2.85 1.85 2.85H5v-1.4s-.06-1.85 1.82-1.85h3.12s1.75.03 1.75-1.7V3.3S11.95 1.6 7.9 1.6ZM6.35 2.65a.52.52 0 1 1 0 1.04.52.52 0 0 1 0-1.04Z"
        />
        <path
          fill="currentColor"
          opacity="0.72"
          d="M8.1 14.4c2.9 0 2.7-1.25 2.7-1.25V11.4H8v-.6h3.9s2.1.25 2.1-2.7-1.85-2.85-1.85-2.85H11v1.4s.06 1.85-1.82 1.85H6.06s-1.75-.03-1.75 1.7v2.5s-.26 1.7 3.79 1.7Zm1.55-1.05a.52.52 0 1 1 0-1.04.52.52 0 0 1 0 1.04Z"
        />
      </svg>
    );
  }
  if (ext === "json" || ext === "jsonc") {
    return (
      <svg className="wb-fi wb-fi-json" viewBox="0 0 16 16" width="14" height="14" aria-hidden="true">
        <path
          fill="currentColor"
          d="M5.6 2.2c-1.3 0-1.9.75-1.9 2v2.1c0 .7-.3 1.15-.95 1.35v.7c.65.2.95.65.95 1.35v2.1c0 1.25.6 2 1.9 2h.5v-1.25h-.35c-.55 0-.8-.35-.8-1.05V9.5c0-.85-.35-1.3-1-1.5.65-.2 1-.65 1-1.5V4.5c0-.7.25-1.05.8-1.05h.35V2.2h-.5Zm4.8 0h-.5v1.25h.35c.55 0 .8.35.8 1.05v2c0 .85.35 1.3 1 1.5-.65.2-1 .65-1 1.5v2c0 .7-.25 1.05-.8 1.05H9.9v1.25h.5c1.3 0 1.9-.75 1.9-2V9.7c0-.7.3-1.15.95-1.35v-.7c-.65-.2-.95-.65-.95-1.35V4.2c0-1.25-.6-2-1.9-2Z"
        />
      </svg>
    );
  }
  return <FileIcon size={13.5} className="wb-fi wb-fi-default" />;
}

type PendingCreateState = {
  readonly kind: "file" | "dir";
  readonly parentDir: string;
};

type TreeContextMenuState =
  | { readonly kind: "node"; readonly x: number; readonly y: number; readonly node: FileTreeNode }
  | { readonly kind: "blank"; readonly x: number; readonly y: number };

async function copyTextToClipboard(text: string): Promise<boolean> {
  try {
    if (typeof navigator !== "undefined" && navigator.clipboard?.writeText) {
      await navigator.clipboard.writeText(text);
      return true;
    }
  } catch {
    // 剪贴板 API 不可用时继续尝试 execCommand 兜底
  }

  if (typeof document === "undefined") {
    return false;
  }

  try {
    const textarea = document.createElement("textarea");
    textarea.value = text;
    textarea.setAttribute("readonly", "true");
    textarea.style.position = "fixed";
    textarea.style.opacity = "0";
    textarea.style.pointerEvents = "none";
    document.body.appendChild(textarea);
    textarea.select();
    const ok = document.execCommand("copy");
    document.body.removeChild(textarea);
    return ok;
  } catch {
    return false;
  }
}

function FileTreeRow({
  node,
  selectedPath,
  renamingPath,
  confirmDeletePath,
  renameDraft,
  onRenameDraftChange,
  onStartCreate,
  onToggleDir,
  onOpenFile,
  onStartRename,
  onSubmitRename,
  onCancelRename,
  onRequestDelete,
  onConfirmDelete,
  onCancelDelete,
  onNodeContextMenu,
}: {
  node: FileTreeNode;
  selectedPath: string | null;
  renamingPath: string | null;
  confirmDeletePath: string | null;
  renameDraft: string;
  onRenameDraftChange: (value: string) => void;
  onStartCreate: (kind: "file" | "dir", parentDir: string) => void;
  onToggleDir: (dirPath: string) => void;
  onOpenFile: (filePath: string) => void;
  onStartRename: (node: FileTreeNode) => void;
  onSubmitRename: (fromPath: string) => void;
  onCancelRename: () => void;
  onRequestDelete: (targetPath: string) => void;
  onConfirmDelete: (targetPath: string) => void;
  onCancelDelete: () => void;
  onNodeContextMenu: (event: MouseEvent<HTMLDivElement>, node: FileTreeNode) => void;
}) {
  const { t } = useI18n();
  const isSelected = selectedPath === node.path;
  const isRenaming = renamingPath === node.path;
  const isConfirmingDelete = confirmDeletePath === node.path;
  const paddingLeft = 19 + node.depth * 12;

  return (
    <li>
      <div
        data-ol-tree-node={node.path}
        data-ol-tree-ignored={node.ignored ? "true" : undefined}
        style={{ paddingLeft: `${paddingLeft}px` }}
        onContextMenu={(event) => onNodeContextMenu(event, node)}
        className={cn(
          "group flex min-h-[24px] items-center justify-between gap-1 pr-1.5 text-[13px] transition-colors",
          isSelected
            ? "bg-[var(--ol-selected)] text-[var(--ol-ink)]"
            : "text-[var(--ol-text)] hover:bg-[var(--ol-hover)]",
          node.ignored && "opacity-55",
        )}
      >
        {isRenaming ? (
          <form
            className="flex min-w-0 flex-1 items-center gap-1 py-0.5"
            onSubmit={(e) => {
              e.preventDefault();
              onSubmitRename(node.path);
            }}
          >
            <input
              autoFocus
              aria-label={t("tree.rename")}
              value={renameDraft}
              onChange={(e) => onRenameDraftChange(e.target.value)}
              onKeyDown={(e) => {
                if (isImeComposing(e)) {
                  if (e.key === "Enter") e.preventDefault();
                  return;
                }
                if (e.key === "Escape") {
                  e.preventDefault();
                  onCancelRename();
                }
              }}
              className="h-6 min-w-0 flex-1 rounded-[4px] border border-[var(--ol-line)] bg-[var(--ol-bg)] px-1.5 font-mono text-[11.5px] text-[var(--ol-ink)] outline-none"
            />
            <button
              type="submit"
              title={t("tree.confirmRename")}
              className="cursor-pointer rounded-[4px] p-0.5 text-[var(--ol-ink)] hover:bg-[var(--ol-card)]"
            >
              <Check size={12} />
            </button>
            <button
              type="button"
              title={t("tree.cancelRename")}
              onClick={onCancelRename}
              className="cursor-pointer rounded-[4px] p-0.5 text-[var(--ol-muted)] hover:text-[var(--ol-ink)]"
            >
              <X size={12} />
            </button>
          </form>
        ) : (
          <>
            <button
              type="button"
              onClick={() => {
                if (node.isDir) {
                  onToggleDir(node.path);
                } else {
                  onOpenFile(node.path);
                }
              }}
              title={node.path}
              aria-current={isSelected ? "true" : undefined}
              aria-expanded={node.isDir ? node.expanded : undefined}
              className="flex h-6 min-w-0 flex-1 cursor-pointer items-center gap-1.5 text-left"
            >
              {node.isDir ? (
                <span className="flex w-[14px] shrink-0 items-center justify-center text-[var(--ol-muted)]">
                  {node.expanded ? <ChevronDown size={12} strokeWidth={2} /> : <ChevronRight size={12} strokeWidth={2} />}
                </span>
              ) : (
                <span className="w-[14px] shrink-0" />
              )}
              <span className="flex w-[16px] shrink-0 items-center justify-center">
                {node.isDir ? (
                  <FolderGlyph open={node.expanded} />
                ) : (
                  <FileGlyph name={node.name} />
                )}
              </span>
              <span className="truncate">{node.name}</span>
              {node.loading ? (
                <span className="shrink-0 text-[10px] text-[var(--ol-muted)]">…</span>
              ) : null}
            </button>

            {isConfirmingDelete ? (
              <div className="flex shrink-0 items-center gap-1">
                <button
                  type="button"
                  title={t("tree.confirmDelete")}
                  onClick={() => onConfirmDelete(node.path)}
                  className="cursor-pointer rounded-[4px] bg-[var(--ol-danger-bg)] px-1.5 py-0.5 text-[10.5px] font-medium text-[var(--ol-danger)]"
                >
                  {t("tree.delete")}
                </button>
                <button
                  type="button"
                  title={t("tree.cancel")}
                  onClick={onCancelDelete}
                  className="cursor-pointer rounded-[4px] px-1 py-0.5 text-[10.5px] text-[var(--ol-muted)] hover:text-[var(--ol-ink)]"
                >
                  {t("tree.cancel")}
                </button>
              </div>
            ) : (
              <div className="hidden shrink-0 items-center gap-0.5 group-hover:flex group-focus-within:flex">
                {node.isDir ? (
                  <>
                    <button
                      type="button"
                      title={t("tree.newFileInDir")}
                      onClick={(e) => {
                        e.stopPropagation();
                        onStartCreate("file", node.path);
                      }}
                      className="cursor-pointer rounded-[4px] p-0.5 text-[var(--ol-muted)] hover:bg-[var(--ol-card)] hover:text-[var(--ol-ink)]"
                    >
                      <FilePlus size={12} />
                    </button>
                    <button
                      type="button"
                      title={t("tree.newDirInDir")}
                      onClick={(e) => {
                        e.stopPropagation();
                        onStartCreate("dir", node.path);
                      }}
                      className="cursor-pointer rounded-[4px] p-0.5 text-[var(--ol-muted)] hover:bg-[var(--ol-card)] hover:text-[var(--ol-ink)]"
                    >
                      <FolderPlus size={12} />
                    </button>
                  </>
                ) : null}
                <button
                  type="button"
                  title={t("tree.rename")}
                  onClick={(e) => {
                    e.stopPropagation();
                    onStartRename(node);
                  }}
                  className="cursor-pointer rounded-[4px] p-0.5 text-[var(--ol-muted)] hover:bg-[var(--ol-card)] hover:text-[var(--ol-ink)]"
                >
                  <Pencil size={12} />
                </button>
                <button
                  type="button"
                  title={t("tree.moveToTrash")}
                  onClick={(e) => {
                    e.stopPropagation();
                    onRequestDelete(node.path);
                  }}
                  className="cursor-pointer rounded-[4px] p-0.5 text-[var(--ol-muted)] hover:bg-[var(--ol-danger-bg)] hover:text-[var(--ol-danger)]"
                >
                  <Trash2 size={12} />
                </button>
              </div>
            )}
          </>
        )}
      </div>

      {node.error ? (
        <div
          style={{ paddingLeft: `${paddingLeft + 18}px` }}
          className="py-0.5 text-[11px] text-[var(--ol-danger)]"
        >
          {node.error}
        </div>
      ) : null}

      {node.isDir && node.expanded && node.children.length > 0 ? (
        <ul>
          {node.children.map((child) => (
            <FileTreeRow
              key={child.path}
              node={child}
              selectedPath={selectedPath}
              renamingPath={renamingPath}
              confirmDeletePath={confirmDeletePath}
              renameDraft={renameDraft}
              onRenameDraftChange={onRenameDraftChange}
              onStartCreate={onStartCreate}
              onToggleDir={onToggleDir}
              onOpenFile={onOpenFile}
              onStartRename={onStartRename}
              onSubmitRename={onSubmitRename}
              onCancelRename={onCancelRename}
              onRequestDelete={onRequestDelete}
              onConfirmDelete={onConfirmDelete}
              onCancelDelete={onCancelDelete}
              onNodeContextMenu={onNodeContextMenu}
            />
          ))}
        </ul>
      ) : null}
    </li>
  );
}

// 从 Git 或搜索页点击欢迎页“新建文件”时，文件树在同一帧重新挂载。
// 请求序号归工作区实例所有，避免首帧漏接或返回文件页时重放已取消的请求。
const handledCreates = new WeakMap<WorkspaceStore, number>();

function FileTreePanelInner({
  store: injectedStore,
  onOpenFile,
  onOpenFolder,
  createFileRequest = 0,
  className,
}: FileTreePanelProps) {
  const { t } = useI18n();
  const ownedStore = useMemo(() => (injectedStore ? null : createWorkspaceStore()), [injectedStore]);
  const store = injectedStore ?? ownedStore!;

  useEffect(() => {
    return () => {
      ownedStore?.dispose();
    };
  }, [ownedStore]);

  const state = useSyncExternalStore(store.subscribe, store.getSnapshot, store.getSnapshot);

  const [pendingCreate, setPendingCreate] = useState<PendingCreateState | null>(null);
  const [createDraft, setCreateDraft] = useState("");
  const [renamingPath, setRenamingPath] = useState<string | null>(null);
  const [renameDraft, setRenameDraft] = useState("");
  const [confirmDeletePath, setConfirmDeletePath] = useState<string | null>(null);
  const [contextMenu, setContextMenu] = useState<TreeContextMenuState | null>(null);
  const [rootExpanded, setRootExpanded] = useState(true);

  useEffect(() => {
    setRootExpanded(true);
  }, [state.rootPath]);

  useEffect(() => {
    if (!createFileRequest || handledCreates.get(store) === createFileRequest) {
      return;
    }
    handledCreates.set(store, createFileRequest);
    if (state.rootPath) {
      setRootExpanded(true);
      setConfirmDeletePath(null);
      setRenamingPath(null);
      setCreateDraft("");
      setPendingCreate({ kind: "file", parentDir: state.rootPath });
    }
  }, [createFileRequest, state.rootPath, store]);

  const closeContextMenu = useCallback(() => {
    setContextMenu(null);
  }, []);

  const handleNodeContextMenu = useCallback(
    (event: MouseEvent<HTMLDivElement>, node: FileTreeNode) => {
      event.preventDefault();
      event.stopPropagation();
      store.selectPath(node.path);
      setContextMenu({ kind: "node", x: event.clientX, y: event.clientY, node });
    },
    [store],
  );

  const handleBlankContextMenu = useCallback(
    (event: MouseEvent<HTMLDivElement>) => {
      if (!state.rootPath) {
        return;
      }
      event.preventDefault();
      setContextMenu({ kind: "blank", x: event.clientX, y: event.clientY });
    },
    [state.rootPath],
  );

  const handleOpenFolder = onOpenFolder ?? (() => {
    void store.pickAndOpenWorkspace().catch(() => {});
  });

  const handleStartCreate = (kind: "file" | "dir", parentDir: string) => {
    setConfirmDeletePath(null);
    setRenamingPath(null);
    setCreateDraft("");
    setPendingCreate({ kind, parentDir });
  };

  const handleSubmitCreate = async () => {
    if (!pendingCreate) {
      return;
    }
    const name = createDraft.trim();
    if (!name) {
      return;
    }
    try {
      if (pendingCreate.kind === "file") {
        const created = await store.createFile(pendingCreate.parentDir, name);
        onOpenFile?.(created);
      } else {
        await store.createDir(pendingCreate.parentDir, name);
      }
      setPendingCreate(null);
      setCreateDraft("");
    } catch {
      // 错误已写入 store.state.error
    }
  };

  const handleStartRename = (node: FileTreeNode) => {
    setPendingCreate(null);
    setConfirmDeletePath(null);
    setRenamingPath(node.path);
    setRenameDraft(node.name);
  };

  const handleSubmitRename = async (fromPath: string) => {
    const nextName = renameDraft.trim();
    if (!nextName) {
      return;
    }
    try {
      await store.renamePath(fromPath, nextName);
      setRenamingPath(null);
      setRenameDraft("");
    } catch {
      // 错误已写入 store.state.error
    }
  };

  const handleConfirmDelete = async (targetPath: string) => {
    try {
      await store.deletePath(targetPath);
      setConfirmDeletePath(null);
    } catch {
      // 错误已写入 store.state.error
    }
  };

  const contextMenuItems = useMemo<readonly ContextMenuEntry[]>(() => {
    if (!contextMenu) {
      return [];
    }

    if (contextMenu.kind === "blank") {
      if (!state.rootPath) {
        return [];
      }
      const rootPath = state.rootPath;
      return [
        {
          id: "new-file",
          label: t("tree.newFile"),
          icon: <FilePlus size={13} />,
          onSelect: () => handleStartCreate("file", rootPath),
        },
        {
          id: "new-dir",
          label: t("tree.newFolder"),
          icon: <FolderPlus size={13} />,
          onSelect: () => handleStartCreate("dir", rootPath),
        },
        { type: "separator", id: "sep-blank-refresh" },
        {
          id: "refresh-dir",
          label: t("tree.refresh"),
          icon: <RefreshCw size={13} />,
          onSelect: () => void store.refreshDir(rootPath).catch(() => {}),
        },
      ];
    }

    const target = contextMenu.node;
    if (target.isDir) {
      return [
        {
          id: "new-file",
          label: t("tree.newFile"),
          icon: <FilePlus size={13} />,
          onSelect: () => handleStartCreate("file", target.path),
        },
        {
          id: "new-dir",
          label: t("tree.newFolder"),
          icon: <FolderPlus size={13} />,
          onSelect: () => handleStartCreate("dir", target.path),
        },
        { type: "separator", id: "sep-dir-edit" },
        {
          id: "rename",
          label: t("tree.rename"),
          icon: <Pencil size={13} />,
          onSelect: () => handleStartRename(target),
        },
        {
          id: "copy-path",
          label: t("tree.copyPath"),
          icon: <Copy size={13} />,
          onSelect: () => void copyTextToClipboard(target.path),
        },
        {
          id: "refresh-dir",
          label: t("tree.refresh"),
          icon: <RefreshCw size={13} />,
          onSelect: () => void store.refreshDir(target.path).catch(() => {}),
        },
        { type: "separator", id: "sep-dir-danger" },
        {
          id: "delete",
          label: t("tree.delete"),
          icon: <Trash2 size={13} />,
          danger: true,
          onSelect: () => setConfirmDeletePath(target.path),
        },
      ];
    }

    return [
      {
        id: "open",
        label: t("tree.open"),
        icon: <FileIcon size={13} />,
        onSelect: () => {
          store.selectPath(target.path);
          onOpenFile?.(target.path);
        },
      },
      { type: "separator", id: "sep-file-edit" },
      {
        id: "rename",
        label: t("tree.rename"),
        icon: <Pencil size={13} />,
        onSelect: () => handleStartRename(target),
      },
      {
        id: "copy-path",
        label: t("tree.copyPath"),
        icon: <Copy size={13} />,
        onSelect: () => void copyTextToClipboard(target.path),
      },
      { type: "separator", id: "sep-file-danger" },
      {
        id: "delete",
        label: t("tree.delete"),
        icon: <Trash2 size={13} />,
        danger: true,
        onSelect: () => setConfirmDeletePath(target.path),
      },
    ];
  }, [contextMenu, onOpenFile, state.rootPath, store, t]);

  return (
    <div
      data-ol-file-tree-panel="true"
      className={cn("flex min-h-0 flex-1 flex-col overflow-hidden", className)}
    >
      <div className="wb-tree-bar">
        <span className="truncate normal-case" title={state.rootPath ?? undefined}>
          {state.rootName || t("tree.noFolder")}
        </span>
        <div className="flex shrink-0 gap-1">
          <button
            type="button"
            title={t("tree.newFile")}
            aria-label={t("tree.newFile")}
            disabled={!state.rootPath}
            onClick={() => state.rootPath && handleStartCreate("file", state.rootPath)}
          >
            <SolarIcon name="new-file" size={14} />
          </button>
          <button
            type="button"
            title={t("tree.newFolder")}
            aria-label={t("tree.newFolder")}
            disabled={!state.rootPath}
            onClick={() => state.rootPath && handleStartCreate("dir", state.rootPath)}
          >
            <SolarIcon name="new-folder" size={14} />
          </button>
          <button
            type="button"
            title={t("tree.refresh")}
            aria-label={t("tree.refresh")}
            disabled={!state.rootPath || state.loading}
            onClick={() => void store.refreshDir().catch(() => {})}
          >
            <SolarIcon name="refresh" size={14} />
          </button>
        </div>
      </div>

      {/* 真实错误提示条 */}
      {state.error ? (
        <div
          role="alert"
          className="flex items-start justify-between gap-2 border-b border-[var(--ol-line)] bg-[var(--ol-danger-bg)] px-2.5 py-1.5 text-[11px] text-[var(--ol-danger)]"
        >
          <div className="flex min-w-0 items-start gap-1.5">
            <AlertCircle size={13} className="mt-0.5 shrink-0" />
            <span className="break-words">{state.error}</span>
          </div>
          <button
            type="button"
            aria-label={t("tree.closeError")}
            onClick={() => store.clearError()}
            className="shrink-0 cursor-pointer rounded-[4px] p-0.5 hover:bg-[var(--ol-card)]"
          >
            <X size={12} />
          </button>
        </div>
      ) : null}

      {/* 内联新建文件/文件夹输入条 */}
      {pendingCreate ? (
        <form
          className="flex items-center gap-1 border-b border-[var(--ol-line)] bg-[var(--ol-card)] px-2 py-1.5"
          onSubmit={(e) => {
            e.preventDefault();
            void handleSubmitCreate();
          }}
        >
          <span className="shrink-0 text-[var(--ol-muted)]">
            {pendingCreate.kind === "file" ? <FilePlus size={13} /> : <FolderPlus size={13} />}
          </span>
          <input
            autoFocus
            aria-label={pendingCreate.kind === "file" ? t("tree.newFileName") : t("tree.newFolderName")}
            placeholder={pendingCreate.kind === "file" ? t("tree.fileNamePlaceholder") : t("tree.folderNamePlaceholder")}
            value={createDraft}
            onChange={(e) => setCreateDraft(e.target.value)}
            onKeyDown={(e) => {
              if (isImeComposing(e)) {
                if (e.key === "Enter") e.preventDefault();
                return;
              }
              if (e.key === "Escape") {
                e.preventDefault();
                setPendingCreate(null);
              }
            }}
            className="h-6 min-w-0 flex-1 rounded-[4px] border border-[var(--ol-line)] bg-[var(--ol-bg)] px-1.5 font-mono text-[11.5px] text-[var(--ol-ink)] outline-none"
          />
          <button
            type="submit"
            title={t("tree.confirmCreate")}
            className="cursor-pointer rounded-[4px] p-0.5 text-[var(--ol-ink)] hover:bg-[var(--ol-hover)]"
          >
            <Check size={12} />
          </button>
          <button
            type="button"
            title={t("tree.cancelCreate")}
            onClick={() => setPendingCreate(null)}
            className="cursor-pointer rounded-[4px] p-0.5 text-[var(--ol-muted)] hover:text-[var(--ol-ink)]"
          >
            <X size={12} />
          </button>
        </form>
      ) : null}

      {/* 主体：空态引导 vs 真实目录树 */}
      {!state.rootPath ? (
        <div
          data-ol-workspace-empty="true"
          className="min-h-0 flex-1 overflow-y-auto pt-1"
        >
          <div className="wb-empty empty">
            <WorkbenchIcon name="folderArt" size={96} />
            <p>{t("tree.openToStart")}</p>
            <button className="wb-primary" onClick={handleOpenFolder} disabled={state.loading}>
              {state.loading ? t("tree.opening") : t("tree.openFolder")}
            </button>
          </div>

          {state.recentWorkspaces.length > 0 ? (
            <div className="flex flex-col gap-1">
              <div className="px-1 text-[11px] font-medium text-[var(--ol-muted)]">{t("tree.recent")}</div>
              <ul className="flex flex-col gap-0.5">
                {state.recentWorkspaces.map((item) => (
                  <li key={item.path}>
                    <button
                      type="button"
                      title={item.path}
                      onClick={() => void store.openWorkspace(item.path).catch(() => {})}
                      className="flex w-full cursor-pointer flex-col rounded-[6px] px-2 py-1.5 text-left hover:bg-[var(--ol-hover)]"
                    >
                      <span className="truncate text-[12px] font-medium text-[var(--ol-ink)]">
                        {item.name}
                      </span>
                      <span className="truncate font-mono text-[10.5px] text-[var(--ol-muted)]">
                        {item.path}
                      </span>
                    </button>
                  </li>
                ))}
              </ul>
            </div>
          ) : null}
        </div>
      ) : (
        <div
          onContextMenu={handleBlankContextMenu}
            className="wb-tree min-h-0 flex-1 overflow-y-auto pt-0 pb-2"
        >
          <button
            type="button"
            data-ol-tree-root={state.rootPath}
            aria-expanded={rootExpanded}
            onClick={() => setRootExpanded((prev) => !prev)}
            onContextMenu={(event) => {
              event.preventDefault();
              event.stopPropagation();
              setContextMenu({ kind: "blank", x: event.clientX, y: event.clientY });
            }}
            className="wb-tree-root flex h-6 w-full cursor-pointer items-center gap-1 px-2 text-left text-[13px] font-medium text-[var(--ol-ink)] transition-colors hover:bg-[var(--ol-hover)]"
            title={state.rootPath}
          >
            <span className="flex w-[18px] shrink-0 items-center justify-center text-[var(--ol-muted)]">
              {rootExpanded ? <ChevronDown size={12} strokeWidth={2} /> : <ChevronRight size={12} strokeWidth={2} />}
            </span>
            <span className="flex w-[16px] shrink-0 items-center justify-center">
              <FolderGlyph open={rootExpanded} />
            </span>
            <span className="truncate">{state.rootName}</span>
          </button>
          {rootExpanded ? (
            state.tree.length === 0 ? (
              <div className="px-2 py-4 text-center text-[11.5px] text-[var(--ol-muted)]">
                {t("tree.emptyDir")}
              </div>
            ) : (
              <ul>
                {state.tree.map((node) => (
                  <FileTreeRow
                    key={node.path}
                    node={node}
                    selectedPath={state.selectedPath}
                    renamingPath={renamingPath}
                    confirmDeletePath={confirmDeletePath}
                    renameDraft={renameDraft}
                    onRenameDraftChange={setRenameDraft}
                    onStartCreate={handleStartCreate}
                    onToggleDir={(dirPath) => void store.toggleDir(dirPath).catch(() => {})}
                    onOpenFile={(filePath) => {
                      store.selectPath(filePath);
                      onOpenFile?.(filePath);
                    }}
                    onStartRename={handleStartRename}
                    onSubmitRename={(fromPath) => void handleSubmitRename(fromPath)}
                    onCancelRename={() => setRenamingPath(null)}
                    onRequestDelete={(targetPath) => setConfirmDeletePath(targetPath)}
                    onConfirmDelete={(targetPath) => void handleConfirmDelete(targetPath)}
                    onCancelDelete={() => setConfirmDeletePath(null)}
                    onNodeContextMenu={handleNodeContextMenu}
                  />
                ))}
              </ul>
            )
          ) : null}
        </div>
      )}

      <ContextMenu
        open={contextMenu !== null}
        x={contextMenu?.x ?? 0}
        y={contextMenu?.y ?? 0}
        items={contextMenuItems}
        onClose={closeContextMenu}
        ariaLabel={t("tree.actionsMenu")}
      />
    </div>
  );
}

export function FileTreePanel(props: FileTreePanelProps) {
  return (
    <ErrorBoundary scope="file-tree-panel">
      <FileTreePanelInner {...props} />
    </ErrorBoundary>
  );
}

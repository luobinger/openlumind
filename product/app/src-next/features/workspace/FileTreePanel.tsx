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
  Folder,
  FolderOpen,
  FolderPlus,
  Pencil,
  RefreshCw,
  Trash2,
  X,
} from "lucide-react";
import { ErrorBoundary } from "../../shared/ErrorBoundary";
import { Button, cn } from "../../shared/ui";
import { ContextMenu, type ContextMenuEntry } from "../../shared/ui/ContextMenu";
import type { FileTreeNode } from "./types";
import { createWorkspaceStore, type WorkspaceStore } from "./workspaceStore";

export interface FileTreePanelProps {
  readonly store?: WorkspaceStore;
  readonly onOpenFile?: (absPath: string) => void;
  readonly className?: string;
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
  const isSelected = selectedPath === node.path;
  const isRenaming = renamingPath === node.path;
  const isConfirmingDelete = confirmDeletePath === node.path;
  const paddingLeft = 8 + node.depth * 14;

  return (
    <li>
      <div
        data-ol-tree-node={node.path}
        style={{ paddingLeft: `${paddingLeft}px` }}
        onContextMenu={(event) => onNodeContextMenu(event, node)}
        className={cn(
          "group flex min-h-[26px] items-center justify-between gap-1 rounded-[6px] pr-1.5 text-[12px] transition-colors",
          isSelected
            ? "bg-[var(--ol-hover)] text-[var(--ol-ink)]"
            : "text-[var(--ol-text)] hover:bg-[var(--ol-hover)]",
          node.ignored && "opacity-65",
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
              aria-label="重命名"
              value={renameDraft}
              onChange={(e) => onRenameDraftChange(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === "Escape") {
                  e.preventDefault();
                  onCancelRename();
                }
              }}
              className="h-6 min-w-0 flex-1 rounded-[4px] border border-[var(--ol-line)] bg-[var(--ol-bg)] px-1.5 font-mono text-[11.5px] text-[var(--ol-ink)] outline-none"
            />
            <button
              type="submit"
              title="确认重命名"
              className="cursor-pointer rounded-[4px] p-0.5 text-[var(--ol-ink)] hover:bg-[var(--ol-card)]"
            >
              <Check size={12} />
            </button>
            <button
              type="button"
              title="取消重命名"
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
              className="flex min-w-0 flex-1 cursor-pointer items-center gap-1.5 py-1 text-left"
            >
              {node.isDir ? (
                <span className="shrink-0 text-[var(--ol-muted)]">
                  {node.expanded ? <ChevronDown size={13} /> : <ChevronRight size={13} />}
                </span>
              ) : (
                <span className="w-[13px] shrink-0" />
              )}
              <span className="shrink-0 text-[var(--ol-muted)]">
                {node.isDir ? (
                  node.expanded ? (
                    <FolderOpen size={13} />
                  ) : (
                    <Folder size={13} />
                  )
                ) : (
                  <FileIcon size={13} />
                )}
              </span>
              <span className="truncate font-mono text-[11.5px]">{node.name}</span>
              {node.loading ? (
                <span className="shrink-0 text-[10px] text-[var(--ol-muted)]">…</span>
              ) : null}
            </button>

            {isConfirmingDelete ? (
              <div className="flex shrink-0 items-center gap-1">
                <button
                  type="button"
                  title="确认移入回收站"
                  onClick={() => onConfirmDelete(node.path)}
                  className="cursor-pointer rounded-[4px] bg-[var(--ol-danger-bg)] px-1.5 py-0.5 text-[10.5px] font-medium text-[var(--ol-danger)]"
                >
                  删除
                </button>
                <button
                  type="button"
                  title="取消"
                  onClick={onCancelDelete}
                  className="cursor-pointer rounded-[4px] px-1 py-0.5 text-[10.5px] text-[var(--ol-muted)] hover:text-[var(--ol-ink)]"
                >
                  取消
                </button>
              </div>
            ) : (
              <div className="hidden shrink-0 items-center gap-0.5 group-hover:flex">
                {node.isDir ? (
                  <>
                    <button
                      type="button"
                      title="在此目录新建文件"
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
                      title="在此目录新建文件夹"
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
                  title="重命名"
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
                  title="移入回收站"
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
        <ul className="flex flex-col gap-0.5">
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

function FileTreePanelInner({ store: injectedStore, onOpenFile, className }: FileTreePanelProps) {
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

  const handleOpenFolder = () => {
    void store.pickAndOpenWorkspace().catch(() => {});
  };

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
          label: "新建文件",
          icon: <FilePlus size={13} />,
          onSelect: () => handleStartCreate("file", rootPath),
        },
        {
          id: "new-dir",
          label: "新建文件夹",
          icon: <FolderPlus size={13} />,
          onSelect: () => handleStartCreate("dir", rootPath),
        },
        { type: "separator", id: "sep-blank-refresh" },
        {
          id: "refresh-dir",
          label: "刷新目录",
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
          label: "新建文件",
          icon: <FilePlus size={13} />,
          onSelect: () => handleStartCreate("file", target.path),
        },
        {
          id: "new-dir",
          label: "新建文件夹",
          icon: <FolderPlus size={13} />,
          onSelect: () => handleStartCreate("dir", target.path),
        },
        { type: "separator", id: "sep-dir-edit" },
        {
          id: "rename",
          label: "重命名",
          icon: <Pencil size={13} />,
          onSelect: () => handleStartRename(target),
        },
        {
          id: "copy-path",
          label: "复制路径",
          icon: <Copy size={13} />,
          onSelect: () => void copyTextToClipboard(target.path),
        },
        {
          id: "refresh-dir",
          label: "刷新目录",
          icon: <RefreshCw size={13} />,
          onSelect: () => void store.refreshDir(target.path).catch(() => {}),
        },
        { type: "separator", id: "sep-dir-danger" },
        {
          id: "delete",
          label: "删除",
          icon: <Trash2 size={13} />,
          danger: true,
          onSelect: () => setConfirmDeletePath(target.path),
        },
      ];
    }

    return [
      {
        id: "open",
        label: "打开",
        icon: <FileIcon size={13} />,
        onSelect: () => {
          store.selectPath(target.path);
          onOpenFile?.(target.path);
        },
      },
      { type: "separator", id: "sep-file-edit" },
      {
        id: "rename",
        label: "重命名",
        icon: <Pencil size={13} />,
        onSelect: () => handleStartRename(target),
      },
      {
        id: "copy-path",
        label: "复制路径",
        icon: <Copy size={13} />,
        onSelect: () => void copyTextToClipboard(target.path),
      },
      { type: "separator", id: "sep-file-danger" },
      {
        id: "delete",
        label: "删除",
        icon: <Trash2 size={13} />,
        danger: true,
        onSelect: () => setConfirmDeletePath(target.path),
      },
    ];
  }, [contextMenu, onOpenFile, state.rootPath, store]);

  return (
    <div
      data-ol-file-tree-panel="true"
      className={cn("flex min-h-0 flex-1 flex-col overflow-hidden", className)}
    >
      {/* 顶部工具栏：当前项目名 + 打开文件夹 + 刷新 + 新建文件/文件夹 */}
      <div className="flex h-8 shrink-0 items-center justify-between gap-1 border-b border-[var(--ol-line)] px-2.5">
        <span
          title={state.rootPath ?? "未打开项目"}
          className="truncate text-[11.5px] font-semibold text-[var(--ol-ink)]"
        >
          {state.rootName ?? "工作区"}
        </span>

        <div className="flex shrink-0 items-center gap-0.5">
          <button
            type="button"
            title="打开文件夹"
            aria-label="打开文件夹"
            onClick={handleOpenFolder}
            className="cursor-pointer rounded-[5px] p-1 text-[var(--ol-muted)] hover:bg-[var(--ol-hover)] hover:text-[var(--ol-ink)]"
          >
            <FolderOpen size={13} />
          </button>
          <button
            type="button"
            title="刷新目录"
            aria-label="刷新目录"
            disabled={!state.rootPath || state.loading}
            onClick={() => void store.refreshDir().catch(() => {})}
            className="cursor-pointer rounded-[5px] p-1 text-[var(--ol-muted)] hover:bg-[var(--ol-hover)] hover:text-[var(--ol-ink)] disabled:cursor-not-allowed disabled:opacity-40"
          >
            <RefreshCw size={13} />
          </button>
          <button
            type="button"
            title="新建文件"
            aria-label="新建文件"
            disabled={!state.rootPath}
            onClick={() => {
              if (state.rootPath) {
                handleStartCreate("file", state.rootPath);
              }
            }}
            className="cursor-pointer rounded-[5px] p-1 text-[var(--ol-muted)] hover:bg-[var(--ol-hover)] hover:text-[var(--ol-ink)] disabled:cursor-not-allowed disabled:opacity-40"
          >
            <FilePlus size={13} />
          </button>
          <button
            type="button"
            title="新建文件夹"
            aria-label="新建文件夹"
            disabled={!state.rootPath}
            onClick={() => {
              if (state.rootPath) {
                handleStartCreate("dir", state.rootPath);
              }
            }}
            className="cursor-pointer rounded-[5px] p-1 text-[var(--ol-muted)] hover:bg-[var(--ol-hover)] hover:text-[var(--ol-ink)] disabled:cursor-not-allowed disabled:opacity-40"
          >
            <FolderPlus size={13} />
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
            aria-label="关闭错误提示"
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
            aria-label={pendingCreate.kind === "file" ? "新文件名" : "新文件夹名"}
            placeholder={pendingCreate.kind === "file" ? "输入文件名…" : "输入文件夹名…"}
            value={createDraft}
            onChange={(e) => setCreateDraft(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Escape") {
                e.preventDefault();
                setPendingCreate(null);
              }
            }}
            className="h-6 min-w-0 flex-1 rounded-[4px] border border-[var(--ol-line)] bg-[var(--ol-bg)] px-1.5 font-mono text-[11.5px] text-[var(--ol-ink)] outline-none"
          />
          <button
            type="submit"
            title="确认创建"
            className="cursor-pointer rounded-[4px] p-0.5 text-[var(--ol-ink)] hover:bg-[var(--ol-hover)]"
          >
            <Check size={12} />
          </button>
          <button
            type="button"
            title="取消创建"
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
          className="flex min-h-0 flex-1 flex-col gap-3 overflow-y-auto p-3"
        >
          <div className="rounded-[var(--ol-radius)] border border-[var(--ol-line)] bg-[var(--ol-card)] p-3 text-center">
            <div className="text-[12.5px] font-semibold text-[var(--ol-ink)]">尚未打开工作区</div>
            <p className="mt-1 text-[11.5px] text-[var(--ol-muted)]">
              选择一个本地项目目录以加载真实文件树与监听变更。
            </p>
            <Button
              variant="primary"
              size="sm"
              onClick={handleOpenFolder}
              disabled={state.loading}
              className="mt-3 w-full gap-1.5"
            >
              <FolderOpen size={14} />
              <span>{state.loading ? "正在打开…" : "打开文件夹"}</span>
            </Button>
          </div>

          {state.recentWorkspaces.length > 0 ? (
            <div className="flex flex-col gap-1">
              <div className="px-1 text-[11px] font-medium text-[var(--ol-muted)]">最近打开</div>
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
          className="min-h-0 flex-1 overflow-y-auto px-1.5 py-1.5"
        >
          {state.tree.length === 0 ? (
            <div className="px-2 py-4 text-center text-[11.5px] text-[var(--ol-muted)]">
              目录为空
            </div>
          ) : (
            <ul className="flex flex-col gap-0.5">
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
          )}
        </div>
      )}

      <ContextMenu
        open={contextMenu !== null}
        x={contextMenu?.x ?? 0}
        y={contextMenu?.y ?? 0}
        items={contextMenuItems}
        onClose={closeContextMenu}
        ariaLabel="文件树操作菜单"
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

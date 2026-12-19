/**
 * 记忆与规则管理视图组件（分栏展示「记忆条目」与「规则文件」）。
 *
 * 设计约束：
 * - 100% 使用 `--ol-*` 语义 CSS 变量，零硬编码十六进制色值；
 * - 无数据时展示清爽真实空态引导，绝不展示假条目；
 * - 凭据拦截命中时显式警示原因且不回显密钥原文。
 */

import { useEffect, useRef, useState, useSyncExternalStore } from "react";
import { SolarIcon } from "../../shared/icons/solarIcons";
import { useSettingsAnchorReveal } from "../../shared/settingsSearch";
import { Badge, Button, cn } from "../../shared/ui";
import {
  GLOBAL_MEMORY_INDEX_ID,
  MAX_MEMORY_BYTES,
  MAX_RULES_BYTES,
  PROJECT_RULE_CANDIDATES,
  type MemoryStore,
} from "./memoryStore";
import type { MemoryScopeFilter } from "./types";

export interface MemoryRulesViewProps {
  readonly store: MemoryStore;
  readonly className?: string;
  /** 设置搜索守卫在 SSR 下覆盖「新建记忆」隐藏表单的初始态；运行时默认关闭。 */
  readonly defaultCreating?: boolean;
}

const SCOPE_OPTIONS: ReadonlyArray<{ readonly value: MemoryScopeFilter; readonly label: string }> = [
  { value: "all", label: "全部" },
  { value: "global", label: "全局" },
  { value: "project", label: "项目" },
];

function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  return `${(bytes / 1024).toFixed(1)} KB`;
}

export function MemoryRulesView({ store, className, defaultCreating }: MemoryRulesViewProps) {
  const workspaceRoot = useSyncExternalStore(
    store.subscribe,
    () => store.getSnapshot().workspaceRoot,
    () => store.getSnapshot().workspaceRoot,
  );

  if (store.unavailableReason) {
    return (
      <section className="mx-auto flex w-full max-w-[960px] flex-col gap-3">
        <h2 className="text-[22px] font-semibold leading-tight tracking-[-0.015em] text-[var(--ol-ink)]">个性化</h2>
        <p role="status" className="text-sm text-[var(--ol-muted)]">{store.unavailableReason}</p>
      </section>
    );
  }
  return (
    <MemoryEditor
      key={workspaceRoot}
      store={store}
      className={className}
      defaultCreating={defaultCreating}
    />
  );
}

function MemoryEditor({ store, className, defaultCreating = false }: MemoryRulesViewProps) {
  const snapshot = useSyncExternalStore(store.subscribe, store.getSnapshot, store.getSnapshot);
  const [creatingMemory, setCreatingMemory] = useState(defaultCreating);
  const pageRootRef = useRef<HTMLDivElement | null>(null);

  useSettingsAnchorReveal({
    pageId: "memory",
    rootRef: pageRootRef,
    prepare: (target) => {
      if (target.tab === "rules") {
        store.setActiveTab("rules");
      } else if (target.tab === "memories") {
        store.setActiveTab("memories");
      } else if (target.tab === "create") {
        store.setActiveTab("memories");
        setCreatingMemory(true);
      }
    },
  });
  const [newScope, setNewScope] = useState<"global" | "project">("global");
  const [newFilename, setNewFilename] = useState("");
  const [newContent, setNewContent] = useState("");
  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null);

  useEffect(() => {
    if (snapshot.lastLoadedAt === null && !snapshot.loading) {
      void store.loadAll();
    }
  }, [store, snapshot.lastLoadedAt, snapshot.loading]);

  const filteredMemories = store.getFilteredMemories();
  const filteredRules = store.getFilteredRules();

  const selectedMemory =
    snapshot.memories.find((m) => m.id === snapshot.selectedMemoryId) ?? null;
  const selectedRule =
    snapshot.rules.find((r) => r.id === snapshot.selectedRuleId) ?? null;

  const isMemoriesTab = snapshot.activeTab === "memories";
  const activeItem = isMemoriesTab ? selectedMemory : selectedRule;
  const activeItemContent = activeItem?.content ?? "";
  const activeItemId = activeItem?.id ?? null;
  // 读取失败可能让选中项切到另一份文档。首帧就要匹配内容，不能等 effect
  // 才把上一个条目的草稿（或初始化空串）从保存按钮上换掉。
  const [draft, setDraft] = useState({ id: activeItemId, base: activeItemContent, text: activeItemContent });
  const draftText = draft.id === activeItemId && draft.base === activeItemContent
    ? draft.text
    : activeItemContent;

  useEffect(() => {
    setDraft({ id: activeItemId, base: activeItemContent, text: activeItemContent });
    setConfirmDeleteId(null);
  }, [activeItemId, activeItemContent]);

  const isDirty = activeItemId !== null && draftText !== activeItemContent;
  const draftScan = draftText ? store.scanCredentials(draftText) : { blocked: false, category: null, reason: null };
  const draftBytes = new TextEncoder().encode(draftText).byteLength;
  const maxBytes = isMemoriesTab ? MAX_MEMORY_BYTES : MAX_RULES_BYTES;

  const missingProjectRules = snapshot.workspaceRoot && !snapshot.loading && !snapshot.error
    ? PROJECT_RULE_CANDIDATES.filter(
        (spec) => !snapshot.rules.some((r) => r.id === `project:${spec.relativePath}`),
      )
    : [];

  const handleCreateMemory = async () => {
    const ok = await store.createMemory({
      scope: newScope,
      filename: newFilename,
      content: newContent,
    });
    if (ok) {
      setCreatingMemory(false);
      setNewFilename("");
      setNewContent("");
    }
  };

  const handleSaveActive = async () => {
    if (!activeItemId || snapshot.loading || snapshot.saving || !isDirty) return;
    if (isMemoriesTab) {
      await store.saveMemory(activeItemId, draftText);
    } else {
      await store.saveRule(activeItemId, draftText);
    }
  };

  return (
    <div
      ref={pageRootRef}
      className={cn("ol-settings-hosted-page mx-auto flex w-full max-w-[880px] flex-col gap-4", className)}
    >
      <header className="flex flex-wrap items-start justify-between gap-3 border-b border-[var(--ol-line)] pb-3.5">
        <div className="min-w-0">
          <div className="flex flex-wrap items-center gap-2">
            <h2 className="text-[22px] font-semibold leading-tight tracking-[-0.015em] text-[var(--ol-ink)]">
              个性化
            </h2>
            <Badge variant="default">
              {snapshot.memories.length} 记忆 / {snapshot.rules.length} 规则
            </Badge>
          </div>
          <p className="mt-1 truncate text-[13px] text-[var(--ol-muted)]">
            {snapshot.personalMemoryDir
              ? `这个项目记得的事、你的要求与规则都在这里；全局记忆：${snapshot.personalMemoryDir}`
              : "管理 ~/.openlumind 下的长期记忆、全局规则与当前项目约定文件；自适应旋钮尚未接入。"}
          </p>
        </div>

        <div className="flex items-center gap-2">
          <Button
            variant="secondary"
            size="sm"
            data-ol-settings-anchor="memory:refresh"
            disabled={snapshot.loading || snapshot.saving}
            onClick={() => void store.loadAll()}
          >
            <SolarIcon name="refresh" size={14} />
            刷新
          </Button>
          <Button
            variant="primary"
            size="sm"
            data-ol-settings-anchor="memory:new"
            disabled={snapshot.loading || snapshot.saving || !snapshot.personalMemoryDir}
            onClick={() => {
              store.clearMessages();
              store.setActiveTab("memories");
              setCreatingMemory((prev) => !prev);
            }}
          >
            <SolarIcon name="new-file" size={14} />
            新建记忆
          </Button>
        </div>
      </header>

      <div className="flex flex-wrap items-center justify-between gap-2.5">
        <div
          role="tablist"
          aria-label="记忆与规则切换"
          className="inline-flex rounded-[10px] border border-[var(--ol-line)] bg-[var(--ol-soft)] p-0.5"
        >
          <button
            type="button"
            role="tab"
            aria-selected={isMemoriesTab}
            data-ol-settings-anchor="memory:tab:memories"
            onClick={() => store.setActiveTab("memories")}
            className={cn(
              "inline-flex cursor-pointer items-center gap-1.5 rounded-[8px] px-3 py-1.5 text-[12.5px] font-medium transition-colors",
              isMemoriesTab
                ? "bg-[var(--ol-card)] text-[var(--ol-ink)] shadow-[var(--ol-shadow)]"
                : "text-[var(--ol-muted)] hover:text-[var(--ol-ink)]",
            )}
          >
            <SolarIcon name="brain" size={14} />
            记忆条目
            <span className="text-[11px] opacity-75">{snapshot.memories.length}</span>
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={!isMemoriesTab}
            data-ol-settings-anchor="memory:tab:rules"
            onClick={() => store.setActiveTab("rules")}
            className={cn(
              "inline-flex cursor-pointer items-center gap-1.5 rounded-[8px] px-3 py-1.5 text-[12.5px] font-medium transition-colors",
              !isMemoriesTab
                ? "bg-[var(--ol-card)] text-[var(--ol-ink)] shadow-[var(--ol-shadow)]"
                : "text-[var(--ol-muted)] hover:text-[var(--ol-ink)]",
            )}
          >
            <SolarIcon name="book" size={14} />
            规则文件
            <span className="text-[11px] opacity-75">{snapshot.rules.length}</span>
          </button>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <div
            role="group"
            aria-label="作用域筛选"
            className="inline-flex items-center gap-1 rounded-[9px] border border-[var(--ol-line)] bg-[var(--ol-card)] p-0.5"
          >
            {SCOPE_OPTIONS.map((opt) => {
              const active = snapshot.scopeFilter === opt.value;
              return (
                <button
                  key={opt.value}
                  type="button"
                  data-ol-settings-anchor={`memory:scope:${opt.value}`}
                  onClick={() => store.setScopeFilter(opt.value)}
                  className={cn(
                    "cursor-pointer rounded-[7px] px-2.5 py-1 text-[12px] transition-colors",
                    active
                      ? "bg-[var(--ol-selected)] font-medium text-[var(--ol-ink)]"
                      : "text-[var(--ol-muted)] hover:text-[var(--ol-ink)]",
                  )}
                >
                  {opt.label}
                </button>
              );
            })}
          </div>

          <label className="relative flex items-center">
            <SolarIcon
              name="search"
              size={13}
              className="pointer-events-none absolute left-2.5 text-[var(--ol-muted)]"
            />
            <input
              type="search"
              aria-label="筛选记忆与规则"
              data-ol-settings-anchor="memory:filter"
              value={snapshot.searchQuery}
              placeholder="搜索文件名或内容..."
              onChange={(e) => store.setSearchQuery(e.currentTarget.value)}
              className="h-8 w-[190px] rounded-[8px] border border-[var(--ol-line)] bg-[var(--ol-paper)] pl-8 pr-2.5 text-[12.5px] text-[var(--ol-ink)] focus:outline-none focus-visible:outline-2 focus-visible:outline-[var(--ol-cool)]"
            />
          </label>
        </div>
      </div>

      {snapshot.error ? (
        <div
          role="alert"
          className="flex items-start justify-between gap-2 rounded-[12px] border border-[var(--ol-danger-border)] bg-[var(--ol-danger-bg)] px-3.5 py-2.5 text-[12.5px] text-[var(--ol-danger)]"
        >
          <span className="min-w-0 break-words">{snapshot.error}</span>
          <button
            type="button"
            onClick={() => store.clearMessages()}
            aria-label="关闭错误提示"
            className="shrink-0 cursor-pointer px-1 text-sm opacity-80 hover:opacity-100"
          >
            ×
          </button>
        </div>
      ) : null}

      {snapshot.notice ? (
        <div
          role="status"
          className="flex items-center gap-2 rounded-[10px] border border-[var(--ol-success-border)] bg-[var(--ol-success-bg)] px-3.5 py-2 text-[12.5px] text-[var(--ol-success)]"
        >
          <SolarIcon name="check-circle" size={14} />
          <span>{snapshot.notice}</span>
        </div>
      ) : null}

      {creatingMemory ? (
        <section
          aria-label="新建记忆条目"
          className="rounded-[12px] border border-[var(--ol-line)] bg-[var(--ol-card)] p-4"
        >
          <div className="mb-3 flex items-center justify-between gap-2">
            <h3 className="text-[14px] font-semibold text-[var(--ol-ink)]">新建记忆条目</h3>
            <Button
              variant="ghost"
              size="sm"
              data-ol-settings-anchor="memory:create:cancel"
              onClick={() => setCreatingMemory(false)}
            >
              取消
            </Button>
          </div>
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <label className="flex flex-col gap-1 text-xs text-[var(--ol-muted)]">
              <span>作用域</span>
              <select
                aria-label="作用域"
                data-ol-settings-anchor="memory:create:scope"
                value={newScope}
                onChange={(e) =>
                  setNewScope(e.currentTarget.value === "project" ? "project" : "global")
                }
                className="h-8 rounded-[8px] border border-[var(--ol-line)] bg-[var(--ol-paper)] px-2.5 text-[12.5px] text-[var(--ol-ink)] focus:outline-none"
              >
                <option value="global">全局记忆 (~/.openlumind/memory)</option>
                <option value="project" disabled={!snapshot.projectMemoryDir}>
                  项目记忆 {snapshot.projectMemoryDir ? "" : "(需先打开工作区)"}
                </option>
              </select>
            </label>
            <label className="flex flex-col gap-1 text-xs text-[var(--ol-muted)]">
              <span>文件名（自动补全 .md）</span>
              <input
                type="text"
                aria-label="文件名"
                data-ol-settings-anchor="memory:create:filename"
                value={newFilename}
                placeholder="例如：coding-conventions.md"
                onChange={(e) => setNewFilename(e.currentTarget.value)}
                className="h-8 rounded-[8px] border border-[var(--ol-line)] bg-[var(--ol-paper)] px-2.5 text-[12.5px] text-[var(--ol-ink)] focus:outline-none"
              />
            </label>
            <label className="flex flex-col gap-1 text-xs text-[var(--ol-muted)] sm:col-span-2">
              <span>内容（保存前自动扫描明文密钥）</span>
              <textarea
                rows={5}
                aria-label="内容"
                data-ol-settings-anchor="memory:create:content"
                value={newContent}
                placeholder="# 记忆标题&#10;&#10;记录需要跨轮次记住的事实、约定或避坑经验..."
                onChange={(e) => setNewContent(e.currentTarget.value)}
                className="rounded-[8px] border border-[var(--ol-line)] bg-[var(--ol-paper)] p-2.5 font-mono text-[12px] text-[var(--ol-ink)] focus:outline-none"
              />
            </label>
          </div>
          <div className="mt-3 flex items-center justify-between gap-2">
            <span className="flex items-center gap-1.5 text-[11.5px] text-[var(--ol-muted)]">
              <SolarIcon name="shield" size={13} />
              已启用凭据拦截：含明文密钥的内容将被拒绝写入
            </span>
            <Button
              variant="primary"
              size="sm"
              data-ol-settings-anchor="memory:create:submit"
              disabled={snapshot.saving}
              onClick={() => void handleCreateMemory()}
            >
              {snapshot.saving ? "保存中..." : "创建并保存"}
            </Button>
          </div>
        </section>
      ) : null}

      <div className="grid grid-cols-1 gap-4 lg:grid-cols-[270px_minmax(0,1fr)]">
        <aside className="flex flex-col gap-2 rounded-[12px] border border-[var(--ol-line)] bg-[var(--ol-card)] p-2.5">
          {snapshot.loading &&
          (isMemoriesTab ? filteredMemories.length === 0 : filteredRules.length === 0) ? (
            <div className="px-3 py-8 text-center text-[12.5px] text-[var(--ol-muted)]">
              正在读取本机{isMemoriesTab ? "记忆" : "规则"}...
            </div>
          ) : isMemoriesTab ? (
            filteredMemories.length === 0 ? (
              <div className="flex flex-col items-center gap-2 rounded-[10px] border border-dashed border-[var(--ol-line)] bg-[var(--ol-paper)] px-3 py-8 text-center">
                <SolarIcon name="brain" size={20} className="text-[var(--ol-muted)]" />
                <p className="text-[12.5px] font-medium text-[var(--ol-ink)]">暂无匹配的记忆条目</p>
                <p className="text-[11.5px] text-[var(--ol-muted)]">
                  点击右上角「新建记忆」在 ~/.openlumind/memory 中创建。
                </p>
              </div>
            ) : (
              <div role="listbox" aria-label="记忆条目列表" className="flex flex-col gap-1">
                {filteredMemories.map((item) => {
                  const active = item.id === snapshot.selectedMemoryId;
                  return (
                    <button
                      key={item.id}
                      type="button"
                      role="option"
                      aria-selected={active}
                      onClick={() => store.selectMemory(item.id)}
                      className={cn(
                        "flex cursor-pointer flex-col items-start gap-1 rounded-[9px] px-3 py-2 text-left transition-colors",
                        active
                          ? "bg-[var(--ol-selected)] text-[var(--ol-ink)]"
                          : "text-[var(--ol-text)] hover:bg-[var(--ol-soft)]",
                      )}
                    >
                      <div className="flex w-full items-center justify-between gap-2">
                        <span className="truncate text-[13px] font-semibold text-[var(--ol-ink)]">
                          {item.name}
                        </span>
                        <Badge variant={item.scope === "global" ? "accent" : "default"}>
                          {item.scope === "global" ? "全局" : "项目"}
                        </Badge>
                      </div>
                      <div className="flex w-full items-center justify-between gap-2 text-[11.5px] text-[var(--ol-muted)]">
                        <span className="truncate">{item.title}</span>
                        <span className="shrink-0">{formatBytes(item.bytes)}</span>
                      </div>
                    </button>
                  );
                })}
              </div>
            )
          ) : (
            <div className="flex flex-col gap-2">
              {filteredRules.length === 0 ? (
                <div className="flex flex-col items-center gap-2 rounded-[10px] border border-dashed border-[var(--ol-line)] bg-[var(--ol-paper)] px-3 py-8 text-center">
                  <SolarIcon name="book" size={20} className="text-[var(--ol-muted)]" />
                  <p className="text-[12.5px] font-medium text-[var(--ol-ink)]">暂无匹配的规则文件</p>
                  <p className="text-[11.5px] text-[var(--ol-muted)]">
                    打开项目工作区后会自动扫描 AGENTS.md / CLAUDE.md / .cursorrules。
                  </p>
                </div>
              ) : (
                <div role="listbox" aria-label="规则文件列表" className="flex flex-col gap-1">
                  {filteredRules.map((item) => {
                    const active = item.id === snapshot.selectedRuleId;
                    return (
                      <button
                        key={item.id}
                        type="button"
                        role="option"
                        aria-selected={active}
                        onClick={() => store.selectRule(item.id)}
                        className={cn(
                          "flex cursor-pointer flex-col items-start gap-1 rounded-[9px] px-3 py-2 text-left transition-colors",
                          active
                            ? "bg-[var(--ol-selected)] text-[var(--ol-ink)]"
                            : "text-[var(--ol-text)] hover:bg-[var(--ol-soft)]",
                        )}
                      >
                        <div className="flex w-full items-center justify-between gap-2">
                          <span className="truncate text-[13px] font-semibold text-[var(--ol-ink)]">
                            {item.relativePath}
                          </span>
                          <Badge variant={item.scope === "global" ? "accent" : "default"}>
                            {item.scope === "global" ? "全局" : "项目"}
                          </Badge>
                        </div>
                        <div className="flex w-full items-center justify-between gap-2 text-[11.5px] text-[var(--ol-muted)]">
                          <span className="truncate">{item.name}</span>
                          <span className="shrink-0">{formatBytes(item.bytes)}</span>
                        </div>
                      </button>
                    );
                  })}
                </div>
              )}

              {missingProjectRules.length > 0 ? (
                <div className="border-t border-[var(--ol-line)] pt-2">
                  <p className="mb-1.5 px-1 text-[11px] font-medium text-[var(--ol-muted)]">
                    快速创建项目规则
                  </p>
                  <div className="flex flex-wrap gap-1.5 px-1">
                    {missingProjectRules.map((spec) => (
                      <button
                        key={spec.relativePath}
                        type="button"
                        onClick={() =>
                          void store.createProjectRule(
                            spec.relativePath,
                            `# ${spec.name}\n\n在此编写当前项目的长期协作规范。\n`,
                          )
                        }
                        className="cursor-pointer rounded-[6px] border border-[var(--ol-line)] bg-[var(--ol-paper)] px-2 py-0.5 text-[11px] text-[var(--ol-text)] transition-colors hover:bg-[var(--ol-soft)]"
                      >
                        + {spec.name}
                      </button>
                    ))}
                  </div>
                </div>
              ) : null}
            </div>
          )}
        </aside>

        <section className="flex min-h-[380px] flex-col gap-3 rounded-[12px] border border-[var(--ol-line)] bg-[var(--ol-card)] p-4">
          {!activeItemId ? (
            <div className="flex flex-1 flex-col items-center justify-center gap-2 text-center text-sm text-[var(--ol-muted)]">
              <SolarIcon name={isMemoriesTab ? "brain" : "book"} size={24} />
              <p>
                {isMemoriesTab
                  ? "请从左侧选择一条记忆查看或编辑内容"
                  : "请从左侧选择一份规则文件查看或编辑内容"}
              </p>
            </div>
          ) : (
            <>
              <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[var(--ol-line)] pb-3">
                <div className="min-w-0">
                  <div className="flex flex-wrap items-center gap-2">
                    <h3 className="truncate text-[15px] font-semibold text-[var(--ol-ink)]">
                      {isMemoriesTab ? selectedMemory?.name : selectedRule?.relativePath}
                    </h3>
                    <Badge
                      variant={
                        (isMemoriesTab ? selectedMemory?.scope : selectedRule?.scope) === "global"
                          ? "accent"
                          : "default"
                      }
                    >
                      {(isMemoriesTab ? selectedMemory?.scope : selectedRule?.scope) === "global"
                        ? "全局"
                        : "项目"}
                    </Badge>
                    {isDirty ? <Badge variant="warning">未保存</Badge> : null}
                  </div>
                  <p className="mt-0.5 truncate font-mono text-[11.5px] text-[var(--ol-muted)]">
                    {isMemoriesTab ? selectedMemory?.filePath : selectedRule?.filePath}
                  </p>
                </div>

                <div className="flex items-center gap-1.5">
                  {isMemoriesTab &&
                  selectedMemory &&
                  selectedMemory.id !== GLOBAL_MEMORY_INDEX_ID ? (
                    confirmDeleteId === selectedMemory.id ? (
                      <>
                        <Button
                          variant="danger"
                          size="sm"
                          disabled={snapshot.saving}
                          onClick={() => {
                            void store.deleteMemory(selectedMemory.id);
                            setConfirmDeleteId(null);
                          }}
                        >
                          确认删除
                        </Button>
                        <Button
                          variant="ghost"
                          size="sm"
                          onClick={() => setConfirmDeleteId(null)}
                        >
                          取消
                        </Button>
                      </>
                    ) : (
                      <Button
                        variant="ghost"
                        size="sm"
                        onClick={() => setConfirmDeleteId(selectedMemory.id)}
                      >
                        <SolarIcon name="trash" size={14} />
                        删除
                      </Button>
                    )
                  ) : null}

                  <Button
                    variant="primary"
                    size="sm"
                    disabled={snapshot.loading || snapshot.saving || !isDirty || draftScan.blocked}
                    onClick={() => void handleSaveActive()}
                  >
                    {snapshot.saving ? "保存中..." : "保存"}
                  </Button>
                </div>
              </div>

              {draftScan.blocked ? (
                <div
                  role="alert"
                  className="flex items-center gap-2 rounded-[9px] border border-[var(--ol-warning-border)] bg-[var(--ol-warning-bg)] px-3 py-2 text-[12px] text-[var(--ol-warning)]"
                >
                  <SolarIcon name="shield" size={14} />
                  <span>{draftScan.reason}</span>
                </div>
              ) : null}

              <textarea
                aria-label={isMemoriesTab ? "记忆内容编辑器" : "规则内容编辑器"}
                value={draftText}
                disabled={snapshot.loading || snapshot.saving}
                onChange={(e) => setDraft({ id: activeItemId, base: activeItemContent, text: e.currentTarget.value })}
                placeholder="在此输入 Markdown 内容..."
                className="min-h-[260px] flex-1 resize-y rounded-[9px] border border-[var(--ol-line)] bg-[var(--ol-paper)] p-3 font-mono text-[12.5px] leading-relaxed text-[var(--ol-ink)] focus:outline-none focus-visible:outline-2 focus-visible:outline-[var(--ol-cool)]"
              />

              <div className="flex flex-wrap items-center justify-between gap-2 text-[11.5px] text-[var(--ol-muted)]">
                <span className="flex items-center gap-1.5">
                  <SolarIcon name="shield" size={13} />
                  安全门控：明文密钥自动拦截，禁止持久化
                </span>
                <span className={draftBytes > maxBytes ? "text-[var(--ol-danger)]" : undefined}>
                  {formatBytes(draftBytes)} / {formatBytes(maxBytes)}
                </span>
              </div>
            </>
          )}
        </section>
      </div>
    </div>
  );
}

/**
 * 在线扩展市场子视图：
 * - 对接 `MarketplaceStore`（`marketplace_list` / `marketplace_search` / `marketplace_install` + `ext_uninstall`）；
 * - 零假数据：离线、请求失败、空目录与无匹配筛选均诚实呈现；
 * - 全 `--ol-*` 语义变量，零硬编码十六进制色值。
 */

import { useEffect, useMemo, useState, useSyncExternalStore } from "react";
import { SolarIcon } from "../../shared/icons/solarIcons";
import { Badge, Button } from "../../shared/ui";
import {
  extractMarketplaceTags,
  filterMarketplaceEntries,
  formatDownloads,
  isMarketplaceEntryInstalled,
  type MarketplaceStore,
} from "./marketplaceStore";

export interface MarketplaceSectionProps {
  readonly store: MarketplaceStore;
  readonly installedIds: ReadonlySet<string>;
  readonly active: boolean;
}

export function MarketplaceSection({
  store,
  installedIds,
  active,
}: MarketplaceSectionProps) {
  const snapshot = useSyncExternalStore(
    store.subscribe,
    store.getSnapshot,
    store.getSnapshot,
  );
  const [confirmUninstallId, setConfirmUninstallId] = useState<string | null>(null);

  useEffect(() => {
    if (active && snapshot.lastLoadedAt === null && !snapshot.loading && !snapshot.searching) {
      void store.loadCatalog();
    }
  }, [active, store, snapshot.lastLoadedAt, snapshot.loading, snapshot.searching]);

  const tags = useMemo(
    () => extractMarketplaceTags(snapshot.entries),
    [snapshot.entries],
  );

  const visibleEntries = useMemo(
    () =>
      filterMarketplaceEntries(
        snapshot.entries,
        snapshot.usingRemoteSearch ? "" : snapshot.query,
        snapshot.selectedTag,
      ),
    [snapshot.entries, snapshot.query, snapshot.selectedTag, snapshot.usingRemoteSearch],
  );

  const isFetching = snapshot.loading || snapshot.searching;
  const hasFilters = Boolean(snapshot.query.trim() || snapshot.selectedTag);

  return (
    <section aria-label="在线扩展市场" className="flex flex-col gap-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex flex-wrap items-center gap-2">
          <h3 className="text-[14px] font-semibold text-[var(--ol-ink)]">在线市场</h3>
          <span className="text-[12px] text-[var(--ol-muted)]">
            {visibleEntries.length}
            {hasFilters && snapshot.entries.length !== visibleEntries.length
              ? ` / ${snapshot.entries.length}`
              : ""}{" "}
            项
          </span>
          {snapshot.offline ? <Badge variant="warning">离线 / 无法连接</Badge> : null}
          {snapshot.usingRemoteSearch ? <Badge variant="accent">远程检索结果</Badge> : null}
        </div>

        <Button
          variant="secondary"
          size="sm"
          data-ol-settings-anchor="extensions:market:refresh"
          disabled={isFetching}
          onClick={() => void store.loadCatalog()}
        >
          <SolarIcon name="refresh" size={14} />
          {snapshot.loading ? "加载中..." : "刷新市场"}
        </Button>
      </div>

      <form
        className="flex flex-wrap items-center gap-2"
        onSubmit={(event) => {
          event.preventDefault();
          void store.search();
        }}
      >
        <div className="relative min-w-[220px] flex-1">
          <span className="pointer-events-none absolute top-1/2 left-2.5 -translate-y-1/2 text-[var(--ol-muted)]">
            <SolarIcon name="search" size={14} />
          </span>
          <input
            type="search"
            data-ol-settings-anchor="extensions:market:search"
            value={snapshot.query}
            placeholder="搜索扩展名称、ID、作者或标签..."
            aria-label="搜索在线扩展市场"
            onChange={(event) => store.setQuery(event.currentTarget.value)}
            className="h-8 w-full rounded-[8px] border border-[var(--ol-line)] bg-[var(--ol-paper)] pr-3 pl-8 text-[12.5px] text-[var(--ol-ink)] placeholder:text-[var(--ol-muted)] focus:border-[var(--ol-cool)] focus:outline-none"
          />
        </div>
        <Button
          type="submit"
          variant="secondary"
          size="sm"
          data-ol-settings-anchor="extensions:market:submit"
          disabled={isFetching}
        >
          {snapshot.searching ? "搜索中..." : "搜索"}
        </Button>
        {hasFilters ? (
          <Button
            type="button"
            variant="ghost"
            size="sm"
            disabled={isFetching}
            onClick={() => store.clearFilters()}
          >
            清空筛选
          </Button>
        ) : null}
      </form>

      {tags.length > 0 ? (
        <div className="flex flex-wrap items-center gap-1.5" role="group" aria-label="标签筛选">
          <button
            type="button"
            onClick={() => store.setTag(null)}
            className={
              snapshot.selectedTag === null
                ? "cursor-pointer rounded-full border border-[var(--ol-cool)] bg-[var(--accent-soft)] px-2.5 py-0.5 text-[11px] font-medium text-[var(--ol-cool)]"
                : "cursor-pointer rounded-full border border-[var(--ol-line)] bg-[var(--ol-card)] px-2.5 py-0.5 text-[11px] text-[var(--ol-muted)] hover:text-[var(--ol-ink)]"
            }
          >
            全部
          </button>
          {tags.map((tag) => {
            const selected =
              snapshot.selectedTag?.toLowerCase() === tag.toLowerCase();
            return (
              <button
                key={tag}
                type="button"
                onClick={() => store.setTag(selected ? null : tag)}
                className={
                  selected
                    ? "cursor-pointer rounded-full border border-[var(--ol-cool)] bg-[var(--accent-soft)] px-2.5 py-0.5 text-[11px] font-medium text-[var(--ol-cool)]"
                    : "cursor-pointer rounded-full border border-[var(--ol-line)] bg-[var(--ol-card)] px-2.5 py-0.5 text-[11px] text-[var(--ol-muted)] hover:text-[var(--ol-ink)]"
                }
              >
                {tag}
              </button>
            );
          })}
        </div>
      ) : null}

      {snapshot.error ? (
        <div
          role="alert"
          className="flex flex-wrap items-start justify-between gap-2 rounded-[12px] border border-[var(--ol-danger-border)] bg-[var(--ol-danger-bg)] px-3.5 py-2.5 text-[12.5px] text-[var(--ol-danger)]"
        >
          <div className="min-w-0 flex-1 break-words">
            <div className="font-medium">
              {snapshot.offline ? "无法连接在线市场源" : "在线市场操作失败"}
            </div>
            <div className="mt-0.5 opacity-90">{snapshot.error}</div>
          </div>
          <div className="flex shrink-0 items-center gap-1.5">
            <Button
              variant="secondary"
              size="sm"
              disabled={isFetching}
              onClick={() => void store.loadCatalog()}
            >
              重试
            </Button>
            <button
              type="button"
              onClick={() => store.clearMessages()}
              aria-label="关闭市场错误提示"
              className="cursor-pointer px-1 text-sm opacity-80 hover:opacity-100"
            >
              ×
            </button>
          </div>
        </div>
      ) : null}

      {snapshot.notice ? (
        <div
          role="status"
          className="rounded-[10px] border border-[var(--ol-success-border)] bg-[var(--ol-success-bg)] px-3.5 py-2 text-[12.5px] text-[var(--ol-success)]"
        >
          {snapshot.notice}
        </div>
      ) : null}

      {isFetching && snapshot.entries.length === 0 ? (
        <div className="rounded-[12px] border border-[var(--ol-line)] bg-[var(--ol-card)] px-5 py-8 text-center text-sm text-[var(--ol-muted)]">
          正在拉取在线市场目录...
        </div>
      ) : visibleEntries.length === 0 ? (
        <div className="flex flex-col items-center justify-center gap-2 rounded-[12px] border border-dashed border-[var(--ol-line)] bg-[var(--ol-card)] px-6 py-10 text-center">
          <div className="flex h-10 w-10 items-center justify-center rounded-[10px] border border-[var(--ol-line)] bg-[var(--ol-paper)] text-[var(--ol-muted)]">
            <SolarIcon name="plugin" size={20} />
          </div>
          <div className="text-[13.5px] font-medium text-[var(--ol-ink)]">
            {snapshot.offline
              ? "当前处于离线状态或市场源不可达"
              : hasFilters
                ? "未找到匹配的在线扩展"
                : snapshot.error
                  ? "未能读取在线市场目录"
                  : "在线市场暂无可用扩展"}
          </div>
          <p className="max-w-[440px] text-[12px] text-[var(--ol-muted)]">
            {snapshot.offline
              ? "请检查网络连接后点击「重试」。本应用不会展示模拟或缓存的占位插件卡片。"
              : hasFilters
                ? "尝试更换搜索关键词或清除标签筛选。"
                : "市场源当前未返回任何扩展条目。你仍可在「内置扩展」安装内置插件，或通过右上角「从本地 .zip 安装」。"}
          </p>
          {hasFilters ? (
            <Button variant="secondary" size="sm" onClick={() => store.clearFilters()}>
              重置筛选
            </Button>
          ) : null}
        </div>
      ) : (
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
          {visibleEntries.map((entry) => {
            const installed = isMarketplaceEntryInstalled(entry.id, installedIds);
            const isBusy = snapshot.busyId === entry.id;
            const feedback = snapshot.installStates[entry.id] ?? null;
            const isConfirming = confirmUninstallId === entry.id;
            const entryTags = Array.isArray(entry.tags)
              ? entry.tags.filter((t) => t.trim().length > 0)
              : [];

            return (
              <article
                key={entry.id}
                className="flex flex-col justify-between gap-3 rounded-[12px] border border-[var(--ol-line)] bg-[var(--ol-card)] p-4"
              >
                <div className="min-w-0">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="text-[13.5px] font-semibold text-[var(--ol-ink)]">
                      {entry.name || entry.id}
                    </span>
                    {entry.version ? (
                      <Badge variant="default">v{entry.version}</Badge>
                    ) : null}
                    {installed ? <Badge variant="success">已安装</Badge> : null}
                  </div>
                  <div className="mt-1 truncate font-mono text-[11px] text-[var(--ol-muted)]">
                    {entry.id}
                  </div>
                  {entry.description ? (
                    <p className="mt-1.5 line-clamp-2 text-[12px] text-[var(--ol-muted)]">
                      {entry.description}
                    </p>
                  ) : (
                    <p className="mt-1.5 text-[12px] text-[var(--ol-muted)]">
                      暂无简介
                    </p>
                  )}

                  <div className="mt-2 flex flex-wrap items-center gap-x-3 gap-y-1 text-[11.5px] text-[var(--ol-muted)]">
                    {entry.author ? <span>作者：{entry.author}</span> : null}
                    <span>下载：{formatDownloads(entry.downloads)}</span>
                  </div>

                  {entryTags.length > 0 ? (
                    <div className="mt-2 flex flex-wrap items-center gap-1">
                      {entryTags.slice(0, 3).map((tag) => (
                        <Badge key={tag} variant="muted">
                          {tag}
                        </Badge>
                      ))}
                      {entryTags.length > 3 ? (
                        <Badge variant="muted">+{entryTags.length - 3}</Badge>
                      ) : null}
                    </div>
                  ) : null}

                  {feedback && feedback.status === "installing" ? (
                    <div className="mt-2 rounded-[8px] border border-[var(--ol-line)] bg-[var(--ol-paper)] px-2.5 py-1.5 text-[11.5px] text-[var(--ol-muted)]">
                      {feedback.message || "正在下载并校验扩展包..."}
                    </div>
                  ) : null}
                  {feedback && feedback.status === "error" && feedback.message ? (
                    <div className="mt-2 rounded-[8px] border border-[var(--ol-danger-border)] bg-[var(--ol-danger-bg)] px-2.5 py-1.5 text-[11.5px] text-[var(--ol-danger)] break-words">
                      {feedback.message}
                    </div>
                  ) : null}
                  {feedback && feedback.status === "installed" && feedback.message ? (
                    <div className="mt-2 rounded-[8px] border border-[var(--ol-success-border)] bg-[var(--ol-success-bg)] px-2.5 py-1.5 text-[11.5px] text-[var(--ol-success)]">
                      {feedback.message}
                    </div>
                  ) : null}
                </div>

                <div className="flex items-center justify-end gap-1.5 border-t border-[var(--ol-line)] pt-2.5">
                  {installed ? (
                    isConfirming ? (
                      <>
                        <Button
                          variant="danger"
                          size="sm"
                          disabled={isBusy}
                          onClick={() => {
                            void store.uninstall(entry.id, entry.name);
                            setConfirmUninstallId(null);
                          }}
                        >
                          {isBusy ? "卸载中..." : "确认卸载"}
                        </Button>
                        <Button
                          variant="ghost"
                          size="sm"
                          disabled={isBusy}
                          onClick={() => setConfirmUninstallId(null)}
                        >
                          取消
                        </Button>
                      </>
                    ) : (
                      <Button
                        variant="ghost"
                        size="sm"
                        disabled={isBusy}
                        onClick={() => setConfirmUninstallId(entry.id)}
                      >
                        卸载
                      </Button>
                    )
                  ) : (
                    <Button
                      variant="primary"
                      size="sm"
                      disabled={isBusy}
                      onClick={() => void store.install(entry)}
                    >
                      {isBusy ? "安装中..." : "安装"}
                    </Button>
                  )}
                </div>
              </article>
            );
          })}
        </div>
      )}

      <p className="text-[11px] text-[var(--ol-muted)]">
        安全说明：在线安装仅允许公网 HTTPS 归档（经 `net_guard` 校验，上限 64MB）并在解压后校验扩展 ID 一致性；卸载复用本地 `ext_uninstall`。当前后端市场源为内置固定注册表，暂不支持自定义源地址。
      </p>
    </section>
  );
}

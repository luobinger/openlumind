/**
 * 扩展插件市场视图：
 * - 分为「已安装」「内置扩展」「在线市场」三个子标签，并提供「从本地安装包安装」操作；
 * - 支持启停切换、卸载确认、内置扩展安装、本地 `.zip` 安装、入口资源摘要查看与在线市场检索/安装/卸载；
 * - 零假数据：无扩展或离线时展示诚实空态引导；
 * - 全 --ol-* 语义变量（零硬编码十六进制色值），仅通过 `core/ipc` 与 Store 访问原生能力。
 */

import { useEffect, useMemo, useRef, useState, useSyncExternalStore } from "react";
import { SolarIcon } from "../../shared/icons/solarIcons";
import { useSettingsAnchorReveal } from "../../shared/settingsSearch";
import {
  Badge,
  Button,
  Switch,
  Tabs,
  TabsContent,
  TabsList,
  TabsTrigger,
  cn,
} from "../../shared/ui";
import { isBuiltinInstalled, type ExtensionsStore } from "./extensionsStore";
import { MarketplaceSection } from "./MarketplaceSection";
import type { MarketplaceStore } from "./marketplaceStore";

export type ExtensionsMarketTab = "installed" | "builtin" | "marketplace";

export interface ExtensionsMarketViewProps {
  readonly store: ExtensionsStore;
  /** 可选在线扩展市场 Store；未传入时「在线市场」标签页展示诚实的未接入提示，保持向后兼容。 */
  readonly marketplaceStore?: MarketplaceStore;
  readonly defaultTab?: ExtensionsMarketTab;
  readonly onPickZip?: () => Promise<string | null>;
  /** @deprecated 后端 `ext_install_from_path` 实际接收 `.zip` 归档包，请优先使用 `onPickZip`。 */
  readonly onPickDir?: () => Promise<string | null>;
  readonly className?: string;
}

export function ExtensionsMarketView({
  store,
  marketplaceStore,
  defaultTab = "installed",
  onPickZip,
  onPickDir,
  className,
}: ExtensionsMarketViewProps) {
  const snapshot = useSyncExternalStore(
    store.subscribe,
    store.getSnapshot,
    store.getSnapshot,
  );

  const [activeTab, setActiveTab] = useState<ExtensionsMarketTab>(defaultTab);
  const [confirmUninstall, setConfirmUninstall] = useState<string | null>(null);
  const [showPathForm, setShowPathForm] = useState(false);
  const [archivePath, setArchivePath] = useState("");
  const pageRootRef = useRef<HTMLDivElement | null>(null);

  useSettingsAnchorReveal({
    pageId: "extensions",
    rootRef: pageRootRef,
    prepare: (target) => {
      if (
        target.tab === "installed" ||
        target.tab === "builtin" ||
        target.tab === "marketplace"
      ) {
        setActiveTab(target.tab);
      }
    },
  });

  const installedIds = useMemo(
    () => new Set(snapshot.installed.map((item) => item.manifest.id)),
    [snapshot.installed],
  );

  useEffect(() => {
    if (snapshot.lastLoadedAt === null && !snapshot.loading) {
      void store.loadAll();
    }
  }, [store, snapshot.lastLoadedAt, snapshot.loading]);

  const pickArchive = onPickZip ?? onPickDir;

  const handleInstallFromLocal = async () => {
    if (pickArchive) {
      try {
        const picked = await pickArchive();
        if (picked && picked.trim()) {
          await store.installFromPath(picked.trim());
        }
        return;
      } catch (error) {
        const message = error instanceof Error ? error.message : String(error);
        store.reportError(`选择本地扩展安装包失败：${message}`);
        return;
      }
    }
    setShowPathForm((prev) => !prev);
  };

  const handleSubmitPath = async () => {
    const ok = await store.installFromPath(archivePath);
    if (ok) {
      setArchivePath("");
      setShowPathForm(false);
    }
  };

  return (
    <div
      ref={pageRootRef}
      className={cn("ol-settings-hosted-page mx-auto flex w-full max-w-[880px] flex-col gap-5", className)}
    >
      <header className="flex flex-wrap items-start justify-between gap-3 border-b border-[var(--ol-line)] pb-3.5">
        <div className="min-w-0">
          <div className="flex flex-wrap items-center gap-2">
            <h2 className="text-[22px] font-semibold leading-tight tracking-[-0.015em] text-[var(--ol-ink)]">
              插件
            </h2>
            <Badge variant="default">已安装 {snapshot.installed.length}</Badge>
            <Badge variant="muted">内置 {snapshot.builtins.length}</Badge>
          </div>
          <p className="mt-1 text-[12.5px] text-[var(--ol-muted)]">
            管理本地已安装与内置沙盒扩展；支持启停、卸载、读取资源摘要与从本地包含 extension.json 的 .zip 归档包安装。
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <Button
            variant="secondary"
            size="sm"
            data-ol-settings-anchor="extensions:refresh"
            disabled={snapshot.loading}
            onClick={() => void store.loadAll()}
          >
            <SolarIcon name="refresh" size={14} />
            刷新
          </Button>
          <Button
            variant="primary"
            size="sm"
            data-ol-settings-anchor="extensions:installZip"
            disabled={snapshot.installingPath}
            onClick={() => void handleInstallFromLocal()}
          >
            {snapshot.installingPath ? "安装中..." : "从本地 .zip 安装"}
          </Button>
        </div>
      </header>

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
          className="rounded-[10px] border border-[var(--ol-success-border)] bg-[var(--ol-success-bg)] px-3.5 py-2 text-[12.5px] text-[var(--ol-success)]"
        >
          {snapshot.notice}
        </div>
      ) : null}

      {showPathForm ? (
        <section
          aria-label="从本地路径安装扩展"
          className="rounded-[12px] border border-[var(--ol-line)] bg-[var(--ol-card)] p-4"
        >
          <div className="flex flex-col gap-2">
            <label className="flex flex-col gap-1 text-xs text-[var(--ol-muted)]">
              <span>本地扩展安装包路径（后端当前校验包含 extension.json 的 .zip 归档）</span>
              <div className="flex flex-wrap items-center gap-2">
                <input
                  type="text"
                  value={archivePath}
                  placeholder="/path/to/my-extension.zip"
                  onChange={(e) => setArchivePath(e.currentTarget.value)}
                  className="h-8 min-w-[240px] flex-1 rounded-[8px] border border-[var(--ol-line)] bg-[var(--ol-paper)] px-2.5 font-mono text-[12.5px] text-[var(--ol-ink)] focus:outline-none"
                />
                <Button
                  variant="primary"
                  size="sm"
                  disabled={snapshot.installingPath}
                  onClick={() => void handleSubmitPath()}
                >
                  安装
                </Button>
                <Button
                  variant="ghost"
                  size="sm"
                  onClick={() => {
                    setShowPathForm(false);
                    setArchivePath("");
                  }}
                >
                  取消
                </Button>
              </div>
            </label>
          </div>
        </section>
      ) : null}

      <Tabs
        value={activeTab}
        onValueChange={(value) => setActiveTab(value as ExtensionsMarketTab)}
        className="flex flex-col gap-4"
      >
        <TabsList aria-label="扩展插件视图切换" className="ol-extensions-tabs self-start">
          <TabsTrigger value="installed" data-ol-settings-anchor="extensions:tab:installed">
            已安装（{snapshot.installed.length}）
          </TabsTrigger>
          <TabsTrigger value="builtin" data-ol-settings-anchor="extensions:tab:builtin">
            内置扩展（{snapshot.builtins.length}）
          </TabsTrigger>
          <TabsTrigger value="marketplace" data-ol-settings-anchor="extensions:tab:marketplace">在线市场</TabsTrigger>
        </TabsList>

        <TabsContent value="installed" className="mt-0">
          <section aria-label="已安装扩展" className="flex flex-col gap-3">
        <div className="flex items-center justify-between gap-2">
          <h3 className="text-[14px] font-semibold text-[var(--ol-ink)]">已安装</h3>
          <span className="text-[12px] text-[var(--ol-muted)]">
            {snapshot.installed.length} 项
          </span>
        </div>

        {snapshot.loading && snapshot.installed.length === 0 ? (
          <div className="rounded-[12px] border border-[var(--ol-line)] bg-[var(--ol-card)] px-5 py-8 text-center text-sm text-[var(--ol-muted)]">
            正在读取已安装扩展...
          </div>
        ) : snapshot.installed.length === 0 ? (
          <div className="flex flex-col items-center justify-center gap-2 rounded-[12px] border border-dashed border-[var(--ol-line)] bg-[var(--ol-card)] px-6 py-10 text-center">
            <div className="flex h-10 w-10 items-center justify-center rounded-[10px] border border-[var(--ol-line)] bg-[var(--ol-paper)] text-[var(--ol-muted)]">
              <SolarIcon name="plugin" size={20} />
            </div>
            <div className="text-[13.5px] font-medium text-[var(--ol-ink)]">
              尚未安装任何扩展
            </div>
            <p className="max-w-[420px] text-[12px] text-[var(--ol-muted)]">
              可以切换到「内置扩展」或「在线市场」安装扩展，或使用右上角「从本地 .zip 安装」导入包含 extension.json 的扩展包。
            </p>
          </div>
        ) : (
          <div className="flex flex-col gap-3">
            {snapshot.installed.map((item) => {
              const { manifest, enabled } = item;
              const isBusy = snapshot.busyId === manifest.id;
              const isReading = snapshot.readingAssetId === manifest.id;
              const isConfirming = confirmUninstall === manifest.id;
              const asset =
                snapshot.activeAssetId === manifest.id
                  ? snapshot.assetPreviews[manifest.id] ?? null
                  : null;
              const commandCount = manifest.contributes?.commands?.length ?? 0;

              return (
                <article
                  key={manifest.id}
                  className="rounded-[12px] border border-[var(--ol-line)] bg-[var(--ol-card)] p-4"
                >
                  <div className="flex flex-wrap items-start justify-between gap-3">
                    <div className="min-w-0 flex-1">
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="text-[14px] font-semibold text-[var(--ol-ink)]">
                          {manifest.name || manifest.id}
                        </span>
                        {manifest.version ? (
                          <Badge variant="default">v{manifest.version}</Badge>
                        ) : null}
                        <Badge variant="muted">{manifest.id}</Badge>
                        {!enabled ? <Badge variant="warning">已禁用</Badge> : null}
                        {commandCount > 0 ? (
                          <Badge variant="accent">{commandCount} 命令</Badge>
                        ) : null}
                      </div>
                      {manifest.description ? (
                        <p className="mt-1.5 text-[12.5px] text-[var(--ol-muted)]">
                          {manifest.description}
                        </p>
                      ) : null}
                      <div className="mt-2 flex flex-wrap items-center gap-2 text-[11.5px] text-[var(--ol-muted)]">
                        {manifest.author ? <span>作者：{manifest.author}</span> : null}
                        <span>入口：{manifest.main || "index.js"}</span>
                        {manifest.permissions.length > 0 ? (
                          <span>权限：{manifest.permissions.join(", ")}</span>
                        ) : null}
                      </div>
                    </div>

                    <div className="flex items-center gap-2">
                      <Switch
                        checked={enabled}
                        aria-label={`启用扩展 ${manifest.name || manifest.id}`}
                        disabled={isBusy}
                        onCheckedChange={(checked) => {
                          void store.setEnabled(manifest.id, checked);
                        }}
                      />
                    </div>
                  </div>

                  <div className="mt-3 flex flex-wrap items-center justify-between gap-2 border-t border-[var(--ol-line)] pt-3">
                    <div className="flex items-center gap-1.5">
                      <Button
                        variant="secondary"
                        size="sm"
                        disabled={!enabled || isReading}
                        onClick={() => {
                          if (asset) {
                            store.closeAssetPreview();
                          } else {
                            void store.readAsset(manifest.id, manifest.main);
                          }
                        }}
                      >
                        {isReading
                          ? "读取中..."
                          : asset
                            ? "收起资源摘要"
                            : "查看资源摘要"}
                      </Button>
                    </div>

                    <div className="flex items-center gap-1.5">
                      {isConfirming ? (
                        <>
                          <Button
                            variant="danger"
                            size="sm"
                            disabled={isBusy}
                            onClick={() => {
                              void store.uninstall(manifest.id);
                              setConfirmUninstall(null);
                            }}
                          >
                            确认卸载
                          </Button>
                          <Button
                            variant="ghost"
                            size="sm"
                            onClick={() => setConfirmUninstall(null)}
                          >
                            取消
                          </Button>
                        </>
                      ) : (
                        <Button
                          variant="ghost"
                          size="sm"
                          disabled={isBusy}
                          onClick={() => setConfirmUninstall(manifest.id)}
                        >
                          卸载
                        </Button>
                      )}
                    </div>
                  </div>

                  {asset ? (
                    <div className="mt-3 rounded-[10px] border border-[var(--ol-line)] bg-[var(--ol-paper)] p-3">
                      <div className="mb-2 flex flex-wrap items-center justify-between gap-2 text-[11.5px] text-[var(--ol-muted)]">
                        <span className="font-mono text-[var(--ol-ink)]">{asset.rel}</span>
                        <div className="flex items-center gap-2">
                          <span>{asset.lineCount} 行</span>
                          <span>{asset.bytes} 字节</span>
                          {asset.truncated ? <Badge variant="warning">已截断</Badge> : null}
                        </div>
                      </div>
                      <pre className="max-h-[240px] overflow-auto rounded-[8px] border border-[var(--ol-line)] bg-[var(--ol-card)] p-2.5 font-mono text-[11.5px] leading-relaxed text-[var(--ol-ink)]">
                        {asset.preview || "（空文件）"}
                      </pre>
                    </div>
                  ) : null}
                </article>
              );
            })}
          </div>
        )}
          </section>
        </TabsContent>

        <TabsContent value="builtin" className="mt-0">
          <section aria-label="内置扩展" className="flex flex-col gap-3">
        <div className="flex items-center justify-between gap-2">
          <h3 className="text-[14px] font-semibold text-[var(--ol-ink)]">内置扩展</h3>
          <span className="text-[12px] text-[var(--ol-muted)]">
            {snapshot.builtins.length} 项
          </span>
        </div>

        {snapshot.loading && snapshot.builtins.length === 0 ? (
          <div className="rounded-[12px] border border-[var(--ol-line)] bg-[var(--ol-card)] px-5 py-8 text-center text-sm text-[var(--ol-muted)]">
            正在读取内置扩展清单...
          </div>
        ) : snapshot.builtins.length === 0 ? (
          <div className="rounded-[12px] border border-dashed border-[var(--ol-line)] bg-[var(--ol-card)] px-6 py-8 text-center text-[12.5px] text-[var(--ol-muted)]">
            当前没有可用的内置扩展清单。
          </div>
        ) : (
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            {snapshot.builtins.map((manifest) => {
              const alreadyInstalled = isBuiltinInstalled(manifest.id, snapshot.installed);
              const isBusy = snapshot.busyId === manifest.id;

              return (
                <article
                  key={manifest.id}
                  className="flex flex-col justify-between gap-3 rounded-[12px] border border-[var(--ol-line)] bg-[var(--ol-card)] p-4"
                >
                  <div>
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="text-[13.5px] font-semibold text-[var(--ol-ink)]">
                        {manifest.name || manifest.id}
                      </span>
                      {manifest.version ? (
                        <Badge variant="default">v{manifest.version}</Badge>
                      ) : null}
                      {alreadyInstalled ? <Badge variant="success">已安装</Badge> : null}
                    </div>
                    <div className="mt-1 font-mono text-[11px] text-[var(--ol-muted)]">
                      {manifest.id}
                    </div>
                    {manifest.description ? (
                      <p className="mt-1.5 line-clamp-2 text-[12px] text-[var(--ol-muted)]">
                        {manifest.description}
                      </p>
                    ) : null}
                  </div>

                  <div className="flex items-center justify-between gap-2 border-t border-[var(--ol-line)] pt-2.5">
                    <span className="truncate text-[11px] text-[var(--ol-muted)]">
                      {manifest.permissions.length > 0
                        ? `权限：${manifest.permissions.join(", ")}`
                        : "无额外权限"}
                    </span>
                    <Button
                      variant={alreadyInstalled ? "ghost" : "secondary"}
                      size="sm"
                      disabled={isBusy}
                      onClick={() => void store.installBuiltin(manifest.id)}
                    >
                      {isBusy ? "安装中..." : alreadyInstalled ? "重新安装" : "安装"}
                    </Button>
                  </div>
                </article>
              );
            })}
          </div>
        )}
          </section>
        </TabsContent>

        <TabsContent value="marketplace" className="mt-0">
          {marketplaceStore ? (
            <MarketplaceSection
              store={marketplaceStore}
              installedIds={installedIds}
              active={activeTab === "marketplace"}
            />
          ) : (
            <section
              aria-label="在线扩展市场"
              className="flex flex-col items-center justify-center gap-2 rounded-[12px] border border-dashed border-[var(--ol-line)] bg-[var(--ol-card)] px-6 py-10 text-center"
            >
              <div className="flex h-10 w-10 items-center justify-center rounded-[10px] border border-[var(--ol-line)] bg-[var(--ol-paper)] text-[var(--ol-muted)]">
                <SolarIcon name="plugin" size={20} />
              </div>
              <div className="text-[13.5px] font-medium text-[var(--ol-ink)]">
                在线市场尚未接入当前会话
              </div>
              <p className="max-w-[440px] text-[12px] text-[var(--ol-muted)]">
                当前宿主未传入在线市场状态源（marketplaceStore）。你仍可在「已安装」「内置扩展」管理本地扩展，或使用右上角「从本地 .zip 安装」。
              </p>
            </section>
          )}
        </TabsContent>
      </Tabs>
    </div>
  );
}

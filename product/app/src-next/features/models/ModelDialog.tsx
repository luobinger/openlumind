/**
 * 托管/自定义模型配置弹窗与设置页视图（React）。
 * - 基于 shared/ui 的 Dialog、Button、Tabs、Badge、Separator 实现；
 * - 明确标注「密钥仅存入本机 0600 凭据库，不落盘明文」（ADR-003）；
 * - 全部颜色使用语义 CSS 变量（0 硬编码十六进制，禁止不安全 HTML 注入）；
 * - 外包 <ErrorBoundary scope="model-dialog" />。
 */

import { useEffect, useReducer, useRef, useState, useSyncExternalStore } from "react";
import type { GatewayClient } from "../../core/gateway";
import { ErrorBoundary } from "../../shared/ErrorBoundary";
import { SolarIcon } from "../../shared/icons/solarIcons";
import { useSettingsAnchorReveal } from "../../shared/settingsSearch";
import {
  Badge,
  Button,
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  Separator,
  Tabs,
  TabsContent,
  TabsList,
  TabsTrigger,
} from "../../shared/ui";
import {
  createModelDiscoveryPort,
  discoverLocalModels,
  fetchRemoteModels,
  type ModelDiscoveryPort,
} from "./modelDiscovery";
import {
  deleteCustomModelFromGateway,
  discoverLocalModelsFromGateway,
  saveCustomModelToGateway,
  selectActiveModelInGateway,
  syncModelsFromGateway,
} from "./modelApiSync";
import {
  EMPTY_MODEL_FORM,
  applyDiscoveredModelToForm,
  formatModelSavedMessage,
  modelInputFromForm,
  modelToFormState,
  type ModelFormState,
} from "./modelForm";
import {
  DEFAULT_CONTEXT_WINDOW,
  ModelStore,
  createModelStore,
  normalizeModelContextWindow,
} from "./modelStore";
import { useQuickMenuPosition } from "./modelQuickMenuPosition";
import {
  STORED_IN_VAULT_PLACEHOLDER,
  type DiscoveredModelEntry,
  type ModelDefinition,
  type ModelProtocol,
} from "./types";

export interface ModelDialogProps {
  readonly open: boolean;
  readonly onOpenChange: (open: boolean) => void;
  readonly store?: ModelStore;
  readonly gatewayClient?: GatewayClient;
  readonly discoveryPort?: ModelDiscoveryPort;
  readonly onRefreshModels?: () => Promise<void>;
  readonly onTestConnection?: (model: ModelDefinition) => Promise<{ ok: boolean; message: string }>;
}

export interface ModelsSettingsViewProps {
  readonly store?: ModelStore;
  readonly gatewayClient?: GatewayClient;
  readonly discoveryPort?: ModelDiscoveryPort;
  readonly onRefreshModels?: () => Promise<void>;
  readonly onTestConnection?: (model: ModelDefinition) => Promise<{ ok: boolean; message: string }>;
  /** 设置搜索守卫在 SSR 下覆盖隐藏子页签的初始态；运行时默认 registry。 */
  readonly defaultTab?: "registry" | "editor" | "discover";
}

function formatContextBadge(tokens: number | undefined): string {
  const value = normalizeModelContextWindow(tokens) ?? DEFAULT_CONTEXT_WINDOW;
  if (value >= 1_000_000) {
    return `${(value / 1_000_000).toFixed(value % 1_000_000 === 0 ? 0 : 1)}M`;
  }
  return `${Math.round(value / 1000)}K`;
}

interface OwnedModelStore {
  readonly store: ModelStore;
  disposed: boolean;
}

/**
 * 外部注入的 ModelStore 始终归调用方所有；只有组件自己创建的实例才由本组件释放。
 *
 * 事故形状：曾用 useState(() => externalStore ?? createModelStore()) 保存 fallback，
 * 首次注入的外部实例被误当成 fallback——external→无→卸载时把宿主实例 dispose，
 * 无→external→无时又把已 dispose 的旧实例重新交回界面；StrictMode 的 effect
 * setup→cleanup→setup 也会把仍在使用的实例提前释放。
 * 这里把自建实例限定在 effect 生命周期内：每次 setup 新建、cleanup 立即释放并标记
 * disposed，渲染只接受未释放的实例；外部实例出现时只切换引用、绝不释放。
 */
function useWorkspaceModelStore(externalStore: ModelStore | undefined): ModelStore | null {
  const ownedRef = useRef<OwnedModelStore | null>(null);
  const [, bumpStoreRevision] = useReducer((revision: number) => revision + 1, 0);

  useEffect(() => {
    if (externalStore) {
      return undefined;
    }
    const owned: OwnedModelStore = { store: createModelStore(), disposed: false };
    ownedRef.current = owned;
    bumpStoreRevision();
    return () => {
      owned.disposed = true;
      owned.store.dispose();
    };
  }, [externalStore]);

  if (externalStore) {
    return externalStore;
  }
  const owned = ownedRef.current;
  return owned && !owned.disposed ? owned.store : null;
}

function ModelsWorkspace({
  store: externalStore,
  ...props
}: ModelsSettingsViewProps & { readonly onClose?: () => void }) {
  const store = useWorkspaceModelStore(externalStore);
  if (!store) {
    return (
      <div
        role="status"
        data-testid="models-workspace-initializing"
        className="rounded-[var(--ol-radius)] border border-[var(--border-subtle)] bg-[var(--surface-paper)] p-4 text-center text-xs text-[var(--text-muted)]"
      >
        正在初始化模型注册表…
      </div>
    );
  }
  return <ModelsWorkspaceContent {...props} store={store} />;
}

function ModelsWorkspaceContent({
  store,
  gatewayClient,
  discoveryPort: externalDiscoveryPort,
  onRefreshModels,
  onTestConnection,
  onClose,
  defaultTab = "registry",
}: ModelsSettingsViewProps & { readonly store: ModelStore; readonly onClose?: () => void }) {
  const discoveryPort =
    externalDiscoveryPort ?? (gatewayClient ? createModelDiscoveryPort({ gateway: gatewayClient }) : undefined);
  const snapshot = useSyncExternalStore(store.subscribe, store.getSnapshot, store.getSnapshot);
  const pageRootRef = useRef<HTMLDivElement | null>(null);

  const [activeTab, setActiveTab] = useState<string>(defaultTab);

  useSettingsAnchorReveal({
    pageId: "models",
    rootRef: pageRootRef,
    prepare: (target) => {
      if (target.tab === "registry" || target.tab === "editor" || target.tab === "discover") {
        setActiveTab(target.tab);
      }
    },
  });
  const [form, setForm] = useState<ModelFormState>(EMPTY_MODEL_FORM);
  const [statusMessage, setStatusMessage] = useState<{
    tone: "ok" | "err" | "info";
    text: string;
  } | null>(null);
  const [discovering, setDiscovering] = useState(false);
  const [testing, setTesting] = useState(false);
  const [discoveredList, setDiscoveredList] = useState<readonly DiscoveredModelEntry[]>([]);
  const [formSaving, setFormSaving] = useState(false);
  const [deletingId, setDeletingId] = useState<string | null>(null);
  const [selectingId, setSelectingId] = useState<string | null>(null);
  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null);
  const [showSecret, setShowSecret] = useState(false);

  const handleEditModel = (model: ModelDefinition) => {
    setForm(modelToFormState(model));
    setShowSecret(false);
    setConfirmDeleteId(null);
    setStatusMessage(null);
    setActiveTab("editor");
  };

  const handleCreateNew = () => {
    setForm(EMPTY_MODEL_FORM);
    setShowSecret(false);
    setStatusMessage(null);
    setActiveTab("editor");
  };

  const cancelEditing = () => {
    setForm(EMPTY_MODEL_FORM);
    setShowSecret(false);
    setStatusMessage(null);
    if (onClose) {
      onClose();
      return;
    }
    setActiveTab("registry");
    requestAnimationFrame(() => {
      pageRootRef.current?.querySelector<HTMLButtonElement>('[data-ol-settings-anchor="models:tab:registry"]')?.focus();
    });
  };

  const handleRefreshList = async () => {
    setStatusMessage(null);
    if (onRefreshModels) {
      try {
        await onRefreshModels();
        setStatusMessage({ tone: "ok", text: "已刷新模型列表" });
      } catch (err) {
        setStatusMessage({
          tone: "err",
          text: err instanceof Error ? err.message : String(err),
        });
      }
      return;
    }
    if (!gatewayClient) {
      setStatusMessage({ tone: "info", text: "未注入网关客户端，当前显示本地缓存模型列表" });
      return;
    }
    const result = await syncModelsFromGateway({ client: gatewayClient, store });
    if (!result.ok) {
      setStatusMessage({ tone: "err", text: result.error });
      return;
    }
    setStatusMessage({
      tone: "ok",
      text: `已从本地网关同步 ${result.models.length} 个模型`,
    });
  };

  const handleSelectModel = async (modelId: string) => {
    if (selectingId) return;
    setStatusMessage(null);
    setSelectingId(modelId);
    try {
      if (gatewayClient) {
        await selectActiveModelInGateway({ client: gatewayClient, store, modelId });
      } else {
        store.selectModel(modelId);
      }
    } catch (err) {
      setStatusMessage({
        tone: "err",
        text: err instanceof Error ? err.message : String(err),
      });
    } finally {
      setSelectingId(null);
    }
  };

  const handleSave = async (event: React.FormEvent) => {
    event.preventDefault();
    if (formSaving) return;
    setStatusMessage(null);
    const modelInput = modelInputFromForm(form);
    setFormSaving(true);
    try {
      const saved = gatewayClient
        ? await saveCustomModelToGateway({ client: gatewayClient, store, input: modelInput })
        : await store.saveCustomModel(modelInput);
      setStatusMessage({
        tone: "ok",
        text: formatModelSavedMessage(saved, form.clearSecret),
      });
      setForm(EMPTY_MODEL_FORM);
      setShowSecret(false);
      setActiveTab("registry");
    } catch (err) {
      setStatusMessage({
        tone: "err",
        text: err instanceof Error ? err.message : String(err),
      });
    } finally {
      setFormSaving(false);
    }
  };

  const requestDelete = (modelId: string) => {
    setStatusMessage(null);
    setConfirmDeleteId(modelId);
  };

  const cancelDelete = () => {
    setConfirmDeleteId(null);
  };

  const handleDelete = async (modelId: string) => {
    if (deletingId) return;
    setStatusMessage(null);
    setDeletingId(modelId);
    try {
      if (gatewayClient) {
        await deleteCustomModelFromGateway({ client: gatewayClient, store, modelId });
      } else {
        await store.deleteCustomModel(modelId);
      }
      setConfirmDeleteId(null);
      setStatusMessage({ tone: "info", text: `已移除模型 ${modelId}` });
    } catch (err) {
      setStatusMessage({
        tone: "err",
        text: err instanceof Error ? err.message : String(err),
      });
    } finally {
      setDeletingId(null);
    }
  };

  const handleDiscoverLocal = async () => {
    if (discovering) return;
    if (!gatewayClient && !discoveryPort) {
      setStatusMessage({ tone: "err", text: "未注入模型发现端口或网关客户端，无法扫描本机服务" });
      return;
    }
    setDiscovering(true);
    setStatusMessage(null);
    try {
      if (gatewayClient) {
        const res = await discoverLocalModelsFromGateway({ client: gatewayClient });
        if (!res.ok) {
          setStatusMessage({ tone: "err", text: res.error });
          return;
        }
        setDiscoveredList(res.models);
        setStatusMessage({
          tone: res.models.length > 0 ? "ok" : "info",
          text:
            res.models.length > 0
              ? `发现 ${res.models.length} 个本机模型`
              : "未检测到运行中的本机模型服务",
        });
        return;
      }
      const items = await discoverLocalModels(discoveryPort!);
      setDiscoveredList(items);
      setStatusMessage({
        tone: items.length > 0 ? "ok" : "info",
        text: items.length > 0 ? `发现 ${items.length} 个本机模型` : "未检测到运行中的本机模型服务",
      });
    } catch (err) {
      setStatusMessage({
        tone: "err",
        text: err instanceof Error ? err.message : String(err),
      });
    } finally {
      setDiscovering(false);
    }
  };

  const handleDiscoverRemote = async () => {
    if (discovering) return;
    if (!discoveryPort) {
      setStatusMessage({ tone: "err", text: "未注入模型发现端口，无法拉取远端模型" });
      return;
    }
    if (!form.baseUrl.trim()) {
      setStatusMessage({ tone: "err", text: "请先填写模型服务基址后再拉取模型列表" });
      return;
    }
    setDiscovering(true);
    setStatusMessage(null);
    try {
      const useStoredCredential =
        form.hasStoredSecret &&
        !form.clearSecret &&
        form.apiKey === STORED_IN_VAULT_PLACEHOLDER;
      const result = await fetchRemoteModels(
        {
          baseUrl: form.baseUrl.trim(),
          apiKey: useStoredCredential ? undefined : form.apiKey,
          useStoredCredential,
          proxy: form.proxy.trim() || undefined,
          provider: form.provider.trim() || "custom",
          protocol: form.protocol,
        },
        discoveryPort,
      );
      if (result.error) {
        setStatusMessage({ tone: "err", text: result.error });
        return;
      }
      setDiscoveredList(result.models);
      setStatusMessage({
        tone: "ok",
        text: `成功拉取 ${result.models.length} 个远端模型`,
      });
    } catch (err) {
      setStatusMessage({
        tone: "err",
        text: err instanceof Error ? err.message : String(err),
      });
    } finally {
      setDiscovering(false);
    }
  };

  const handleTestConnectivity = async () => {
    if (testing) return;
    setTesting(true);
    setStatusMessage(null);
    try {
      if (onTestConnection) {
        const probeModel: ModelDefinition = {
          id: form.id.trim() || "probe",
          provider: form.provider.trim() || "custom",
          displayName: form.displayName.trim() || "Probe",
          baseUrl: form.baseUrl.trim(),
          upstreamBase: form.baseUrl.trim(),
          ...(form.upstreamModel.trim() ? { upstreamModel: form.upstreamModel.trim() } : {}),
          ...(form.proxy.trim() ? { proxy: form.proxy.trim() } : {}),
          ...(form.group.trim() ? { group: form.group.trim() } : {}),
          protocol: form.protocol,
          hasSecret: Boolean(form.apiKey.trim()),
          reportedContext: normalizeModelContextWindow(form.reportedContext),
          managed: false,
          source: "custom",
          isLocal: false,
        };
        const res = await onTestConnection(probeModel);
        setStatusMessage({ tone: res.ok ? "ok" : "err", text: res.message });
        return;
      }
      await handleDiscoverRemote();
    } finally {
      setTesting(false);
    }
  };

  const applyDiscoveredModel = (entry: DiscoveredModelEntry) => {
    setForm((prev) => applyDiscoveredModelToForm(prev, entry));
    setShowSecret(false);
    setActiveTab("editor");
  };

  const statusTone = statusMessage?.tone ?? "err";
  const statusIsError = statusTone === "err";

  return (
    <div className="flex flex-col gap-4" ref={pageRootRef}>
      {!onClose && activeTab === "registry" && (
        <div className="ol-model-overview">
          <section>
            <h3>模型列表</h3>
            <p>{snapshot.models.length ? `已注册 ${snapshot.models.length} 个模型，其中 ${snapshot.models.filter(model => model.isLocal).length} 个来自本机。` : "尚未添加模型。可以手动配置服务，也可以从本机发现模型。"}</p>
          </section>
          <section>
            <h3>本机模型</h3>
            <p>启动 Ollama 或 LM Studio 后，检测正在运行的服务并选择要导入的模型。</p>
            <Button type="button" variant="secondary" size="sm" disabled={discovering}
              onClick={() => { setActiveTab("discover"); void handleDiscoverLocal(); }}>
              检测本机模型
            </Button>
          </section>
        </div>
      )}
      {activeTab === "editor" && (
        <div role="note" className="flex items-center gap-2 text-xs text-[var(--ol-muted)]">
          <SolarIcon name="shield" size={16} />
          <span>密钥保存在本机凭据库中。保留原有占位符即可继续使用已存密钥。</span>
        </div>
      )}

      {(statusMessage || snapshot.error) && (
        <div
          role={statusIsError ? "alert" : "status"}
          className="rounded-[var(--ol-radius)] border px-3 py-2 text-xs"
          style={{
            borderColor:
              statusIsError
                ? "var(--ol-danger)"
                : statusMessage?.tone === "ok"
                  ? "var(--ol-success)"
                  : "var(--border-subtle)",
            background:
              statusIsError
                ? "var(--ol-danger-bg)"
                : statusMessage?.tone === "ok"
                  ? "var(--ol-success-bg)"
                  : "var(--surface-paper)",
            color:
              statusIsError
                ? "var(--ol-danger)"
                : statusMessage?.tone === "ok"
                  ? "var(--ol-success)"
                  : "var(--text-primary)",
          }}
        >
          {statusMessage?.text ?? snapshot.error}
        </div>
      )}

      <Tabs value={activeTab} onValueChange={setActiveTab}>
        <div className="ol-models-toolbar flex items-center justify-between gap-2">
          <TabsList className="ol-models-tabs">
            <TabsTrigger value="registry" data-ol-settings-anchor="models:tab:registry">模型注册表 ({snapshot.models.length})</TabsTrigger>
            <TabsTrigger value="editor" data-ol-settings-anchor="models:tab:editor">
              {form.editingId ? "编辑模型" : "新增自定义模型"}
            </TabsTrigger>
            <TabsTrigger value="discover" data-ol-settings-anchor="models:tab:discover">一键发现</TabsTrigger>
          </TabsList>
          <div className="ol-models-actions flex items-center gap-1.5">
            {(gatewayClient || onRefreshModels) && (
              <Button
                type="button"
                size="sm"
                variant="ghost"
                data-ol-settings-anchor="models:refresh"
                disabled={snapshot.loading}
                onClick={() => void handleRefreshList()}
              >
                {snapshot.loading ? "刷新中…" : "刷新列表"}
              </Button>
            )}
            <Button
              type="button"
              size="sm"
              variant="primary"
              data-ol-settings-anchor="models:new"
              onClick={handleCreateNew}
            >
              新增模型
            </Button>
          </div>
        </div>

        <TabsContent value="registry" className="mt-3 flex flex-col gap-2">
          {snapshot.models.length === 0 ? (
            <div className="rounded-[var(--ol-radius)] border border-[var(--border-subtle)] bg-[var(--surface-paper)] p-5 text-center text-xs text-[var(--text-muted)]">
              暂无已注册模型，可点击「新增模型」或前往「一键发现」导入本机/远端模型。
            </div>
          ) : (
            <div className="flex max-h-[320px] flex-col gap-2 overflow-y-auto pr-1">
              {snapshot.models.map((model) => {
                const isActive = snapshot.activeModelId === model.id;
                return (
                  <div
                    key={model.id}
                    className="flex items-center justify-between gap-3 rounded-[var(--ol-radius)] border px-3 py-2.5"
                    style={{
                      borderColor: isActive ? "var(--accent-solid)" : "var(--border-subtle)",
                      background: isActive ? "var(--surface-selected)" : "var(--surface-paper)",
                    }}
                  >
                    <div className="min-w-0 flex-1">
                      <div className="flex flex-wrap items-center gap-1.5">
                        <span className="truncate text-sm font-medium text-[var(--text-primary)]">
                          {model.displayName}
                        </span>
                        <Badge variant={isActive ? "accent" : "default"}>
                          {formatContextBadge(model.reportedContext ?? model.context)}
                        </Badge>
                        {model.managed && <Badge variant="default">托管</Badge>}
                        {model.isLocal && <Badge variant="success">本机</Badge>}
                        {model.hasSecret && <Badge variant="warning">0600 凭据库</Badge>}
                      </div>
                      <div className="mt-0.5 truncate text-xs text-[var(--text-muted)]">
                        {model.provider} · {model.protocol} · {model.upstreamBase || model.baseUrl}
                      </div>
                    </div>

                    <div className="flex shrink-0 items-center gap-1.5">
                      {!isActive && (
                        <Button
                          type="button"
                          size="sm"
                          variant="ghost"
                          disabled={
                            selectingId !== null || deletingId !== null || formSaving
                          }
                          onClick={() => void handleSelectModel(model.id)}
                        >
                          {selectingId === model.id ? "切换中…" : "设为当前"}
                        </Button>
                      )}
                      {!model.managed && (
                        confirmDeleteId === model.id ? (
                          <>
                            <Button
                              type="button"
                              size="sm"
                              variant="danger"
                              disabled={deletingId !== null}
                              onClick={() => void handleDelete(model.id)}
                            >
                              {deletingId === model.id ? "删除中…" : "确认删除"}
                            </Button>
                            <Button
                              type="button"
                              size="sm"
                              variant="ghost"
                              disabled={deletingId !== null}
                              onClick={cancelDelete}
                            >
                              取消
                            </Button>
                          </>
                        ) : (
                          <>
                            <Button
                              type="button"
                              size="sm"
                              variant="ghost"
                              disabled={
                                deletingId !== null || selectingId !== null || formSaving
                              }
                              onClick={() => handleEditModel(model)}
                            >
                              编辑
                            </Button>
                            <Button
                              type="button"
                              size="sm"
                              variant="ghost"
                              disabled={
                                deletingId !== null || selectingId !== null || formSaving
                              }
                              onClick={() => requestDelete(model.id)}
                            >
                              删除
                            </Button>
                          </>
                        )
                      )}
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </TabsContent>

        <TabsContent value="editor" className="mt-3">
          <form className="flex flex-col gap-3" onSubmit={(e) => void handleSave(e)}>
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
              <label className="flex flex-col gap-1 text-xs">
                <span className="font-medium text-[var(--text-secondary)]">显示名称</span>
                <input
                  type="text"
                  required
                  aria-label="显示名称"
                  data-ol-settings-anchor="models:field:displayName"
                  value={form.displayName}
                  onChange={(e) => setForm((prev) => ({ ...prev, displayName: e.target.value }))}
                  placeholder="例如：DeepSeek-V4"
                  className="rounded-[var(--ol-radius)] border border-[var(--border-subtle)] bg-[var(--surface-paper)] px-2.5 py-1.5 text-sm text-[var(--text-primary)]"
                />
              </label>

              <label className="flex flex-col gap-1 text-xs">
                <span className="font-medium text-[var(--text-secondary)]">模型分组</span>
                <input
                  type="text"
                  aria-label="模型分组"
                  data-ol-settings-anchor="models:field:group"
                  value={form.group}
                  onChange={(e) => setForm((prev) => ({ ...prev, group: e.target.value }))}
                  placeholder="例如：我的中转站（留空使用默认分组）"
                  className="rounded-[var(--ol-radius)] border border-[var(--border-subtle)] bg-[var(--surface-paper)] px-2.5 py-1.5 text-sm text-[var(--text-primary)]"
                />
              </label>

              <label className="flex flex-col gap-1 text-xs">
                <span className="font-medium text-[var(--text-secondary)]">模型 ID</span>
                <input
                  type="text"
                  aria-label="模型 ID"
                  data-ol-settings-anchor="models:field:id"
                  value={form.id}
                  disabled={Boolean(form.editingId)}
                  onChange={(e) => setForm((prev) => ({ ...prev, id: e.target.value }))}
                  placeholder="留空则按显示名称生成"
                  className="rounded-[var(--ol-radius)] border border-[var(--border-subtle)] bg-[var(--surface-paper)] px-2.5 py-1.5 text-sm text-[var(--text-primary)]"
                />
              </label>

              <label className="flex flex-col gap-1 text-xs">
                <span className="font-medium text-[var(--text-secondary)]">上游模型 ID</span>
                <input
                  type="text"
                  aria-label="上游模型 ID"
                  data-ol-settings-anchor="models:field:upstreamModel"
                  value={form.upstreamModel}
                  onChange={(e) =>
                    setForm((prev) => ({ ...prev, upstreamModel: e.target.value }))
                  }
                  placeholder="发往上游的真实模型名；留空使用显示名称"
                  className="rounded-[var(--ol-radius)] border border-[var(--border-subtle)] bg-[var(--surface-paper)] px-2.5 py-1.5 text-sm text-[var(--text-primary)]"
                />
              </label>

              <label className="flex flex-col gap-1 text-xs">
                <span className="font-medium text-[var(--text-secondary)]">协议类型</span>
                <select
                  aria-label="协议类型"
                  data-ol-settings-anchor="models:field:protocol"
                  value={form.protocol}
                  onChange={(e) =>
                    setForm((prev) => ({ ...prev, protocol: e.target.value as ModelProtocol }))
                  }
                  className="rounded-[var(--ol-radius)] border border-[var(--border-subtle)] bg-[var(--surface-paper)] px-2.5 py-1.5 text-sm text-[var(--text-primary)]"
                >
                  <option value="openai">OpenAI 兼容</option>
                  <option value="anthropic">Anthropic Messages</option>
                  <option value="xai">xAI Chat</option>
                  <option value="xai_responses">Responses API</option>
                </select>
              </label>

              <label className="flex flex-col gap-1 text-xs">
                <span className="font-medium text-[var(--text-secondary)]">
                  上下文窗口 (reportedContext)
                </span>
                <input
                  type="number"
                  min={1024}
                  max={20000000}
                  aria-label="上下文窗口"
                  data-ol-settings-anchor="models:field:context"
                  value={form.reportedContext}
                  onChange={(e) => setForm((prev) => ({ ...prev, reportedContext: e.target.value }))}
                  placeholder="例如：960000"
                  className="rounded-[var(--ol-radius)] border border-[var(--border-subtle)] bg-[var(--surface-paper)] px-2.5 py-1.5 text-sm text-[var(--text-primary)]"
                />
              </label>
            </div>

            <label className="flex flex-col gap-1 text-xs">
              <span className="font-medium text-[var(--text-secondary)]">服务基址 (Base URL)</span>
              <input
                type="url"
                required
                aria-label="服务基址"
                data-ol-settings-anchor="models:field:baseUrl"
                value={form.baseUrl}
                onChange={(e) => setForm((prev) => ({ ...prev, baseUrl: e.target.value }))}
                placeholder="https://api.example.com/v1"
                className="rounded-[var(--ol-radius)] border border-[var(--border-subtle)] bg-[var(--surface-paper)] px-2.5 py-1.5 text-sm text-[var(--text-primary)]"
              />
            </label>

            <label className="flex flex-col gap-1 text-xs">
              <span className="font-medium text-[var(--text-secondary)]">网络代理（可选）</span>
              <input
                type="text"
                aria-label="网络代理"
                data-ol-settings-anchor="models:field:proxy"
                value={form.proxy}
                onChange={(e) => setForm((prev) => ({ ...prev, proxy: e.target.value }))}
                placeholder="例如：http://127.0.0.1:7890；留空表示不使用代理"
                className="rounded-[var(--ol-radius)] border border-[var(--border-subtle)] bg-[var(--surface-paper)] px-2.5 py-1.5 text-sm text-[var(--text-primary)]"
              />
            </label>

            <div className="flex flex-col gap-1 text-xs">
              <div className="flex items-center justify-between gap-2">
                <span className="font-medium text-[var(--text-secondary)]">
                  API 密钥（仅存入本机 0600 凭据库，不落盘明文）
                </span>
                <div className="flex items-center gap-2">
                  <Badge variant={form.hasStoredSecret && !form.clearSecret ? "warning" : "default"}>
                    {form.clearSecret
                      ? "保存后将清空"
                      : form.hasStoredSecret
                        ? "已存（0600 凭据库）"
                        : "未存密钥"}
                  </Badge>
                  {form.hasStoredSecret && (
                    <Button
                      type="button"
                      size="sm"
                      variant="ghost"
                      onClick={() =>
                        setForm((prev) => ({
                          ...prev,
                          clearSecret: !prev.clearSecret,
                          apiKey: !prev.clearSecret ? "" : STORED_IN_VAULT_PLACEHOLDER,
                        }))
                      }
                    >
                      {form.clearSecret ? "撤销清空" : "清空密钥"}
                    </Button>
                  )}
                </div>
              </div>
              <div className="flex items-center gap-1.5">
                <input
                  type={showSecret ? "text" : "password"}
                  aria-label="API 密钥"
                  data-ol-settings-anchor="models:field:apiKey"
                  value={form.apiKey}
                  disabled={form.clearSecret}
                  autoComplete="off"
                  spellCheck={false}
                  onChange={(e) =>
                    setForm((prev) => ({
                      ...prev,
                      clearSecret: false,
                      apiKey: e.target.value,
                    }))
                  }
                  placeholder="输入新密钥，或保留占位符维持原密钥（绝不回显明文）"
                  className="min-w-0 flex-1 rounded-[var(--ol-radius)] border border-[var(--border-subtle)] bg-[var(--surface-paper)] px-2.5 py-1.5 text-sm text-[var(--text-primary)]"
                />
                <Button
                  type="button"
                  size="sm"
                  variant="ghost"
                  data-ol-settings-anchor="models:field:apiKeyReveal"
                  aria-pressed={showSecret}
                  aria-label={showSecret ? "隐藏 API 密钥" : "显示 API 密钥"}
                  disabled={form.clearSecret || !form.apiKey}
                  onClick={() => setShowSecret((prev) => !prev)}
                >
                  {showSecret ? "隐藏" : "显示"}
                </Button>
              </div>
            </div>

            <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
              <div className="flex items-center gap-2">
                <Button
                  type="button"
                  size="sm"
                  variant="ghost"
                  data-ol-settings-anchor="models:test"
                  disabled={testing || discovering || formSaving}
                  onClick={() => void handleTestConnectivity()}
                >
                  {testing ? "测试中…" : "测试连通性"}
                </Button>
                <Button
                  type="button"
                  size="sm"
                  variant="ghost"
                  data-ol-settings-anchor="models:fetchRemote"
                  disabled={discovering || testing || formSaving}
                  onClick={() => void handleDiscoverRemote()}
                >
                  {discovering ? "拉取中…" : "拉取远端模型"}
                </Button>
              </div>
              <div className="flex items-center gap-2">
                <Button type="button" size="sm" variant="ghost" onClick={cancelEditing}
                  disabled={snapshot.saving || formSaving || discovering || testing}>
                  取消
                </Button>
                <Button
                  type="submit"
                  size="sm"
                  variant="primary"
                  data-ol-settings-anchor="models:save"
                  disabled={snapshot.saving || formSaving || discovering || testing}
                >
                  {snapshot.saving || formSaving ? "保存中…" : "保存配置"}
                </Button>
              </div>
            </div>
          </form>
        </TabsContent>

        <TabsContent value="discover" className="mt-3 flex flex-col gap-3">
          <div className="flex flex-wrap items-center gap-2">
            <Button
              type="button"
              size="sm"
              variant="primary"
              data-ol-settings-anchor="models:discover:local"
              disabled={discovering || testing || formSaving}
              onClick={() => void handleDiscoverLocal()}
            >
              {discovering ? "扫描中…" : "扫描本机模型 (Ollama / LM Studio)"}
            </Button>
            <Button
              type="button"
              size="sm"
              variant="ghost"
              data-ol-settings-anchor="models:discover:remote"
              disabled={discovering || testing || formSaving || !form.baseUrl.trim()}
              onClick={() => void handleDiscoverRemote()}
            >
              拉取当前表单远端模型
            </Button>
          </div>
          <Separator />
          {discoveredList.length === 0 ? (
            <div className="rounded-[var(--ol-radius)] border border-[var(--border-subtle)] bg-[var(--surface-paper)] p-4 text-center text-xs text-[var(--text-muted)]">
              暂无发现结果，请点击上方按钮扫描本机或远端服务。
            </div>
          ) : (
            <div className="flex max-h-[260px] flex-col gap-1.5 overflow-y-auto">
              {discoveredList.map((entry) => (
                <div
                  key={entry.id}
                  className="flex items-center justify-between gap-2 rounded-[var(--ol-radius)] border border-[var(--border-subtle)] bg-[var(--surface-paper)] px-3 py-2"
                >
                  <div className="min-w-0 flex-1">
                    <div className="flex items-center gap-1.5 text-sm font-medium text-[var(--text-primary)]">
                      <span className="truncate">{entry.displayName}</span>
                      {entry.reportedContext && (
                        <Badge variant="accent">{formatContextBadge(entry.reportedContext)}</Badge>
                      )}
                    </div>
                    <div className="truncate text-xs text-[var(--text-muted)]">
                      {entry.provider} · {entry.baseUrl}
                    </div>
                  </div>
                  <Button
                    type="button"
                    size="sm"
                    variant="ghost"
                    onClick={() => applyDiscoveredModel(entry)}
                  >
                    填入表单
                  </Button>
                </div>
              ))}
            </div>
          )}
        </TabsContent>
      </Tabs>
    </div>
  );
}

export function ModelsSettingsView(props: ModelsSettingsViewProps) {
  return (
    <ErrorBoundary scope="model-dialog">
      <div className="ol-settings-hosted-page mx-auto flex w-full max-w-[880px] flex-col gap-4">
        <header className="tool-head border-b border-[var(--border-subtle)] pb-3">
          <h2 className="text-[22px] font-semibold leading-tight tracking-[-0.015em] text-[var(--ol-ink)]">
            模型管理
          </h2>
          <p className="mt-1 text-[13px] text-[var(--ol-muted)]">
            在这里选择对话使用的模型，管理服务地址、凭据和上下文窗口。
          </p>
        </header>
        <ModelsWorkspace {...props} />
      </div>
    </ErrorBoundary>
  );
}

function QuickModelMenu({
  store,
  gatewayClient,
  onRefreshModels,
  onManage,
  onClose,
  trigger,
}: Pick<ModelsSettingsViewProps, "gatewayClient" | "onRefreshModels"> & {
  store: ModelStore;
  onManage: () => void;
  onClose: () => void;
  trigger: HTMLButtonElement | null;
}) {
  const snapshot = useSyncExternalStore(store.subscribe, store.getSnapshot, store.getSnapshot);
  const [selecting, setSelecting] = useState(false);
  const [failure, setFailure] = useState<string | null>(null);
  const menuContentRef = useRef<HTMLDivElement>(null);

  // 挂在 DialogContent 内部的子组件上：Radix Portal 的子节点在第二次 commit 才挂载，
  // 父组件的 layout effect 首次运行时菜单 ref 还是 null；这里挂载时菜单节点已就位，
  // 可在首帧绘制前完成定位，并在卸载/切完整设置时清理内联样式与监听。
  useQuickMenuPosition(menuContentRef, trigger, true);

  const handleSelectModel = async (modelId: string) => {
    if (selecting) return;
    if (modelId === snapshot.activeModelId) return onClose();
    setSelecting(true);
    setFailure(null);
    try {
      const selected = gatewayClient
        ? await selectActiveModelInGateway({ client: gatewayClient, store, modelId })
        : store.selectModel(modelId);
      if (selected) onClose();
    } catch (err) {
      setFailure(err instanceof Error ? err.message : String(err));
    } finally {
      setSelecting(false);
    }
  };

  const handleRefreshList = async () => {
    setFailure(null);
    try {
      if (onRefreshModels) await onRefreshModels();
      else if (gatewayClient) {
        const result = await syncModelsFromGateway({ client: gatewayClient, store });
        if (!result.ok) setFailure(result.error);
      }
    } catch (err) {
      setFailure(err instanceof Error ? err.message : String(err));
    }
  };

  const error = failure ?? snapshot.error;
  return (
    <div
      ref={menuContentRef}
      className="wb-model-options"
      onKeyDown={(event) => {
        const buttons = Array.from(event.currentTarget.querySelectorAll<HTMLButtonElement>("button:enabled"));
        if (!buttons.length) return;
        const current = buttons.indexOf(document.activeElement as HTMLButtonElement);
        const last = buttons.length - 1;
        let index: number;
        switch (event.key) {
          case "Home": index = 0; break;
          case "End": index = last; break;
          case "ArrowDown": index = current >= last ? 0 : current + 1; break;
          case "ArrowUp": index = current <= 0 ? last : current - 1; break;
          default: return;
        }
        event.preventDefault();
        buttons[index]?.focus();
      }}
    >
      {(error || !snapshot.models.length || snapshot.loading) && (
        <div role="status" className="wb-model-note">
          {snapshot.loading ? "正在读取模型…" : error || "暂无已注册模型"}
          {(onRefreshModels || gatewayClient) && !snapshot.loading && (
            <> · <button type="button" onClick={() => void handleRefreshList()}>{error ? "重试" : "刷新列表"}</button></>
          )}
        </div>
      )}
      {snapshot.models.length > 0 && (
        <div role="listbox" aria-label="可用模型" aria-busy={selecting}>
          {snapshot.models.map((model) => (
            <button
              key={model.id}
              type="button"
              role="option"
              aria-selected={model.id === snapshot.activeModelId}
              disabled={selecting || snapshot.loading}
              onClick={() => void handleSelectModel(model.id)}
            >
              <span className="truncate">{model.displayName || model.id}</span>
              <span>{formatContextBadge(model.reportedContext ?? model.context)}</span>
            </button>
          ))}
        </div>
      )}
      <hr />
      <button type="button" onClick={onManage} disabled={selecting}>
        <SolarIcon name="gear" size={16} />
        自定义模型
      </button>
    </div>
  );
}

export function ModelDialog({ open, ...props }: ModelDialogProps) {
  if (!open) return null;
  return (
    <ErrorBoundary scope="model-dialog">
      <OpenModelDialog {...props} />
    </ErrorBoundary>
  );
}

function OpenModelDialog({
  onOpenChange,
  ...workspace
}: Omit<ModelDialogProps, "open">) {
  // 仅从输入栏唤起时先显示可用模型。设置页和其它入口仍走完整配置流程。
  const [trigger] = useState(() =>
    typeof document !== "undefined" && document.activeElement instanceof HTMLButtonElement
      ? document.activeElement : null,
  );
  const [quick, setQuick] = useState(() => Boolean(workspace.store && trigger?.matches(".wb-model")));
  const menuRef = useRef<HTMLDivElement>(null);
  const fromOutside = useRef(false);

  const close = () => onOpenChange(false);
  return (
    <Dialog open onOpenChange={onOpenChange} modal={!quick}>
      <DialogContent
        ref={menuRef}
        centered={!quick}
        className={quick ? "wb-model-menu overflow-y-auto overscroll-contain" : "max-h-[90vh] max-w-[680px] overflow-auto"}
        onOpenAutoFocus={(event) => {
          const selected = menuRef.current?.querySelector<HTMLElement>('[role="option"][aria-selected="true"]:enabled');
          if (selected) {
            event.preventDefault();
            selected.focus();
          }
        }}
        onInteractOutside={(event) => {
          fromOutside.current = quick && event.target instanceof Node && !trigger?.contains(event.target);
        }}
        onCloseAutoFocus={(event) => {
          event.preventDefault();
          if (!fromOutside.current && trigger?.isConnected) trigger.focus({ preventScroll: true });
        }}
      >
        {quick ? (
          <div className="sr-only">
            <DialogTitle>选择模型</DialogTitle>
            <DialogDescription>选择当前模型或管理自定义模型</DialogDescription>
          </div>
        ) : (
          <DialogHeader>
            <DialogTitle>模型配置与 0600 凭据库</DialogTitle>
            <DialogDescription>
              密钥仅存入本机 0600 凭据库，不落盘明文；支持自定义上下文窗口与一键发现。
            </DialogDescription>
          </DialogHeader>
        )}
        {quick && workspace.store ? (
          <QuickModelMenu
            store={workspace.store}
            gatewayClient={workspace.gatewayClient}
            onRefreshModels={workspace.onRefreshModels}
            onManage={() => setQuick(false)}
            onClose={close}
            trigger={trigger}
          />
        ) : (
          <ModelsWorkspace {...workspace} onClose={close} />
        )}
        {!quick && (
          <DialogFooter>
            <Button type="button" size="sm" variant="ghost" onClick={close}>
              关闭
            </Button>
          </DialogFooter>
        )}
      </DialogContent>
    </Dialog>
  );
}

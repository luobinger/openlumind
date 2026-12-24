import { ModelTable, SendingPage, paneFor, providerState, type Pane, type Prices } from "./ModelPages";
import { ModelBrandMark } from "./BrandMark";
import { ModelQuickMenu, QuickModelMenuBody } from "./ModelQuickMenu";
import { isLocalUrl } from "../../core/gateway";
import { ipc, isTauriRuntime } from "../../core/ipc";
import { useLocale } from "../../shared/i18n";
import { useEffect, useReducer, useRef, useState, useSyncExternalStore } from "react";
import type { GatewayClient } from "../../core/gateway";
import { ErrorBoundary } from "../../shared/ErrorBoundary";
import { useSettingsAnchorReveal, useSettingsSearchTarget } from "../../shared/settingsSearch";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogTitle,
} from "../../shared/ui";
import {
  createModelDiscoveryPort,
  discoverLocalModels,
  fetchRemoteModels, normalizeValidatedBaseUrl,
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
  findCustomModelsInGroup,
  isOriginMatchingStoredModel,
  modelBatchFromForm,
  modelToFormState,
  parseOptionalGroupRatio,
  splitModelNames,
  type ModelFormState,
} from "./modelForm";
import {
  DEFAULT_CONTEXT_WINDOW,
  ModelStore,
  createModelStore,
  normalizeModelContextWindow,
} from "./modelStore";
import {
  STORED_IN_VAULT_PLACEHOLDER,
  type DiscoveredModelEntry,
  type GroupRatioEntry,
  type ModelDefinition,
} from "./types";

export { ModelQuickMenu };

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
  /** 兼容已有设置搜索入口，editor 直达时展开高级选项。 */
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

  const settings = !onClose;
  const en = useLocale() === "en-US";
  const target = useSettingsSearchTarget();
  const [pane, setPane] = useState<Pane>(() => target?.id === "models" ? paneFor(target.anchor)
    : defaultTab === "registry" && settings ? "mine" : "api");
  const [provider,setProvider] = useState(providerState());
  const [providerChanged,setProviderChanged] = useState(false);
  const [prices,setPrices] = useState<Prices>({});
  const [results,setResults] = useState<Record<string,string>>({});
  const [groupRatios,setGroupRatios] = useState<readonly GroupRatioEntry[]>([]);
  const [revision,setRevision] = useState(0);
  const pages = useRef<HTMLDivElement>(null);
  useEffect(() => { pages.current?.scrollTo(0,0); }, [pane]);
  const groupInput = useRef<HTMLInputElement>(null);
  const secretInput = useRef<HTMLInputElement>(null);
  const [limits, setLimits] = useState<Record<string, string[]>>({});
  const [errors, setErrors] = useState<{base?: string; key?: string; name?: string}>({});
  const [localList, setLocalList] = useState<readonly DiscoveredModelEntry[]>([]);
  useEffect(() => {
    if (!isTauriRuntime()) return;
    void ipc.ai.protocols().then((rows) => {
      const next: Record<string, string[]> = {};
      for (const row of rows) {
        if (row && typeof row === "object" && !Array.isArray(row) &&
            typeof row.id === "string" && Array.isArray(row.unsupported)) {
          next[row.id] = row.unsupported.map(String);
        }
      }
      setLimits(next);
    }).catch(() => setStatusMessage({tone: "err", text: "未能读取接口协议限制"}));
  }, []);
  useSettingsAnchorReveal({
    pageId: "models",
    rootRef: pageRootRef,
    prepare: ({anchor}) => setPane(paneFor(anchor)),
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
  const [confirmDeleteGroup, setConfirmDeleteGroup] = useState(false);
  const [showSecret, setShowSecret] = useState(false);
  const requestGenRef = useRef(0);
  const mountedRef = useRef(true);
  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
      requestGenRef.current += 1;
    };
  }, []);

  const bumpRequestGen = () => {
    requestGenRef.current += 1;
    return requestGenRef.current;
  };
  const isCurrentRequest = (gen: number) => mountedRef.current && requestGenRef.current === gen;

  const busy = formSaving || deletingId !== null || selectingId !== null || discovering || testing;
  const names = splitModelNames(form.displayName);
  const editingModel = store.getModelById(form.editingId);
  const originMatchesStored = isOriginMatchingStoredModel(form.baseUrl, editingModel);
  const originChangedFromStored = Boolean(form.hasStoredSecret && editingModel && !originMatchesStored);
  const groupModels = editingModel
    ? findCustomModelsInGroup(snapshot.models, editingModel.group || "自定义模型")
    : [];
  const activeInGroup = Boolean(
    snapshot.activeModelId && groupModels.some((model) => model.id === snapshot.activeModelId),
  );
  const patch = (values: Partial<ModelFormState>) => {
    if ("baseUrl" in values || "protocol" in values || "apiKey" in values || "proxy" in values) {
      bumpRequestGen();
      setDiscoveredList([]);
      setGroupRatios([]);
    }
    setResults({});
    setForm((prev) => ({ ...prev, ...values }));
    setErrors({});
    setStatusMessage(null);
    setConfirmDeleteGroup(false);
  };
  const resetForm = (value = EMPTY_MODEL_FORM) => {
    bumpRequestGen();
    const existing = store.getModelById(value.editingId);
    setProvider(providerState(existing ?? undefined));
    setProviderChanged(false);
    setPrices(existing?.price ? {[existing.displayName]: {input:String(existing.price.in), output:String(existing.price.out),context:value.reportedContext}} : {});
    setRevision(n => n+1);
    setResults({});
    setPane("api");
    setForm(value);
    setShowSecret(false);
    setErrors({});
    setDiscoveredList([]);
    setGroupRatios([]);
    setStatusMessage(null);
    setConfirmDeleteId(null);
    setConfirmDeleteGroup(false);
  };

  const handleEditModel = (model: ModelDefinition) => {
    const value = modelToFormState(model);
    resetForm({
      ...value,
      protocol: value.protocol === "xai" ? "xai_responses" : value.protocol,
      upstreamModel: value.displayName === value.upstreamModel ? "" : value.upstreamModel,
    });
    requestAnimationFrame(() => groupInput.current?.focus());
  };

  const validEndpoint = () => {
    try {
      normalizeValidatedBaseUrl(form.baseUrl);
    } catch {
      setErrors({base: en ? "Enter a valid HTTP or HTTPS base URL" : "请填写有效的 http:// 或 https:// 对接地址"});
      setPane("api");
      requestAnimationFrame(() => pageRootRef.current?.querySelector<HTMLInputElement>(".cm-in-base")?.focus());
      return false;
    }
    if (/^https?:\/\//i.test(form.apiKey.trim())) {
      setErrors({key: en ? "Enter an API key, not a URL" : "密钥格里填的是网址，请检查对接密钥"});
      setPane("api");
      requestAnimationFrame(() => secretInput.current?.focus());
      return false;
    }
    return true;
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
    if (busy) return;
    if (!names.length) {
      setErrors({name: en ? "Enter a model name" : "请填写模型名称"});
      setPane("models");
      requestAnimationFrame(() => pageRootRef.current?.querySelector<HTMLInputElement>(".cm-in-name")?.focus());
      return;
    }
    if (!validEndpoint()) return;
    setStatusMessage(null);
    setFormSaving(true);
    let count = 0;
    try {
      const parsedRatio = providerChanged ? parseOptionalGroupRatio(provider.ratio) : undefined;
      const shouldClearMovedSecret = originChangedFromStored &&
        (!form.apiKey.trim() || form.apiKey === STORED_IN_VAULT_PLACEHOLDER);
      const inputs = modelBatchFromForm(
        shouldClearMovedSecret ? { ...form, apiKey: "", clearSecret: true, hasStoredSecret: false } : form,
        snapshot.models,
      ).map(input => {
        const name = input.displayName;
        const draft = prices[name];
        const context = draft?.context || discoveredList.find(item => item.id === name)?.reportedContext;
        if (draft && Boolean(draft.input) !== Boolean(draft.output)) {
          setPane("extra");
          throw new Error("请同时填写输入和输出价格");
        }
        return {
          ...input,
          ...(context ? {reportedContext: Number(context)} : {}),
          ...(draft ? {price: draft.input ? {...store.getModelById(input.id)?.price, in:Number(draft.input),out:Number(draft.output)} : null} : {}),
          ...(providerChanged ? {
            routing: {allow_fallbacks:provider.fallback,data_collection:provider.deny ? "deny" as const : "allow" as const,
              order:splitModelNames(provider.order)},
            advisor:provider.advisor,
            groupRatio: parsedRatio,
          } : {}),
        };
      });
      for (const modelInput of inputs) {
        if (gatewayClient) await saveCustomModelToGateway({ client: gatewayClient, store, input: modelInput });
        else await store.saveCustomModel(modelInput);
        count++;
      }
      resetForm();
      setStatusMessage({ tone: "ok", text: en ? "Saved" : form.editingId ? "已保存修改" : "已添加 " + count + " 个自定义模型" });
      setPane("mine");
    } catch (err) {
      // 前几项可能已经写入网关，保留未完成的名称供重试，避免再次添加前几项。
      if (count) patch({editingId: null, id: "", displayName: names.slice(count).join(", "), upstreamModel: "", hasStoredSecret: false});
      setStatusMessage({tone: "err", text: (count ? "已保存 " + count + " 个，剩余未完成。" : "") + (err instanceof Error ? err.message : String(err))});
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
      if (modelId === form.editingId) { resetForm(); setPane("mine"); }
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

  const handleDeleteGroup = async () => {
    if (deletingId || !groupModels.length) return;
    setStatusMessage(null);
    setDeletingId("__group__");
    let removed = 0;
    try {
      for (const model of groupModels) {
        if (gatewayClient) {
          await deleteCustomModelFromGateway({ client: gatewayClient, store, modelId: model.id });
        } else {
          await store.deleteCustomModel(model.id);
        }
        removed += 1;
      }
      resetForm();
      setPane("mine");
      setStatusMessage({
        tone: "info",
        text: en ? `Removed ${removed} models in this group` : `已删除该分组的 ${removed} 个模型`,
      });
    } catch (err) {
      setConfirmDeleteGroup(false);
      setStatusMessage({
        tone: "err",
        text: (removed ? `已删除 ${removed} 个，剩余未完成。` : "") + (err instanceof Error ? err.message : String(err)),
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
        setLocalList(res.models);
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
      setLocalList(items);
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
    if (!validEndpoint()) return;
    const reqGen = bumpRequestGen();
    setDiscoveredList([]);
    setGroupRatios([]);
    setDiscovering(true);
    setStatusMessage(null);
    try {
      const useStoredCredential =
        originMatchesStored &&
        !form.clearSecret &&
        form.apiKey === STORED_IN_VAULT_PLACEHOLDER;
      const result = await fetchRemoteModels(
        {
          baseUrl: form.baseUrl.trim(),
          apiKey: useStoredCredential || (originChangedFromStored && form.apiKey === STORED_IN_VAULT_PLACEHOLDER)
            ? undefined
            : form.apiKey,
          useStoredCredential,
          proxy: form.proxy.trim() || undefined,
          provider: form.provider.trim() || "custom",
          protocol: form.protocol,
        },
        discoveryPort,
      );
      if (!isCurrentRequest(reqGen)) return;
      setGroupRatios(result.groupRatios ?? []);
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
      if (!isCurrentRequest(reqGen)) return;
      setStatusMessage({
        tone: "err",
        text: err instanceof Error ? err.message : String(err),
      });
    } finally {
      if (mountedRef.current) setDiscovering(false);
    }
  };

  const handleTestConnectivity = async () => {
    if (busy || !validEndpoint()) return;
    const reqGen = bumpRequestGen();
    setTesting(true);
    setStatusMessage(null);
    setResults({});
    try {
      const base = normalizeValidatedBaseUrl(form.baseUrl);
      if (base === gatewayClient?.baseUrl.replace(/\/+$/, "")) throw new Error("请填写上游模型地址");
      const effectiveKey = originChangedFromStored && form.apiKey === STORED_IN_VAULT_PLACEHOLDER
        ? ""
        : form.apiKey.trim();
      if (!effectiveKey && !isLocalUrl(base)) throw new Error("请先填写密钥");
      for (const name of names) {
        if (!isCurrentRequest(reqGen)) return;
        const model = name === names[0] && form.upstreamModel.trim() || name;
        try {
          if (onTestConnection) {
            const result = await onTestConnection({id: form.id || model, displayName:name, upstreamModel:model,
              baseUrl:base, upstreamBase:base, provider:form.provider, protocol:form.protocol, proxy:form.proxy,
              managed:false, source:"custom", isLocal:isLocalUrl(base), hasSecret:!!effectiveKey});
            if (!result.ok) throw new Error(result.message);
          } else {
            if (!gatewayClient) throw new Error("未连接本机网关");
            await gatewayClient.testCustomModel(model, {byoBase:base, byoKey:stored ? "****" : effectiveKey,
              byoProto:form.protocol, byoProxy:form.proxy.trim()}, AbortSignal.timeout(60000));
          }
          if (!isCurrentRequest(reqGen)) return;
          setResults(prev => ({...prev,[name]: en ? "OK" : "通过"}));
        } catch (error) {
          if (!isCurrentRequest(reqGen)) return;
          setResults(prev => ({...prev,[name]: en ? "Failed" : "失败"}));
          setStatusMessage({tone:"err",text:name + " · " + (error instanceof Error ? error.message : String(error))});
        }
      }
    } catch (error) {
      if (!isCurrentRequest(reqGen)) return;
      setStatusMessage({tone:"err",text:error instanceof Error ? error.message : String(error)});
    } finally {
      if (mountedRef.current) setTesting(false);
    }
  };

  const statusIsError = statusMessage?.tone === "err" || (!statusMessage && !!snapshot.error);
  const protocols = [
    ["openai", en ? "OpenAI compatible" : "OpenAI 兼容", "https://api.example.com/v1"],
    ["anthropic", en ? "Anthropic" : "Anthropic 协议", "https://api.anthropic.com"],
    ["xai_responses", "xAI Responses", "https://api.x.ai/v1"],
  ] as const;
  const protocol = protocols.find(([id]) => id === form.protocol);
  const gaps = limits[form.protocol] ?? [];
  const stored = originMatchesStored && !form.clearSecret && form.apiKey === STORED_IN_VAULT_PLACEHOLDER;
  const customCount = snapshot.models.filter(m => !m.managed).length;
  const prefix = settings ? "settings-cm-" : "cm-";
  const routes = [
    ["api",en ? "API" : "接口",protocol?.[1]],
    ["via",en ? "Connection" : "发送方式",en ? "From this computer" : "从这台电脑连接"],
    ["models",en ? "Models" : "模型",(en ? "Selected " : "已选 ") + names.length],
    ["extra",en ? "Price & context" : "价格与上下文",en ? "Optional" : "选填"],
  ] as const;
  let host = "";
  try {host = new URL(form.baseUrl).host;} catch { /* 地址输入中，校验留给提交 */ }
  const mine = pane === "mine" || pane === "gateway";
  return (
    <div className="cm-body cm-parity" ref={pageRootRef}>
      <header className="cm-head">
        {mine && <button className="cm-back" type="button" aria-label={en ? "Back" : "返回"} onClick={() => setPane("api")}>←</button>}
        {settings ? <h2 className="cm-title">{en ? "Custom models" : "自定义模型"}</h2> :
          <DialogTitle className="cm-title">{en ? "Custom models" : "自定义模型"}</DialogTitle>}
        {!mine && <div className="cm-form-tools">
          <button className="cm-mine-btn" type="button" data-ol-settings-anchor="models:tab:registry" disabled={busy} onClick={() => setPane("mine")}>
            {en ? "My providers" : "我的中转"}
            {customCount > 0 && <span className="cm-mine-btn__n" translate="no">{customCount}</span>}
          </button>
          <button className="cm-gw-btn" type="button" disabled={busy} onClick={() => setPane("gateway")}>{en ? "Gateway" : "网关配置"}</button>
        </div>}
        {onClose && <button className="cm-close" type="button" aria-label={en ? "Close custom models" : "关闭自定义模型"} onClick={onClose}>
          <svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" aria-hidden="true"><path d="M18 6L6 18M6 6l12 12"/></svg>
        </button>}
      </header>
      <div className="cm-pages cm-mine-view" hidden={pane !== "mine"}>
      <h3 className="cm-sec__t" data-ol-settings-anchor={pane === "mine" ? "models:tab:registry" : undefined}>{en ? "My providers" : "我的中转"}</h3>
      <p className="cm-sec__d">{en ? "Custom model groups saved on this device." : "本机已保存的自定义模型分组。可切换当前模型或编辑、删除分组。"}</p>
      <div className="cm-list" role="list" aria-label={en ? "Added models" : "我的中转的自定义模型"}>
        {snapshot.models.filter(m => !m.managed).map(model => (
          <div key={model.id} className="cm-row" role="listitem">
            <div className="cm-row__main">
              <div className="cm-row__name" style={{ display: "flex", alignItems: "center", gap: 8 }}>
                <ModelBrandMark name={model.displayName} protocol={model.protocol} size={16}/>
                <span>{model.group || model.provider || "自定义模型"} · {model.displayName}</span>
              </div>
              <div className="cm-row__meta">
                {protocols.find(([id]) => id === model.protocol)?.[1] ?? model.protocol}　{model.upstreamBase || model.baseUrl}　{model.hasSecret ? (en ? "Key ••••" : "密钥 ••••") : (en ? "No key" : "无密钥")}
              </div>
            </div>
            {<button type="button" disabled={busy || snapshot.activeModelId === model.id}
              onClick={() => void handleSelectModel(model.id)}>{snapshot.activeModelId === model.id ? (en ? "Current" : "当前") : (en ? "Use" : "设为当前")}</button>}
            {!model.managed && (confirmDeleteId === model.id ? <>
              <button className="cm-del" type="button" disabled={busy} onClick={() => void handleDelete(model.id)}>{en ? "Confirm" : "确认删除"}</button>
              <button type="button" disabled={busy} onClick={cancelDelete}>{en ? "Cancel" : "取消"}</button>
            </> : <>
              <button className="cm-edit" type="button" disabled={busy} onClick={() => handleEditModel(model)}>{en ? "Edit" : "编辑"}</button>
              <button className="cm-del" type="button" disabled={busy} onClick={() => requestDelete(model.id)}>{en ? "Delete" : "删除"}</button>
            </>)}
          </div>
        ))}
      </div>
      {!snapshot.models.filter(m => !m.managed).length && <p className="cm-field__hint">{en ? "No custom models yet" : "还没有自定义模型，点击下方「新增自定义模型」添加。"}</p>}

        <div className="cm-mtools">
          <button type="button" data-ol-settings-anchor="models:refresh" disabled={busy || snapshot.loading} onClick={() => void handleRefreshList()}>{en ? "Refresh" : "刷新列表"}</button>
          <button type="button" data-ol-settings-anchor="models:new" disabled={busy} onClick={() => resetForm()}>{en ? "Add custom model" : "新增自定义模型"}</button>
        </div>
      </div>
      <div className="cm-pages cm-gateway-view" hidden={pane !== "gateway"}>
        <h4 className="cm-sec__t">{en ? "Gateway" : "网关配置"}</h4>
        <p className="cm-sec__d">{en ? "Local gateway endpoint and model registry synchronization." : "本地模型网关地址与模型注册表同步。自定义模型保存在本机凭据库中。"}</p>
        <div className="cm-box">
          <div className="cm-field">
            <span className="cm-field__label">{en ? "Local gateway" : "本地网关地址"}</span>
            <div className="cm-row__meta" >{gatewayClient?.baseUrl || (en ? "Not connected" : "未连接")} · {snapshot.gatewayStatus || "unknown"}</div>
          </div>
          <div>
            <button type="button" disabled={busy || snapshot.loading} onClick={() => void handleRefreshList()}>{en ? "Sync models" : "同步模型列表"}</button>
          </div>
        </div>
      </div>
      <form className="cm-form" hidden={mine}
        onInvalid={event => {
          const page = (event.target as HTMLElement).closest<HTMLElement>("section[data-pane]")?.dataset.pane;
          if (page) setPane(page as Pane);
        }} onSubmit={handleSave} autoComplete="off" spellCheck={false} autoCorrect="off" autoCapitalize="off">
        <aside className="cm-side">
          <div className="cm-id">
            <span className="cm-id__av" aria-hidden="true">
              <ModelBrandMark name={host || form.group || protocol?.[0] || ""} protocol={form.protocol} size={22}/>
            </span>
            <div className="cm-id__t"><h3 className="cm-form-title" data-ol-settings-anchor="models:tab:editor">{form.group || (en ? "Add custom model" : "新增自定义模型")}</h3>
              <span className="cm-id__host">{host}</span></div>
          </div>
          <span className="cm-id__badge">{form.editingId ? (en ? "Added" : "已添加") : (en ? "Not added yet" : "还没添加")}</span>
          <nav className="cm-nav" aria-label={en ? "Custom model pages" : "自定义模型的四页"}>
            {routes.map(([id,label,description], index) => <button key={id} type="button" data-pane={id}
              className={"cm-nav__i" + (pane === id ? " is-on" : "")} aria-current={pane === id ? "page" : undefined}
              onClick={() => setPane(id)}>
              {index === 0 ? (
                <svg className="cm-nav__icon" viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="M12 22v-5"/><path d="M9 8V2"/><path d="M15 8V2"/><path d="M18 8v5a4 4 0 0 1-4 4h-4a4 4 0 0 1-4-4V8Z"/></svg>
              ) : index === 1 ? (
                <svg className="cm-nav__icon" viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><circle cx="6" cy="19" r="3"/><path d="M9 19h8.5a3.5 3.5 0 0 0 0-7h-11a3.5 3.5 0 0 1 0-7H15"/><circle cx="18" cy="5" r="3"/></svg>
              ) : index === 2 ? (
                <svg className="cm-nav__icon" viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><rect width="16" height="16" x="4" y="4" rx="2"/><rect width="6" height="6" x="9" y="9" rx="1"/><path d="M15 2v2"/><path d="M15 20v2"/><path d="M2 15h2"/><path d="M2 9h2"/><path d="M20 15h2"/><path d="M20 9h2"/><path d="M9 2v2"/><path d="M9 20v2"/></svg>
              ) : (
                <svg className="cm-nav__icon" viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><circle cx="8" cy="8" r="6"/><path d="M18.09 10.37A6 6 0 1 1 10.34 18"/><path d="M7 6h1v4"/><path d="m16.71 13.88.7.71-2.82 2.82"/></svg>
              )}
              <span className="cm-nav__t"><span className="cm-nav__name">{label}</span>
                <span className="cm-nav__d">{description}</span></span>
            </button>)}
          </nav>
        </aside>
        <div className="cm-pages" ref={pages}>
          <fieldset disabled={busy}>
          <section className="cm-sec" data-pane="api" hidden={pane !== "api"}>
            <h4 className="cm-sec__t" id="cmSecApi">{en ? "API" : "接口"}</h4>
            <p className="cm-sec__d">{en ? "Endpoint and key for this provider. The group name appears in the model menu." : "这家的地址和密钥。分组名称就是模型菜单里这一组的名字。"}</p>
            <div className="cm-local" data-ol-settings-anchor="models:tab:discover">
              <button type="button" className="cm-local-scan" disabled={discovering} data-ol-settings-anchor="models:discover:local" onClick={() => void handleDiscoverLocal()}>{discovering ? (en ? "Scanning…" : "扫描中…") : (en ? "Discover local models" : "发现本机模型")}</button>
              {localList.map(item => <button key={item.id} type="button"
                className="cm-local-item" title={item.baseUrl}
                onClick={() => { resetForm(applyDiscoveredModelToForm(EMPTY_MODEL_FORM, item)); setPane("models"); }}>{item.displayName} · {item.baseUrl}</button>)}
            </div>
            <div className="cm-box">
          <div className="cm-field">
            <label htmlFor={prefix+"group"}>{en ? "Model group" : "模型分组名称"}</label>
            <input ref={groupInput} id={prefix+"group"} aria-label={en ? "Model group" : "模型分组名称"} data-ol-settings-anchor="models:field:group" maxLength={40}
              placeholder={en ? "e.g. My gateway" : "例如：我的中转站"} value={form.group} onChange={e => patch({group: e.target.value})}/>
          </div>
          <div className="cm-field">
            <span id={prefix+"proto"}>{en ? "API protocol" : "接口协议"}</span>
            <div className="cm-choices" role="radiogroup" aria-labelledby={prefix+"proto"} aria-label={en ? "API protocol" : "接口协议"} data-ol-settings-anchor="models:field:protocol">
              {protocols.map(([id, label]) => <label key={id} className="cm-choice">
                <input type="radio" name={prefix+"protocol"} value={id} checked={form.protocol === id} onChange={() => patch({protocol: id})}/>
                <span className="cm-choice__card">
                  <span className="cm-choice__mk">
                    <ModelBrandMark name={id === "openai" ? "openai" : id === "anthropic" ? "anthropic" : "xai"} protocol={id} size={20}/>
                  </span>
                  <span className="cm-choice__t">{label}</span>
                  <span className="cm-choice__d">{id === "openai" ? (en ? "Most providers" : "多数中转站用这个") : id === "anthropic" ? (en ? "Claude API" : "Claude 官方接口") : (en ? "Responses API" : "Responses 接口")}</span>
                  <span className="cm-choice__ck" aria-hidden="true">
                    <svg viewBox="0 0 24 24" width="10" height="10" fill="none" stroke="currentColor" strokeWidth="3.5" strokeLinecap="round" strokeLinejoin="round"><path d="M20 6 9 17l-5-5"/></svg>
                  </span>
                </span>
              </label>)}
            </div>
            {gaps.length > 0 && <details key={form.protocol} className="cm-gapsbox">
              <summary>{en ? "Protocol limitations" : "这个协议有 " + gaps.length + " 处限制"}</summary>
              <ul>{gaps.map(gap => <li key={gap}>{gap}</li>)}</ul>
            </details>}
          </div>
          <div className="cm-field">
            <label htmlFor={prefix+"base"}>{en ? "Base URL" : "对接地址"}</label>
            <input id={prefix+"base"} className="cm-in-base" aria-label={en ? "Base URL" : "对接地址"} data-ol-settings-anchor="models:field:baseUrl"
              inputMode="url" maxLength={300} placeholder={protocol?.[2]} value={form.baseUrl} aria-invalid={!!errors.base}
              onChange={e => patch({baseUrl: e.target.value})}/>
            <div className="cm-presets" aria-label={en ? "Local presets" : "本机预设"}>
              {[
                ["Ollama", "http://127.0.0.1:11434/v1", "ollama"],
                ["LM Studio", "http://127.0.0.1:1234/v1", "lmstudio"],
                ["vLLM", "http://127.0.0.1:8000/v1", "vllm"],
                ["llama.cpp", "http://127.0.0.1:8080/v1", "llamacpp"],
              ].map(([label, url, key]) => (
                <button key={key} type="button" onClick={() => patch({ baseUrl: url })}>{label}</button>
              ))}
            </div>
            {errors.base && <p role="alert">{errors.base}</p>}
          </div>
          <div className="cm-field">
            <label htmlFor={prefix+"key"}>{en ? "API key" : "对接密钥"}</label>
            <div className="cm-key">
              <input id={prefix+"key"} type={showSecret ? "text" : "password"} ref={secretInput}
                autoComplete="off" data-1p-ignore="" data-lpignore="true" maxLength={500}
                aria-label={en ? "API key" : "对接密钥"} data-ol-settings-anchor="models:field:apiKey" aria-invalid={!!errors.key}
                placeholder={stored ? (en ? "Saved ••••" : "已保存 ••••") : "sk-…"} disabled={form.clearSecret}
                value={stored || (originChangedFromStored && form.apiKey === STORED_IN_VAULT_PLACEHOLDER) ? "" : form.apiKey}
                onChange={e => patch({apiKey: e.target.value || (originMatchesStored ? STORED_IN_VAULT_PLACEHOLDER : "")})}/>
              <button type="button" className="cm-reveal" data-ol-settings-anchor="models:field:apiKeyReveal"
                aria-label={showSecret ? (en ? "Hide key" : "隐藏密钥") : (en ? "Show key" : "显示密钥")}
                aria-pressed={showSecret} aria-controls={prefix+"key"} disabled={form.clearSecret}
                onClick={() => { setShowSecret(!showSecret); secretInput.current?.focus(); }}>
                <svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" strokeWidth="1.8" aria-hidden="true">
                  <path d="M2 12s3.6-7 10-7 10 7 10 7-3.6 7-10 7-10-7-10-7Z"/><circle cx="12" cy="12" r="3"/>
                  {showSecret && <path d="M3 3L21 21"/>}
                </svg>
              </button>
            </div>
            <p className="cm-field__hint">{en ? "Optional for some local services. Keys are stored on this device." : "部分本地服务可留空。"}
              {originMatchesStored && <button type="button" onClick={() => patch({clearSecret: !form.clearSecret, apiKey: form.clearSecret ? STORED_IN_VAULT_PLACEHOLDER : ""})}>
                {form.clearSecret ? (en ? "Undo" : "撤销清空") : (en ? "Clear key" : "清空密钥")}
              </button>}
            </p>
            {originChangedFromStored && <p role="status" className="cm-field__hint">
              {en
                ? "Endpoint origin changed. The previously saved key will not be sent to the new host."
                : "对接地址已变更，不会把旧地址保存的密钥发往新主机；如需鉴权请重新填写。"}
            </p>}
            {errors.key && <p role="alert">{errors.key}</p>}
          </div>

            </div>
          </section>
          <section data-pane="via" hidden={pane !== "via"}>
            <SendingPage en={en} provider={provider} change={value => {setProvider(value);setProviderChanged(true);}}
              proxy={form.proxy} setProxy={proxy => patch({proxy})} groupRatios={groupRatios}/>
          </section>
          <section className="cm-sec" data-pane="models" hidden={pane !== "models"}>
            <ModelTable key={revision} en={en} value={form.displayName} update={displayName => patch({displayName})}
              items={discoveredList} fetchModels={handleDiscoverRemote} fetching={discovering}
              test={handleTestConnectivity} testing={testing} results={results} prices={prices} protocol={form.protocol}/>
            {errors.name && <p role="alert">{errors.name}</p>}
          </section>
          <section className="cm-sec" data-pane="extra" hidden={pane !== "extra"}>
            <h4 className="cm-sec__t">{en ? "Price & context" : "价格与上下文"}</h4>
            <p className="cm-sec__d">{en ? "Optional price and context overrides for selected models." : "选填。当前本地网关未提供 /api/byo/price-table 实时价目表，可在此手动覆盖单模型价格、上下文窗口和整家倍率。"}</p>
            {!names.length && <p>{en ? "Select models first" : "先在「模型」那一页勾上要用的，这里会按模型列出价格和上下文窗口。"}</p>}
            {names.map(name => {
              const draft = prices[name] ?? {input:"",output:"",context:""};
              return <details key={name} className="cm-box">
                <summary>{name} · {draft.context || form.reportedContext}</summary>
                <div className="cm-price-grid" style={{ marginTop: 12 }}>
                  {([["input","输入/M","Input/M"],["output","输出/M","Output/M"],["context","上下文","Context"]] as const).map(([key,zh,english]) =>
                    <label key={key} className="cm-price-field">{en ? english : zh}
                      <input type="number" min={key==="context"?1024:0} max={key==="context"?20000000:10000} step={key==="context"?1:"any"}
                        value={draft[key]} onChange={e => setPrices({...prices,[name]:{...draft,[key]:e.target.value}})}/>
                    </label>)}
                </div>
              </details>;
            })}
            <div className="cm-box">
              <div className="cm-field">
                <label htmlFor="cmExtraRatio">{en ? "Group multiplier" : "整家倍率"}</label>
                <input id="cmExtraRatio" type="number" min=".01" max="100" step="any" placeholder={en ? "Auto" : "自动"}
                  value={provider.ratio} onChange={e => {setProvider({...provider,ratio:e.target.value});setProviderChanged(true);}}/>
              </div>
              {([["id","模型 ID","Model ID","id"],["upstreamModel","上游模型 ID","Upstream model ID","upstreamModel"],
                 ["reportedContext","上下文窗口","Context window","context"]] as const).map(([key,zh,english,anchor]) =>
                <div className="cm-field" key={key}>
                  <label htmlFor={`cmExtra-${key}`}>{en ? english : zh}</label>
                  <input id={`cmExtra-${key}`} aria-label={en ? english : zh} data-ol-settings-anchor={"models:field:"+anchor} disabled={key === "id" && !!form.editingId}
                    {...(key === "reportedContext" ? {type:"number", min:1024, max:20000000} : {type:"text"})}
                    value={form[key]} onChange={e => patch({[key]: e.target.value})}/>
                </div>)}
            </div>
          </section>
          </fieldset>
        </div>
        {confirmDeleteGroup && groupModels.length > 0 && (
          <div className="cm-group-confirm" role="alertdialog" aria-label={en ? "Confirm delete group" : "确认删除这一组"}>
            <span className="cm-group-confirm__text">
              {en
                ? `Delete ${groupModels.length} model(s): ${groupModels.map(m => m.displayName).join(", ")}${activeInGroup ? " (includes current model; will fall back automatically)" : ""}`
                : `将删除这一组的 ${groupModels.length} 个模型：${groupModels.map(m => m.displayName).join("、")}${activeInGroup ? "（包含当前模型，删除后会自动回退）" : ""}`}
            </span>
            <button className="cm-del" type="button" disabled={busy} onClick={() => void handleDeleteGroup()}>
              {en ? "Confirm delete group" : "确认删除整组"}
            </button>
            <button type="button" disabled={busy} onClick={() => setConfirmDeleteGroup(false)}>
              {en ? "Cancel" : "取消"}
            </button>
          </div>
        )}
        <div className="cm-actions">
          <div className="cm-sum">{en ? "Custom models" : "自定义模型"} · {names.length} {en ? "models" : "个模型"} · {en ? "From this computer" : "从这台电脑连接"}</div>
          {form.editingId && groupModels.length > 0 && !confirmDeleteGroup && (
            <button className="cm-delgroup" type="button" disabled={busy} onClick={() => setConfirmDeleteGroup(true)}>
              {en ? "Delete group" : "删除这一组"}
            </button>
          )}
          {form.editingId && <button type="button" disabled={busy} onClick={() => resetForm()}>{en ? "Cancel edit" : "取消编辑"}</button>}
          <button type="submit" disabled={busy} data-ol-settings-anchor="models:save" className="cm-save">
            {formSaving ? (en ? "Saving…" : "保存中…") : form.editingId ? (en ? "Save changes" : "保存修改") : (en ? "Add" : "添加")}
          </button>
        </div>
      </form>
      {(statusMessage || snapshot.error) && <p role={statusIsError ? "alert" : "status"} className="cm-status">{statusMessage?.text ?? snapshot.error}</p>}
    </div>
  );
}

export function ModelsSettingsView(props: ModelsSettingsViewProps) {
  return (
    <ErrorBoundary scope="model-dialog">
      <div className="ol-settings-hosted-page cm-settings">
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
  return (
    <QuickModelMenuBody
      store={store}
      gatewayClient={gatewayClient}
      onRefreshModels={onRefreshModels}
      onOpenCustomModels={onManage}
      onClose={onClose}
      trigger={trigger}
      usePortalPosition
    />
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
  const en = useLocale() === "en-US";
  return (
    <Dialog open onOpenChange={onOpenChange} modal={!quick}>
      <DialogContent
        ref={menuRef}
        centered={!quick}
        aria-modal={quick ? undefined : true}
        className={quick ? "wb-model-menu cm-quick-menu overflow-y-auto overscroll-contain" : "cm-card is-form cm-parity"}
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
          <DialogDescription className="sr-only">{en ? "Add or edit custom models" : "添加或编辑自定义模型"}</DialogDescription>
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
      </DialogContent>
    </Dialog>
  );
}

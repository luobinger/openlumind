import { useEffect, useRef, useState, useSyncExternalStore, type RefObject } from "react";
import type { GatewayClient } from "../../core/gateway";
import { useLocale } from "../../shared/i18n";
import { SolarIcon } from "../../shared/icons/solarIcons";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogTitle,
} from "../../shared/ui";
import { ModelBrandMark } from "./BrandMark";
import { syncModelsFromGateway, selectActiveModelInGateway } from "./modelApiSync";
import { createModelStore, type ModelStore } from "./modelStore";
import { useQuickMenuPosition } from "./modelQuickMenuPosition";
import type { ModelDefinition } from "./types";

export interface ModelQuickMenuProps {
  readonly open: boolean;
  readonly onOpenChange: (open: boolean) => void;
  readonly store?: ModelStore;
  readonly gatewayClient?: GatewayClient;
  readonly onRefreshModels?: () => Promise<void>;
  readonly onSelectModel?: (modelId: string) => void | Promise<void>;
  readonly onOpenCustomModels: () => void;
  readonly anchorRef?: RefObject<HTMLElement | null>;
}

function formatContext(tokens: number | undefined): string {
  if (!tokens || !Number.isFinite(tokens)) return "";
  if (tokens >= 1_000_000) return `${(tokens / 1_000_000).toFixed(tokens % 1_000_000 === 0 ? 0 : 1)}M`;
  return `${Math.round(tokens / 1000)}K`;
}

/**
 * 「选择模型」小下拉菜单：分组列出已注册模型，底部固定「自定义模型」入口。
 * 仅在打开时挂载，避免常驻订阅 store。
 */
export function ModelQuickMenu(props: ModelQuickMenuProps) {
  if (!props.open) return null;
  return <OpenModelQuickMenu {...props} />;
}

function OpenModelQuickMenu({
  onOpenChange,
  store: externalStore,
  gatewayClient,
  onRefreshModels,
  onSelectModel,
  onOpenCustomModels,
  anchorRef,
}: ModelQuickMenuProps) {
  const ownedRef = useRef<ModelStore | null>(null);
  const [ownedStore, setOwnedStore] = useState<ModelStore | null>(null);
  useEffect(() => {
    if (externalStore) {
      setOwnedStore(null);
      return undefined;
    }
    const owned = createModelStore();
    ownedRef.current = owned;
    setOwnedStore(owned);
    return () => {
      if (ownedRef.current === owned) ownedRef.current = null;
      owned.dispose();
    };
  }, [externalStore]);
  const store = externalStore ?? ownedStore;
  const menuRef = useRef<HTMLDivElement>(null);
  const fromOutside = useRef(false);
  const [trigger, setTrigger] = useState<HTMLButtonElement | null>(() => {
    if (anchorRef?.current) return anchorRef.current as HTMLButtonElement;
    if (typeof document !== "undefined" && document.activeElement instanceof HTMLButtonElement) {
      return document.activeElement;
    }
    return null;
  });

  useEffect(() => {
    if (anchorRef?.current && anchorRef.current !== trigger) {
      setTrigger(anchorRef.current as HTMLButtonElement);
    }
  }, [anchorRef, trigger]);

  const close = () => onOpenChange(false);

  return (
    <Dialog open onOpenChange={onOpenChange} modal={false}>
      <DialogContent
        ref={menuRef}
        centered={false}
        showOverlay={false}
        aria-modal={false}
        className="wb-model-menu cm-quick-menu overflow-y-auto overscroll-contain"
        onOpenAutoFocus={(event) => {
          const selected = menuRef.current?.querySelector<HTMLElement>('[role="option"][aria-selected="true"]:enabled')
            ?? menuRef.current?.querySelector<HTMLElement>('[role="option"]:enabled');
          if (selected) {
            event.preventDefault();
            selected.focus();
          }
        }}
        onInteractOutside={(event) => {
          fromOutside.current = event.target instanceof Node && !trigger?.contains(event.target);
        }}
        onEscapeKeyDown={() => {
          onOpenChange(false);
        }}
        onCloseAutoFocus={(event) => {
          event.preventDefault();
          if (!fromOutside.current && trigger?.isConnected) trigger.focus({ preventScroll: true });
        }}
      >
        <div className="sr-only">
          <DialogTitle>选择模型</DialogTitle>
          <DialogDescription>选择当前模型或管理自定义模型</DialogDescription>
        </div>
        {store ? (
        <QuickModelMenuBody
          store={store}
          gatewayClient={gatewayClient}
          onRefreshModels={onRefreshModels}
          onSelectModel={onSelectModel}
          onOpenCustomModels={() => {
            onOpenChange(false);
            onOpenCustomModels();
          }}
          onClose={close}
          trigger={trigger}
          usePortalPosition
        />
        ) : (
          <div className="wb-model-options">
            <div role="status" className="wb-model-note">正在读取模型…</div>
          </div>
        )}
      </DialogContent>
    </Dialog>
  );
}

/** 与 ModelDialog 内嵌 quick 分支共用同一渲染体，保证两种入口外观一致。 */
export const ModelQuickMenuList = QuickModelMenuBody;

export function QuickModelMenuBody({
  store,
  gatewayClient,
  onRefreshModels,
  onSelectModel,
  onOpenCustomModels,
  onClose,
  trigger,
  usePortalPosition = false,
}: {
  readonly store: ModelStore;
  readonly gatewayClient?: GatewayClient;
  readonly onRefreshModels?: () => Promise<void>;
  readonly onSelectModel?: (modelId: string) => void | Promise<void>;
  readonly onOpenCustomModels: () => void;
  readonly onClose: () => void;
  readonly trigger: HTMLButtonElement | null;
  readonly usePortalPosition?: boolean;
}) {
  const snapshot = useSyncExternalStore(store.subscribe, store.getSnapshot, store.getSnapshot);
  const [selecting, setSelecting] = useState(false);
  const [failure, setFailure] = useState<string | null>(null);
  const menuContentRef = useRef<HTMLDivElement>(null);

  useQuickMenuPosition(menuContentRef, trigger, usePortalPosition);

  const handleSelectModel = async (modelId: string) => {
    if (selecting) return;
    if (modelId === snapshot.activeModelId && !onSelectModel) return onClose();
    setSelecting(true);
    setFailure(null);
    try {
      if (onSelectModel) {
        await onSelectModel(modelId);
      } else {
        const selected = gatewayClient
          ? await selectActiveModelInGateway({ client: gatewayClient, store, modelId })
          : store.selectModel(modelId);
        if (!selected) return;
      }
      onClose();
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

  const en = useLocale() === "en-US";
  const groups = new Map<string, ModelDefinition[]>();
  for (const model of snapshot.models) {
    const group = model.managed ? "" : model.group || (en ? "Custom" : "自定义模型");
    if (!groups.has(group)) groups.set(group, []);
    groups.get(group)!.push(model);
  }
  const error = failure ?? snapshot.error;
  return (
    <div
      ref={menuContentRef}
      className="wb-model-options"
      onKeyDown={(event) => {
        const buttons = Array.from(event.currentTarget.querySelectorAll<HTMLButtonElement>("button:enabled:not(.cm-group-edit)"));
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
          <span>{snapshot.loading ? (en ? "Loading models…" : "正在读取模型…") : error || (en ? "No models added yet" : "暂无已注册模型")}</span>
          {(onRefreshModels || gatewayClient) && !snapshot.loading && (
            <button type="button" onClick={() => void handleRefreshList()}>{error ? (en ? "Retry" : "重试") : (en ? "Refresh" : "刷新列表")}</button>
          )}
        </div>
      )}
      {snapshot.models.length > 0 && (
        <div role="listbox" aria-label={en ? "Available models" : "可用模型"} aria-busy={selecting} className="cm-model-scroll">
          {[...groups].map(([group, models]) => <div key={group} role="group" aria-label={group || undefined}>
            {group && <div className="cm-group"><span className="truncate">{group}</span>
              <button type="button" className="cm-group-edit" disabled={selecting} onClick={onOpenCustomModels}
                aria-label={en ? "Manage custom models" : "管理自定义模型"}><SolarIcon name="gear" size={14}/></button>
            </div>}
            {models.map((model) => (
            <button
              key={model.id}
              type="button"
              role="option"
              title={model.upstreamBase || model.baseUrl || model.displayName}
              aria-selected={model.id === snapshot.activeModelId}
              disabled={selecting || snapshot.loading}
              onClick={() => void handleSelectModel(model.id)}
            >
              <ModelBrandMark name={model.displayName || model.id} protocol={model.protocol} size={15} />
              <span className="cm-opt-name truncate">{model.displayName || model.id}</span>
              <span className="cm-opt-ctx" aria-hidden="true">{formatContext(model.reportedContext ?? model.context)}</span>
              <span className="cm-opt-check" aria-hidden="true">{model.id === snapshot.activeModelId ? "✓" : ""}</span>
            </button>
            ))}
          </div>)}
        </div>
      )}
      <hr />
      <button type="button" onClick={onOpenCustomModels} disabled={selecting}>
        <SolarIcon name="gear" size={16} />
        <span className="cm-opt-name">{en ? "Custom models" : "自定义模型"}</span>
      </button>
    </div>
  );
}

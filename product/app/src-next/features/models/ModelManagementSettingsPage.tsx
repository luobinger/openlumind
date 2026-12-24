import { Suspense, useMemo, useState, useSyncExternalStore, type ReactNode } from "react";
import type { GatewayClient } from "../../core/gateway";
import { useI18n } from "../../shared/i18n";
import { Switch } from "../../shared/ui";
import { createModelDiscoveryPort, discoverLocalModels } from "./modelDiscovery";
import { ModelStore } from "./modelStore";
import type { DiscoveredModelEntry } from "./types";
import { ModelBrandMark } from "./BrandMark";

export interface ModelManagementSettingsPageProps {
  readonly store: ModelStore;
  readonly gatewayClient?: GatewayClient;
  readonly onRefreshModels?: () => Promise<void>;
  readonly renderModelDialog?: (open: boolean, onOpenChange: (open: boolean) => void) => ReactNode;
}

const LOCAL_AUTO_DISCOVER_KEY = "openlumind.models.localAutoDiscover.v1";

/** 原版「模型管理」页的非商业版：模型列表与本机模型发现，去除账号/订阅/价格模式。 */
export function ModelManagementSettingsPage({
  store,
  gatewayClient,
  onRefreshModels,
  renderModelDialog,
}: ModelManagementSettingsPageProps) {
  const { t } = useI18n();
  const snapshot = useSyncExternalStore(store.subscribe, store.getSnapshot, store.getSnapshot);
  const [dialogOpen, setDialogOpen] = useState(false);
  const [autoLocal, setAutoLocal] = useState(() => {
    try {
      return localStorage.getItem(LOCAL_AUTO_DISCOVER_KEY) !== "0";
    } catch {
      return true;
    }
  });
  const [scanning, setScanning] = useState(false);
  const [localNote, setLocalNote] = useState<string | null>(null);
  const discoveryPort = useMemo(
    () => (gatewayClient ? createModelDiscoveryPort({ gateway: gatewayClient }) : null),
    [gatewayClient],
  );

  const handleToggleLocal = (checked: boolean) => {
    setAutoLocal(checked);
    try {
      localStorage.setItem(LOCAL_AUTO_DISCOVER_KEY, checked ? "1" : "0");
    } catch {
      // 存储受限时仍保留当前会话内状态。
    }
  };

  const handleRescan = async () => {
    if (!discoveryPort) {
      setLocalNote("未连接本地网关，请先在上方添加自定义模型地址。");
      return;
    }
    setScanning(true);
    setLocalNote(null);
    try {
      const items: readonly DiscoveredModelEntry[] = await discoverLocalModels(discoveryPort);
      setLocalNote(
        items.length > 0
          ? `检测到 ${items.length} 个本机模型服务模型，可在「自定义模型」中一键导入。`
          : "暂未检测到运行中的本机服务（Ollama、LM Studio、vLLM、llama.cpp）。",
      );
    } catch {
      setLocalNote("暂未检测到运行中的本机服务（Ollama、LM Studio、vLLM、llama.cpp）。");
    } finally {
      setScanning(false);
    }
  };

  return (
    <div className="ol-mm-page" data-testid="models-management-page">
      <header className="tool-head">
        <h2>{t("settings.tab.models.title")}</h2>
        <p>选哪些模型显示在模型菜单里，并管理你自己的自定义模型。</p>
      </header>

      <section className="settings-group" data-ol-collapsed="0">
        <div className="settings-group__title" data-ol-title="模型列表"><span>模型列表</span></div>
        {snapshot.models.map(model => (
          <div key={model.id} className="settings-row" data-settings-row-label={model.displayName}>
            <div className="settings-row__meta ol-mm-row-with-icon">
              <ModelBrandMark name={model.displayName} protocol={model.protocol} size={18} />
              <div>
                <span className="settings-row__label">{model.displayName}</span>
                <span className="settings-row__hint">
                  {model.group ? `${model.group} · ` : ""}
                  {model.upstreamBase || model.baseUrl}
                </span>
              </div>
            </div>
            <div className="settings-row__control">
              <button
                type="button"
                className="ol-mm-btn"
                disabled={snapshot.activeModelId === model.id}
                onClick={() => store.selectModel(model.id)}
              >
                {snapshot.activeModelId === model.id ? "当前使用" : "设为当前"}
              </button>
              {!model.managed && (
                <button
                  type="button"
                  className="ol-mm-btn"
                  onClick={() => void store.deleteCustomModel(model.id)}
                >
                  移除
                </button>
              )}
            </div>
          </div>
        ))}
        <div className="settings-row" data-settings-row-label="管理自定义模型">
          <div className="settings-row__meta">
            <span className="settings-row__label">自定义模型</span>
            <span className="settings-row__hint">
              {snapshot.models.length > 0
                ? `已配置 ${snapshot.models.length} 个模型。可添加、编辑分组、拉取模型与测试连接。`
                : "还没有自定义模型。添加接口地址与密钥后，即可在模型菜单中选用。"}
            </span>
          </div>
          <div className="settings-row__control">
            <button
              type="button"
              className="ol-mm-btn ol-mm-btn--primary"
              onClick={() => setDialogOpen(true)}
              data-testid="open-model-management-dialog"
            >
              管理自定义模型
            </button>
          </div>
        </div>
      </section>

      <section className="settings-group" data-ol-collapsed="0">
        <div className="settings-group__title" data-ol-title="本机模型"><span>本机模型</span></div>
        <div className="settings-row" data-settings-row-label="自动发现本机模型">
          <div className="settings-row__meta">
            <span className="settings-row__label">自动发现本机模型</span>
            <span className="settings-row__hint">
              {localNote ?? "自动检测本机运行中的模型服务（Ollama、LM Studio、vLLM、llama.cpp），无需额外配置。"}
              <button type="button" className="settings-row__more" onClick={() => void handleRescan()} disabled={scanning}>
                {scanning ? "检测中…" : "重新检测"}
              </button>
            </span>
          </div>
          <div className="settings-row__control">
            <Switch
              aria-label="自动发现本机模型"
              checked={autoLocal}
              onCheckedChange={handleToggleLocal}
            />
          </div>
        </div>
      </section>

      {dialogOpen && renderModelDialog && (
        <Suspense fallback={null}>{renderModelDialog(true, setDialogOpen)}</Suspense>
      )}
    </div>
  );
}

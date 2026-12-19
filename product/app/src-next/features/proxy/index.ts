/**
 * features/proxy 对外聚合导出入口。
 */

export {
  createProxyStore,
  DEFAULT_PROXY_LISTEN_HOST,
  DEFAULT_PROXY_PORT,
  detectProxyDesktopRuntime,
  normalizeProxyFlow,
  validateProxyPort,
  type CreateProxyStoreOptions,
  type ProxyFlowRecord,
  type ProxyIpcPort,
  type ProxyRunState,
  type ProxyStore,
  type ProxyStoreSnapshot,
} from "./proxyStore";

export { ProxyPanel, type ProxyPanelProps } from "./ProxyPanel";

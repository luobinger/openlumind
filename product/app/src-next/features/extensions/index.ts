/**
 * features/extensions 对外导出桶。
 * 依赖边界：禁止跨 feature 导入其他 features/*。
 */

export {
  ExtensionsStore,
  createDefaultExtensionsIpcPort,
  isBuiltinInstalled,
  summarizeExtensionAsset,
  type ExtensionAssetPreview,
  type ExtensionsIpcPort,
  type ExtensionsStoreState,
} from "./extensionsStore";
export {
  MarketplaceStore,
  createDefaultMarketplaceIpcPort,
  extractMarketplaceTags,
  filterMarketplaceEntries,
  formatDownloads,
  isLikelyOfflineError,
  isMarketplaceEntryInstalled,
  type MarketplaceInstallFeedback,
  type MarketplaceInstallStatus,
  type MarketplaceIpcPort,
  type MarketplaceStoreOptions,
  type MarketplaceStoreState,
} from "./marketplaceStore";
export {
  ExtensionsMarketView,
  type ExtensionsMarketTab,
  type ExtensionsMarketViewProps,
} from "./ExtensionsMarketView";
export {
  MarketplaceSection,
  type MarketplaceSectionProps,
} from "./MarketplaceSection";

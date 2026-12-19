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
  ExtensionsMarketView,
  type ExtensionsMarketViewProps,
} from "./ExtensionsMarketView";

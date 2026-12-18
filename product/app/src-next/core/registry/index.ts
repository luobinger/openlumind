/**
 * core/registry 微内核贡献点注册表导出入口。
 * 依赖边界：属于 core 层，仅可依赖 shared。
 */

export { ContributionRegistry, type ContributionItem } from "./registry";
export {
  createContributionRegistries,
  type AppModeId,
  type CardFenceType,
  type CardRenderContext,
  type CardRendererContribution,
  type ContributionRegistries,
  type ModeContribution,
  type ModeLayoutSlots,
  type PanelContribution,
  type PanelPosition,
  type SettingsTabContribution,
  type ToolPresentationContext,
  type ToolPresentationContribution,
} from "./contributions";

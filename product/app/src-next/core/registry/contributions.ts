/**
 * 五大微内核可拔插贡献点契约与注册表集合工厂。
 * 依赖边界：属于 core 层，仅可依赖 core/registry、shared 与 react 类型；禁止依赖 features / app / workers。
 */

import type { ComponentType, ReactNode } from "react";
import { ContributionRegistry, type ContributionItem } from "./registry";

export type AppModeId = "ide" | "desktop" | "game" | (string & {});

export interface ModeLayoutSlots {
  left?: boolean;
  right?: boolean;
  bottom?: boolean;
  main?: boolean;
}

export interface ModeContribution extends ContributionItem {
  id: AppModeId;
  title: string;
  icon?: string | ReactNode;
  slots?: ModeLayoutSlots;
  loadEntry?: () => Promise<{ default: ComponentType<unknown> }>;
}

export type PanelPosition = "left" | "right" | "bottom";

export interface PanelContribution extends ContributionItem {
  position: PanelPosition;
  title: string;
  icon?: string | ReactNode;
  when?: () => boolean;
  loadComponent: () => Promise<{ default: ComponentType<unknown> }>;
}

export interface SettingsTabContribution extends ContributionItem {
  group: string;
  title: string;
  keywords: readonly string[];
  loadComponent: () => Promise<{ default: ComponentType<unknown> }>;
}

export type CardFenceType =
  | "summary"
  | "kpi"
  | "cards"
  | "spec"
  | "compare"
  | "steps"
  | "check"
  | (string & {});

export interface CardRenderContext {
  raw: string;
  data?: unknown;
}

export interface CardRendererContribution extends ContributionItem {
  fenceType: CardFenceType;
  priority?: number;
  render: (ctx: CardRenderContext) => ReactNode;
}

export interface ToolPresentationContext {
  toolName: string;
  args?: unknown;
  result?: unknown;
}

export interface ToolPresentationContribution extends ContributionItem {
  toolNames: readonly string[];
  extractSummary: (ctx: ToolPresentationContext) => string;
  renderView?: (ctx: ToolPresentationContext) => ReactNode;
}

export interface ContributionRegistries {
  readonly modes: ContributionRegistry<ModeContribution>;
  readonly panels: ContributionRegistry<PanelContribution>;
  readonly settingsTabs: ContributionRegistry<SettingsTabContribution>;
  readonly cardRenderers: ContributionRegistry<CardRendererContribution>;
  readonly toolPresentations: ContributionRegistry<ToolPresentationContribution>;
}

export function createContributionRegistries(): ContributionRegistries {
  return {
    modes: new ContributionRegistry<ModeContribution>(),
    panels: new ContributionRegistry<PanelContribution>(),
    settingsTabs: new ContributionRegistry<SettingsTabContribution>(),
    cardRenderers: new ContributionRegistry<CardRendererContribution>(),
    toolPresentations: new ContributionRegistry<ToolPresentationContribution>(),
  };
}

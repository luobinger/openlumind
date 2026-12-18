/**
 * 微内核默认模型配置页签注册表绑定（贡献点：`settingsTabs`）。
 * 依赖边界：仅依赖 core/registry、shared/disposable 与 react 类型，可直接被 Node 单测导入。
 */

import type { ComponentType } from "react";
import type {
  ContributionRegistry,
  SettingsTabContribution,
} from "../../core/registry";
import { DisposableStore, type Disposable } from "../../shared/disposable";

export const MODELS_SETTINGS_TAB_ID = "models" as const;

export const MODELS_SETTINGS_TAB_CONTRIBUTION: SettingsTabContribution = Object.freeze({
  id: MODELS_SETTINGS_TAB_ID,
  group: "AI 与网关",
  title: "模型与网关",
  keywords: [
    "模型",
    "网关",
    "8787",
    "凭据库",
    "0600",
    "API",
    "Provider",
    "reportedContext",
    "models",
    "gateway",
    "credentials",
  ],
  loadComponent: async () => {
    const mod = await import("./ModelDialog");
    return { default: mod.ModelsSettingsView as ComponentType<unknown> };
  },
});

export function registerDefaultModelsSettingsTab(
  registry: ContributionRegistry<SettingsTabContribution>,
  customLoad?: () => Promise<{ default: ComponentType<unknown> }>,
): Disposable {
  const disposables = new DisposableStore();
  disposables.add(
    registry.register({
      ...MODELS_SETTINGS_TAB_CONTRIBUTION,
      loadComponent: customLoad ?? MODELS_SETTINGS_TAB_CONTRIBUTION.loadComponent,
    }),
  );
  return disposables;
}

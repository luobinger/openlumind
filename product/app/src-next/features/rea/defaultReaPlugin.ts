/**
 * 微内核默认 REA 插件注册（纯 TS，脱离 React）。
 * 向 `panels` 与 `settingsTabs` 注册可拔插贡献，支持热卸载。
 * 依赖边界：仅依赖 `core/registry` 与 `shared/disposable`，供启动装配与 Node 测试使用。
 */

import type { ComponentType } from "react";
import type {
  ContributionRegistries,
  PanelContribution,
  SettingsTabContribution,
} from "../../core/registry/contributions";
import { DisposableStore, type Disposable } from "../../shared/disposable";

export const REA_PANEL_CONTRIBUTION: PanelContribution = {
  id: "rea",
  position: "right",
  title: "REA 逆向取证",
  icon: "shield",
  order: 80,
  loadComponent: () =>
    import("./ReaPanel").then((m) => ({
      default: m.ReaPanel as ComponentType<unknown>,
    })),
};

export const REA_SETTINGS_TAB_CONTRIBUTION: SettingsTabContribution = {
  id: "rea-module",
  group: "MCP 与扩展",
  title: "REA 逆向取证模块",
  keywords: ["rea", "reverse", "forensics", "mcp", "binary", "frida"],
  order: 60,
  loadComponent: () =>
    import("./ReaPanel").then((m) => ({
      default: m.ReaPanel as ComponentType<unknown>,
    })),
};

export function registerDefaultReaPlugin(
  registries: Pick<ContributionRegistries, "panels" | "settingsTabs">,
): Disposable {
  const store = new DisposableStore();
  try {
    store.add(registries.panels.register(REA_PANEL_CONTRIBUTION));
    store.add(registries.settingsTabs.register(REA_SETTINGS_TAB_CONTRIBUTION));
  } catch (error) {
    store.dispose();
    throw error;
  }
  return store;
}

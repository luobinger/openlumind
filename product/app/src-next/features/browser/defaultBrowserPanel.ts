/**
 * 微内核默认内置浏览器面板注册（纯 TS，脱离 React）。
 * 依赖边界：仅依赖 `core/registry` 与 `shared/disposable`，供启动装配与 Node 测试使用。
 */

import type { ComponentType } from "react";
import type { PanelContribution } from "../../core/registry/contributions";
import type { ContributionRegistry } from "../../core/registry/registry";
import { DisposableStore, type Disposable } from "../../shared/disposable";

export const BROWSER_PANEL_CONTRIBUTION: PanelContribution = {
  id: "browser",
  position: "right",
  title: "浏览器",
  icon: "globe",
  order: 20,
  loadComponent: () =>
    import("./EmbeddedBrowserPanel").then((m) => ({
      default: m.EmbeddedBrowserPanel as ComponentType<unknown>,
    })),
};

export function registerDefaultBrowserPanel(
  registry: ContributionRegistry<PanelContribution>,
): Disposable {
  const store = new DisposableStore();
  try {
    store.add(registry.register(BROWSER_PANEL_CONTRIBUTION));
  } catch (error) {
    store.dispose();
    throw error;
  }
  return store;
}

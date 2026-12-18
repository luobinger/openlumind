/**
 * 微内核默认 Git 面板注册（纯 TS，脱离 React）。
 * 依赖边界：仅依赖 `core/registry` 与 `shared/disposable`，供启动装配与 Node 测试使用。
 */

import type { ComponentType } from "react";
import type { PanelContribution } from "../../core/registry/contributions";
import type { ContributionRegistry } from "../../core/registry/registry";
import { DisposableStore, type Disposable } from "../../shared/disposable";

export const GIT_PANEL_CONTRIBUTION: PanelContribution = {
  id: "git",
  position: "left",
  title: "Git",
  icon: "git-branch",
  order: 30,
  loadComponent: () =>
    import("./GitPanel").then((m) => ({
      default: m.GitPanel as ComponentType<unknown>,
    })),
};

export function registerDefaultGitPanel(
  registry: ContributionRegistry<PanelContribution>,
): Disposable {
  const store = new DisposableStore();
  try {
    store.add(registry.register(GIT_PANEL_CONTRIBUTION));
  } catch (error) {
    store.dispose();
    throw error;
  }
  return store;
}

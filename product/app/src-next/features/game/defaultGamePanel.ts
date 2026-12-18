/**
 * 微内核默认 Game 面板注册（纯 TS，脱离 React）。
 * 依赖边界：仅依赖 `core/registry` 与 `shared/disposable`，供启动装配与 Node 测试使用。
 */

import type { ComponentType } from "react";
import type { PanelContribution } from "../../core/registry/contributions";
import type { ContributionRegistry } from "../../core/registry/registry";
import { DisposableStore, type Disposable } from "../../shared/disposable";

export const GAME_PANEL_CONTRIBUTION: PanelContribution = {
  id: "game-assets",
  position: "right",
  title: "Game 资产与 3D 舞台",
  icon: "gamepad",
  order: 70,
  loadComponent: () =>
    import("./GameAssetsPanel").then((m) => ({
      default: m.GameAssetsPanel as ComponentType<unknown>,
    })),
};

export function registerDefaultGamePanel(
  registry: ContributionRegistry<PanelContribution>,
): Disposable {
  const store = new DisposableStore();
  try {
    store.add(registry.register(GAME_PANEL_CONTRIBUTION));
  } catch (error) {
    store.dispose();
    throw error;
  }
  return store;
}

/**
 * 微内核底部终端面板贡献点注册（纯 TS，脱离 React）。
 * 仅依赖 `core/registry` 与 `shared/disposable`，支持热卸载与 Node 单元测试。
 */

import type { ComponentType } from "react";
import type { PanelContribution } from "../../core/registry/contributions";
import type { ContributionRegistry } from "../../core/registry/registry";
import type { Disposable } from "../../shared/disposable";

export const TERMINAL_PANEL_CONTRIBUTION: PanelContribution = Object.freeze({
  id: "terminal",
  position: "bottom",
  title: "终端",
  order: 10,
  icon: "terminal",
  loadComponent: () =>
    import("./TerminalPanel").then((mod) => ({
      default: mod.TerminalPanel as ComponentType<unknown>,
    })),
});

/**
 * 向微内核 `panels` 注册表注册 `terminal` 底部面板插件，返回可释放的 `Disposable`。
 */
export function registerDefaultTerminalPanel(
  registry: ContributionRegistry<PanelContribution>,
): Disposable {
  return registry.register(TERMINAL_PANEL_CONTRIBUTION);
}

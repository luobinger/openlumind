/**
 * 微内核代码编辑器面板贡献点注册绑定。
 * 依赖边界：仅依赖 core/registry、shared/disposable 与 react 类型，可直接被 Node 单测导入。
 */

import type { ComponentType } from "react";
import type { ContributionRegistry, PanelContribution } from "../../core/registry";
import type { Disposable } from "../../shared/disposable";

export const EDITOR_PANEL_ID = "editor";

export function createEditorPanelContribution(
  when?: () => boolean,
): PanelContribution {
  return {
    id: EDITOR_PANEL_ID,
    position: "left",
    title: "代码编辑器",
    icon: "code",
    order: 20,
    when,
    loadComponent: () =>
      import("./EditorPanel") as Promise<{ default: ComponentType<unknown> }>,
  };
}

export function registerDefaultEditorPanel(
  panels: ContributionRegistry<PanelContribution>,
  when?: () => boolean,
): Disposable {
  return panels.register(createEditorPanelContribution(when));
}

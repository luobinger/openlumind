/**
 * 微内核默认工作区模式注册（纯 TS，脱离 React）。
 * 仅依赖 `core/registry` 与 `shared/disposable`，供启动装配与 Node 单元测试使用。
 */

import type {
  AppModeId,
  ModeContribution,
  ModeLayoutSlots,
} from "../../core/registry/contributions";
import type { ContributionRegistry } from "../../core/registry/registry";
import { DisposableStore, type Disposable } from "../../shared/disposable";

export interface DefaultModeContribution extends ModeContribution {
  id: AppModeId;
  title: string;
  order: number;
  description: string;
  slots: Required<ModeLayoutSlots>;
}

export const DEFAULT_WORKBENCH_MODES: readonly DefaultModeContribution[] = Object.freeze([
  {
    id: "ide",
    title: "IDE",
    order: 10,
    icon: "mode-ide",
    description: "代码编辑、文件树、终端与实时预览协同工作台",
    slots: {
      left: true,
      main: true,
      right: true,
      bottom: true,
    },
  },
  {
    id: "desktop",
    title: "Desktop",
    order: 20,
    icon: "chat",
    description: "静奢阅读优先的宽适居中对话与信息卡片画布",
    slots: {
      left: true,
      main: true,
      right: false,
      bottom: false,
    },
  },
  {
    id: "game",
    title: "Game",
    order: 30,
    icon: "box-linear",
    description: "AI 导演控制台与交互式场景/资产预览舞台",
    slots: {
      left: true,
      main: true,
      right: true,
      bottom: false,
    },
  },
]);

/**
 * 向微内核 `modes` 注册表注册三大默认工作区模式（`ide` / `desktop` / `game`）。
 * 若注册过程中发生重名冲突，自动回滚已注册项并抛出异常。
 */
export function registerDefaultModes(
  registry: ContributionRegistry<ModeContribution>,
): Disposable {
  const store = new DisposableStore();
  try {
    for (const mode of DEFAULT_WORKBENCH_MODES) {
      store.add(registry.register(mode));
    }
  } catch (error) {
    store.dispose();
    throw error;
  }
  return store;
}

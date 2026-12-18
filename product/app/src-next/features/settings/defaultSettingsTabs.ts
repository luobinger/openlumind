/**
 * 微内核默认设置页签注册表绑定。
 * 依赖边界：仅依赖 core/registry、shared/disposable 与 react 类型，可直接被 Node 单测导入。
 */

import type { ComponentType } from "react";
import type {
  ContributionRegistry,
  SettingsTabContribution,
} from "../../core/registry";
import { DisposableStore, type Disposable } from "../../shared/disposable";

export interface SettingsTabVisualSpec {
  readonly id: string;
  readonly group: string;
  readonly title: string;
  readonly description: string;
  readonly iconName: string;
  readonly order: number;
  readonly keywords: readonly string[];
}

export const DEFAULT_SETTINGS_TAB_SPECS: readonly SettingsTabVisualSpec[] =
  Object.freeze([
    {
      id: "appearance",
      group: "外观与阅读",
      title: "外观与阅读",
      description: "界面主题、macOS 原生材质、V3 静奢阅读配色与排版滑块",
      iconName: "appearance",
      order: 10,
      keywords: [
        "外观",
        "阅读",
        "主题",
        "深色",
        "浅色",
        "跟随系统",
        "材质",
        "配色",
        "松烟玫瑰",
        "千里青绿",
        "羊绒焦糖",
        "单色",
        "正文字体",
        "系统黑体",
        "宋体",
        "楷体",
        "正文字号",
        "版面宽度",
        "行距",
        "段距",
        "代码块主题",
        "瓷白",
        "石墨",
        "appearance",
        "reading",
        "theme",
        "palette",
        "typography",
        "font",
        "code",
      ],
    },
    {
      id: "general",
      group: "基础",
      title: "通用",
      description: "界面语言、整体缩放提示与窗口关闭行为说明",
      iconName: "gear",
      order: 20,
      keywords: [
        "通用",
        "语言",
        "界面缩放",
        "缩放",
        "关闭行为",
        "窗口",
        "general",
        "language",
        "zoom",
        "window",
        "close",
      ],
    },
    {
      id: "models",
      group: "AI 与网关",
      title: "模型与网关",
      description: "8787 本地大脑网关与 0600 凭据库接入状态（Phase 2/3）",
      iconName: "models",
      order: 30,
      keywords: [
        "模型",
        "网关",
        "8787",
        "凭据库",
        "0600",
        "API",
        "Provider",
        "models",
        "gateway",
        "credentials",
      ],
    },
    {
      id: "security",
      group: "AI 与网关",
      title: "安全与门禁",
      description: "五项前端安全门禁、IPC 白名单与 SSRF 守卫状态",
      iconName: "shield",
      order: 40,
      keywords: [
        "安全",
        "门禁",
        "SSRF",
        "IPC",
        "沙箱",
        "权限",
        "校验",
        "security",
        "guard",
        "ssrf",
        "sandbox",
      ],
    },
    {
      id: "extensions",
      group: "生态与扩展",
      title: "MCP、REA 与扩展",
      description: "微内核可拔插贡献点、MCP 工具与 REA 扩展占位",
      iconName: "plugin",
      order: 50,
      keywords: [
        "MCP",
        "REA",
        "扩展",
        "插件",
        "可拔插",
        "工具",
        "extensions",
        "plugins",
        "tools",
      ],
    },
    {
      id: "about",
      group: "系统",
      title: "关于 OpenLumind",
      description: "品牌标识、动态版本号、运行轨道与架构摘要",
      iconName: "info",
      order: 60,
      keywords: [
        "关于",
        "版本",
        "OpenLumind",
        "轨道",
        "架构",
        "更新",
        "about",
        "version",
        "track",
      ],
    },
  ]);

const TAB_SPEC_BY_ID = new Map<string, SettingsTabVisualSpec>(
  DEFAULT_SETTINGS_TAB_SPECS.map((spec) => [spec.id, spec]),
);

export function getSettingsTabVisualSpec(
  id: string,
): SettingsTabVisualSpec | undefined {
  return TAB_SPEC_BY_ID.get(id);
}

function createTabLoader(
  id: string,
): () => Promise<{ default: ComponentType<unknown> }> {
  switch (id) {
    case "appearance":
      return async () => {
        const mod = await import("./AppearanceTab");
        return { default: mod.AppearanceTab as ComponentType<unknown> };
      };
    case "about":
      return async () => {
        const mod = await import("./AboutTab");
        return { default: mod.AboutTab as ComponentType<unknown> };
      };
    default:
      return async () => {
        const mod = await import("./PlaceholderTab");
        return { default: mod.PlaceholderTab as ComponentType<unknown> };
      };
  }
}

/**
 * 向微内核 settingsTabs 注册表注册默认设置页签，返回合并 Disposable 以支持热卸载。
 */
export function registerDefaultSettingsTabs(
  registry: ContributionRegistry<SettingsTabContribution>,
): Disposable {
  const store = new DisposableStore();
  for (const spec of DEFAULT_SETTINGS_TAB_SPECS) {
    if (registry.has(spec.id)) {
      continue;
    }
    const disposable = registry.register({
      id: spec.id,
      group: spec.group,
      title: spec.title,
      order: spec.order,
      keywords: spec.keywords,
      loadComponent: createTabLoader(spec.id),
    });
    store.add(disposable);
  }
  return store;
}

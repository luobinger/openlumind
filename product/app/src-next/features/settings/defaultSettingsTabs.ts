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
      group: "设置",
      title: "外观",
      description: "界面主题、macOS 原生材质、V3 静奢阅读配色与排版滑块",
      iconName: "appearance",
      order: 10,
      keywords: [
        "外观",
        "界面模式",
        "IDE 编辑模式",
        "Agent 智能模式",
        "布局",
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
      group: "设置",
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
      group: "AI",
      title: "模型与网关",
      description: "本地大脑网关与 0600 凭据库接入状态（实际端口以运行时地址为准）",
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
      id: "memory",
      group: "AI",
      title: "记忆与规则",
      description: "管理全局与项目记忆条目、用户习惯及规则文件（内置凭据防泄漏门禁）",
      iconName: "bookmark",
      order: 35,
      keywords: [
        "记忆",
        "规则",
        "习惯",
        "AGENTS.md",
        "CLAUDE.md",
        "MEMORY.md",
        "memory",
        "rules",
        "habits",
      ],
    },
    {
      id: "security",
      group: "AI",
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
      group: "扩展",
      title: "MCP 与技能",
      description: "真实 MCP 服务管理、Skills 技能中心与扩展插件市场容器（通过 slot 注入）",
      iconName: "plugin",
      order: 50,
      keywords: [
        "MCP",
        "Skills",
        "技能",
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
      id: "shortcuts",
      group: "高级",
      title: "快捷键",
      description: "文件、对话、搜索、面板与系统快捷键速查表",
      iconName: "command",
      order: 55,
      keywords: [
        "快捷键",
        "键盘",
        "shortcut",
        "shortcuts",
        "keymap",
        "Cmd",
        "Esc",
      ],
    },
    {
      id: "ssh",
      group: "高级",
      title: "SSH 远程",
      description: "读取 ~/.ssh/config 主机、管理私钥与钥匙串凭据，探测并打开远程会话",
      iconName: "remote",
      order: 56,
      keywords: [
        "SSH",
        "远程",
        "服务器",
        "主机",
        "私钥",
        "钥匙串",
        "remote",
        "host",
        "key",
        "ssh",
      ],
    },
    {
      id: "proxy",
      group: "高级",
      title: "代理抓包",
      description: "本地 HTTP/HTTPS 抓包代理、mitmproxy 环境探测、CA 证书与实时流量检查",
      iconName: "route",
      order: 57,
      keywords: [
        "代理",
        "抓包",
        "mitmproxy",
        "HTTP",
        "HTTPS",
        "CA",
        "证书",
        "流量",
        "proxy",
        "capture",
      ],
    },
    {
      id: "diagnostics",
      group: "高级",
      title: "系统诊断",
      description: "macOS 系统权限（TCC）、本地加密钥匙健康、端口占用与日志尾诊断",
      iconName: "beaker",
      order: 58,
      keywords: [
        "系统诊断",
        "诊断",
        "权限",
        "TCC",
        "加密",
        "钥匙",
        "端口",
        "日志",
        "diagnostics",
        "permissions",
        "crypto",
        "port",
        "log",
      ],
    },
    {
      id: "about",
      group: "高级",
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

export function createSettingsTabLoader(
  id: string,
): () => Promise<{ default: ComponentType<unknown> }> {
  switch (id) {
    case "appearance":
      return async () => {
        const mod = await import("./AppearanceTab");
        return { default: mod.AppearanceTab as ComponentType<unknown> };
      };
    case "general":
      return async () => {
        const mod = await import("./GeneralTab");
        return { default: mod.GeneralTab as ComponentType<unknown> };
      };
    case "security":
      return async () => {
        const mod = await import("./SecurityTab");
        return { default: mod.SecurityTab as ComponentType<unknown> };
      };
    case "extensions":
    case "mcp":
    case "skills":
      return async () => {
        const mod = await import("./ExtensionsTab");
        return { default: mod.ExtensionsTab as ComponentType<unknown> };
      };
    case "shortcuts":
      return async () => {
        const mod = await import("./ShortcutsTab");
        return { default: mod.ShortcutsTab as ComponentType<unknown> };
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

function createTabLoader(
  id: string,
): () => Promise<{ default: ComponentType<unknown> }> {
  return createSettingsTabLoader(id);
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

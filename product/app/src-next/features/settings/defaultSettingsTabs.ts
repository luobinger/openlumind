/**
 * 微内核默认设置页签注册表绑定。
 *
 * 页面 ID 优先沿用装配层（app/）已经接入旧深链接与 customTabRenderers 的规范 ID；
 * 原版页名通过 settingsModel 中的别名映射兼容，不在 app/ 层制造第二套 ID。
 */

import type { SolarIconName } from "../../shared/icons/solarIcons";
import type { ComponentType } from "react";
import type {
  ContributionRegistry,
  SettingsTabContribution,
} from "../../core/registry";
import { DisposableStore, type Disposable } from "../../shared/disposable";
import { resolveSettingsTabId } from "./settingsModel";

export interface SettingsTabVisualSpec {
  readonly id: string;
  readonly group: string;
  readonly title: string;
  readonly description: string;
  readonly iconName: SolarIconName;
  readonly order: number;
  readonly keywords: readonly string[];
}

export const DEFAULT_SETTINGS_TAB_SPECS: readonly SettingsTabVisualSpec[] =
  Object.freeze([
    {
      id: "general",
      group: "设置",
      title: "常规",
      description: "语言、地区、对话时间线、智能体团队，以及恢复默认设置。",
      iconName: "gear",
      order: 10,
      keywords: [
        "常规",
        "通用",
        "软件语言",
        "语言",
        "国家",
        "地区",
        "时间线",
        "发送时间",
        "自动恢复",
        "智能体团队",
        "恢复默认",
        "general",
        "language",
        "locale",
        "timeline",
        "team",
      ],
    },
    {
      id: "appearance",
      group: "设置",
      title: "外观",
      description: "用缩略图选择软件的浅色或深色外观，点击后会立即应用到整个 IDE。",
      iconName: "appearance",
      order: 11,
      keywords: [
        "外观",
        "浅色",
        "深色",
        "跟随系统",
        "界面模式",
        "布局",
        "IDE",
        "Agent",
        "界面缩放",
        "阅读",
        "正文阅读",
        "正文字体",
        "系统黑体",
        "宋体",
        "楷体",
        "正文字号",
        "版面宽度",
        "行距",
        "段距",
        "代码块主题",
        "配色",
        "松烟玫瑰",
        "千里青绿",
        "羊绒焦糖",
        "单色",
        "材质",
        "桌面伙伴",
        "应用图标",
        "软件皮肤",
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
      id: "editor",
      group: "设置",
      title: "编辑器",
      description: "代码编辑器的字体、显示和自动处理。",
      iconName: "code",
      order: 12,
      keywords: [
        "编辑器",
        "字体",
        "字号",
        "行高",
        "自动换行",
        "Tab 宽度",
        "空白字符",
        "光标动画",
        "代码缩略图",
        "粘性滚动",
        "括号配对着色",
        "自动保存",
        "终端",
        "回滚行数",
        "Monaco",
        "editor",
        "font",
        "wrap",
        "minimap",
      ],
    },
    {
      id: "shortcuts",
      group: "设置",
      title: "快捷键",
      description: "查看并自定义快捷键。点击「修改」后按下新的组合键（按 Esc 取消）。",
      iconName: "command",
      order: 13,
      keywords: [
        "快捷键",
        "键盘",
        "keymap",
        "Cmd",
        "Esc",
        "shortcut",
        "shortcuts",
        "修改快捷键",
      ],
    },
    {
      id: "agent",
      group: "AI",
      title: "智能体",
      description: "AI 怎么跟你说话、干活前问不问你、让不让你看着、一次派几个智能体。",
      iconName: "bot",
      order: 20,
      keywords: [
        "智能体",
        "AI",
        "说话风格",
        "改动前审批",
        "审批",
        "实时跟随",
        "主动性",
        "Git",
        "提交署名",
        "工作流",
        "ultracode",
        "提醒卡",
        "agent",
        "approval",
        "workflow",
      ],
    },
    {
      id: "security",
      group: "AI",
      title: "隐私与安全",
      description: "哪些内容能发给模型，AI 的命令能连到哪里。",
      iconName: "shield",
      order: 21,
      keywords: [
        "隐私",
        "安全",
        "隐私与安全",
        "安全与门禁",
        "门禁",
        "审批",
        "SSRF",
        "IPC",
        "沙箱",
        "权限",
        "密钥库",
        "敏感词",
        "锁定模式",
        "运行日志",
        "security",
        "privacy",
        "guard",
        "ssrf",
        "sandbox",
        "vault",
      ],
    },
    {
      id: "computer",
      group: "AI",
      title: "操作电脑",
      description: "AI 操作这台电脑时的边界：能在哪打字、按哪些键、截图里遮住什么。",
      iconName: "monitor",
      order: 22,
      keywords: [
        "操作电脑",
        "电脑",
        "自动化",
        "辅助功能",
        "屏幕录制",
        "Apple Events",
        "终端打字",
        "系统快捷键",
        "截图",
        "密码管理器",
        "隐私应用",
        "computer",
        "automation",
        "accessibility",
        "screen",
      ],
    },
    {
      id: "memory",
      group: "AI",
      title: "个性化",
      description: "这个项目记得的事、你的要求、回答方式都在这里，每一条记忆都能改、能删。",
      iconName: "personalize",
      order: 23,
      keywords: [
        "个性化",
        "记忆",
        "记忆与规则",
        "规则",
        "习惯",
        "自适应",
        "回答风格",
        "细节密度",
        "执行节奏",
        "意图识别",
        "AGENTS.md",
        "CLAUDE.md",
        "MEMORY.md",
        "personalization",
        "memory",
        "rules",
        "habits",
      ],
    },
    {
      id: "routing",
      group: "AI",
      title: "智能路由",
      description: "按任务或模式切换模型的路由策略。",
      iconName: "route",
      order: 24,
      keywords: [
        "智能路由",
        "路由",
        "策略",
        "主模型",
        "按难度",
        "故障切换",
        "备用模型",
        "子智能体",
        "routing",
        "route",
        "fallback",
      ],
    },
    {
      id: "models",
      group: "AI",
      title: "模型管理",
      description: "选哪些模型显示在模型菜单里，并添加和管理你自己的自定义模型。",
      iconName: "models",
      order: 25,
      keywords: [
        "模型管理",
        "模型",
        "模型与网关",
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
        "discovery",
      ],
    },
    {
      id: "extensions",
      group: "扩展",
      title: "插件",
      description: "管理你创建和安装的插件：工具、面板、定时任务、技能和命令。",
      iconName: "plugin",
      order: 50,
      keywords: [
        "插件",
        "扩展",
        "插件市场",
        "扩展插件",
        "安装插件",
        "plugins",
        "extensions",
        "marketplace",
      ],
    },
    {
      id: "mcp",
      group: "扩展",
      title: "MCP",
      description: "MCP 服务给智能体接上外部工具，比如查数据库、读 GitHub 仓库、开浏览器。",
      iconName: "mcp",
      order: 51,
      keywords: [
        "MCP",
        "Model Context Protocol",
        "服务",
        "工具",
        "stdio",
        "SSE",
        "HTTP",
        "mcp",
        "server",
      ],
    },
    {
      id: "skills",
      group: "扩展",
      title: "技能",
      description: "技能是写好的做事方法，模型碰到对得上的活会自己去读；设为常驻的每次对话都带着全文。",
      iconName: "skills",
      order: 52,
      keywords: [
        "技能",
        "Skills",
        "SKILL.md",
        "技能商店",
        "skill",
        "skills",
      ],
    },
    {
      id: "office",
      group: "扩展",
      title: "Office",
      description: "把 OpenLumind 装进这台电脑上的 Excel、Word、PowerPoint，在打开的文件旁边直接用。",
      iconName: "files",
      order: 53,
      keywords: [
        "Office",
        "Excel",
        "Word",
        "PowerPoint",
        "文档",
        "插件",
        "加载项",
        "office",
      ],
    },
    {
      id: "labs",
      group: "高级",
      title: "实验功能",
      description: "新加的几种做法，每一项都能单独关掉，关掉就回到原来的做法。",
      iconName: "beaker",
      order: 70,
      keywords: [
        "实验功能",
        "实验",
        "性能",
        "压缩",
        "省 CPU",
        "内存",
        "labs",
        "experiments",
        "experimental",
      ],
    },
    {
      id: "about",
      group: "高级",
      title: "关于",
      description: "版本、文档与运行信息。",
      iconName: "info",
      order: 71,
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
    {
      id: "ssh",
      group: "高级",
      title: "SSH 远程",
      description: "读取 ~/.ssh/config 主机、管理私钥与钥匙串凭据，探测并打开远程会话。",
      iconName: "remote",
      order: 76,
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
      description: "本地 HTTP/HTTPS 抓包代理、mitmproxy 环境探测、CA 证书与实时流量检查。",
      iconName: "route",
      order: 77,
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
      description: "macOS 系统权限（TCC）、本地加密钥匙健康、端口占用与日志尾诊断。",
      iconName: "beaker",
      order: 78,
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
  ]);

const EXTRA_VISUAL_SPECS: readonly SettingsTabVisualSpec[] = Object.freeze([
  {
    id: "rea-module",
    group: "扩展",
    title: "REA 逆向取证",
    description: "REA 逆向取证 MCP 模块与宿主机环境探测。",
    iconName: "shield",
    order: 60,
    keywords: ["REA", "逆向", "取证", "二进制", "Frida", "rea", "reverse", "forensics"],
  },
]);

const TAB_SPEC_BY_ID = new Map<string, SettingsTabVisualSpec>(
  [...DEFAULT_SETTINGS_TAB_SPECS, ...EXTRA_VISUAL_SPECS].map((spec) => [spec.id, spec]),
);

export function getSettingsTabVisualSpec(
  id: string,
): SettingsTabVisualSpec | undefined {
  const direct = TAB_SPEC_BY_ID.get(id);
  if (direct) {
    return direct;
  }
  return TAB_SPEC_BY_ID.get(resolveSettingsTabId(id));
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
    case "editor":
      return async () => {
        const mod = await import("./EditorTab");
        return { default: mod.EditorTab as ComponentType<unknown> };
      };
    case "agent":
      return async () => {
        const mod = await import("./AgentTab");
        return { default: mod.AgentTab as ComponentType<unknown> };
      };
    case "security":
      return async () => {
        const mod = await import("./SecurityTab");
        return { default: mod.SecurityTab as ComponentType<unknown> };
      };
    case "computer":
      return async () => {
        const mod = await import("./ComputerTab");
        return { default: mod.ComputerTab as ComponentType<unknown> };
      };
    case "routing":
      return async () => {
        const mod = await import("./RoutingTab");
        return { default: mod.RoutingTab as ComponentType<unknown> };
      };
    case "extensions":
    case "mcp":
    case "skills":
      return async () => {
        const mod = await import("./ExtensionsTab");
        return { default: mod.ExtensionsTab as ComponentType<unknown> };
      };
    case "office":
      return async () => {
        const mod = await import("./OfficeTab");
        return { default: mod.OfficeTab as ComponentType<unknown> };
      };
    case "labs":
      return async () => {
        const mod = await import("./LabsTab");
        return { default: mod.LabsTab as ComponentType<unknown> };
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
    case "memory":
    case "models":
    case "ssh":
    case "proxy":
    case "diagnostics":
    case "rea-module":
    case "rea":
      return async () => {
        const mod = await import("./InjectedSettingsTab");
        return { default: mod.InjectedSettingsTab as ComponentType<unknown> };
      };
    default:
      return async () => {
        const mod = await import("./InjectedSettingsTab");
        return { default: mod.InjectedSettingsTab as ComponentType<unknown> };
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
      loadComponent: createSettingsTabLoader(spec.id),
    });
    store.add(disposable);
  }
  return store;
}

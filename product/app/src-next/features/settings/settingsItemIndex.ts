/**
 * 宿主装配型设置页的按项搜索索引（shortcuts / memory / models / extensions / mcp / skills /
 * ssh / proxy / diagnostics / rea-module）。
 *
 * 与组件内 `data-ol-settings-anchor` 一一对应：
 * - 只收录「空数据也真实渲染」的固定控件/操作/分区，不收录任何动态列表项（记忆正文、主机名、
 *   抓包 URL、模型 ID、日志内容、扩展/技能/MCP 服务条目等），避免把用户隐私写进搜索语料；
 * - anchor 是稳定 ID，切中英文后定位不依赖显示文案；label 保持页面真实可见/无障碍文案
 *   （这些页目前没有英文正文翻译，不伪造英文标签）；hint 里带英文检索词便于英文界面定位；
 * - tab 表示命中后组件需要先切换的子页签/展开的面板，由 shared/settingsSearch 的 reveal hook 执行。
 */
import { SHORTCUT_DEFINITIONS } from "../../core/shortcuts/keybindings";
import type { MessageKey } from "../../shared/i18n";
import { shortcutActionLabelKey } from "./settingsLocale";

export interface SettingsItemSearchEntry {
  readonly anchor: string;
  readonly label: string;
  readonly section?: string;
  readonly hint: string;
  readonly tab?: string;
  readonly labelKey?: MessageKey;
  readonly hintKey?: MessageKey;
  readonly sectionKey?: MessageKey;
  readonly hintParams?: Readonly<Record<string, string | number>>;
}

const SHORTCUT_ENTRIES: readonly SettingsItemSearchEntry[] = Object.freeze([
  ...SHORTCUT_DEFINITIONS.filter((definition) => definition.actionId !== "view.explorer").map(
    (definition): SettingsItemSearchEntry => {
      const englishWords = definition.actionId
        .replace(/([a-z])([A-Z])/g, "$1 $2")
        .replace(/[._-]+/g, " ")
        .toLowerCase();
      const defaultText =
        definition.defaultCombos.length > 0
          ? `默认 ${definition.defaultCombos.join(" / ")}`
          : "当前无默认键位";
      const hasDefaults = definition.defaultCombos.length > 0;
      const hintKey: MessageKey = hasDefaults
        ? "shortcuts.search.actionWithDefaults"
        : "shortcuts.search.actionNoDefault";
      const hintParams: Readonly<Record<string, string | number>> = hasDefaults
        ? { combos: definition.defaultCombos.join(" / "), englishWords }
        : { englishWords };
      return {
        anchor: `shortcuts:action:${definition.actionId}`,
        label: definition.label,
        labelKey: shortcutActionLabelKey(definition.actionId),
        hintKey,
        hintParams,
        hint: `${definition.label}：键盘快捷键动作，${defaultText}；点击该行「修改」重新录制。shortcut keybinding ${englishWords}`,
      };
    },
  ),
  {
    anchor: "shortcuts:reset",
    label: "全部恢复默认",
    labelKey: "shortcuts.resetAll",
    hintKey: "shortcuts.search.reset",
    hint: "清空所有自定义改键并恢复默认快捷键绑定。shortcut reset restore defaults",
  },
]);

const MEMORY_ENTRIES: readonly SettingsItemSearchEntry[] = Object.freeze([
  {
    anchor: "memory:tab:memories",
    label: "记忆条目",
    hint: "记忆条目页签：查看与编辑长期记忆条目。memory entries",
    tab: "memories",
  },
  {
    anchor: "memory:tab:rules",
    label: "规则文件",
    hint: "规则文件页签：查看与编辑 AGENTS.md / CLAUDE.md 等项目约定文件。rules files",
    tab: "rules",
  },
  {
    anchor: "memory:scope:all",
    label: "全部",
    hint: "作用域筛选：显示全部作用域的记忆与规则。memory scope all filter",
  },
  {
    anchor: "memory:scope:global",
    label: "全局",
    hint: "作用域筛选：只看全局记忆与规则。memory scope global filter",
  },
  {
    anchor: "memory:scope:project",
    label: "项目",
    hint: "作用域筛选：只看当前项目记忆与规则。memory scope project filter",
  },
  {
    anchor: "memory:filter",
    label: "筛选记忆与规则",
    hint: "按文件名或内容筛选当前列表的搜索框。filter search memory rules",
  },
  {
    anchor: "memory:refresh",
    label: "刷新",
    hint: "重新读取本机记忆与规则文件。memory refresh reload",
  },
  {
    anchor: "memory:new",
    label: "新建记忆",
    hint: "展开新建记忆表单，创建记忆条目。new memory create",
    tab: "create",
  },
  {
    anchor: "memory:create:scope",
    label: "作用域",
    section: "新建记忆条目",
    hint: "新建记忆的作用域选择：全局记忆或项目记忆。scope global project",
    tab: "create",
  },
  {
    anchor: "memory:create:filename",
    label: "文件名",
    section: "新建记忆条目",
    hint: "新建记忆的文件名（自动补全 .md）。filename markdown",
    tab: "create",
  },
  {
    anchor: "memory:create:content",
    label: "内容",
    section: "新建记忆条目",
    hint: "新建记忆的 Markdown 内容，保存前自动扫描明文密钥并拦截。content credential scan",
    tab: "create",
  },
  {
    anchor: "memory:create:submit",
    label: "创建并保存",
    section: "新建记忆条目",
    hint: "提交并保存新建的记忆条目。create save memory",
    tab: "create",
  },
  {
    anchor: "memory:create:cancel",
    label: "取消",
    section: "新建记忆条目",
    hint: "关闭新建记忆表单。cancel close",
    tab: "create",
  },
]);

const MODELS_ENTRIES: readonly SettingsItemSearchEntry[] = Object.freeze([
  {
    anchor: "models:tab:registry",
    label: "模型注册表",
    hint: "模型注册表页签：查看已注册的托管与自定义模型。model registry",
    tab: "registry",
  },
  {
    anchor: "models:tab:editor",
    label: "新增自定义模型",
    hint: "新增或编辑自定义模型的页签：填写显示名称、分组、上游模型、协议、上下文窗口、服务基址、代理与密钥。custom model editor",
    tab: "editor",
  },
  {
    anchor: "models:tab:discover",
    label: "一键发现",
    hint: "一键发现页签：扫描本机 Ollama / LM Studio 或拉取远端模型列表。discover models",
    tab: "discover",
  },
  {
    anchor: "models:refresh",
    label: "刷新列表",
    section: "模型注册表",
    hint: "从本地网关同步并刷新已注册模型列表。refresh sync models",
  },
  {
    anchor: "models:new",
    label: "新增模型",
    section: "模型注册表",
    hint: "打开新增自定义模型表单。new add custom model",
  },
  {
    anchor: "models:field:displayName",
    label: "显示名称",
    section: "新增自定义模型",
    hint: "自定义模型在模型列表和选择器里显示的名称。display name",
    tab: "editor",
  },
  {
    anchor: "models:field:id",
    label: "模型 ID",
    section: "新增自定义模型",
    hint: "模型标识 ID；创建时留空会按显示名称生成。model id",
    tab: "editor",
  },
  {
    anchor: "models:field:group",
    label: "模型分组",
    section: "新增自定义模型",
    hint: "自定义模型在模型列表里的分组名称；留空使用默认分组。model group",
    tab: "editor",
  },
  {
    anchor: "models:field:upstreamModel",
    label: "上游模型 ID",
    section: "新增自定义模型",
    hint: "真正发往上游接口的模型名；留空时回退为显示名称。upstream model id",
    tab: "editor",
  },
  {
    anchor: "models:field:protocol",
    label: "协议类型",
    section: "新增自定义模型",
    hint: "模型接口协议：OpenAI 兼容、Anthropic Messages、xAI Chat 或 Responses API。protocol openai anthropic xai",
    tab: "editor",
  },
  {
    anchor: "models:field:context",
    label: "上下文窗口",
    section: "新增自定义模型",
    hint: "reportedContext 上下文窗口大小（1024–20000000 tokens）。context window",
    tab: "editor",
  },
  {
    anchor: "models:field:baseUrl",
    label: "服务基址",
    section: "新增自定义模型",
    hint: "上游服务 Base URL，例如 https://api.example.com/v1。base url endpoint",
    tab: "editor",
  },
  {
    anchor: "models:field:proxy",
    label: "网络代理",
    section: "新增自定义模型",
    hint: "访问上游模型服务时使用的 HTTP 代理地址；留空表示不使用代理。network proxy",
    tab: "editor",
  },
  {
    anchor: "models:field:apiKey",
    label: "API 密钥",
    section: "新增自定义模型",
    hint: "模型上游 API 密钥，仅存入本机 0600 凭据库，不落盘明文。api key secret vault",
    tab: "editor",
  },
  {
    anchor: "models:field:apiKeyReveal",
    label: "显示 API 密钥",
    section: "新增自定义模型",
    hint: "切换 API 密钥输入框的明文与掩码显示；不会回显已存密钥。reveal hide api key",
    tab: "editor",
  },
  {
    anchor: "models:test",
    label: "测试连通性",
    section: "新增自定义模型",
    hint: "用当前表单配置测试模型接口连通性。test connection",
    tab: "editor",
  },
  {
    anchor: "models:fetchRemote",
    label: "拉取远端模型",
    section: "新增自定义模型",
    hint: "从当前表单的 Base URL 拉取远端模型列表。fetch remote models",
    tab: "editor",
  },
  {
    anchor: "models:save",
    label: "保存配置",
    section: "新增自定义模型",
    hint: "保存自定义模型配置到模型注册表与 0600 凭据库。save model config",
    tab: "editor",
  },
  {
    anchor: "models:discover:local",
    label: "扫描本机模型 (Ollama / LM Studio)",
    section: "一键发现",
    hint: "扫描本机 Ollama / LM Studio 服务并列出可导入模型。scan local ollama lm studio",
    tab: "discover",
  },
  {
    anchor: "models:discover:remote",
    label: "拉取当前表单远端模型",
    section: "一键发现",
    hint: "按当前表单里的服务基址与密钥拉取远端模型。fetch remote form",
    tab: "discover",
  },
]);

const EXTENSIONS_ENTRIES: readonly SettingsItemSearchEntry[] = Object.freeze([
  {
    anchor: "extensions:tab:installed",
    label: "已安装",
    hint: "已安装插件页签：查看、启停和卸载本地已安装扩展。installed plugins",
    tab: "installed",
  },
  {
    anchor: "extensions:tab:builtin",
    label: "内置扩展",
    hint: "内置扩展页签：查看可安装的内置扩展清单。builtin extensions",
    tab: "builtin",
  },
  {
    anchor: "extensions:tab:marketplace",
    label: "在线市场",
    hint: "在线市场页签：搜索并安装在线扩展。marketplace online",
    tab: "marketplace",
  },
  {
    anchor: "extensions:refresh",
    label: "刷新",
    hint: "重新读取已安装扩展与内置扩展清单。extensions refresh reload",
  },
  {
    anchor: "extensions:installZip",
    label: "从本地 .zip 安装",
    hint: "从本地包含 extension.json 的 .zip 归档安装扩展插件。install local zip extension",
  },
  {
    anchor: "extensions:market:refresh",
    label: "刷新市场",
    section: "在线市场",
    hint: "重新拉取在线扩展市场目录。marketplace refresh catalog",
    tab: "marketplace",
  },
  {
    anchor: "extensions:market:search",
    label: "搜索在线扩展市场",
    section: "在线市场",
    hint: "按名称、ID、作者或标签搜索在线扩展的输入框。search marketplace query",
    tab: "marketplace",
  },
  {
    anchor: "extensions:market:submit",
    label: "搜索",
    section: "在线市场",
    hint: "提交在线市场搜索。marketplace search submit",
    tab: "marketplace",
  },
]);

const MCP_ENTRIES: readonly SettingsItemSearchEntry[] = Object.freeze([
  {
    anchor: "mcp:checkPending",
    label: "检查待办",
    hint: "重新检查 MCP 待授权 OAuth 服务与待处理事项。check pending auth",
  },
  {
    anchor: "mcp:refresh",
    label: "刷新",
    hint: "重新读取 ~/.openlumind/mcp.json 中的 MCP 服务配置。mcp refresh reload",
  },
  {
    anchor: "mcp:add",
    label: "新增服务",
    hint: "打开新增 MCP 服务表单。add new mcp server",
  },
  {
    anchor: "mcp:form:name",
    label: "服务名称",
    section: "新增 MCP 服务",
    hint: "MCP 服务唯一名称，例如 filesystem。server name",
    tab: "form",
  },
  {
    anchor: "mcp:form:transport",
    label: "传输协议",
    section: "新增 MCP 服务",
    hint: "MCP 传输协议：stdio、SSE 或 HTTP。transport stdio sse http",
    tab: "form",
  },
  {
    anchor: "mcp:form:command",
    label: "启动命令",
    section: "新增 MCP 服务",
    hint: "stdio 服务的启动命令 command，例如 npx。stdio command",
    tab: "form",
  },
  {
    anchor: "mcp:form:args",
    label: "参数",
    section: "新增 MCP 服务",
    hint: "stdio 服务启动参数，每行一个。arguments args",
    tab: "form",
  },
  {
    anchor: "mcp:form:env",
    label: "环境变量",
    section: "新增 MCP 服务",
    hint: "stdio 服务环境变量，KEY=VALUE 每行一项。env environment",
    tab: "form",
  },
  {
    anchor: "mcp:form:cwd",
    label: "工作目录",
    section: "新增 MCP 服务",
    hint: "stdio 服务工作目录 cwd，可选。workdir cwd",
    tab: "form",
  },
  {
    anchor: "mcp:form:url",
    label: "远程 URL",
    section: "新增 MCP 服务",
    hint: "SSE 或 HTTP 服务的远程 URL（http:// 或 https://）。remote url",
    tab: "form-remote",
  },
  {
    anchor: "mcp:form:headers",
    label: "请求头",
    section: "新增 MCP 服务",
    hint: "远程 MCP 请求头，HeaderName: Value 每行一项。headers authorization",
    tab: "form-remote",
  },
  {
    anchor: "mcp:form:cancel",
    label: "取消",
    section: "新增 MCP 服务",
    hint: "关闭新增或编辑 MCP 服务表单。cancel",
    tab: "form",
  },
  {
    anchor: "mcp:form:save",
    label: "保存配置",
    section: "新增 MCP 服务",
    hint: "保存 MCP 服务配置到 ~/.openlumind/mcp.json。save config",
    tab: "form",
  },
]);

const SKILLS_ENTRIES: readonly SettingsItemSearchEntry[] = Object.freeze([
  {
    anchor: "skills:rescan",
    label: "重新扫描",
    hint: "重新扫描用户 ~/.openlumind/skills 与当前项目的技能目录。skills rescan refresh",
  },
  {
    anchor: "skills:new",
    label: "新建 Skill",
    hint: "打开新建 Skill 表单。new create skill",
    tab: "form",
  },
  {
    anchor: "skills:form:name",
    label: "目录名",
    section: "新建 Skill",
    hint: "Skill 唯一目录名/标识，例如 code-review。directory name id",
    tab: "form",
  },
  {
    anchor: "skills:form:description",
    label: "简短描述",
    section: "新建 Skill",
    hint: "Skill 何时启用的简短描述。description",
    tab: "form",
  },
  {
    anchor: "skills:form:content",
    label: "初始 SKILL.md 内容",
    section: "新建 Skill",
    hint: "初始 SKILL.md 内容，留空会自动生成模板。skill.md template content",
    tab: "form",
  },
  {
    anchor: "skills:form:cancel",
    label: "取消",
    section: "新建 Skill",
    hint: "关闭新建 Skill 表单。cancel",
    tab: "form",
  },
  {
    anchor: "skills:form:create",
    label: "创建并保存",
    section: "新建 Skill",
    hint: "创建 Skill 并写入 SKILL.md。create save skill",
    tab: "form",
  },
]);

const SSH_ENTRIES: readonly SettingsItemSearchEntry[] = Object.freeze([
  {
    anchor: "ssh:refresh",
    label: "刷新配置",
    hint: "重新读取 ~/.ssh/config 主机与本机私钥文件路径。ssh refresh config",
  },
  {
    anchor: "ssh:section:hosts",
    label: "SSH 配置主机",
    section: "SSH 配置主机",
    hint: "从 ~/.ssh/config 读取的可直连主机列表区域。ssh hosts config",
  },
  {
    anchor: "ssh:section:keys",
    label: "本机密钥文件（只读路径）",
    section: "本机密钥文件（只读路径）",
    hint: "仅枚举 ~/.ssh 下含私钥头的文件路径，绝不读取或展示私钥正文。key files read only",
  },
  {
    anchor: "ssh:section:credentials",
    label: "连接与凭据管理",
    section: "连接与凭据管理",
    hint: "手动快速连接与凭据管理区域。connection credentials",
  },
  {
    anchor: "ssh:section:keychain",
    label: "系统钥匙串凭据托管",
    section: "系统钥匙串凭据托管",
    hint: "将 SSH 密码或私钥口令托管到系统钥匙串，明文不回显。keychain secrets",
  },
  {
    anchor: "ssh:connect:host",
    label: "主机名或 IP",
    section: "连接与凭据管理",
    hint: "快速连接的主机名或 IP 地址。host ip",
  },
  {
    anchor: "ssh:connect:user",
    label: "用户名",
    section: "连接与凭据管理",
    hint: "SSH 登录用户名，可选。user username",
  },
  {
    anchor: "ssh:connect:port",
    label: "端口",
    section: "连接与凭据管理",
    hint: "SSH 端口，默认 22。port",
  },
  {
    anchor: "ssh:connect:identity",
    label: "私钥路径",
    section: "连接与凭据管理",
    hint: "可选的私钥文件路径，可从上方本机密钥一键填入。identity file key path",
  },
  {
    anchor: "ssh:connect:probe",
    label: "探测连通性",
    section: "连接与凭据管理",
    hint: "探测自定义主机端口是否可达。probe connectivity test",
  },
  {
    anchor: "ssh:connect:open",
    label: "打开 SSH 会话",
    section: "连接与凭据管理",
    hint: "用自定义主机参数打开新的 SSH 会话。open session",
  },
  {
    anchor: "ssh:secret:alias",
    label: "凭据别名",
    section: "系统钥匙串凭据托管",
    hint: "钥匙串凭据别名，例如 prod-bastion。secret alias key",
  },
  {
    anchor: "ssh:secret:value",
    label: "密码或私钥口令",
    section: "系统钥匙串凭据托管",
    hint: "密码或私钥口令输入框，提交后立即清空且不回显。password passphrase",
  },
  {
    anchor: "ssh:secret:save",
    label: "保存至钥匙串",
    section: "系统钥匙串凭据托管",
    hint: "将凭据保存到系统钥匙串。save keychain",
  },
  {
    anchor: "ssh:secret:delete",
    label: "删除凭据",
    section: "系统钥匙串凭据托管",
    hint: "从系统钥匙串删除指定别名的凭据。delete remove secret",
  },
]);

const PROXY_ENTRIES: readonly SettingsItemSearchEntry[] = Object.freeze([
  {
    anchor: "proxy:check",
    label: "检测环境",
    hint: "检测 mitmdump 是否可用并读取 CA 证书路径。check environment mitmproxy",
  },
  {
    anchor: "proxy:listenHost",
    label: "监听地址",
    section: "代理监听与控制",
    hint: "本地抓包代理监听地址，默认 127.0.0.1，只读。listen host",
  },
  {
    anchor: "proxy:listenPort",
    label: "监听端口",
    section: "代理监听与控制",
    hint: "本地抓包代理监听端口（1–65535）。listen port",
  },
  {
    anchor: "proxy:toggle",
    label: "启动代理",
    section: "代理监听与控制",
    hint: "启动或停止本地 mitmdump 抓包代理，运行中按钮显示为停止代理。start stop proxy",
  },
  {
    anchor: "proxy:systemProxy",
    label: "系统代理联动（macOS）",
    section: "代理监听与控制",
    hint: "将 macOS 当前网络服务的 HTTP/HTTPS 代理指向本机抓包端口，退出时自动还原。system proxy macos",
  },
  {
    anchor: "proxy:section:ca",
    label: "CA 证书路径",
    section: "CA 证书路径",
    hint: "mitmproxy CA 证书路径与复制入口，未启动时显示生成说明。ca certificate path",
  },
  {
    anchor: "proxy:section:flows",
    label: "实时抓包流",
    section: "实时抓包流",
    hint: "实时 HTTP/HTTPS 抓包记录列表与详情区域。flows capture stream",
  },
  {
    anchor: "proxy:clear",
    label: "清空",
    section: "实时抓包流",
    hint: "清空当前实时抓包记录。clear flows",
  },
]);

const DIAGNOSTICS_ENTRIES: readonly SettingsItemSearchEntry[] = Object.freeze([
  {
    anchor: "diagnostics:portsInput",
    label: "探测端口列表",
    hint: "综合体检要探测占用的端口，逗号分隔，例如 1420, 8765。ports list probe",
  },
  {
    anchor: "diagnostics:runAll",
    label: "一键运行综合体检",
    hint: "运行权限、加密钥匙、端口占用、项目错误与日志等综合体检。run all diagnostics",
  },
  {
    anchor: "diagnostics:section:health",
    label: "运行健康与加密钥匙",
    section: "运行健康与加密钥匙",
    hint: "运行健康、本地加密钥匙、端口占用、项目错误与命令状态检查区域。health crypto",
  },
  {
    anchor: "diagnostics:card:crypto",
    label: "本地加密钥匙状态",
    section: "运行健康与加密钥匙",
    hint: "检查 lck.bin 本地加密钥匙是否丢失（local_crypto_key_lost）。crypto key lost",
  },
  {
    anchor: "diagnostics:card:ports",
    label: "本地端口占用探测",
    section: "运行健康与加密钥匙",
    hint: "查看 local_port_in_use 的端口占用探测结果。port in use",
  },
  {
    anchor: "diagnostics:card:errors",
    label: "项目错误检查",
    section: "运行健康与加密钥匙",
    hint: "检查项目错误列表；本地占位实现会显式提示。errors check",
  },
  {
    anchor: "diagnostics:card:command",
    label: "命令状态查询",
    section: "运行健康与加密钥匙",
    hint: "按命令 ID 查询后台命令状态。command status",
  },
  {
    anchor: "diagnostics:commandInput",
    label: "查询命令 ID",
    section: "运行健康与加密钥匙",
    hint: "输入要查询的命令 ID。command id input",
  },
  {
    anchor: "diagnostics:commandQuery",
    label: "查询",
    section: "运行健康与加密钥匙",
    hint: "调用 check_command_status 查询命令状态。query submit",
  },
  {
    anchor: "diagnostics:section:permissions",
    label: "系统权限体检",
    section: "系统权限体检",
    hint: "检查 macOS 辅助功能、屏幕录制与自动化（Apple Events）授权状态。permissions tcc accessibility",
  },
  {
    anchor: "diagnostics:section:logs",
    label: "日志尾查看器",
    section: "日志尾查看器",
    hint: "读取并查看工作区内日志文件的最后若干行。log tail viewer",
  },
  {
    anchor: "diagnostics:logPath",
    label: "日志文件路径",
    section: "日志尾查看器",
    hint: "要查看的日志文件路径，相对工作区，如 logs/app.log。log file path",
  },
  {
    anchor: "diagnostics:logLines",
    label: "日志行数",
    section: "日志尾查看器",
    hint: "日志尾读取行数：50 / 200 / 500 / 1000 / 2000。log lines count",
  },
  {
    anchor: "diagnostics:logRefresh",
    label: "刷新日志",
    section: "日志尾查看器",
    hint: "按当前日志路径与行数重新读取日志尾部。refresh log tail",
  },
]);

const REA_ENTRIES: readonly SettingsItemSearchEntry[] = Object.freeze([
  {
    anchor: "rea-module:toggle",
    label: "启用 REA 逆向取证模块",
    hint: "REA 逆向取证模块总开关，默认关闭（ADR-006）。enable rea switch",
  },
  {
    anchor: "rea-module:section:overview",
    label: "REA 逆向取证模块",
    hint: "REA 模块状态、分级审批模式与默认关闭说明。rea overview status",
  },
  {
    anchor: "rea-module:source:managed",
    label: "本地托管版",
    hint: "使用托管的 REA MCP 模块固定版本。managed version",
  },
  {
    anchor: "rea-module:source:custom",
    label: "自定义本地路径",
    hint: "使用自定义本地 REA 仓库路径或 scripts/rea.mjs。custom local path",
  },
  {
    anchor: "rea-module:confirmPolicy",
    label: "高危确认",
    hint: "切换高危动态插桩与修补动作的强制审批确认。confirm policy approval",
  },
  {
    anchor: "rea-module:autoDisable",
    label: "退出自动关闭",
    hint: "切换退出应用时是否自动关闭 REA 模块。auto disable exit",
  },
  {
    anchor: "rea-module:probe",
    label: "环境探测",
    hint: "探测宿主机 Node.js 与本机 REA 托管包环境。probe environment",
  },
  {
    anchor: "rea-module:install",
    label: "托管安装",
    hint: "安装或更新托管版 REA 模块。install managed",
  },
  {
    anchor: "rea-module:doctor",
    label: "一键体检",
    hint: "运行 REA 引擎体检，查看反编译与抓包引擎可用性。doctor check engines",
  },
  {
    anchor: "rea-module:card:probe",
    label: "宿主机环境探测",
    section: "宿主机环境探测",
    hint: "显示 Node.js 版本要求、托管包与自定义路径探测结果。host env probe",
  },
  {
    anchor: "rea-module:card:doctor",
    label: "MCP 分级审批门控与引擎体检",
    section: "MCP 分级审批门控与引擎体检",
    hint: "显示 MCP 分级审批门控与反编译、抓包引擎体检结果。doctor engines mcp approval",
  },
]);

export const SETTINGS_ITEM_INDEX: Readonly<
  Record<string, readonly SettingsItemSearchEntry[]>
> = Object.freeze({
  shortcuts: SHORTCUT_ENTRIES,
  memory: MEMORY_ENTRIES,
  models: MODELS_ENTRIES,
  extensions: EXTENSIONS_ENTRIES,
  mcp: MCP_ENTRIES,
  skills: SKILLS_ENTRIES,
  ssh: SSH_ENTRIES,
  proxy: PROXY_ENTRIES,
  diagnostics: DIAGNOSTICS_ENTRIES,
  "rea-module": REA_ENTRIES,
});

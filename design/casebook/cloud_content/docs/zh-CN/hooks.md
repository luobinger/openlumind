# 钩子与自己的配置
让 AI 在固定的时刻自动做事（改完就格式化、收尾前跑测试、拦下危险命令）；settings.json 里还能加什么（接口工具、本地资料库、关掉内置工具）；在 设置 › 插件 里看和开关；也可以直接让 AI 帮你加。

本页内容 - 三种加法
- 钩子
- 写在哪
- 写法
- settings.json 里还能写什么
- 员工
- 在 设置 › 插件 里看和开关
- 让 AI 帮你加
钩子是在固定时刻自动跑的一段命令或一次检查：AI 每改完一个文件就格式化一遍、它说做完了之前先跑一遍测试、碰到 `rm -rf` 这类命令先拦下来。读完这篇，你会写钩子，知道 `~/.mrdayone/settings.json` 里还能声明哪些东西，会在 设置 › 插件 里看和开关它们，也会直接让 AI 替你加。

## #三种加法

- 跟 AI 说一句：「以后每次改完文件都跑一下 prettier」「加一个专门审接口的员工」。它会在对话里摆一张卡，逐条列出要加的东西——钩子要跑的命令原样写在上面——你点「同意」才加。加进来的东西装成一个插件，出现在 设置 › 插件 的列表里，来源写着「本机 · 对话中创建」。

- 自己写进 ~/.mrdayone/settings.json：在编辑器里打开它，改完保存就行（不是合法的 JSON 不会保存，编辑器会告诉你哪里写错了）。每一轮开头重新读，不用重启。

- 在 设置 › 插件 › 自定义配置 里开关：已经有的钩子、员工、命令、声明的工具，一项一个开关。

## #钩子

### #写在哪

- ~/.mrdayone/settings.json：你自己的，所有项目都生效。

- 项目里的 .mrdayone/settings.json：跟着仓库走。第一次运行前会弹框把要跑的命令逐条列出来问你（见改动前审批）。

- 插件带的：从技能商店或 设置 › 插件 › 安装插件… › 从 GitHub 安装… 装的 Claude Code 插件、在对话里让 AI 加的插件。

Mr. Day One 不读 `~/.claude/settings.json`。在 Claude Code 里配好的钩子，把 `hooks` 那一段抄进 `~/.mrdayone/settings.json` 就能用。

### #写法
JSON 复制
```
{
  "hooks": {
    "PostToolUse": [
      { "matcher": "write_file|edit_file|multi_edit", "hooks": [{ "type": "command", "command": "npx prettier --write ." }] }
    ],
    "Stop": [
      { "hooks": [{ "type": "command", "command": "npm test", "timeout": 300 }] }
    ],
    "PreToolUse": [
      { "matcher": "Bash", "hooks": [{ "type": "command", "command": "./scripts/check-command.sh" }] }
    ]
  }
}
```
事件一共 33 种，最常用的几个：

事件什么时候能做什么`PreToolUse`AI 调一个工具之前退出码 2 拦下这次调用，stderr 交给 AI`PostToolUse`工具成功之后格式化、检查；输出能补给 AI`UserPromptSubmit`你发出一句话时补上下文，或拦下这句`Stop`AI 打算收尾时，包括它以一句提问结束这一轮的时候退出码 2 让它接着干（比如测试没过）`SessionStart`一个对话开始时补上下文`SubagentStop`一个员工交差时检查它交上来的东西
33 种里有 18 种能拦下（退出码 2，或者标准输出的 JSON 里写 `"decision": "block"`）：`PreToolUse`、`PostToolUse`、`PostToolUseFailure`、`PostToolBatch`、`UserPromptSubmit`、`UserPromptExpansion`、`PreModelSwitch`、`PermissionDenied`、`Stop`、`SubagentStop`、`TaskCreated`、`TaskCompleted`、`ConfigChange`、`Elicitation`、`ElicitationResult`、`WorktreeCreate`、`WorktreeRemove`、`TeammateIdle`。其余的事件退出码 2 只把 stderr 弹出来给你看，事情照做。

`Stop` 钩子和 `/goal` 设的完成条件，在它以一句提问结束这一轮时照样会跑、会判（0.14.28 之前这种时候会跳过）。按停会连收尾时还在跑的检查一起取消。

- matcher：工具类事件按工具名匹配，写正则、整名匹配。我们自己的名字（edit_file、bash）和 Claude Code 的名字（Edit、Write、Bash）都认；不写或写 * 就是全部。

- type：command 跑一段命令；prompt 让模型判断一个条件（写 prompt 字段）；agent 派一个只读的核对智能体去看。

- 命令拿到什么：这次事件的 JSON 从标准输入进来（tool_name、tool_input、cwd 等）。

- 命令怎么回话：退出码 0 放行；2 拦下，stderr 交给 AI；标准输出是 JSON 时读其中的 decision、additionalContext 等字段。别的退出码算钩子自己出错，弹一句「钩子（事件名）出错，没拦：命令 → 原因」，不挡事。

## #settings.json 里还能写什么

除了 `hooks`，下面这些写在 `capabilities` 里（也可以直接写在最外层）：

JSON 复制
```
{
  "capabilities": {
    "tools": [
      {
        "name": "ticket",
        "description": "查我们工单系统里的一张单，给单号",
        "http": { "method": "GET", "url": "https://tickets.example.com/api/{id}", "headers": { "Authorization": "Bearer ${TICKET_TOKEN}" } },
        "parameters": { "id": { "type": "string", "description": "单号", "required": true } }
      }
    ],
    "knowledge": [
      { "name": "team-docs", "description": "我们团队的接口文档和规范", "path": "~/Documents/team-docs" }
    ],
    "disabled": ["web_search"],
    "officialDocsHosts": ["docs.example.com"]
  }
}
```

- tools：把一个 HTTP 接口变成 AI 能用的工具。{id} 是 AI 填的参数（自动做 URL 编码），${TICKET_TOKEN} 从你的环境变量里取——密钥不用写进文件。GET / HEAD 默认算只读，Plan 和 Ask 里也能用。

- knowledge：一个本机文件夹，变成 AI 能检索的资料库。

- commands：你自己的斜杠命令，见技能与斜杠命令。

- disabled：关掉内置工具，写工具名。

- officialDocsHosts：哪些域名算官方文档（公司内网的文档站、小众框架的新域名）。

- stack：告诉 AI 这个项目怎么检查、测试、构建（checkCmd、testCmd、buildCmd、lintCmd、formatCmd、devCmd 等）。

- advisor：写 "advisor": "claude-opus-5-5"（或 { "model": "…" }），就多一个「请教顾问」：它在节骨眼上（动手之前、觉得做完了、卡住了）把整段对话交给你指定的这个模型，拿回建议再接着做。顾问只看对话、不碰你的文件，Plan 里也能问；每问一次按这个模型计费。删掉这一行就没了。

最外层还认 `"reuseCheck": false`：关掉 Agent 模式写完代码之后那次后台复用检查（见[工具一览](/zh-CN/docs/tools)）。

项目里的 `.mrdayone/settings.json` 只认 `disabled`（关能力）。加能力的那几样写在项目里不会生效，面板上会提示你抄进自己的 `~/.mrdayone/settings.json`：跟着 git clone 下来的文件不能给自己加能力。

## #员工

在 `~/.mrdayone/agents/` 里放一个 `.md` 文件就多一个能派的员工，写法见[智能体团队](/zh-CN/docs/team-view)。这个文件夹里的文件在编辑器里打开就能改、能保存。

## #在 设置 › 插件 里看和开关

- 自定义配置：插件列表的最后一行。点进去，~/.mrdayone/settings.json 和 ~/.mrdayone/agents/ 里的钩子、员工、命令、声明的工具按类列出，一项一个开关，钩子把要跑的命令原样写着。关掉只是先不用，文件一个字不改，再打开就回来；「打开文件」直接在编辑器里改。

- 在对话里让 AI 加的、从 GitHub 装的 Claude Code 插件：和别的插件排在一张表里，一个插件一行，开关管整个插件。点进去能看到它装了哪些技能、命令、智能体、钩子（要跑的命令原样写着）和 MCP 服务，页头 ⋯ 里能卸载。关掉的插件带的 MCP 服务一起停。

## #让 AI 帮你加

直接说你要什么，比如：

- 「以后每次改完 TypeScript 文件都跑一下 eslint --fix」

- 「收尾之前先跑一遍 npm test，没过就接着修」

- 「加一个员工，专门在改了接口之后检查兼容性」

- 「加一个 /review 命令，把这一轮的改动按我们的规矩审一遍」

它会先在对话里摆出一张卡，列出要装成插件的每一样东西；钩子要跑的命令一字不改地写在卡上。你点「同意」才装，点「不要」什么都不动。定时任务那种没人在场的对话里，它不会加。

[技能与斜杠命令 自己的 /命令、技能怎么写](/zh-CN/docs/skills)[智能体团队 员工文件怎么写、怎么派](/zh-CN/docs/team-view)[改动前审批 仓库自带的钩子第一次运行前怎么问你](/zh-CN/docs/approvals)

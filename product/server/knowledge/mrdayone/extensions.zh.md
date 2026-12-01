# 扩展
用 VS Code 扩展的写法给编辑器加命令、快捷键、右键菜单、补全、悬停、诊断和自己的面板；怎么新建、调试、安装 .vsix，能用哪些 API，和 VS Code 有哪些不一样。

本页内容 - 新建一个
- 安装和卸载
- package.json
- 权限
- 能用的 API
- 和 VS Code 不一样的地方
- 看输出、查问题
- 老写法
扩展给编辑器加功能：一条命令、一个快捷键、右键菜单里的一项、打字时的补全、鼠标停上去的说明、标在代码上的问题、一个自己画的面板。写法和 VS Code 扩展一样——`package.json` 里声明它带来什么，`extension.js` 的 `activate` 里注册它们——照 VS Code 文档写的扩展，大多数不用改就能装上。读完这篇，你会新建一个扩展、边改边看效果、把别人打包好的 `.vsix` 装进来，也知道哪些 API 这边没有。

装着的扩展和插件列在同一页：设置 › 插件，来源写着「扩展」（正在开发的写「开发中」）。

## #新建一个

- 先打开一个项目文件夹，然后 设置 › 插件 › 右上角 安装插件… › 新建扩展，填一个名字（英文小写和连字符，比如 todo-marker）。

- 项目里多出一个同名文件夹，里面是 package.json、extension.js 和 README.md；它当场作为开发中的扩展加载，extension.js 在编辑器里打开。

- 在命令面板（⌘Ctrl⇧ShiftP）里运行「Hello World」，或者按模板里写的 ⌘Ctrl⌥Alt⇧ShiftH。

- 改 extension.js 或 package.json，存盘后一秒多它就自己重新加载，不用重启。

已经有一个写好的扩展文件夹：设置 › 插件 › **安装插件…** › **加载开发中的扩展…**，选那个文件夹（里面有 `package.json` 或 `extension.json`）。开发中的扩展从原地加载，不拷走；在它的详情 ⋯ 里「移出开发列表」就不再加载，文件不动。

## #安装和卸载

- 从文件安装：设置 › 插件 › 安装插件… › 从文件安装…，选一个 .vsix 或 .zip。VS Code 打包出来的 .vsix 直接认。同一个扩展再装一次就是升级，正在跑的旧版先停掉再起新的。

- 列表上每一行的开关管它启用 / 停用；点进去 ⋯ 里有重新加载和卸载。卸载删掉它的文件，它存的设置和状态留着，重装后还在。

- 原来自带的十几个扩展（括号着色、TODO 高亮、字数统计……）已经去掉，升级后下次启动时清掉；要类似的功能，装一个或者自己写一个。

## #package.json
JSON 复制
```
{
  "name": "todo-marker",
  "publisher": "me",
  "displayName": "TODO Marker",
  "version": "0.1.0",
  "engines": { "vscode": "^1.90.0" },
  "browser": "./extension.js",
  "activationEvents": ["onLanguage:javascript"],
  "permissions": ["editor", "diagnostics"],
  "contributes": {
    "commands": [{ "command": "todo.scan", "title": "Scan TODOs", "category": "TODO" }],
    "keybindings": [{ "command": "todo.scan", "key": "ctrl+alt+t", "mac": "cmd+alt+t" }],
    "menus": { "editor/context": [{ "command": "todo.scan", "when": "editorLangId == javascript" }] },
    "configuration": { "title": "TODO", "properties": { "todo.tags": { "type": "array", "default": ["TODO", "FIXME"] } } }
  }
}
```

- 标识是 publisher.name（转成小写），上面这个就是 me.todo-marker。

- 入口先看 browser，没有再看 main。扩展跑在一个单独的沙箱里，没有 Node.js：fs、child_process、require 别的包都用不了。用了第三方包的，用 esbuild 或 webpack 打成一个文件，只把 vscode 留在外面。写法用 CommonJS（module.exports）或 ES 模块（export function activate）都行。

- 什么时候启动（activationEvents）认这几种：* 和 onStartupFinished（打开 Mr. Day One 就起）、onCommand:<命令>（contributes.commands 里的命令自动带上，不用自己写）、onLanguage:<语言>（打开这种文件时）、workspaceContains:<匹配>（项目里有对得上的文件时）。

- 贡献点认 commands、keybindings、menus（editor/context 编辑器右键、explorer/context 文件树右键、commandPalette 命令面板）、configuration、snippets。别的写了不报错，在扩展详情里列为「暂不支持的贡献点」。

- 快捷键用 key，mac、win、linux 分开写也认；两段式的（ctrl+k ctrl+s）不支持。

- when 条件认 !、==、!=、=~ /正则/、&&、|| 和括号，能用的键有 editorLangId、editorHasSelection、editorTextFocus、resourceExtname、resourceFilename、resourcePath、explorerResourceIsFolder、isMac、isWindows、isLinux。认不出的条件当作成立。

### #权限

`permissions` 是 Mr. Day One 多出来的一项：扩展要碰你的代码、文件、网络，得先在这里写明，没写的调用会直接失败（报 `permission "…" not granted`）。想让 `package.json` 保持 VS Code 原样，也可以写成 `"mrdayone": { "permissions": [...] }`。

权限允许做什么`editor`读写编辑器里的内容，收到切换文件、打字、选区这些事件，注册补全、悬停这类语言功能，加装饰`workspace-read`读项目里的文件、按名字找文件`workspace-write`在项目里写、建、删、改名文件`diagnostics`在编辑器里标出问题`clipboard`读写剪贴板`network`联网、用浏览器打开链接`locale`补充界面语言
不管有没有权限，文件都只能在打开着的项目里读写，`../` 出不去。弹提示、选择框、输入框、状态栏、输出、进度、面板这些不要权限：你看得见，点了才算数。从文件装的扩展装好就是启用的，它要了哪些权限写在扩展详情的「概述」里，不放心就先在列表上把它关掉再看。

## #能用的 API

`const vscode = require("vscode")`（或 `import * as vscode from "vscode"`）拿到的是下面这些：

- 命令：registerCommand、registerTextEditorCommand、executeCommand（能调别的扩展的命令，拿到返回值；也能调编辑器自带的，比如 editor.action.formatDocument、workbench.action.files.save、vscode.open）、getCommands。

- 窗口：showInformationMessage / showWarningMessage / showErrorMessage（可以带按钮、modal）、showQuickPick（多选、分组）、showInputBox（validateInput、密码）、createStatusBarItem、setStatusBarMessage、createOutputChannel、withProgress、activeTextEditor 和它的选区 / 编辑 / 装饰 / 片段、showTextDocument、createTextEditorDecorationType、createWebviewPanel。

- 面板（webview）：在编辑器里开一个页签，webview.html 写你的页面，postMessage / onDidReceiveMessage 两边传消息，页面里用 acquireVsCodeApi()，getState / setState 存状态。页面拿得到编辑器配色的 --vscode-* 变量。

- 工作区：workspaceFolders、getConfiguration（读、update）、fs（读写、stat、列目录、建、删、改名、复制）、findFiles、openTextDocument、applyEdit、saveAll、asRelativePath，以及文档打开 / 改动 / 保存 / 关闭、设置改动、项目文件夹改动这些事件。

- 语言功能：补全、悬停、跳转到定义、格式化（整份和选中部分）、快速修复（代码操作）、CodeLens、大纲（文档符号）、内嵌提示、参数提示；createDiagnosticCollection、getDiagnostics、setTextDocumentLanguage。

- 环境：env.clipboard、env.openExternal、env.language、env.appName。

- activate(context) 拿到的：subscriptions、globalState / workspaceState（每个扩展单独存，重启还在）、extensionPath、asAbsolutePath、extensionMode。

- 常用的类和常量都在 vscode 上：Position、Range、Selection、Uri、Hover、CompletionItem、SnippetString、MarkdownString、Diagnostic、TextEdit、WorkspaceEdit、CodeAction、EventEmitter……

## #和 VS Code 不一样的地方

- 没有 Node.js（见上）。

- 没有这几类：树视图、侧栏里的 webview、终端（createTerminal 直接报错）、调试、源代码管理、任务、自定义编辑器、自定义文件系统、加密存储（context.secrets），以及重命名、查找引用、折叠、语义高亮这几种语言功能。调到它们不会让扩展起不来，扩展的「输出」里会写一句「还不支持」。

- 没声明 editor 的扩展看不到编辑器：activeTextEditor 是 undefined，文档事件也收不到。

- showInputBox 的 validateInput 在按回车之后才检查：不通过就带着原来的值和提示再弹一次，不是边打边提示。

- 只有一个编辑器，ViewColumn 写什么都在同一处打开。

- createFileSystemWatcher 只报「保存了一个文件」，文件树里的新建、删除收不到。

## #看输出、查问题

- 设置 › 插件 › 点进扩展 › 输出：扩展里的 console.log、输出通道的内容、没接住的错误都在这里，输出通道里调 show() 也会跳到这一栏。

- 没起来的扩展，列表那一行就用红字写着原因（比如代码有语法错误、activate 里抛了错）。改好以后在详情 ⋯ 里「重新加载」，开发中的扩展存盘就会自己重来。

- 「设置」那一栏把 contributes.configuration 画成开关、输入框和下拉，改了扩展立刻收到。

## #老写法

用 `extension.json` + `activate(ide)` 写的老扩展照旧能跑，不用改：`ide.commands.register`、`ide.window.showInformationMessage`、`ide.editor.getText` 这些都还在。没写 `activationEvents` 的老扩展，打开 Mr. Day One 就启动。

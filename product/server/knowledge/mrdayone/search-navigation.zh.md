# 搜索与跳转
按文件名快速打开、命令面板、在整个项目里搜索和替换、跳到定义和引用、看报错，以及每种语言的智能提示从哪来。

本页内容 - 按文件名快速打开
- 命令面板
- 在整个项目里搜索
- 在整个项目里替换
- 跳到定义、找引用
- 语言服务从哪来
- 看报错：「问题」面板
项目一大，找东西就比写东西花时间。这一篇讲四种找法：按文件名、按命令、按文字、按代码结构（定义和引用），以及「跳转定义」这类功能背后的语言服务怎么装。

## #按文件名快速打开

按 ⌘CtrlP，输入文件名或路径的一部分（「输入文件名以打开…」）。不用连着打，字母按顺序出现就能匹配，比如 `srcapp` 能找到 `src/app.ts`；最多列 50 个结果，↑ ↓ 选择，↩Enter 打开，Esc 关掉。

它列的是**当前活动文件夹**里的文件（多文件夹工作区里只看活动的那个，见[项目与工作区](/zh-CN/docs/projects)）。

## #命令面板

按 ⇧Shift⌘CtrlP，或点状态栏最左边的「命令」。输入命令的一部分（「输入命令…」），同样是模糊匹配；空着不打字时，最近用过的排在最前面（「最近使用」「其他命令」两组）。有快捷键的命令，右边会显示键位。

里面的命令包括：快速打开、新建文件…、切换自动保存、新建窗口、新建终端、关闭全部终端、SSH 连接、Toggle Split Editor（分屏编辑）、Pin/Unpin Tab、Toggle Zen Mode、储藏和弹出最新储藏、切换 Git Blame、管理项目记忆、实时预览和它的「重新加载」「指元素给 AI」、插件和「插件：点选界面上的东西」、清理旧版残留、Settings、Keyboard Shortcuts 等。

## #在整个项目里搜索

按 ⇧Shift⌘CtrlF，或 **视图 → 搜索**，左侧栏换成搜索框（「在文件夹中搜索…」）。

- 边打字边搜；按 ↩Enter 立刻搜。

- 右边的「Aa」切换区分大小写。

- 按普通文字匹配，不支持正则表达式。

- 结果按文件分组，每组后面是命中次数；点文件那一行折叠或展开，点某一行结果就打开文件并选中那处。

**搜索范围**：当前活动文件夹。这些不会被搜：`node_modules`、`dist`、`build`、`out`、`target`、`vendor`、`coverage`、`__pycache__`、`venv`、`Pods`、`bower_components` 这类依赖和构建目录，`.git`、`.next`、`.venv`、`.idea`、`.vscode` 这类隐藏的工具目录，超过 2 MB 的文件，二进制文件和不是 UTF-8 的文件。

**上限**：一次最多 2000 条结果、每个文件最多 50 条、最多扫 20000 个文件。碰到上限时，结果后面会写「（未搜完，已达上限）」；一条都没搜到又碰了上限，会明说「这次没搜完……不代表项目里没有」。这时换个更具体的词再搜。

## #在整个项目里替换

搜索框下面有一行「替换为…」，右边两个按钮：

- 替换：只处理第一个能改的文件，把里面所有命中都换掉。

- 全部替换：所有命中的文件都换。

替换的是字面文字（你写什么就换成什么）。**有未保存改动的文件会跳过**，结束时的提示里会列出跳过了哪些、哪些失败了，比如「在 3 个文件中替换了 12 处」。

## #跳到定义、找引用

做什么怎么做跳到定义F12，或按住 ⌘Ctrl 点那个名字；macOS 上按住 ⌃ 点一个名字也行在原地速览定义⌥AltF12找所有引用⇧ShiftF12重命名符号（连带所有引用）F2看说明和类型鼠标停在名字上跳到某一行⌃CtrlG，或点状态栏的「Ln 行, Col 列」回到上一个位置 / 前进macOS ⌃- / ⌃⇧-；Windows Alt+← / Alt+→下一个问题⌥AltF8（当前文件里）打开代码里的网址按住 ⌘Ctrl 点它，用系统浏览器打开；直接点只是放光标，可以照常改
定义在别的文件里时会直接打开那个文件；有好几个候选时会弹出一个速览框让你挑。macOS 上按住 ⌃ 点在空白处或标点上，照旧弹出右键菜单。这些功能都要靠这个语言的语言服务，见下一节。

## #语言服务从哪来

**不用装的**：JavaScript、TypeScript、JSON、CSS、HTML 由编辑器自带的语言服务负责，补全、悬停说明、跳转和报错都现成可用。JavaScript 只报语法错误，TypeScript 还会报类型错误。打开项目时会在后台先载入一部分 JavaScript / TypeScript / JSON 文件（最多 60 个），让跨文件跳转一打开就能用；项目的 `tsconfig` 里配的路径别名（比如 `@/components/…`）也会读进来。另外，你打开或切到一个 JavaScript / TypeScript 文件时，它 import 的项目内文件（再往下一层转出口的也算）会补进语言服务，所以跳到别的文件里的声明，不会停在本文件那行 import 上。

**要装语言服务器的**：Python、Rust、Go、C / C++ / Objective-C、Java、Ruby、PHP、Lua、Shell、YAML、C#、Kotlin、Swift、Dart、Elixir、Clojure、Scala、Terraform（HCL）、GraphQL、Dockerfile、Vue。服务器要装在你的电脑上。

第一次打开这类文件、而电脑上没有对应服务器时，右下角会弹出「缺少 某某 语言服务器」：「装了能获得智能补全 / 跳转定义（不装也能正常写代码、运行程序，不影响用）」。

点「安装」，Mr. Day One 在后台替你装，不往你的终端里打字。右下角的进度卡上写着正在跑的命令和它最新的一行输出；装好会提示「某某 安装完成」，补全和跳转马上能用，不用重开文件。装不上会当场说「某某 没装上」并附上报错那一行；跑了 20 分钟还没结束会停掉。

用哪条命令装，看你电脑上有什么：同一种语言按下表的顺序试，用第一条电脑上找得到的。用 npm 装的会装进 Mr. Day One 自己的目录，不需要管理员权限。

语言语言服务器装法（按顺序）PythonPyrightnpm 装 `pyright` → `uv tool install pyright` → `pipx install pyright` → macOS 上 `brew install pyright`、`python3 -m pip install --user pyright`；Windows 上 `py -m pip install pyright`Rustrust-analyzer`rustup component add rust-analyzer`；macOS 上没有 rustup 时 `brew install rust-analyzer`Gogopls`go install golang.org/x/tools/gopls@latest`RubySolargraph`gem install solargraph`（不用 macOS 自带的系统 Ruby）；macOS 上再试 `brew install solargraph`PHP / Shell / YAML / GraphQL / Dockerfile / Vue对应的 npm 包npm 装；Shell、YAML、Dockerfile 在 macOS 上没有 npm 时用 brewC / C++ / Objective-CclangdmacOS：`xcode-select --install`，弹出系统的安装窗口，按提示装完「命令行工具」就会自己接上；Windows：`winget install -e --id LLVM.LLVM`Java / Kotlin / Elixir / Clojure / Scalajdtls 等macOS 上用 brew；Windows 上没有一键装法Lua / Terraform / Dartlua-language-server 等macOS 上用 brew，Windows 上用 winget
有的语言在某个平台上没有可靠的一键安装包（C# 和 Swift，以及 Windows 上的 Java、Kotlin、Elixir、Clojure、Scala），通知里会写「这个平台上它没有一键安装的包，需要手动装」，没有「安装」按钮。表里那几样程序（比如 npm）你电脑上一个都没有时，通知会说「一键安装要用到 … 这台机器上都没找到」，让你先装好其中一个，同样没有按钮。rustup、pyenv 这类版本管理器里有入口、当前版本却没装这个组件时，标题是「某某 还没装好」，附上管理器自己的原话，点「安装」补上。同一种语言最多提示三次，不会一直弹。

**看它在不在跑**：状态栏右边的「LSP: python, rust」表示这两个在跑，后面带「(… starting…)」的还在启动。当前文件的语言本该有服务、却没起来时，显示「LSP: 语言 未启动」，点一下重试；自动重启中会显示「重启中…」。换项目时，语言服务会按新项目重新启动。

## #看报错：「问题」面板

按 ⇧Shift⌘CtrlM（**视图 → 问题**），或点状态栏左边那两个带数字的图标，打开「问题」面板。它按文件列出错误和警告，点一条就跳到那一行。状态栏上的两个数字随时显示错误和警告的总数。

助手改完代码也会看这些报错，只算它这一轮新引入的，见[看它干活](/zh-CN/docs/watch-it-work)。更多关于「问题」和「输出」面板，见[运行与输出](/zh-CN/docs/run-output)。

[编辑代码 标签页、保存、查找替换、⌘K](/zh-CN/docs/editing)[运行与输出 运行文件、问题面板、断点调试](/zh-CN/docs/run-output)[用 @ 指定上下文 把文件、选中的代码和终端输出直接指给助手](/zh-CN/docs/at-mentions)[快捷键 所有按键一览](/zh-CN/docs/shortcuts)

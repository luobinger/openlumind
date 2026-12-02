# 本地客户端运行验证

正式前端从 `product/release/frontend-baseline.zip` 校验生成 `product/app/dist`；不能以旧 Vite 页面代替发布验收。发布打包已改用 `product/scripts/install_app.sh build` 统一构建自动化侧车和网关，构建产物与现有安装包分开。

## 随包浏览器桥（2026-12-02 实跑）

发布构建自动执行 `python3 product/openlumind_browser/test_bundled_host.py product/app/target/release/bundle/macos/OpenLumind.app` 对实际包内程序的检查。真实浏览器用 `.mrdayone/driver/browser-bridge-smoke.py`，已用 Chrome for Testing 158.0.8127.91 跑通。驱动默认读取构建目录里的包和测试版 Chrome，也可指定 `--bundle` 与 `--chrome`。它在临时 HOME 注册宿主，将同一清单放入测试 profile 的 `NativeMessagingHosts`，加载包内扩展，确认签名宿主返回该 profile 的唯一标签页。命令在 IDE 执行门允许启动 Chrome 的环境下退出 0；首次在工具沙箱里启动时，Chrome 自己的沙箱初始化被拒。测试结束会关闭所启的 Chrome，真实用户的安装包和日常浏览器配置没有改动。

## 模型管理模板（2026-12-02 实跑）

准备一份隔离 `OPENLUMIND_DIST` 并用 `python3 -m http.server` 在回环地址提供发布前端；同一机器没有桌面网关占用 8787 时，用隔离 `OPENLUMIND_APPDATA` 启动 `openlumind.sh`，给模型上游一个不可达的 loopback 地址。浏览器进发布预览，点「切换模型」，在弹出列表里选齿轮那行「自定义模型」（不是列表中的模型 option）。确认 `.cm-card[role='dialog']`、`#cmInKey` 和 `#cmModelList` 已出现，验证「我的中转」「网关配置」，关闭后对话框消失。空表单提交应提示缺模型名；填写测试接口和模型后，关闭弹窗重新展开模型菜单，应看到刚保存的模型；刷新页面后再检查一次。网页走开发模式，只验证表单和模型菜单的保存与恢复，桌面托管存储仍以实际安装包为准。结束后停掉两个隔离终端。

## 托管模型发现（2026-12-02 实跑）

用 `OPENLUMIND_DIST` 指向临时目录运行 `product/scripts/prepare_dist.sh` 后，以网关虚拟环境的 Python 运行 `.mrdayone/driver/model-discovery-preview.py`，参数为该 `dist` 路径。打开 `http://127.0.0.1:5186/`，点「切换模型」→ 菜单中的「自定义模型」，填 `https://models.example/v1` 和测试密钥 `openlumind-fixture-key`，打开「模型」并点「拉取模型」。应显示 `openlumind-discovery-smoke`，`window.olDiscoveryCalls` 为 `[true]`，表示只由维护模块发出一次发现请求。改用 `test-wrong-key` 应看到 HTTP 401，仍可手填且未选择模型。

驱动使用实际发布 JS 与真实托管网关，HTTPS 上游和 AppData 隔离，不占用 8787。网页模拟托管身份，启动时缺少桌面状态通知桥而弹出提示；关闭提示后可验收模型发现，本轮未用该预览代替桌面模型调用。结束后停止验收终端。

## 会话恢复驱动（2026-12-02 实跑）

macOS Tauri 用 app 工具操作真实安装窗口。先 `open "$HOME/Applications/OpenLumind.app"`，用 app read 找当前控件编号，不复用上次的编号；app screenshot 查看画面。选择“HTML页面小游戏”旧会话，检查多次工具过程合成一条回复，展开工具详情能读到原结果。切到其他会话再回来仍应保持。新会话要求依次 list_dir/read_file 两次只读调用，最后回答“恢复验证结束”；正常完成后只有一组有帮助/没帮助/复制/更多按钮。退出应用并确认进程结束，再启动，检查两次工具、思考和最终文本仍在同一回复中。

本次真实验收会话 `mx5t7tkcqxxw`：SQLite `conversation_rendered` 保存 [4,8] 的一轮，HTML 29511 字节，精确 class token `msg__acts` 为 1；`msg__acts-side` 是内部左右容器，不能用前缀正则当作三组操作栏。旧进程 43003 已结束，新进程 82498 在安装路径启动；重开截图和可访问性树确认两次工具、思考、最终文本与唯一操作栏。旧游戏会话 `mx5rauw1d3e8` 无历史渲染快照，通过原始 85 条事件恢复。

回归命令：`node --test product/release/frontend/test_replay.cjs`（11/11）；`python3 product/release/frontend/test_replay_contract.py`（2/2，含缺注册变异）；`cargo test --manifest-path product/app/src-tauri/Cargo.toml --lib conversation_store::tests`（11/11）。实际构建入口会先运行恢复/接线守卫。`npm test` 在 product/app 执行，本次3955通过，1条既有 truthfulness 断言失败。

窗口操作限制：USER_ACTIVE_IN_APP 时不能后台投输入；锁屏时只做文件和只读数据库核验。app 选择不到窗口时先用 read/windows 找真实窗口；新进程 PID 和新窗口号是重启证据，不能把 open 命令成功当作重启成功。

2026-12-02 独立构建复验：已安装版 `/health` 返回 `managed:true`。进程 20787 没有可操作窗口时，“新建窗口”和标准重开事件均未带回窗口；菜单“退出 OpenLumind”后进程结束，8787 无监听。用安装路径重开后在窗口 3075 看到最近一次对话的完整正文和一组回复操作。切换到“会话恢复验收”被前台输入保护阻止，本轮没有覆盖那轮工具详情、模型表单、流式生成或搜索。

- 构建：`bash product/scripts/install_app.sh build`。入口顺序是 prepare_dist → 固定依赖的网关冻结 → `CI=true pnpm tauri build --bundles app`。Tauri 的 CI 环境值需要 true/false，CI=1 会报参数错误。
- 产物：`product/app/target/release/bundle/macos/OpenLumind.app`。内嵌 `Contents/MacOS/openlumind-brain --check-resources` 校验资源，无需启动服务或凭据。签名检查使用 `codesign --verify --deep --strict`。
- 专项：`product/local_brain_gateway/.venv/bin/python product/recon/runtime_auth/test_runtime_auth.py`；`product/local_brain_gateway/.venv/bin/python product/release/managed_bootstrap/test_bundle_store.py`；`node product/release/managed_bootstrap/test_managed.cjs`。先准备正式前端，也可给两个命令传同一 `OPENLUMIND_DIST` 检查隔离产物。
- 发布模型测试先查 `ol_model_store.js` 在实际 `index.html` 中先于 bootstrap 加载，再调用真实设置保存回调和路由出口，覆盖密钥保留、磁盘/内存/localStorage 与失败时不刷新菜单。`prepare_dist.sh` 自动执行该检查。
- 冻结网关独立测试：传绝对 OPENLUMIND_APPDATA、随机 OPENLUMIND_RUNTIME_TOKEN、OPENLUMIND_PARENT_PID、随机 PORT；父进程必须使用 stdin=PIPE 并持有写端。关闭写端后应退出。正式 App 固定 8787，遇到占用不复用、不停止未知服务。

2026-12-01 实机进度：用户已授权临时停止旧 Docker 并在测试后恢复。通过 `open -n` 启动构建目录中的 .app 后，读取到真实主窗口；健康接口 managed=true、未授权配置接口401。裸执行文件启动时窗口工具曾选错旧安装实例，后续用 LaunchServices。菜单退出回执成功但进程未退，原因未确认；终止本次测试父进程后，管道断开使网关释放端口。那次测试结束后曾恢复旧 Docker。

同日稍后按用户要求只保留一个安装：退出构建目录和 `~/Applications` 里的两个 OpenLumind 进程（不结束 Mr. Day One），再跑 `bash product/scripts/install_app.sh install`。安装校验通过，标识 `ai.openlumind`，签名 `Lumind Local Signing`。之后只用 `open "$HOME/Applications/OpenLumind.app"` 启动，不要再 `open -n` 构建目录里的包，否则又会变成两个同名应用。这次启动后 `/health` 为 managed=true，prompts 在冻结包的 `_MEI` 目录，不是旧容器的 `/app/prompts`。旧容器 `openlumind-local-brain` 已在 2026-12-01 按用户要求恢复：先结束随包网关进程（不点正在生成的窗口），再 `docker start`。恢复后 `/health` 含 `prompts:"/app/prompts"`，容器映射 `127.0.0.1:8787`。装好的 OpenLumind 界面进程当时仍在。重开后主窗口曾落在 x=-1576（整扇在主屏左边外面），进程和网关都在，窗口列表看起来像没有窗口。用辅助功能把该进程的窗口设回 (200, 80) 后才能看见。

凭据底层已改用keyring显式macOS backend，18项确定性凭据测试通过；原生钥匙串此前OSStatus100001权限拒绝未重新探测，不得以fake测试视为通过。用户表示屏幕录制已开启，但系统仍PERMISSION_DENIED；需完全退出再启动Mr. Day One，若是旧授权需在系统设置移除旧项并重新添加应用。真实模型表单/云模型/搜索链路、多窗口与正常退出验收仍未完成。

全量 `npm test` 当前2670通过/2失败：logic.test.mjs仍读取不存在的product/.github/workflows/ide-package.yml；tool-guides-drift将dist-src旧产物算入源码。这两项在实施前已存在；本轮未修改这些守卫。

2026-12-01 11:19 更正：正在跑的是 `~/Applications/OpenLumind.app`（界面 pid 37109，网关 pid 37115），不是构建目录里的包。`/health` 仍是 `managed:true`，prompts 在 `_MEI`。旧容器 `Exited (0)`。窗口设到 (200, 80) 后不到一秒回到 x≈-1168；把进程激活到前台才能短暂看见。模型菜单能打开，「自定义模型」和输入框重叠，点下去菜单关掉，表单没出来。负坐标拉回只在源码里，`cargo check` 过了，正在跑的包没有。交接：`design/status/handoff_2026-12-01_local-client-runtime.md`。

## 源码候选窗口：会话读取 + 流式对话（2026-12-02）

候选包：`CI=true pnpm exec tauri build --debug --bundles app --config src-tauri/tauri.source-check.conf.json`，产物 `product/app/target/debug/bundle/macos/OpenLumind Source Check.app`，标识 `ai.openlumind.sourcecheck`，必须验签后再跑。前端单独构建：`pnpm exec vite build --config source-release/vite.config.js`（输出 `dist-release-source`）。

会话读取驱动：`.mrdayone/driver/source-conversations-smoke.py`。已实测两个会话、82 条分页会话显示最后一页、切到无事件的存量会话走 `memory.recent`、滚到顶加载第 0 条后滚动位置不变。

对话驱动：`.mrdayone/driver/source-chat-smoke.py`。它用持久隔离 HOME（`$TMPDIR/ol-source-chat-home`）起一个本机 OpenAI 兼容 SSE 端点在 `127.0.0.1:61188/v1`，并在同一 HOME 里建会话库。模型设置在窗口里填：模型地址 `http://127.0.0.1:61188/v1`、模型名 `mock-model`，密钥可空。已验证：保存后工具栏显示「模型：mock-model」，设置面板关闭且提示「模型设置已保存。」；本机 mock 端点可被桌面壳直连（`ai.rs` 对直连地址只要求 http/https）。

2026-12-03 屏幕解锁后真窗口验收完成。驱动：`TMPDIR=<scratch> python3 -B .mrdayone/driver/source-chat-smoke.py '<bundle>/OpenLumind Source Check.app'`（隔离 HOME 持久、mock 在 127.0.0.1:61188）。窗口用 `app` 工具操作；验收包刚启动会抢占前台、触发 USER_ACTIVE_IN_APP，先 `open -a "Mr. Day One"` 把 IDE 提到前台即可后台点击。网页里 WebView 输入框 AX 写入是 INEFFECTIVE，要先 `app click` 拿焦点、再 `app type`（raw_input，读不回，靠截图核对）。

真窗口逐项结果：
- 流式：「你好」→ 助手气泡出现完整「这是一段真实的流式回复。」，侧栏新增同名会话。
- 停止：新对话发「慢一点多写一些」，2 秒时读到片段 0–24、发送禁用、停止按钮出现；点停止后内容停在片段 34 不再增长，发送恢复可用；数据库里这条 assistant 事件正文 866 字节（片段 0–34 全串）。
- 恢复：菜单 Quit 退出后进程消失、61188 释放、驱动 exit 0；重开后三个会话都在，自动打开最后的「慢一点多写一些」并显示片段 0–34；切到「你好」显示完整流式回复。落库是 `lc1:` 加密串，session_json 不是明文 JSON，别拿 json.loads 去读。
- 退出：`app menu ["OpenLumind Source Check","Quit OpenLumind Source Check"]` 生效。

真窗口发现并修掉：停止后没有「已停止生成。」文字——Rust 提前结束流时没走 reject，前端 catch 不触发。改成点停止即置 `cancelRequested` 标志并写状态，循环每轮开头检查。

工具的职责边界：`ai_chat_with_tools` 把 messages 原样转发给模型、流式吐 `toolCall`（index/id/name/arguments 分片），工具由客户端执行。`web_search` / `web_fetch` / `http_request` 都是 shell 已注册命令。候选窗口原先把 `tools: []` 写死，所以搜索走不通；改成传 web_search/web_fetch 定义、累积 toolCall 分片、逐个 invoke 本机命令、按 `{role:'tool',tool_call_id,content}` 回灌，多轮上限 6 轮，全部纯文本渲染并落库。

`.mrdayone/driver/source-chat-preview.py` 用替身通道加了两轮场景：输入含「搜索」时模型第一轮只要 web_search、收到工具结果后第二轮给正文。浏览器实测 `window.__tools=[["web_search","齿轮原理"]]`，落库序列 user → assistant(带 tool_calls) → tool(call_search_1) → assistant(正文)。这一跑又抓到一个真缺陷：正文气泡创建在最前、工具结果后插入，第二轮正文写进最早那个气泡，结果最终答复排在工具结果上方、被长搜索结果挤出可视区。修法是每轮工具执行后把正文气泡 `messages.append(node)` 移到末尾。替身实测 DOM 顺序变成 user → tool → assistant(正文)，`npm test` 3964/3964。

2026-12-03 真窗口搜索验收通过：重打包验签后，同一个验收包里发「搜索一下齿轮原理」，第一轮模型要 web_search，客户端本机命令返回的是**真实公网结果**（百度百科、知乎、mechtool 等 10 条合并去重，带来源链接），不是替身假数据；第二轮正文「根据搜索结果，齿轮靠齿啮合传动。」出现在工具结果之后。落库四条 seq 0/1/2/3（user / assistant+tool_calls / tool 4891字节 / assistant 150字节）。退出重启后该会话自动打开，控件树同时读到真实搜索结果和随后的助手正文，DOM 顺序修复在真窗口生效。至此候选窗口的会话读取、模型配置、流式、停止、搜索、恢复、退出都在原生窗口验过。

`product/app/test/source-release-wiring.test.mjs` 现为 6 条：会话命令与分页参数、`ai_chat_with_tools` 带 onEvent/cancelId/tools、`web_search`/`web_fetch` 本机执行与 toolCall 回灌、停止立即置标志写状态、textContent 纯文本渲染、不引用固定快照或云地址。变异验证：分别去掉 web_search 调用、去掉 tool_call_id、去掉 `cancelRequested=true`，对应守卫都转红；还原后 6/6 绿且字节一致。`npm test` 3962/3962。

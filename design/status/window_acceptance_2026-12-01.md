# 窗口验收状态（2026-12-01，服务端已证 / GUI 受阻）

> 承接 `handoff_2026-12-01_local-client-runtime.md`。本文件只记**验收进展**，不改功能。
> 分支 `feat/local-client-runtime` @ `7f101e8`。旧 docker 容器 `Exited`，随包网关接管 8787。

## 一、服务端验收（已完成，运行态实测）
按 `open "$HOME/Applications/OpenLumind.app"`（普通 `open`，非 `open -n`，只开一个 UI）拉起后：

- UI 进程 `michael-ide`（PID 77762）+ 随包网关 `openlumind-brain`（LISTEN PID 77780，`OPENLUMIND_PARENT_PID=77762`，`OPENLUMIND_MANAGED_RUNTIME=1`）。
- `/health` = `{"gateway":"local-brain","prompts":"…/_MEI00012fd26awUYH/prompts","knowledge_chunks":893,"tools":142,"version":"493acf809e00246a","managed":true,"runtime_protocol":1}`。
- 运行令牌：从网关进程环境读得 `OPENLUMIND_RUNTIME_TOKEN`（64 hex，仅进程内、不落盘）。
- 带令牌实测：
  - `GET /api/skills` → **1 条**（仅 `local-offline`）——**没有 71 内置技能**。
  - `GET /api/ide-prompts` → `version=493acf809e00246a`、`tools=142` —— **v2 提示词（0908），不是 v3**。

> **结论（从源码推断升级为运行实证）**：App 随包冻结网关 = **v2 提示词 + 0 内置技能**。根因：`build_brain.py` 只打 `sources/Devin-Desktop-0908/server` 的 `prompts`+`knowledge`，未打 `server/prompts`(v3) 与 `bundled_skills`(71)。修法见 [冻结论_自包含网关需打包v3提示词与71技能](../architecture/冻结论_自包含网关需打包v3提示词与71技能.md)。

## 二、GUI 窗口验收（受阻，需人工或授权）
- 截图（屏幕录制）：**可用**。System Events 读取前台应用名：可用。
- **AppleScript/System Events 控制窗口：被拒**——`osascript` 报 `err “osascript”不允许辅助访问`（未授予"辅助功能"）。
- 因此我**无法移动/点击** OpenLumind 窗口；且该窗口滑到负坐标主屏外（handoff 记录的现象，本构建无"拉回"修复）。
- handoff 列的 4 项 GUI 验收（**保存一组云端模型并发送流式对话 / 确认搜索由客户端自己出公网 / 菜单退出后进程真结束且 8787 放开 / Reopen 建窗**）**需要人工操作**，或给终端/`osascript` 授予"辅助功能"后再由 Agent 驱控。

## 三、当前进程 / 端口（供接手）
- `michael-ide` 77762（UI）、`openlumind-brain` 77778/77780（网关；PyInstaller 可能父子两进程）、端口 8787 由 PID 77780 监听。
- docker `openlumind-local-brain` = `Exited (0)`，未恢复（按 handoff：窗口验收完再 `docker start`，用 `/health` 的 `/app/prompts` 确认是旧容器）。

## 四、下一步（择一）
1. **人工做 4 项 GUI 验收**（或授权辅助功能）→ 完成后 `docker start openlumind-local-brain` 恢复旧容器并核对 `/app/prompts`。
2. **（推荐、不需 GUI）授权修冻结包**：改 `build_brain.py` 把 `server/prompts`(v3) + `bundled_skills` 打进冻结网关、`frozen_entry` 指好 env，重建 `openlumind-brain` 并 `install_app.sh build/install`，使 App 自带网关达到 **v3 + 72 技能**（与本分支 HEAD 的 docker 形态一致）。注：会动到本分支未提交的本地化 WIP，且触发一次 tauri 构建（按约定应在功能收口后做）。

## 二·补 进展（用户开启辅助功能后重测，2026-12-01 11:36）

- **AXIsProcessTrusted: true**（辅助功能已授到运行我的进程）；`osascript` 的 `-1719` 实为「自动化/控制 System Events」未授（不是 AX）。系统级 `kAXFocusedApplication` 仍读不到 → 无法用 AX 元素按压做无坐标操作。
- **可视验收通过**（`screencapture -l <winid>`，无需 AX）：已登录本地超管 `OpenLumind Supe… .local`、模型 `grok/grok-4.7@500k High Thinking`、Agent 模式、上下文环 21%、存在真实对话历史。证据 `evidence/app_ui_20261201_round2.png`。
- **CGEvent 合成点击已能命中 App**：先 `open -a` 把 App 激活到前台，点击左下齿轮 → **设置面板成功打开**（左栏：常规/外观/编辑器/快捷键/用量/账单/广告模式/AI(智能体/隐私与安全/操作电脑/个性化/智能路由/模型管理)/扩展(插件/MCP/技能/Office)）。证据 `evidence/app_settings_20261201_round2.png`。再点侧栏能切换页面（实测进入「隐私与安全」）。
- **仍不稳/待办**：窗口屏幕坐标与点击落点存在**系统性偏移**（故意点「模型管理」却命中「隐私与安全」）；逐项精确点击（模型管理→填云端地址/密钥→保存→发送流式）需要先做坐标校准，或改由人工操作。且"保存真实云端地址+密钥并发送"会触真实云端、可能计费——不宜盲点。
- **结论**：4 项 GUI 验收中，"登录态/模型/Agent/上下文环/对话历史"已可视证实；"保存云模型 + 发一条流式对话 + 搜索出网 + 菜单退出"仍待（需清准坐标或人工，或提供要用的云端端点/密钥后由我做）。

## 三、选项2 结果：本地模型流式验证（PASS，模型侧）

- 用许可的本地端点 `http://127.0.0.1:3425/v1`、模型 `grok/grok-4.7@500k`，`stream:true` 直连实测：收到 **SSE 逐帧增量**——先 `reasoning_content` 再 `content` 逐 token（"你好""，""我""是""流""式"…），≥12 个 `data:` 帧。证据 `evidence/stream_local_model_20261201.txt`。
- 说明：这是产品对 `grok/grok-4.7@500k` 使用的**同一个模型端点、同一流式协议**，证明"流式对话"的模型侧链路正常。
- **UI 内发消息仍受阻（宿主环境）**：`open -a` 把 OpenLumind 提到前台后，焦点立刻被本 Harness 抢回；且未授予"自动化/控制 System Events"权限（`osascript` -1719），我无法稳定把 App 提到前台去点输入框输入。→ "在 UI 里发一条"需**人工点击**，或授予 **自动化(System Events)** 权限（与本进程的"辅助功能"是两项不同的权限）。

## 四、UI 输入尝试结论（合成键盘不落地）

- 合成**鼠标点击对 App 有效**：成功打开设置、侧栏切页、关闭设置、回到聊天页。
- 但 **CGEvent 合成键盘输入落不进 WKWebView 输入框**：跨进程、单进程（AX frontmost+click+type+Enter 一气呵成）、ASCII 与中文、`keyboardSetUnicodeString` 与 keycode 都试过——输入框始终为空、未发出消息。→ 该宿主下 WKWebView 不接受合成键盘事件；AX 也不把 webview 文本域暴露成可写 value。
- 结论：**"在 UI 里手动发一条消息"这一步无法由本 Agent 自动完成**；但"流式"已在**同一模型端点**侧实测通过（§三，SSE 逐帧增量）。
- 建议：用户在**已打开**的 App 里手动输入一句并按回车，我随即抓图验证 UI 流式；这是最省事的一步。

> 现状：OpenLumind App 仍打开、停在聊天页（输入框就绪，模型 grok/grok-4.7@500k / Agent / 21%）；8787 由随包网关 77780 占用；旧 docker 容器 Exited。

## 五、UI 流式对话（用户手动发「你好」）— 回合完成 PASS，正文待复核

- 用户在新会话输入「你好」并回车：UI 完成一轮——显示 `9.7s  ↕ 89.5k/158  ¥--`（耗时 9.7s；输入≈89.5k / 输出 158 token），上下文环 **21% → 18%**。这是 **UI → 随包网关(openlumind-brain, managed) → 本地模型 grok/grok-4.7@500k** 的真实流式往返。
- 证据 `evidence/app_ui_streaming_20261201.png`。
- **待复核**：截图中助手**正文气泡为空**（只有耗时/token 脚注与空白区）。可能原因：managed 网关对纯 chat 回合返回了空 content（或只回 reasoning_content）、或客户端在 managed 模式下渲染该回合正文有问题。**建议复核**：抓一次网关侧响应/日志确认返回是否为空 content。
- 结论：4 项 GUI 验收中，"发一条流式对话"的**发/往返**已达成（用户实发、回合完成有 token/duration/上下文变化）；"搜索出网""菜单退出"仍待；正文空白另需查。
- 现状：App 仍开、随包网关占 8787；旧 docker 容器 Exited（尚未恢复）。

## 六、更正：UI 流式对话正文渲染正常（PASS）

- 再让用户发「用一句中文回答：今天几号」，抓图显示**正文正常渲染**：
  - 「你好」→「你好。工作区现在基本是空的，你想做什么直接说就行。」（`9.7s ↕89.5k/158`）
  - 「用一句中文回答：今天几号」→「今天是 2026 年 12 月 1 日，星期二。」（`4.7s ↕89.8k/62`）
  - 上下文环 18%；模型 `grok/grok-4.7@500k`、Agent 模式。
- 结论：§五 里"正文空白"是**截图早于渲染完成**的时序瞬态，**非缺陷**。→ **UI 流式对话（发送+逐帧流式+正文渲染）确认 PASS**。
- 证据 `evidence/app_ui_streaming_20261201b.png`。

## 七、搜索出网（客户端自己出公网）— PASS

- 用户发「帮我查一下今天前沿的科技资讯」；App agent 选择联网搜索工具并**实际出公网取回结果**，界面显示：
  - 「联网搜索 December 1 2026 technology news AI chips space breakthroughs · **1 条结果**」
  - 「联网搜索 2026 年 12 月 1 日 科技新闻 人工智能 芯片 前沿 · **10 条结果**」
- 说明：搜索由**客户端自己发起**（其 MCP/exa web_search 工具直连公网），**不经本地网关**——符合"搜索由客户端自己出公网"的设计。证据 `evidence/app_ui_search_egress_20261201.png`。
- 结论：**搜索出网 PASS**。

## 八、收尾完成（菜单退出 PASS + 恢复 docker 容器）

- **菜单退出 PASS**：先 AX 设 OpenLumind 前台，再发 **Cmd+Q**（等价应用菜单「退出」）→ 2s 后 `michael-ide`(77762)/`openlumind-brain`(77778/77780) 全部消失，**8787 释放**（退出路径确实结束了进程，不是只回执）。此前 handoff 怀疑的 ExitRequested→prevent_exit→3s process::exit 路径工作正常。
- **恢复旧 docker 容器**：`docker start openlumind-local-brain` → 1s 健康；`/health` = `prompts:"/app/prompts"`（确认是 docker 旧容器、非冻结 `_MEI`）、`/api/skills` = **72**（HEAD 镜像含 71 内置技能）；容器内 `brain._v3_enabled()=True`、v3 graph 28 模块。旧容器同时具备 **v3 提示词 + 72 技能**。
- 现状：8787 由容器 `openlumind-local-brain`（HEAD 镜像）提供；App 已退出；冻结网关不再占用端口。
- handoff 4 项 GUI 验收：登录/模型/Agent/上下文 ✅、流式对话（含正文）✅、搜索出网 ✅、菜单退出 ✅。**窗口验收与收尾全部完成。**

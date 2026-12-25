---
status: active
verified_at: 2026-12-20
source_of_truth: design/status/current.json
---

# 10 OpenLumind 1.0

> **项目状态：已暂时封存（2026-12-25）**。封存总览与经验沉淀见 [ARCHIVE.md](../../ARCHIVE.md)。当前进度见[机器状态](../status/current.json)与[暂停日志](../status/session_log_2026-12-24_Next阶段验收与开发暂停.md)。本合同保留产品要求，文中旧版比例和阶段数据仅供追溯。

> **历史基线（2026-12-20，第五批本地隔离候选 AV63 `audit-AV63-joint` @ `b412d6ac`，树 `e1076ee4…`，父 `24534679` 与 `264ec501`，合并基 `91a91dbb`；经 AS63/AU `24534679`、AT `264ec501`，基线 `2e35dbbd`；未合回/未推送/未安装，正式门禁 `pending`，不能上线；AZ 实跑两态离线各 105 文件 / 1080、定向回归 167/167、工具契约 15 完整/17 部分/60 缺失（P0-3 未销账）；AV63 外部回报（工单 5050 中 5048/0/2、并集 219/219、负责人导出十一文件含 task 206/206，重叠不累计）与 AZ 实跑分列；第三至第四批 AP `68607622` 为历史快照）**：正式前端已切换为 `product/app/src-next/` 纯源码（`build:next` -> `dist-next/`）；旧补丁链（`prepare_dist.sh`、`frontend-baseline.zip`、`patch_*.py`、`ol_*.js`）与 `source-release/` 已归档退役，本文中关于 `prepare_dist.sh` / 固定快照 / `source-release` 作为现行发布链的描述均为历史沿革。Phase 4 初次切流包因仍含演示桩已回滚，当前已装包、回滚点与源码差集以 [current.json](../status/current.json) 与 [HANDOFF.md](../status/HANDOFF.md) 为准；未经用户明确指令不得重新打包或重装。AQ 独立实跑与 AP 交付回报（原 worktree 已回收，不宣称能查原日志）分列：AP 的 `verify:ipc` 556/556 是生成契约，静态业务 IPC 238/556（剩余 318，2 unresolved 排除，较 AD/AH/AO63 0 变化），工具契约 13 完整/19 部分/60 缺失（无宿主 Agent 30 / 有宿主 31、Plan 17、Ask 0，`loadable=0`），`ask_user` 仅标准 questions + 真实交互宿主 Agent，`knowledge_search` 仅本地 `curated`/`official_docs`（无 `real_api`）；P0-3 等未达项不销账，真实模型、WKWebView 跨进程/持久化/隔离与真实桌面闭环未验收。历史 `2e35dbbd` 审核基线数字、第一批 S `a03db25c`、第二批 AC `5a530d00` 与第三至第四批 AP 复核实测分别记录在 `current.json` 与 [接线审计](../frontend-next/parity-gap-audit.md)，未混用。

v1.0.0 基线是完整对齐 0.14.31、复刻完成度约 90% 的版本，界面和功能与图2一致。这不是"五步最小可用"版本——那套极简 `source-release` 前端曾短暂接管正式发布、导致界面退化，已撤销。开发、构建、验收都以这份完整基线为准，旧参考和上游仍不作日常对照。

## 2026-12-03 界面基线校正（历史记录）

正式窗口 `~/Applications/OpenLumind.app` 在 2026-12-03 曾因极简 `source-release` 前端接管而退化成图1的简洁聊天界面。用户确认这不是 v1.0.0 基线。已回滚到切换前的完整版本（`michael-ide` sha `dfbf7ade…`，含 layout-picker / ol_bootstrap / ol_agentbar，界面与图2一致），当时把发布链改回 `prepare_dist.sh` 从固定快照生成完整前端；该旧链已于 2026-12-19 Phase 4-B2 退役归档，当前发布链为纯源码 `src-next/` -> `dist-next/`：

- 当时守卫 `source-release-wiring.test.mjs` 钉住完整前端发布链；现已升级为钉住纯源码 `src-next/dist-next` 发布链，不再调用归档的 `prepare_dist.sh` 或 `source-release`。
- 重新构建的包验证：完整前端特征齐全、极简特征为零、四个可执行文件齐、签名 `Lumind Local Signing`、标识 `ai.openlumind`。

`source-release` 曾保留为极简候选实现和测试载体，现已随旧链归档，不进正式包。模型设置：正式前端沿用网关代发的模型注册表（原 workbuddy 模型），与极简候选的 localStorage 直连配置不通用。

## 1.0 基线是什么

v1.0.0 是完整对齐 0.14.31、复刻完成度约 90% 的版本，界面与图2一致——不是五步最小可用版本。下面五步是这套完整基线必须做到的核心流程，在 `~/Applications/OpenLumind.app` 上验收；当前界面来源为 `product/app/src-next/` 纯源码构建的 `dist-next/`（历史为固定快照经 `prepare_dist.sh` 生成），不是 `source-release` 极简前端，也不是 `product/app/src` 旧窗口：

1. 打开应用，壳拉起随包网关，`/health` 是托管模式。
2. 设置里能保存一组云端地址、密钥和模型名。密钥不回显，地址不能填 `127.0.0.1:8787`。
3. 用这组模型发出一条流式对话，正文出现在窗口里。
4. 搜索由客户端自己出公网，不走网关，也不收成只能连模型地址。
5. 菜单退出后进程结束，8787 放开。

（窗口拉回原本列在这一步，2026-12-01 21:2x 用户明确说「放弃坐标改动这个问题」，已从合同里去掉。）

五步在完整基线包上验收通过（第 2 步错误弹窗按用户决定免验，第 5 步只验退出与端口释放）。`product/app/package.json`、`src-tauri/tauri.conf.json` 与 Cargo workspace 版本均为 `1.0.0`；release 包内 `CFBundleShortVersionString` 已核对为 `1.0.0`。历史上发布链为固定快照完整前端（`prepare_dist.sh`）加壳加随包网关；当前发布链为纯源码 `src-next/` -> `dist-next/` 加壳加随包网关。

## 源码

只改这四块：

| 块 | 路径 |
|---|---|
| 界面 | `product/app/src-next/` 纯源码（`npm run build:next` 输出 `product/app/dist-next/`） |
| 壳 | `product/app/src-tauri` |
| 大脑 | `product/local_brain_gateway` |
| 提示词、知识、技能 | `product/server` |

`product/app/src` 是旧界面源码，只承载历史测试，退出默认打包、不删；`product/app/source-release/` 与旧补丁链已归档至 `design/archive/` 退役。要打开的界面是 `src-next/` 构建出的 `dist-next/`。

工作区继续开在仓库根 `/Users/luobinger/projects/10.openlumind`。不新建项目目录，不把窗口切进 `product/`。构建入口和 `docker-compose.yml` 都在根上。

## 基线

交付基线是 `main`，开发线 `dev` 已快进合入并推送到 `origin/main`；2026-12-04 的代码尖端为 `5b7365d`，`dev` / `origin/dev` 停在此处，`main` / `origin/main` 另含文档同步提交，尖端以 `git log` 为准。旧的「留在 `feat/local-client-runtime` 不合并 main」已作废，那是 2026-12-01 的阶段性要求。

当前工作区的 git 尖端以 `git log` 为准；当前已装版本、二进制 SHA 与测试数字统一以单一事实源 [current.json](../status/current.json) 及 [HANDOFF.md](../status/HANDOFF.md) 为准，详情见 [构建与运行状态](../status/构建与运行状态.md)。更早的历史版本记录见 [sessions 归档](../archive/sessions/)。

## 怎么打这个包

要打开的包走 `install_app.sh build`：先经 `product/scripts/next_acceptance_gate.sh` 检查 `product/scripts/next_acceptance.txt`（当前 `pending`，未验收前正式 `build`/`install`、`build:signed`、`build-signed.sh` 与默认 Tauri `beforeBuildCommand` 在任何副作用前拒绝），放行后执行 `npm run verify:next` 与 `npm run build:next` 生成纯源码前端 `product/app/dist-next/`，再加壳和随包网关；隔离 Next 配置检查用 `bash product/scripts/build_next_app.sh --dry-run`。旧补丁链（`prepare_dist.sh`、`frontend-baseline.zip` 等）与极简 `source-release` 已归档退役，不得再用。

`product/app/src` 是另一套旧窗口，不能拿它的构建替换当前应用。历史原件移出工作区后只存档，任何正常构建和运行都不读取它们。

## 明确不做

- 不把官方二进制里的 125 个模块补进壳里当完工条件。壳里现在没有、产品又用不到的模块留在 `product/recon`。用到某一个，再写进壳，并且接到界面上。
- 不做移动端、支付、钱包、邮件。
- 不把旧界面源码 `product/app/src` 或极简 `source-release` 编出来当现在这个窗口；正式界面是完整对齐 0.14.31 的 v1.0.0 基线。
- 不把仓库里的旧产品名、旧包名从 `reference/`、`design/` 的历史记录、许可证、git 历史和冻结前端的既有 `localStorage` 键名里强行抹掉。源码 crate、主二进制与包名已更名为 `lumind-ide` / `lumind-ide-ui`。

## 五步状态（历史基线验收记录）

> 当前已装包哈希与最新测试数字统一以 [current.json](../status/current.json) 与 [构建与运行状态](../status/构建与运行状态.md) 为准。下表保留 2026-12-01 首次在完整基线包上做五步真窗口验收的原始证据记录（当时历史包 sha256 `3dd46b45…`、随包 `openlumind-brain` sha256 `3e09120e…`）。

| # | 步骤 | 状态 | 证据 |
|---|---|---|---|
| 1 | 打开应用，壳拉起随包网关，`/health` 托管模式 | 通过 | `/health`：`managed:true`、`runtime_protocol:1`、`prompts=/private/var/folders/…/_MEI0000c16e…/prompts`、`knowledge_chunks:2046`、`tools:142`。进程 `michael-ide 49513` + `openlumind-brain 49518/49519`（onefile 父子），8787 由 49519 持有 |
| 2 | 设置里保存云端地址、密钥、模型名；密钥不回显；拒 `127.0.0.1:8787` | 通过（有缺陷） | 注册表 `custom-models.json` 3 条，`upstreamBase` 均为 `127.0.0.1:3425/v1`；密钥只在 `model-credentials.json`（0600），注册表只存 `credentialRef`，列表与表单都是 password 框。填 `http://127.0.0.1:8787/v1` 提交 → 网关 400，注册表未被写脏；源码复现文案为「请填写真实云端模型地址，不能使用本机网关地址」 |
| 3 | 用这组模型发一条流式对话，正文出现在窗口 | 通过 | 新会话发「用一句话说明什么是齿轮」→ `run_start 1796127193287` / `run_end success` 7.4 s，正文「齿轮就是边缘带齿、能互相咬合着转动的轮子……」渲染在窗口里 |
| 4 | 搜索由客户端自己出公网，不走网关 | 通过 | 新会话发「搜索一下今天上海的天气，给我来源链接」→ worklog 依次 `web_search`(`1796127685433`) → `live_environment`（地点没解析，报错）→ `http_request` `1796127701729` 直连 `https://api.open-meteo.com/v1/forecast?latitude=31.2304…` → `run_end success`；窗口里出现完整结果和来源链接。同一时段采样界面进程：5 条 `198.18.x.x:443`（外网，走系统代理网段）+ 4 条 `127.0.0.1:8787`（对话本身）。工具全在壳里执行，`grep search product/local_brain_gateway/` 无路由 |
| 5 | 菜单退出后进程结束、8787 放开 | 通过 | 退出：`app menu` 点「退出 OpenLumind」后 `michael-ide 49513`、`openlumind-brain 49518/49519` 全消失，`lsof -iTCP:8787` 无监听，`/health` 连不上。窗口拉回这一半后来按用户要求从合同里去掉，详见下一节 |

## 第 5 步暴露的窗口问题

`2026-12-01 20:26–20:30` 这一段里，worklog 连续出现两次 `app_start`（`1796127991410`、`1796128039215`）和两次 `restore`（`ckpt=6;mirror=6;closed=21;broken=0;tries=1`），同一进程没有重启。紧接着查窗口，`app windows` 与 `tell process "michael-ide" to count windows` 都是 0，进程仍在、8787 仍在监听；45 秒后再查，窗口又回到 `370,78`。没有崩溃报告。

也就是说：**页面在运行中重建，重建期间窗口短暂消失**。这就是交接文档里那串「11 次 app_start」的现场，也解释了「窗口滑出去」为什么用重启修不掉——滑出和重建是同一类事件的两面，重启后窗口本来就在可见位置。

触发条件还没查明。已知排除：不是空闲关闭（重建后又稳定存在 45 秒以上），不是进程退出（pid 不变），不是 WebView 崩溃（无 DiagnosticReports）。下一步要在重建前后抓 `who`：先给 `lib.rs` 的建窗路径加一行日志，或者在 `restore` 事件上报时带上调用栈。

这段还留一个没修的死代码：`lib.rs:239` 的负坐标兜底在当前路径下读不到负值，实际不会触发。要么把它挪到 `restore` 之后，要么删掉换成 macOS 侧的处理——留着会让人以为「拉回已修」。

2026-12-01 21:2x 追加：那段死代码先被删掉、换成 `on_window_event` 的 `Focused(true)` 分支，在 `6553c3e4…` 上实测能把 `-500,78` 拉到 `60,40`（坐标写成 `Physical`，Retina 上落点是一半）。随后用户说「放弃坐标改动这个问题」：`Focused` 分支已从源码整个撤掉，`on_window_event` 只剩 `Destroyed` 那一条，`cargo check --offline` 过。合同第 5 步的拉回半句一并去掉。随后已装包恢复到不含该分支的 `c5d5c5e6…`。2026-12-02 再次读取 `~/Applications/OpenLumind.app/Contents/MacOS/michael-ide`，确认其 SHA-256 与回滚记录一致。

另外记一条会让人白查半天的事：**窗口彻底不出现，多半是残留进程**。只按主进程名 `pkill -TERM` 时，`openlumind-brain` 和 WebKit 子进程还在，新起来的进程页面不加载（worklog 里没有新的 `app_start`），`count windows` 一直是 0，回滚包也不管用。`pkill -9 -f 'OpenLumind.app/Contents/MacOS'` 清干净再启动，窗口立刻回来。换包前必须这样清。

## 第 2 步暴露的两个缺陷

- **前端吞掉网关的错误文案**。`product/recon/frontend_extract/ol_bootstrap.js` 的 `request()` 在 `!r.ok` 时只抛 `'模型配置未保存 (' + r.status + ')'`，网关 body 里那句「请填写真实云端模型地址，不能使用本机网关地址」被丢弃，用户只看到「400」。第 2 步恰好是让用户填地址的地方，这条不修，填错地址的人不知道错在哪。
- **模型菜单里出现 `undefined`**。设置 → 模型管理 列表中有一行标题是 `undefined` 且开关打开，说明有一组模型没带名字。同页可见的 `magpie 自定义` 与三条 `workbuddy/*` 都正常。

另记一条不算缺陷但要知道的：客户端自己的 `settings.json`（644）里存着当前会话的网关口令（`safe()` 把它写进每条模型的 `apiKey` 和 `ai-config.apiKey`）。它不是上游密钥——上游密钥在 0600 文件里、哈希对不上；口令每次启动重新生成，重启即失效。所以影响限于「同机其他用户能读到当次的口令」，不是上游密钥外泄。

## 顺序

1. 把本文打成标签 `openlumind-baseline`。运行时已经在 `5336954`，不再单独提交。
2. （历史步骤）当时 `install_app.sh build` 从固定快照打出完整前端 + 壳 + 随包网关的包；当前改为 `src-next/` -> `dist-next/` 纯源码链，旧 `prepare_dist.sh` / `source-release` 已归档退役，不跑 `build_source_frontend.sh`（旧界面预览）。
3. 按五步做进现在这个包的壳和网关，做完一步再做下一步。对照的就是 `~/Applications/OpenLumind.app`，不编 `product/app/src`，也不在界面打包文件上再打补丁。
4. 五步都过，`version` 为 `1.0.0`（2026-12-02 已改）。
5. 再把这条分支合进 `main`（`main` 是祖先，可快进）。**此步已于 2026-12-04 完成**：`dev` 快进合入 `main` 并推送 `origin/main` / `origin/dev`（代码尖端 `5b7365d`），`main` 另有文档同步提交；已装包与 `main` 代码同源。

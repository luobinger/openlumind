# 10 OpenLumind 1.0

2026-12-01 定下的五步范围继续有效。2026-12-02 起以 OpenLumind 自己的现有窗口、功能合同和回归测试为准，停止拿旧版本和上游做参考或对照。下面的首轮验收与基线段落保留为历史记录。

## 2026-12-03 正式入口切换

五步已在源码候选窗口逐块真机验收通过（会话读取/分页/恢复、模型设置直连、流式对话、停止、真实公网搜索、退出重启），守卫 7/7、`npm test` 3965/3965、离线 428 全绿。按用户决定接受重填、直接切换：正式窗口前端已由 `product/app/source-release` 源码接管，`install_app.sh build` 从源码编出 `dist-release-source` 并用 `tauri.release-source.conf.json` 打进正式包，不再 materialize 固定快照。release 包验签通过、随包网关 `/health` 为 managed:true；已覆盖安装到 `~/Applications/OpenLumind.app`（旧包备份 `OpenLumind.app.bak-20261203-064655`）。安装版真窗口确认：源码简洁界面、15 条历史会话可读可恢复、重填模型后流式对话正常。

模型连续性按用户决定不打通：正式包原有的 4 条 workbuddy 模型（网关代发、密钥在 keyring）与源码窗口的 localStorage 直连配置不兼容，切换后需用户在窗口里重新填模型。

## 1.0 是终点，不是今天

这一节记录 2026-12-01 定合同当时的判断。现在五步已完成、版本为 `1.0.0`、正式界面来自 `source-release` 源码；下方提到「界面是 `product/app/dist`」「版本号先不动」的句子均为当时的历史状态，以本文顶部「2026-12-03 正式入口切换」为准。

1.0 完成是指下面五步在正式包里做到。正式包是 `~/Applications/OpenLumind.app`，界面由 `product/app/source-release` 源码编出（2026-12-03 起），不是 `product/app/src` 的旧窗口：

1. 打开应用，壳拉起随包网关，`/health` 是托管模式。
2. 设置里能保存一组云端地址、密钥和模型名。密钥不回显，地址不能填 `127.0.0.1:8787`。
3. 用这组模型发出一条流式对话，正文出现在窗口里。
4. 搜索由客户端自己出公网，不走网关，也不收成只能连模型地址。
5. 菜单退出后进程结束，8787 放开。

（窗口拉回原本列在这一步，2026-12-01 21:2x 用户明确说「放弃坐标改动这个问题」，已从合同里去掉。）

五步验收口径已于 2026-12-02 完成、2026-12-03 在源码接管的正式包上复验通过（第 2 步错误弹窗按用户决定免验，第 5 步只验退出与端口释放）。`product/app/package.json`、`src-tauri/tauri.conf.json` 与 Cargo workspace 版本均为 `1.0.0`；release 包内 `CFBundleShortVersionString` 已核对为 `1.0.0`。发布链为 `source-release` 源码前端加壳加随包网关。

## 源码

只改这四块：

| 块 | 路径 |
|---|---|
| 界面 | `product/app/source-release` 源码（2026-12-03 起；此前为 `product/app/dist` 固定快照） |
| 壳 | `product/app/src-tauri` |
| 大脑 | `product/local_brain_gateway` |
| 提示词、知识、技能 | `product/server` |

`product/app/src` 是旧界面源码，留在仓库里承载历史测试，退出默认打包、不删。要打开的界面由 `product/app/source-release` 源码编出。

工作区继续开在仓库根 `/Users/luobinger/projects/10.openlumind`。不新建项目目录，不把窗口切进 `product/`。构建入口和 `docker-compose.yml` 都在根上。

## 基线

分支留在 `feat/local-client-runtime`。写本文时，这次提交之前的代码尖端是 `5336954`，`main` 也指着它。早先交接说 main 落后、工作区里还有没提交的运行时，已经不对：随包网关和本地运行时在 `5336954` 里。

基线是打在包含本文这次提交上的标签 `openlumind-baseline`。不把「当前工作区」当成基线。`reference/` 里的原件不进这次提交。装好的 `~/Applications/OpenLumind.app` 就是现在要看的版本，不是回滚包。五步做完再把这条分支合进 `main`。

## 怎么打这个包

要打开的包走 `install_app.sh build`：从 `source-release` 编出 `dist-release-source`，再加壳和随包网关。固定快照 `product/release/frontend-baseline.zip` 只作历史基线，不再进入发布链。

`product/app/src` 是另一套旧窗口，不能拿它的构建替换当前应用。历史原件移出工作区后只存档，任何正常构建和运行都不读取它们。

## 明确不做

- 不把官方二进制里的 125 个模块补进壳里当完工条件。壳里现在没有、产品又用不到的模块留在 `product/recon`。用到某一个，再写进壳，并且接到界面上。
- 不做移动端、支付、钱包、邮件。
- 不追求和官方 0.14.31 的全部界面一致。也不把旧界面源码编出来当现在这个窗口。
- 不把仓库里的旧产品名、旧包名从 `reference/`、`design/` 的记录、许可证、git 历史和官方打包文件里抹掉。那些是来历。用户看得见的新界面、新安装包名、新写的文档用 OpenLumind。可执行文件名和 `package.json` 的包名仍是旧的。改名单独做，不夹在这五步里，也不做一次全库替换。

## 五步状态

`openlumind-baseline` 标签已在 `920a759` 之前打好。下表逐条记「在现在这个包里」验到哪、证据是什么。填表时间 2026-12-01 20:20，包 `michael-ide` sha256 `3dd46b45…`、随包 `openlumind-brain` sha256 `3e09120e…`。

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
2. `install_app.sh build` 打出源码前端加壳加随包网关的包。不跑 `build_source_frontend.sh`（旧界面预览）。
3. 按五步做进现在这个包的壳和网关，做完一步再做下一步。对照的就是 `~/Applications/OpenLumind.app`，不编 `product/app/src`，也不在界面打包文件上再打补丁。
4. 五步都过，`version` 为 `1.0.0`（2026-12-02 已改）。默认安装为 `source-release` 源码前端 + 壳 + 随包网关。
5. 再把这条分支合进 `main`（`main` 是祖先，可快进）。

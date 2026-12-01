# 会话日志：1.0 五步在已装包上的验收（2026-12-01 晚）

> 合同见 `design/development/10_OpenLumind_1.0.md`，五步状态表就在那份文档里，本文只记过程、
> 证据和缺陷形状。所有时间戳是 worklog 的毫秒值，进程号和 sha256 都是本轮实测。
> 结论先说：前四步过，第五步退出过、拉回只算部分成立，而且抓到一个会让窗口短暂消失的缺陷。
> 以上是 20:40 时的结论。按随后确定的合同，第五步只验退出与端口释放，已经通过；本轮最后恢复的包是 `c5d5c5e6…`，版本仍为 `0.14.7`。后文按时间记录，不把已取消项作为待办。

## 1. 验的是哪个包

`~/Applications/OpenLumind.app`，界面 `michael-ide` sha256 `3dd46b45e717…`、随包网关
`openlumind-brain` `3e09120e6477…`、`automation-server` `a1b7a62f4609…`。

顺带纠正一处旧数字：进度总览里写的 `openlumind-brain` 是 `c0e589ed…`，与当前实测不符，
是更早一版包的哈希。本轮以实测为准。

## 2. 五步各自怎么过的

| 步 | 结果 | 关键证据 |
|---|---|---|
| 1 打开、托管 | 过 | `/health`：`managed:true`、`runtime_protocol:1`、`prompts=/private/var/folders/…/_MEI0000c16e…/prompts`、`knowledge_chunks:2046`、`tools:142`；`michael-ide 49513` + `openlumind-brain 49518/49519` |
| 2 填模型、不回显、拒 8787 | 过（有缺陷） | 注册表 3 条、`upstreamBase` 指向 `127.0.0.1:3425/v1`；密钥只在 0600 的 `model-credentials.json`，注册表只有 `credentialRef`；填 `127.0.0.1:8787` → 400，注册表没被写脏 |
| 3 流式对话 | 过 | 新会话「用一句话说明什么是齿轮」→ `run_start 1796127193287`、`run_end success` 7.4 s，正文进窗口 |
| 4 搜索自己出网 | 过 | `web_search 1796127685433` → `http_request 1796127701729` 直连 `api.open-meteo.com` → `run_end success`；同时段采样到 5 条 `198.18.x.x:443` 与 4 条 `127.0.0.1:8787` |
| 5 退出与拉回 | 退出过、拉回部分 | 菜单退出后三个进程全清、8787 无监听；拉回落点 `370,78`（两次实验） |

## 3. 「拒 8787」这条怎么验的

界面上填 `http://127.0.0.1:8787/v1` + 一个模型名，点「添加」→ 弹「模型配置未保存 (400)」，
`custom-models.json` 里三条原样、`active` 没变。

因为界面只显示状态码，具体理由得从源码那头拿：给 `keyring` 打桩后直接调
`models.update_model()`（环境 `OPENLUMIND_MANAGED_RUNTIME=1`、注册表指向临时目录），
抛 `ValueError: 请填写真实云端模型地址，不能使用本机网关地址`。

这条链路里有个真实缺陷：`product/recon/frontend_extract/ol_bootstrap.js` 的 `request()`
在 `!r.ok` 时只抛 `'模型配置未保存 (' + r.status + ')'`，网关 body 里那句中文被整个丢掉。
第 2 步恰好是让人填地址的地方，填错的人只知道「400」。

## 4. 「搜索自己出网」的运行态证据

采样脚本在 `terminal` 里对界面进程每 0.4 s 记一次 `lsof`，覆盖搜索窗口期，得到：

```text
198.18.0.1:50389 -> 198.18.2.114:443
198.18.0.1:50363 -> 198.18.0.175:443
198.18.0.1:50362 -> 198.18.4.128:443
198.18.0.1:50361 -> 198.18.4.130:443
198.18.0.1:50360 -> 198.18.4.129:443
127.0.0.1:*     -> 127.0.0.1:8787   （四条，对话本身）
```

`198.18.x.x` 是 macOS 给网络扩展/代理的虚拟网段，五条 443 是客户端自己的公网连接。
网关侧 `grep -rn search product/local_brain_gateway/` 没有任何路由，搜索不可能经过它。

注意这条验收里看到的实际路径不是「先用 web_search 再总结」那么顺：`web_search` 之后
`live_environment` 报「地点未解析」、没查到天气，模型改用 `http_request` 打 Open-Meteo
才拿到数据。功能是通的，但天气这条路的工具选择绕了一下，记在这里备查。

## 5. 窗口问题（本轮的真正收获）

20:26–20:30 之间，同一个进程 `86635` 没有重启，worklog 里却连着出现：

```text
1796127991410 app_start 0.14.31
1796127992247 restore  ckpt=6;mirror=6;closed=21;broken=0;tries=1
1796128012796 toast    已连接 6 个 MCP 服务，发现 66 个工具
1796128039215 app_start 0.14.31
1796128040150 restore  ckpt=6;mirror=6;closed=21;broken=0;tries=1
1796128062007 toast    已连接 6 个 MCP 服务，发现 66 个工具
```

紧接着查窗口，`app windows` 返回 `[]`，`tell process "michael-ide" to count windows` 也是 0；
进程在、8787 在监听、`/health` 正常；45 秒后再查，窗口回到 `370,78`。没有 DiagnosticReports。

这就是交接文档里那串「11 次 app_start」的现场。它同时解释了另一个旧现象：为什么「窗口滑到
负坐标」用重启修不掉——重启后窗口本来就在可见位置，滑出和重建是同一类事件的两面。

已排除：不是空闲关闭（之后稳定存在 45 s 以上）、不是进程重启（pid 不变）、不是 WebView 崩溃
（无崩溃报告）。**触发条件仍未查明**，下一步要在 `restore` 上报时带调用栈，或者给建窗路径加日志。

顺带留一处死代码：`product/app/src-tauri/src/lib.rs:239` 的负坐标兜底，在「建窗时读位置」这个
时机读不到负值（负坐标的恢复发生在之后），所以它不会触发。实测两次（`-1140,300`、`-500,78`）
重启都落在 `370,78`，不是它写的 `(120,80)`。要么挪到 `restore` 之后，要么删掉，别留着让人
以为已经修好。

## 6. 这一轮没做

- `product/app/package.json` 仍是 `0.14.7`。五步里的第五步只有一半成立，按合同不改版本号。
- 没有合 `main`，分支仍在 `feat/local-client-runtime`。
- 三处缺陷都只记录，没有动手改：前端吞错误文案、模型列表里那一行 `undefined`、窗口重建。
  前两个改的是 `dist` 里的 JS，要重跑 `prepare_dist.sh` 再打包；第三个要先查清触发条件。三件事
  一次性重打包比现在逐个改、逐个重验省事。
- 那组 `workbuddy/*` 模型的 `upstreamBase` 是本机 `3425` 的 magpie 代理，不是云端域名。合同写的是
  「云端地址」，验收时按「不是 8787 自指」这一条判过；要不要在 1.0 里要求必须是公网域名，
  留给下一轮定。

## 7. 验收之后动过的两处（待装包验证）

1. `product/recon/frontend_extract/ol_bootstrap.js` 的 `request()`：失败时读 body 的 `detail`
   拼进文案。改前只抛 `'模型配置未保存 (400)'`；改后是
   `'模型配置未保存 (400)：请填写真实云端模型地址，不能使用本机网关地址'`。语法检查过了，
   `prepare_dist.sh` 已把新版本拷进 `dist/assets/ol_bootstrap.js`（42618 字节，`cmp` 一致）。
2. `product/app/src-tauri/src/lib.rs:236` 的建窗链上试过 `.on_page_load(...)`：页面每次加载完
   复核 `outer_position()`，负坐标就 `set_position(120,80)`。`cargo check --offline` 能过，
   装进包后**窗口直接没了**：20:40:47 页面照样发出 `app_start`（说明 JS 跑完了），但 1 分半里
   `app windows` 和 `tell process "michael-ide" to count windows` 都是 0；回滚到 `3dd46b45…`
   旧包，同一个位置立刻出现窗口（370,78）。所以问题出在这段回调上，已经从源码撤掉，
   包也回滚了。
3. 换成建窗链上的 `.on_window_event`：只在 `WindowEvent::Focused(true)` 且窗口是 `main`
   时复核 `outer_position()`，负坐标拉回 `(120,80)`。点 Dock 图标、点窗口都会走到这里，
   而那时窗口已经拿到 macOS 恢复后的位置。原来 `build()` 后那一次兜底是死代码（两次实测
   都读不到负值），一并删掉，只留这一处。`cargo check --offline` 过（4.4 s，只有三个未用
   依赖的 warning）。

4. 中途窗口一度彻底不出现：`app windows` 和 `count windows` 都是 0，回滚旧包也不管用。
   最后定位到**残留进程**：一路只用 `pkill -TERM` 按主进程名杀，`openlumind-brain` 和 WebKit
   子进程还活着；新进程起来后页面不加载（worklog 里没有新的 `app_start`），窗口对象干脆不存在。
   `pkill -9 -f 'OpenLumind.app/Contents/MacOS'` 清干净再启动，窗口立刻回到 370,79。
   以后换包前先 `pkill -9` 整个包路径，不要只按主进程名 TERM——这也解释了之前几次
   「窗口消失」为什么重启修不好。
5. 按用户 2026-12-01 21:0x 的「这个问题解决不了就先搁置，时间太久了」，窗口拉回先停下：
   机制在 `6553c3e4…` 上验过一次（`-500,78` → `60,40`），但坐标单位用了 `Physical`，
   落点是一半；源码已改成 `Logical`，还没打包装过。包最后停在 `6553c3e4…`。
6. 随后用户说「放弃坐标改动这个问题」，就直接撤了：`on_window_event` 里的 `Focused(true)`
   分支整段删掉，只剩 `Destroyed` 那一条，`lib.rs` 里不再有任何 set_position；
   `cargo check --offline` 过（4.63 s，只有三个未用依赖的 warning）。合同第 5 步的
   「窗口若再滑出屏幕，拉回必须在现在这个包里」一并去掉——这一条不再是 1.0 的范围。
   没有重打包（那是三分半的构建），直接把包换回上一版 `c5d5c5e6…`（有错误文案补丁、不含坐标分支）：
   `pkill -9` 清干净后启动，窗口在 `370,79`，`/health` 返回 `status:ok`。包和源码现在是一回事了。

第 1 条已经装进 `c5d5c5e6…` 并在窗口里看过：新包启动后窗口正常出现在 370,78，说明窗口消失
就是 `on_page_load` 那段回调干的，撤掉就好。还差两项实测：填 `127.0.0.1:8787` 时弹窗里那句
中文（用户在应用里，后台点击被 `USER_ACTIVE_IN_APP` 拦下，得等他不用的时候走一遍）；第 3 条
装进去以后，把窗口设到负坐标、点一下 Dock 图标，看是不是回到 `(120,80)`。

`undefined` 那一行没定位到根因。查过 localStorage：模型列表（`custom:*` 三条）都带着
`group: 'magpie'`，15 条 `ep_*` 是经验记录、跟模型菜单无关，云端模型缓存只有一条。分组名的
渲染走 `models.group.toggle`（`{name}` 插值），要确定是哪个分组的 name 为空，得在设置页里
直接看那一行，或者给渲染加调试输出——压缩代码里追这个不划算，先记着。

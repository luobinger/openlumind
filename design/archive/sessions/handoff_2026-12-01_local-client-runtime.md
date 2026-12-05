# 交接：随包网关与窗口验收（2026-12-01）

> 新对话先读本文，再读 `design/status/session_log_2026-12-01_round2.md` 和 `.mrdayone/verify.md`。
> 本文只记**还没提交**的本地化运行时，以及 2026-12-01 窗口验收停在哪。提示词 v3、71 技能、内容资产已经由 `7f101e8` 之前的提交归档，不要重做。
> **本文是 11:19 的状态，已经落后**：当天下午填模型落地、窗口里能发中文、MSE 错误路径修复在
> `design/status/session_log_2026-12-01_model_provisioning_and_mse_errors.md`；晚上修掉「每开新会话发请求
> 弹一次钥匙串授权」，上游密钥从钥匙串改到 0600 本地文件，见
> `design/status/session_log_2026-12-01_keychain_prompt_fix.md`。以最新那份为准。

## 一句话

分支 `feat/local-client-runtime`（HEAD `7f101e8`）上，随包网关已经装进 `~/Applications/OpenLumind.app` 并在听 `127.0.0.1:8787`。云端模型表单、流式对话、客户端自己出网的搜索、菜单退出，都还没在窗口里做成。这些运行时改动**没有提交**。

> 更正（2026-12-01 晚）：上面这批运行时改动已经由 `5336954` 提交进本分支，下面「工作区里还没提交的是什么」那一节同样已作废，判断当前状态用 `git status`。

`session_log_2026-12-01_round2.md` 把未提交文件说成「另一分支 / main」。不对。那些文件就在**当前这条分支的工作区**里，不是 main。main 当时停在 `350c279`，没有 origin/main，也没有这条分支缺的提交。

## 现在机器上是什么

2026-12-01 11:19 查过：

- 界面进程 `37109`：`~/Applications/OpenLumind.app/Contents/MacOS/michael-ide`。标识 `ai.openlumind`。不要再 `open -n` 构建目录里的包，否则又是两个同名应用。
- 网关进程 `37115`：同包里的 `openlumind-brain`。`/health` 为 `managed:true`、`runtime_protocol:1`、`prompts` 在 `_MEI…/prompts`，不是 Docker 的 `/app/prompts`。`tools` 仍是 142。
- 旧容器 `openlumind-local-brain` 状态 `Exited (0)`，大约 11:19 往前两个小时。8787 被随包网关占着。用户说过测完要恢复这个容器；窗口验收没做完，所以还没恢复。下一轮要恢复时，先停随包网关（不要点正在生成的会话），再 `docker start openlumind-local-brain`，用 `/health` 里的 `prompts:"/app/prompts"` 确认是旧容器，不能只看 HTTP 200。
- 主窗口会自己滑到 x 为负（见过 -1576、-1536、-1168）。用辅助功能设回 (200, 80) 后，不到一秒又被改回去。只有把进程激活到前台时，窗口才会短暂出现在主屏上。点屏幕下半部分，窗口经常再次滑出左边。
- OpenLumind 和 Mr. Day One 是两个应用。后者是 `/Applications/Mr. Day One.app`，标识 `ai.devin.ide`。不要点它，也不要改它的权限项。

## 工作区里还没提交的是什么

已在源码里、装进过当前这个 App 的：

- `product/app/src-tauri/src/local_brain.rs`：App 打开时拉起随包网关，令牌只活在进程里，搜索和外部地址不加这张令牌。退出时关 stdin，网关跟着停。
- `product/app/src-tauri/src/lib.rs`：启动网关之后再创建主窗口。2026-12-01 又加了一处：创建后如果窗口坐标是负的，拉到 (120, 80)。`cargo check --manifest-path product/app/src-tauri/Cargo.toml --offline` 通过。**正在跑的包是这次改动之前装的，没有这处拉回。**
- `product/local_brain_gateway/runtime.py`：托管模式下除 `/health` 和公钥外，请求要带 `x-openlumind-token` 或等值的 Bearer。没有令牌返回 401 `local_runtime_unauthorized`。
- `product/local_brain_gateway/credentials.py`：**2026-12-01 晚已改**——上游密钥存 `~/Library/Application Support/ai.openlumind/model-credentials.json`（0600 原子写），不再走钥匙串；`MacOSKeychain` 只在文件缺引用时读一次旧条目做迁移。原因是 onefile 网关每次解包到新的 `_MEIxxxx` 副本，钥匙串 ACL 记不住这个身份，每发一次请求弹一次授权框。详见 `session_log_2026-12-01_keychain_prompt_fix.md`。
- `product/local_brain_gateway/models.py`：托管模式下自定义模型必须填真实云端地址，不能填 `127.0.0.1:8787`。注册表只存 `credentialRef`，密钥在上一行那个文件里，列表接口不回显密钥。
- `product/scripts/install_app.sh`：`build` / `install` / `verify` / `rollback`。安装目标 `$HOME/Applications/OpenLumind.app`，期望签名 `Lumind Local Signing`。
- 前端补丁在 `product/recon/managed_bootstrap/` 和 `ol_bootstrap.js`。改发布包必须走 `prepare_dist.sh`，不要只改 `dist`。

方案原文：`design/architecture/OpenLumind客户端本地化与联网搜索执行方案.md`（未跟踪）。联网搜索仍由客户端自己出公网，不能收成只准连模型地址。

`reference/open-vetta/` 是未跟踪的参考树，不属于这次运行时改动，不要把它扫进提交。

## 窗口验收停在哪

做成了的：

- 只开已安装的那一个 App 时，`/health` 是随包网关。
- 设置能用菜单「设置…」或 `cmd+,` 打开。侧栏「模型管理」能进，但那是「选哪些模型显示」的列表，里面已有分组 `magpie 自定义`。不是填写对接地址和密钥的表。
- 输入框上的模型名能点开菜单，底下有「自定义模型」。

没做成的：

- 「自定义模型」和输入框叠在一起。点那一行，点到的是输入框，菜单关掉，表单没有出来。所以没有保存过一组云端地址和密钥，也没有发出去一条流式对话。
- 客户端自己出公网的搜索没有试过。
- 菜单「退出」有一次回执成功，进程没退。`lib.rs` 里 `ExitRequested` 会 `prevent_exit`，三秒后再 `process::exit`。那次没确认是菜单没进这条路径，还是三秒清理没跑完。不要把「回执成功」写成「进程已退出」。
- 关光所有窗口后进程还在，没有 Reopen 时再建窗口。
- 本机接口验收要用运行令牌。令牌只在进程环境里，不落盘。当时 `ps` 被沙箱拒绝，没有读到令牌，接口返回 401。

## 下一轮按这个顺序做

1. 不要先合 main。main 上没有这条分支缺的东西。
2. 先做窗口验收，不要加功能。开的是 `open "$HOME/Applications/OpenLumind.app"`。正在生成的会话不要点，另开一场。
3. 负坐标拉回要先生效，得重新 `bash product/scripts/install_app.sh build` 再 `install`。不重建的话，正在跑的包还会把窗口滑出屏幕。
4. 验收时：保存一组云端模型并发一条流式对话；确认搜索是客户端自己出公网；菜单退出后进程真结束、8787 放开。
5. 验收完再 `docker start openlumind-local-brain`，核对 `/app/prompts`。
6. 冻结包还没打进 v3 提示词和 71 技能。缺口和修法在 `design/architecture/冻结论_自包含网关需打包v3提示词与71技能.md`。那是验收之后的事，不是这一轮窗口验收的替代。

## 不要重做

- 提示词 v3、71 技能、手册和外部资产：已提交，见 `session_log_2026-12-01_round2.md`。
- 全量 `npm test` 此前 2670 通过 / 2 失败（旧工作流路径、`dist-src` 被源码扫描计入）。实施前就有，本轮没改那些守卫。

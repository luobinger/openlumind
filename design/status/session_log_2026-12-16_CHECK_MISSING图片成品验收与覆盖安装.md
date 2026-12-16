# 2026-12-16 图片成品验收修复 CHECK_MISSING 误报与覆盖安装

## 根因

生成天气卡片时，AI 先写临时 HTML，再导出 PNG 并清理临时 HTML；系统按"写入"与命令回执统计了 4 次工作区变更，但只认编译、测试、语法检查与网页预览证据。实际执行的 `sips`、`view_image`、`python3 -c "PIL … verify()"` 三条校验均不构成验证证据，账本 0 条通过记录；两次自动补救又重复同类检查，最终以 `CHECK_MISSING` +「已达到本次自动补救上限」结束。本机会话库 run 64（2026-12-16 10:29:52–10:31:42，109.8 秒）与截图一致；天气 PNG 实际为 2160×2880 RGB、完整可解码。

## 修复（仅图片成品验收）

- 桌面端新增 `product/app/src-tauri/src/agent_runtime/artifacts.rs`（`agent_artifact_probe`，注册于 `lib.rs`）：以已保存会话 + 窗口 + 工作区校验为作用域；在首次可能写入前对有界工作区取元数据基线，收尾/勾选任务时对比真实净变化。仅当本轮净变化全部是非空且通过完整解码的 PNG/JPEG（校验 IEND/EOI、像素尺寸与解码）时返回 `verified` 并附相对路径、字节数、sha256、宽高；存在源码/未知/删除旧文件为 `mixed`，文件损坏为 `invalid`，无变化为 `empty`，扫描超限或失败为 `unavailable`（回退原验收规则）。不进入 `.git`、`.lumind`、`.mrdayone`、`.openlumind`，不因这些目录存在于工作区而放弃扫描。
- 发布前端：`product/release/frontend/ol_context_wave3.js` 把宿主 `invoke` 接到 `agent_artifact_probe` 并传入 `runtimeFor.probeArtifact`；`agent/runtime.js` 管理一次运行的单根基线、收尾/勾选两处异步复验、并发与修订检查以及结束后释放；`agent/decision.js` 以独立 `artifact` 证据记录本轮修订的文件摘要，损坏返回 `ARTIFACT_MISMATCH`，文件变化使旧记录失效，不退让用户明确必检项、测试失败或未验源码。
- 回归：`product/app/test/agent-runtime-evidence.test.mjs` 新增天气卡片用例（临时 HTML + 三个合成回执 + sips/PIL 成功 → 成品通过；截断、混改、空结果、不可用不得通过；明确 `npm test` 失败不得被图片替代）；四个旧宿主模拟 invoke 只忽略新只读命令 `agent_artifact_probe`，日记断言不变。`artifacts.rs` 内含真实 PNG 正反例测试与 `#[ignore] weather_dist_journal` 跨层联调（隔离 SQLite + 正式 dist + 管道替代 WebView）。

## 验证（本轮实测）

- 旧实现先红：新增天气用例在修改前报 `CHECK_MISSING … 已达到本次自动补救上限`。
- 真实文件：以 `$HOME/workplace/05-产出/图像/潍坊天气-20261216/潍坊天气卡片-openlumind-20261216.png` 副本跑 Rust 用例，返回 `verified`（`bytes: 7433928`、`sha256: a32f45cf5a55787eab13d20400be3cd332292ccc1e4180fd3f418c9c62c8fbd2`、`width: 2160`、`height: 2880`）；截断副本返回 `invalid`，改源码返回 `mixed`。
- 发布链路联调：`weather_dist_journal` 使用隔离会话、临时项目和真实 SQLite，经 dist 宿主调用文件校验，勾选任务与收尾均通过，关闭重开数据库后 `outcome=success`，读回的成品指纹与原 PNG 一致；断开 `probeArtifact` 时原报错重现。
- 回归：`node --test product/app/test/agent-runtime-evidence.test.mjs product/app/test/wave3-context-host.test.mjs` 92 pass / 0 fail / 1 skipped；`npm test` 4139 项中 4138 pass / 0 fail / 1 skipped；`cargo test --locked --lib agent_runtime::` 15/15；`cargo test --locked --lib agent_runtime::artifacts -- --include-ignored` 2/2；`bash product/recon/run_offline.sh` 127 files / 1009/1009 Python + 19 Node = 1028/1028 ALL GREEN；`bash product/scripts/prepare_dist.sh --check` exit 0。
- 全量 Rust 另有 3 项与本次改动无关的既有失败（`machine::tests::read_actions_return_ok_and_text`、`mobile::tests::macos_full_xcode_exposes_coresim_when_xcode_installed`、`shell_env::wave2_shell_tests::zshrc_timeout_reaps_its_background_process_group`），本次按要求未修改。

## 打包、覆盖安装与真机冒烟

- `bash product/scripts/install_app.sh build` exit 0（release `.app`，bundle `ai.openlumind` / `Lumind Local Signing`，`test_bundled_host` 3/3）；`install` exit 0；`verify` ok。回滚点 `OpenLumind.app.bak-20261216-112638`（上一包 `lumind-ide` `e76598473a360914bc2ba6ef7b8475ce4071eeb44e0835340e172c1615fd188e` / `openlumind-brain` `f171aa4a…`）。
- 新已装 `lumind-ide` sha256 `8393c0c647e370092340f98bf296ed8d756e588e47fde07d8b06795055b49a3f`（`8393c0c6…`）；`openlumind-brain` `763aa3d98b41abd0d50eb5b83875f53665ccc2049a1cfc320c6b0befdc6aa888`（`763aa3d9…`）；`automation-server` `cf48b465…`；`openlumind-browser-host` `c8f426c3…`。已装二进制包含 `agent_artifact_probe`；`--check-resources` 1624 文件 / 116 技能 / 92 工具 / 2046 知识块 / `resource_version` `0e2b1f9a…`。
- 真机：退出旧应用后覆盖安装并启动 `~/Applications/OpenLumind.app`，主窗口 `workplace — OpenLumind` 正常出现（app windows）；`/health` HTTP 200（`status: ok`、`managed: true`、`runtime_protocol: 1`、`tools: 92`、`tools_legacy_v3: 144`、`knowledge_chunks: 2046`、`version: 0dc6858f668a08c5`、`pid: 84598`）；无令牌 `GET /api/custom-models` HTTP 401。`crash.log`（216 行 / 5307 B）与 `crash-events.jsonl`（138 行 / 9749 B）最后修改 11:16:09，早于 11:26:38 的安装与启动，本次零新增。
- 源码：本轮 7 个文件改动仍在 `feat/skills-delivery-bundle` 工作区（未提交、未推送）；`dev` / `main` 未触碰。已装源码差集为「`3a207e8e` + 图片成品验收未提交工作区改动」。

## 2026-12-16 追加：根因修复与验收（仅源码）

源码 c77cbb6b + 本地根因修复规则与验收改动；本轮未覆盖安装。已装基线仍为 3a207e8e + 图片成品验收修复。

五种主模式及两种子代理的网关请求各带一份规则，辅助分类不附加。修正旧资源软链定位、带键系统消息恢复和压缩交接。前端全量 4144 通过、1 跳过，修复验收 62/62，网关 346/346，Responses 23/23。发布前端使用真实 Node 测试进程复现：失败后修改，语法检查及仅原场景单例通过时均未放行，同目录回归通过后才验收。改换目标后不能沿用旧复现证据。

依赖修复意图识别和测试回执；未做桌面安装包、真实模型和跨重启实测。 测试数量不证明业务相关性。

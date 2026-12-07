# 严格测试报告（2026-12-07）

本轮实测，数字全部取自本轮命令的退出码与输出，未抄 `design/status/current.json` 的历史记录。
约束：只跑测试与只读校验，不修改源码。

## 一、基线与源码未改验证

- HEAD：`acbbfb6c3a2bbd90378ea08df0a622b5214dfe89`
- `git status --porcelain | shasum -a 256`：
  - 跑前 `3fb8265605e74eb81538e19d6c67d3c0f2759d954809acfa87d1461c95ec0358`
  - 跑后 `3fb8265605e74eb81538e19d6c67d3c0f2759d954809acfa87d1461c95ec0358`
- 未提交改动项：跑前 139，跑后 139

结论：所有测试与校验跑完，源码一个字未动；测试过程中出现的 `.frontend-*`、`.build/tmp*` 等均为命令中途建删的临时文件，结束时已不在。

## 二、通过的项目（标准门禁，六套全绿）

| 项目 | 命令 | 结果 |
| :--- | :--- | :--- |
| 前端全量 | `cd product/app && npm test` | 3998 passed / 0 failed，耗时 51.04s |
| 桌面壳 Rust | `cd product/app/src-tauri && cargo test --locked --lib` | 748 passed / 0 failed / 19 ignored，14.19s |
| 自动化框架 | `cd product/app/automation-framework && cargo test --locked --lib` | 94 passed / 0 failed / 13 ignored，2.30s |
| server prompts 子集 | `cd product/server && cargo test --locked prompts` | 134 passed / 0 failed / 1039 filtered，0.72s |
| 离线全套门禁 | `bash product/recon/run_offline.sh` | 108 文件，638/638 Python 断言，node 19，合计 657/657，ALL GREEN |
| dist 只读校验 | `bash product/scripts/prepare_dist.sh --check` | OK，dist is buildable（--check 不写盘） |

## 三、唯一红灯：server 全量 cargo test

命令：`cd product/server && cargo test --locked`

结果：`1164 passed; 7 failed; 2 ignored; 0 filtered out; finished in 2.44s`

7 条真实断言失败（均带明确 left/right，非环境问题）：

1. `models::cache_price_tests::explicit_cache_prices_used`（models.rs:22338）
   显式缓存价格：期望 2，实得 1。
2. `models::michael_compression_wiring_tests::exact_history_is_injected_between_summary_and_recent_tail`（models.rs:22871）
   逐字历史注入位置错：实得 `当前问题`，期望 `<history-evidence>src/auth.rs:42 JWT_TTL=3600</history-evidence>`。
3. `models::michael_compression_wiring_tests::检索块必须排在逐字尾部之后`（models.rs:22751）
   最后一条逐字尾巴被检索块顶掉：实得 `检索命中：第 9 步查到的完全是另外几段`，期望 `第 8 步的工具结果，很长的一段内容`。
4. `route_endpoints::tests::the_uniqueness_criterion_is_wired_in_all_three_places`（route_endpoints.rs:3501）
   新建出口没有指纹，全部空指纹，同址同密钥挡不住。
5. `route_endpoints::tests::前端发的每个字段后端都认识`（route_endpoints.rs:5937）
   前端发了后端不认的 `price_currency` 字段，serde 默认忽略，会静默丢掉。
6. `route_endpoints::tests::the_cost_ratio_is_never_worded_as_a_discount`（route_endpoints.rs:4961）
   进价倍率被说成「折」，但倍率可以大于 1。
7. `knowledge::design_share_guard::retrieval_quality_does_not_regress`（knowledge.rs:1302）
   该沉默时塞噪音从 12 涨到 13/14；14 条建站类提问里 13 条被塞进 mrdayone 知识块。

### 口径说明

根 `AGENTS.md` 的标准回归命令里没有 server 全量 cargo test，`current.json` 记的 server 数字是 prompts 子集 134/134。把这 7 条单独跑出来，是因为额外跑了 server 全量——它们被 prompts 子集的 filter 过滤掉了。所以「全门禁全绿」在标准门禁自己定义的范围内成立，但不等于 server crate 全绿。

7 条里与本轮主题（提示词注入、工具调用）沾边的只有第 7 条（知识检索误伤回归）；其余 6 条在 models 缓存定价/压缩注入与 route_endpoints 前后端契约，属于不同模块。根因未深挖——本轮只测不改。

## 四、提示词/工具审计（上一阶段只读检查的结论，供对照）

- v3 提示词装配接在 `brain.py` 的 Anthropic / OpenAI 两条真实请求路径上，不是死代码。
- `images` 模块双端旗标断链：客户端 `_ideSemanticProfile()` 与服务端 `IDE_SEMANTIC_PROFILE_FLAGS` 都不认 `images`。
- `rule_leverage.tail.tools` 仍含默认 87 工具目录不存在的 `capture_start`（只有 `capture` + `action:start|flows|stop|replay`）。
- 正文残留旧工具名：`agent_core.txt` 的 `run_in_terminal`/`run_cmd`、`memory.txt` 的 `remember`、`images.txt` 里的 `images` 工具说法（首条已改 `generate`）。
- `prompts.rs` 工具名守卫仍读旧 144 目录 `tools.json`，不能证明默认 87 目录可调。

## 五、测试日志

以下为临时目录，几天不动会被系统清掉，仅作本次追溯：

- `npm-test.log` / `cargo-app.log` / `cargo-auto.log` / `offline.log`
- 目录：`/var/folders/xv/qlc_052s45d0kt3tdq8gz0lh0000gn/T/mrdayone-scratch/mxcqwvfi34ba/`
- server 全量未成功 tee，7 条失败详见本报告第三节。

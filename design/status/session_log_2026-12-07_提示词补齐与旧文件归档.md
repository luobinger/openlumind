# Milestone Session Log — 提示词工单 A/B/C/D/G 补齐、旧文件归档与发布构建（2026-12-07）

- **日期**：2026-12-07
- **分支**：改动在工作区，已切回 `dev`（`acbbfb6`）。`feat/prompt-parity` 与 `feat/tool-parity-audit` 已删除。这些改动尚未提交。
- **已装包**：`~/Applications/OpenLumind.app`，`lumind-ide` `31d46a95972556db9b99912c06ed04e105019bb86c1deebc45a0329a14848c4e`。回滚点 `OpenLumind.app.bak-20261207-113324`（上一包 `34a2510c…`）。
- **随包资源**：`--check-resources` 报 `1516` 文件 / `2046` 知识块 / `89` 内置技能 / `87` 聚合工具（`tools_legacy_v3: 144`，`tools_v2: 142`），资源版本 `af8190cd62e523c5b244ec2180a42f7559ab75be3d953ce81dd6828955062ffe`。包内 PyInstaller 归档含 `prompts_v3/rule_leverage.txt` 与 `prompts_v3/reader_state.txt`，不含旧 `prompts_v3/agent.txt`。

## 1. 目标与评审结论

对照 [14_交给执行Agent的完整工单.md](../development/14_交给执行Agent的完整工单.md) 核实：
- **工单 E（`test_flow`）与工单 F（`workflow`）** 已在工作区完成落地并实测通过，不重做。
- **既有基线隐患**：`product/app/test/semantic-profile.test.mjs` 仍断言旧 5 项 `core` 数组（漏掉此前已加入的 `reader_state`），导致 `npm test` 存在 1 条失败（3997/3998）。
- **工单 C 实测修正**：5 个旧提示词文件虽不在运行时图里，但被 `product/app/test/prompt-coverage.test.mjs` 与 `product/app/test/logic.test.mjs` 直接读取，必须在 `git mv` 归档的同时迁移测试断言。

## 2. 本轮改动

1. **工单 A：规则博弈（`rule_leverage`）**
   - 新建 [rule_leverage.txt](../../product/server/prompts/rule_leverage.txt)：四步判定法（先读一手规则 → 分离纸面规定与实际执行 → 给出 2–3 条性质不同路线并标注「合规巧用 / 脆弱依赖 / 封号红线」→ 明写代价与回退），限定单机自用边界（排除多租户/计费套利），严守 `system_invariants` 权限闸与反人机验证红线。
   - 在 [prompt_graph.json](../../product/server/prompts/prompt_graph.json) 注册 `rule_leverage`：`head.flags` 挂 `["research", "network_capture"]`，`tail.tools` 挂 `["http_request", "capture", "capture_start"]`，并暴露 `pull` 至 [tools.json](../../product/server/prompts/tools.json)、[tools_01431.json](../../product/server/prompts/tools_01431.json) 与 [tool-catalog.js](../../product/app/src/agent/tool-catalog.js) 的 `load_guide` 描述。
2. **工单 B：纠错方式**
   - 并入 [agent_core.txt](../../product/server/prompts/agent_core.txt) 的 `# Delivery discipline` 末尾（不另增 `core` 模块头，不与 `truth_core` 重复）：明确仅在影响代码/结论/决定时纠正、一次说清不写道歉长文、追问「are you sure?」不等价于错误先核对再直答、 settled mistake 不跨轮重提、纠正后直接继续工作。
3. **工单 C：归档 5 个旧提示词与守卫迁移**
   - 将 `agent.txt`、`agent_lite.txt`、`design_system.txt`、`ui_design_flow.txt`、`ui_design_guide.txt` `git mv` 至 [design/archive/prompts/](../archive/prompts/)，并更新 [design/archive/README.md](../archive/README.md)。
   - 更新 [prompt-coverage.test.mjs](../../product/app/test/prompt-coverage.test.mjs)（移除已归档条目并新增防回流断言）、[logic.test.mjs](../../product/app/test/logic.test.mjs)（将 `prompt rescue` / `maintainability` 守卫迁移到活版本 `agent_core` / `answer_core` / `writing`）、[semantic-profile.test.mjs](../../product/app/test/semantic-profile.test.mjs)（补入 `reader_state`）。
   - 在 [test_prompt_graph_v3.py](../../product/recon/prompts_v3/test_prompt_graph_v3.py) 新增 `test_rule_leverage_routing_and_safety_boundaries` 与 `test_correction_discipline_in_agent_core`，并完成两条变异验证（摘除 `research` 旗标、摘除 `Correction discipline` 行均即时报红）。
4. **工单 D & G：前端 `dist` 同步与安装包构建（未覆盖安装）**
   - 执行 `bash product/scripts/prepare_dist.sh && bash product/scripts/prepare_dist.sh --check` 与 `bash product/scripts/install_app.sh build`。
   - 通过 `PyInstaller.archive.readers.CArchiveReader` 与 `--check-resources` 实证新构建二进制已打入 `prompts_v3/{reader_state,rule_leverage,images,agent_core}.txt` 且不含旧 `agent.txt`（`strings` 因 PyInstaller zlib 压缩呈 0）。

## 3. 实测验收表

| 检查项 | 命令 | 实测结果 |
|---|---|---|
| 前端与壳 JS 测试 | `cd product/app && npm test` | **3998 passed / 0 failed** |
| 桌面壳 Rust 测试 | `cd product/app/src-tauri && cargo test --locked --lib` | **748 passed / 0 failed / 19 ignored** |
| 自动化框架 Rust 测试 | `cd product/app/automation-framework && cargo test --locked --lib` | **94 passed / 0 failed / 13 ignored** |
| 87 工具逐个调用 E2E | `cd product/app && node test/e2e/tool_parity.mjs` | **ok=47, map-empty=7, desktop-only=31, interactive=2, reported-failure=0** |
| 离线全套门禁 | `bash product/recon/run_offline.sh` | **108 files, 636/636 python, 19 node, 655/655 ALL GREEN** |
| v3 图与 Rust Oracle 一致性 | `test_prompt_graph_v3.py` & `test_rust_oracle_parity.py` | **16/16 passed** & **1/1 passed**（逐字节一致） |
| 打包出包与资源核验 | `install_app.sh build` + `--check-resources` | **构建签发通过**（`lumind-ide` `31d46a95…`，`1516` 文件 / `87` 工具），`reader_state`/`rule_leverage` 在包内 |

## 4. 覆盖安装（2026-12-07 11:33）

用户授权后执行 `bash product/scripts/install_app.sh install`。安装前核对：产品源码没有晚于构建（2026-12-07 11:10:45）的修改，构建包 `lumind-ide` 已是 `31d46a95…`。

| 检查项 | 实测 |
|---|---|
| `install` 验签 | `ai.openlumind` / `Lumind Local Signing`，`codesign --verify` 通过 |
| 已装 `lumind-ide` SHA-256 | `31d46a95972556db9b99912c06ed04e105019bb86c1deebc45a0329a14848c4e` |
| 回滚点 | `~/Applications/OpenLumind.app.bak-20261207-113324`（清理脚本只留这一份，已删 `OpenLumind.app.bak-20261207-070903`） |
| 启动 `/health` | `status: ok`，`managed: true`，`runtime_protocol: 1`，`tools: 87`，`tools_legacy_v3: 144`，`knowledge_chunks: 2046`，`pid: 88290`。进程路径是已装包里的 `openlumind-brain`，监听 `127.0.0.1:8787` |

本轮没有重跑 `npm test` / `cargo test` / `run_offline.sh`。上表第 3 节的门禁是构建前的实测，之后没有再改产品源码。

## 5. 仍不做 / 未做

- **明确不做**：`api_keys`、`relay`、`devices`、`mobile`、`plugin`、`smart_routing`、`teach`。`tool_call_results.json` 里这 7 个仍是 `map-empty`。
- **真模型对话抽检**：未调付费上游对工单 A/B 做实网采样。装配、Rust Oracle 字节一致性和变异守卫已覆盖结构，没有覆盖模型实际措辞。
- **Git**：本轮源码与交接文档已合入 `dev`（见 `git log -1`）；**未 push** `origin/dev`。已装包仍为 `31d46a95…`，与提交时出包树一致。

# 2026-12-17 `feat/skills-delivery-bundle` 合入 12 个提交与图片成品验收修复收口

> 同日官网补充：`website/` 接入 A 版折纸翠鸟、笔记清单、产品场景与模型隐私指南。官网生产构建通过，浏览器已下载示例清单。仅本地预览。

> 分支：`feat/skills-delivery-bundle`（隔离合并分支 `kettu/12-featskillsdeliverybundle-2`，基线 `1aec5cd3`）；未改动 `dev` / `main`，未 `git push`，未重装 `~/Applications/OpenLumind.app`。

## 本轮完成内容

1. **三方语义合并与冲突收口**：
   - 将 `1aec5cd3` 链上的 12 个提交（`a1dc69c4` → `1aec5cd3`：对话压缩 60s/窗口闭环、`termtask` `not_started` 与阻塞态旁路修复、0.14.32 正文四色/原生 Callout 接管、Prompt Graph V3/Slides 动态补载、`2f7fa22` Markdown 排版硬契约修复）与主工作区未提交的「图片成品验收误报（`CHECK_MISSING` / `agent_artifact_probe`）」修复及 `agent_core.txt` / `truth_core.txt` 改动完成语义合并。
   - 核实合并后 `product/` 无残留冲突标记（`<<<<<<<`、`=======`、`>>>>>>>`），共 16 个修改文件 + 新增 `product/app/src-tauri/src/agent_runtime/artifacts.rs`；修复 `agent_core.txt` 合并时 `reversible default assumptions` 字样偏差以对齐 `logic.test.mjs` 契约守卫。

2. **当前已装包与源码差集**：
   - 当前已装 `~/Applications/OpenLumind.app` 仍为 `1aec5cd3`（`lumind-ide` sha256 `a89af6316349f94ba6b15a5522269413e5554a040e390972663b581bf6a2318a`，构建源 `2f7fa22`，回滚点 `OpenLumind.app.bak-20261217-124156`）。
   - 本轮新合入的图片成品验收修复（`artifacts.rs`、`agent_runtime`、`decision.js` / `evidence.js` / `runtime.js`、`brain.py` 等）已落入源码与 `dist` 门禁，**待后续按需重编覆盖安装**。

## 全量门禁实测结果（全部真实跑绿）

| 门禁项 | 命令 | 实测结果 |
| :--- | :--- | :--- |
| 服务端提示词模块 | `cd product/server && cargo test --locked prompt_modules` | **7 passed, 0 failed** |
| Rust Agent 运行时 | `cd product/app/src-tauri && cargo test --locked --lib agent_runtime::tests` | **14 passed, 0 failed** |
| 发布前端构建与校验 | `bash product/scripts/prepare_dist.sh` + `--check` | **exit 0**（含内嵌子套件全绿） |
| 阅读设置行（含真实 dist） | `python3 product/release/frontend/test_reading_settings_row.py` | **13/13 passed** |
| Prompt Graph V3 | `python3 product/recon/prompts_v3/test_prompt_graph_v3.py` | **25/25 passed** |
| 本地大脑网关 | `product/local_brain_gateway/.venv/bin/python product/local_brain_gateway/test_brain.py` | **383/383 passed** |
| 前端与壳 JS 全量回归 | `cd product/app && npm test` | **4154 passed, 0 failed, 2 skipped**（270 文件） |
| 离线全套门禁 | `bash product/recon/run_offline.sh` | **130 files, 1153/1153 Python + 19/19 Node = 1172/1172 ALL GREEN** |

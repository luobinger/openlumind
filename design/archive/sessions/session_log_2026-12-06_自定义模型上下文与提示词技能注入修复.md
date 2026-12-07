---
status: active
verified_at: 2026-12-06
source_of_truth: design/status/current.json
---

# 会话里程碑：自定义模型上下文/价格修复与提示词/技能注入三项闭环（2026-12-06）

## 1. 交付摘要

1. **自定义模型上下文滑块与价格持久化修复**：
   - `product/release/frontend/ol_model_discovery.js`：补齐 `parseContextTokens()` 与 `extractModelsAndContexts()`（对齐原生 `qt()` 9 个上下文字段名与 `1024..20M` 区间），`discoverModels` 与 `discoverWithSavedKey` 均返回 `{ models, contexts, error }`，不再丢失远程中转上报的上下文窗口。
   - `product/local_brain_gateway/models.py`、`gateway.py`、`local_api.py`：新增 `_parse_optional_context()` 与 `_sanitize_price()`，取消将缺省 `reportedContext` 硬填为 `200000`（不再短路压过前端 `Kt()` 的目录/猜测多档滑块），支持持久化与显式 `null` 清空用户手填的 `context` 与 `price`。
   - `product/release/frontend/ol_model_store.js`：`safe()` 与 `run()` 补齐 `context`/`price` 透传、深对比（`sameValue`）与显式 `null` 清除。
   - 新增/增强单测：`test_model_discovery.mjs`（5/5，已接入 `prepare_dist.sh`）、`test_relay_discovery.py`（2/2）、`test_model_credentials.py`（20/20）、`bundle_store.cjs`、`test_managed.cjs`。
2. **提示词与技能注入 3 项实质缺陷修复**：
   - `product/app/src-tauri/src/ai.rs`：`AiConfig` 新增 `ide_loadable`，`with_ide_headers()` 按 `<= 4096` 字节安全字符白名单透传 `x-ide-loadable`（恢复桌面端 `<loadable_tools>` 延迟工具清单注入），补单测 `relays_bounded_ide_loadable_header`。
   - `product/local_brain_gateway/prompt_graph_v3.py`、`product/server/src/prompt_modules.rs`、`product/server/prompts/prompt_graph.json`：命令解析扩展支持 `bash`/`terminal`/`pwsh`（兼容 `command`/`cmd`），`tail.tools` 补齐 0.14.31 聚合工具名（`capture`/`lookup`/`live`/`git`/`gh`），重编 `v3oracle` 并在 `crosscheck.py` 新增对拍用例保持 Rust/Python 逐字节一致。
   - `product/local_brain_gateway/brain.py`：新增 `_skill_catalog_allowed(mode, policy, tnames, body)`，统一要求模式允许 `read_skill` 且本轮工具集包含 `read_skill` 才注入技能清单，消除显式窄工具集下提示词与可用工具脱节；`test_brain.py` 新增第 17 节回归覆盖。

## 2. 打包、验签与启动冒烟证据

- 构建与安装命令：`bash product/scripts/install_app.sh build` → `install` → `verify`
- 正式安装路径：`~/Applications/OpenLumind.app`（`CFBundleIdentifier=ai.openlumind`，签名 `Lumind Local Signing`）
- 已装 `lumind-ide` SHA-256：`dfbc015fed313f03318bc30616c101c2c9c03dbe18c07580cc614d0d783e62c1`（`dfbc015f…`）
- 回滚备份：`OpenLumind.app.bak-20261206-200838`（上一包 `a6fc1b92…`）
- 随包资源自检（`openlumind-brain --check-resources`）：
  - `bundled_skills: 89`, `files: 1518`, `knowledge_chunks: 2046`, `tools: 87`, `tools_legacy_v3: 144`, `tools_v2: 142`
  - `resource_version: 65626733551d8790ffbd418a2e9551de77a407139f407c2c1effffd6ae24f89f`
- 启动冒烟（`GET http://127.0.0.1:8787/health`）：
  - `status: "ok"`, `managed: true`, `runtime_protocol: 1`, `tools: 87`, `tools_legacy_v3: 144`, `knowledge_chunks: 2046`

## 3. 回归验证

- `cd product/app/src-tauri && cargo test --locked --lib`：**738 passed, 0 failed, 19 ignored**（38 warnings）
- `bash product/recon/run_offline.sh`：**104 files, 459 assertions ALL GREEN**（含 `test_rust_oracle_parity.py`、`test_model_credentials.py` 20/20、`test_model_discovery.mjs` 5/5、`test_brain.py`）
- `product/openlumind_browser/test_bundled_host.py`：**3/3 passed**

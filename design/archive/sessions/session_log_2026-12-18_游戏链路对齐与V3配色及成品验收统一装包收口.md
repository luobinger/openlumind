# 2026-12-18 游戏链路对齐与统一装包收口

> 分支与收口注记：游戏全链路改动（[`10dc9af1`](../../)）及前序 `15483896`（非代码交付 `CHECK_MISSING` 根治）、`40081a5b`（V3 双色静奢正文配色）在完成全量门禁验证、统一重编覆盖安装至 `~/Applications/OpenLumind.app`（含 `openlumind-brain` 重编）、`_MEI` 实包资源核验与用户数据完整性校验后，已完成 `feat/skills-delivery-bundle` → `dev` 快进合并（含文档收口 `15583201`、`390dee6e`）并推送至 `origin/dev`，全工作区旧 `kettu/*` worktree/分支与 stash 已深度清理，本地仅保留 `dev` 与冻结在 `6dc2a70e` 的 `main`。

## 范围与已装包状态

- **当前已装应用（2026-12-18 覆盖安装）**：`~/Applications/OpenLumind.app`（`ai.openlumind` v`1.2.0`，签名 `Lumind Local Signing`），构建源对齐 `dev` @ `10dc9af1025af6bbdc33310288fc751cb2b60bef`（原 `feat/skills-delivery-bundle`，已快进合入 `dev` 并同步 `origin/dev` @ `390dee6e`）：
  - `lumind-ide` SHA-256：`8325813198a5f13af40cc05024e4cf5b9c4ec0e56d51bca19e25bcbcdaddee4f`（`83258131…`）
  - `openlumind-brain` SHA-256：`05edd1f519156356a66a334ab9aec675e655de188a1b457b1d6afabae65f9d3e`（`05edd1f5…`）
  - `openlumind-browser-host` SHA-256：`801c21c6a0fc6e6d71462a626d352e49bed7026014e71caebc535f956ad6f0e6`（`801c21c6…`）
  - `automation-server` SHA-256：`98b7e141ea3a7dd5f4e93036fc3869c5f4f57489747107c5e3c7f885505a107d`（`98b7e141…`）
  - 随包资源版本：`e4f64920c88df45a15afffcea5ca359246b3aab684d4b36946cdd44fbe65eb2a`（`e4f64920…`，`1629` 文件 / `116` 技能 / `92` 工具 / `tools_legacy_v3: 144` / `tools_v2: 142` / `2046` 知识块）
  - 回滚备份：`OpenLumind.app.bak-20261218-170928`（构建目录 `product/app/target/release/bundle/macos/OpenLumind.app` 及旧备份已清理）
- **用户数据保留**：`/Users/luobinger/Library/Application Support/ai.openlumind/` 下 `conversations.sqlite3`（`317M`，`f8e99a68…`，`PRAGMA integrity_check` `ok`）、`custom-models.json`（`2.1K`，`e54201c2…`）、`settings.json`（`3.6K`，有效 JSON）完整保留。

## 改动与清理清单（`10dc9af1`）

1. **清理与忽略规则**：删除 252 MB 临时运行目录 `product/tools/game_engine_check/runs/`，并在 `.gitignore` 新增 `product/tools/game_engine_check/runs/`。
2. **本地 CC0 游戏资产目录与 8 套模板**：新增 [`game_catalog/`](../../product/app/src-tauri/src/game_catalog/mod.rs)（`catalog.json` / `download.rs` / `mod.rs`）、[`game_templates/`](../../product/app/src-tauri/src/game_templates/tests.rs) 与 [`product/tools/game_catalog/`](../../product/tools/game_catalog/sync.py)，重构 [`game.rs`](../../product/app/src-tauri/src/game.rs) 与 [`game_assets.rs`](../../product/app/src-tauri/src/game_assets.rs)。
3. **Sprite Sheet 后端与跨层契约**：新增 [`sprite_sheet.rs`](../../product/app/src-tauri/src/sprite_sheet.rs) 与 [`test_sprite_sheet.py`](../../product/release/frontend/test_sprite_sheet.py)，同步更新 [`tools_01431.json`](../../product/server/prompts/tools_01431.json)、[`test_ipc_command_parity.py`](../../product/release/frontend/test_ipc_command_parity.py) 与 [`test_cross_layer_contracts.py`](../../product/recon/contracts/test_cross_layer_contracts.py)。
4. **Blender / Godot 技能与引擎验收工具**：修复 [`rig_character.py`](../../product/local_brain_gateway/bundled_skills/blender/scripts/rig_character.py)、[`blender/SKILL.md`](../../product/local_brain_gateway/bundled_skills/blender/SKILL.md) 与 [`godot/SKILL.md`](../../product/local_brain_gateway/bundled_skills/godot/SKILL.md)，新增 [`product/tools/game_engine_check/`](../../product/tools/game_engine_check/check.py)。

## 门禁与实包核验证据

- `bash product/scripts/prepare_dist.sh && bash product/scripts/prepare_dist.sh --check`：exit 0
- `cargo test --manifest-path product/app/src-tauri/Cargo.toml --locked --lib -- agent_runtime sprite_sheet game_assets game::`：`35 passed; 0 failed; 5 ignored`
- `node --test product/app/test/agent-runtime-evidence.test.mjs`：`72 passed; 0 failed`
- `product/local_brain_gateway/.venv/bin/python product/release/frontend/test_ipc_command_parity.py`：`7/7 passed`
- `product/local_brain_gateway/.venv/bin/python product/release/frontend/test_sprite_sheet.py`：`1/1 passed`
- `product/local_brain_gateway/.venv/bin/python product/recon/contracts/test_cross_layer_contracts.py`：`8/8 passed`
- `/Users/luobinger/.local/bin/python3 product/release/frontend/test_reading_settings_row.py`：`14/14 passed`
- `bash product/recon/run_offline.sh`：`135 files, 1187/1187 python assertions, node 19, combined 1206/1206 ALL GREEN`
- 合并进 `dev` 前后全量基线：`cd product/app && npm test` `4162 passed / 0 failed / 1 skipped`；`cargo test --manifest-path product/app/src-tauri/Cargo.toml --locked --lib` `987 passed / 2 既有环境超时或进程权限失败（zshrc_timeout_reaps_its_background_process_group 与 python_probe_does_not_serialize_on_the_global_cache_lock）/ 27 ignored`
- **实包与运行态**：`http://127.0.0.1:8787/health` HTTP 200（`managed: true`、`runtime_protocol: 1`、`tools: 92`、`tools_legacy_v3: 144`、`knowledge_chunks: 2046`、`version: 7d60bfba6ecc87c7`）；运行中 `_MEI/prompts_v3/tools_01431.json`（`87535c6e…`，含 `godot2d`/`godot-arena`/`threejs-arena`/`phaser-arena`/`deckbuilder`、`animations`/`frame_size`/`anchor`、`autopilot`）与 `_MEI/bundled_skills/blender/scripts/rig_character.py`（`0a9142d8…`）与仓库源码逐字节一致。

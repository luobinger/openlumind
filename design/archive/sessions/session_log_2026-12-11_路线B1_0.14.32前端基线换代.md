# Session Log — 2026-12-11 路线 B · Phase B1：0.14.32 前端基线换代与全量门禁收口

- **日期 / 分支**：`2026-12-11` / worktree 分支 `kettu/route-b-phase-b1-01432-ipc`（基于 `dev` `78e06df` 切出）
- **版本与已装包状态**：应用源码版本号仍为 `1.2.0`（未执行 `install_app.sh install`，`~/Applications/OpenLumind.app` 未重装）。当前桌面已装 `lumind-ide` 二进制仍为 `2026-12-10` 出包：sha256 `dec3f425bbca8a4d271508611d3e029fce4cfbb0f011e2a4739c880fb2d8cd09`（`dec3f425…`，回滚点 `OpenLumind.app.bak-20261210-150856`）。源码相对已装包新增本轮 `0.14.32` 前端基线换代、补丁重锚与 15 条 Tier-1 Rust IPC 实现，待用户明确指令后再重装验证与推进 Phase B2。

## 一、已完成改动清单

### 1. 纯净 0.14.32 前端基线重建与 `prepare_dist.sh` 去债
- 使用 `product/release/frontend_snapshot.py freeze` 将纯净 `mdo 0.14.32` 解包前端（334 文件）重建为 `product/release/frontend-baseline.zip`（335 zip entries）与 `product/release/frontend-baseline.sha256`（`2779a64dce9b1c6f03ffb66e6adce8aac6e7801fbef3c12f8af71d8ddcfce8a6`）。
- 移除已过时的 12 份旧版布局预览图 `product/release/frontend/layout-previews/*`（`git rm`）：`0.14.32` 的 `layout-picker-dR-pNPnm.js` 所引用的 12 张 `.webp` 已直接内置于基线包 `assets/` 且与代码引用一一对应。
- 升级 `product/scripts/prepare_dist.sh`：
  - 将 `index.html` 改为基于纯净上游 `index.html` 的幂等注入（`<script type="module"...>` 之前依次注入 `ol_replay.js`、`ol_model_store.js`、`ol_local_link_opener.js`、`ol_chat_storage.js`、`ol_chat_media.js`、`ol_rea_module.js`、`ol_bootstrap.js`；`</head>` 之前注入 `ol-theme.css`；`</body>` 之前注入 `ol_agentbar.js`），并在 `--check` 中保持顺序与唯一性断言；
  - 校验 12 张 `.webp` 内建预览图完整存在，语法检查覆盖 ES module chunks（`desktop-mode-*.js`、`film-format-*.js`、5 语种 `i18n-{de,es,ko,pt,ru}-*.js`、`main-*.js`、`overlay-*.js`）。

### 2. 同步主工作区 8 处既有未提交改动并适配 0.14.32
- `product/release/frontend/ol_model_store.js`：合入 `localAssemble: true` 标记。
- `product/release/frontend/ol_model_dialog.js`：合入 `cm-local-detect`、`cm-local-presets` 容器及简化提示清理。
- `product/scripts/prepare_dist.sh`：合入主工作区构建顺序与去简化提示调用，并与 0.14.32 幂等注入整合。
- `product/server/knowledge/mrdayone/{models,privacy}.{en,zh}.md`：完整同步 4 份知识文档。
- `product/release/frontend/patch_no_simplified_prompt.py`：完整带入并重锚至 0.14.32（5 处主包替换 + 40 项 `TEXT_PAIRS`，覆盖 `i18n-aesoeP6I.js` 及拆出的 5 语种 `i18n-{de,es,ko,pt,ru}-*.js`）。

### 3. 全量 15 个前端补丁重锚与 `ol_*` 兼容性校验
应对 `0.14.32` 核心变化（双 `main-*.js`：`15.88 MB` 混淆主包 `main-CGE5mEQB.js` + `122 KB` 入口包 `main-TmDJcrMs.js`；混淆符号轮换为 `_0x55b2` / `_0x148d`；新增 `desktop-mode-*.js`、`wire-protocol-*.js` 与 5 个拆出语言包）：
1. `patch_mse_exempt.py`（适配 `i18n-aesoeP6I.js` 中 `Te()`）
2. `patch_no_simplified_prompt.py`（5 处主包 + 40 项多语文案）
3. `patch_brand.py`（覆盖 HTML/JS/CSS 全量 27 文件 / 1103 处替换，0 处旧品牌残留）
4. `patch_brand_table.py`（适配 `_0x55b2` / `_0x148d`，122 条串表项 + `overlay-*.js`）
5. `patch_about_metadata.py`（`package-CgFakIXM.js` + `main-CGE5mEQB.js` 双 `appVersion: "1.2.0"` + 开发者 `luobinger` + `Ultra`）
6. `patch_managed_models.py`（重锚 `bg` / `nH` / `Ljn` / `Kzn`、3 处 `Nf`、`128k` 上限、正则定位弹窗及 `_0x5a87f0`；同步更新 `test_bundle_store.py` / `bundle_store.cjs`）
7. `patch_skill_fallback.py`（重锚 `_0x102a07=_0xde22e8(_0x2f4f6c,_0x3eb34c);`）
8. `patch_replay.py`（重锚 `eQn`/`HQ`/`ZZn`/`q$`/`Unn`/`r1n`/`Xb`/`B$`）
9. `patch_close_to_background.py`（重锚 `xH` 与 `_0x46b3a9[_0x433ac8(0x22a0)]()`，继续走 `hide_main_window`）
10. `patch_rea_mcp_hooks.py`（重锚 `m3n`/`L0`/`R0`/`ZT` 等，保持默认关闭零注入 + 开启挂钩）
11. `patch_security_gates.py`（全部 14 项安全门禁重锚，保留 `〔外部数据〕` fail-closed、`_autoAllowSandboxEscape()` 默认关、`auto` 档高危询问、`sandboxBroken` 透传与密钥丢失告警）
12. `patch_user_paths.py`（重锚 `dWe` 及 `pbt.encode` 编码串共 19 处替换）
13. `patch_test_flow.py`（重锚 `main-CGE5mEQB.js` `X2t` + `desktop-mode-C-mlQODs.js` `Ax=".openlumind/tests"`）
14. `patch_workflow.py`（重锚 `L0t`）
15. `patch_accent.py`（全量扫描 CSS → `var(--accent)`、JS → `#d97757`，105 处替换，0 蓝色 `#1a73e8` 残留）

同时确认 `ol_bootstrap.js`、`ol_agentbar.js`、`ol_rea_module.js`、`ol_chat_*.js`、`ol-theme.css` 等挂载选择器（`team-btn`、`desk-git-chip`、`assistant__actions`、`titlebar__actions`、`ext-head`、`MCP 服务`、`titlebar`）在 `0.14.32` 中全部完好，28 个前端补充脚本与 Node 模块测试全部通过。

### 4. `Info.plist` 品牌修复与 0.14.32 IPC 三层治理
- 修复 [Info.plist](../../product/app/src-tauri/Info.plist) L19–27 的 4 处 `Michael IDE` 权限描述为 `OpenLumind`，并在 [test_repo_hygiene.py](../../product/recon/hygiene/test_repo_hygiene.py) 新增回归防线。
- **Tier-1（B1 真实实现并注册 [lib.rs](../../product/app/src-tauri/src/lib.rs)`::generate_handler![]`，共 15 条，含 7 条新增 Rust 单测）**：
  - [login_vault.rs](../../product/app/src-tauri/src/login_vault.rs)：`login_mailbox_forget`、`login_vault_forget`、`login_vault_list`（增补 `kc_delete` 与非机密索引 `login_vault_index.json`）；
  - [files.rs](../../product/app/src-tauri/src/files.rs)：`ensure_and_register_workspace_root`；
  - [platform_b1.rs](../../product/app/src-tauri/src/platform_b1.rs)：`ui_geo_country`、`ui_language_read`、`ui_language_save`、`disk_free`、`crash_log_since`、`self_integrity_status`、`codebase_health_scan`、`setup_bundle_export`、`setup_bundle_import`、`office_addin_status`、`prepare_update_install`（不撒谎假成功：例如自检无篡改但如实报告签名/二进制校验状态，Office 插件返回未安装，商业自动更新明确返回受控不可用说明）。
- **Tier-2（留待 Phase B2，13 条）**：`agent_github_check`、`agent_github_notifications`、`agent_mail_check`、`agent_mail_fetch`、`agent_mail_send`、`align_sprite_sheet`、`dissect_ui_skin_sheet`、`cyber_defense_hunt_cmd`、`cyber_defense_repo_scan_cmd`、`cyber_defense_triage_cmd`、`ensure_capture_tool`、`proxy_set_rules`、`proxy_ws_send`。
- **Tier-3（mdo 商业/未选重模块，36 条）**：`agent_wallet_{backup,pay,policy,set_policy,sign,tx_status}`、`app_shield_{audit_artifact,license}`、`product_armor_apply`、`binary_sig_engine_cmd`、`capture_replay_cmd`、`frida_{probe,rpc}_cmd`、`native_mem_engine_cmd`、`oob_client_cmd`、`lan_{fetch,offer}`、`wol_send`、`project_sync_{collect,describe,pull,push}`、`proto_{diff_flows,dissect_payload,mutate_payload}`、`relay_topup_{finish,open}`、`sandbox_vm_{acquire,exec,probe,release,screenshot,sweep,touch}`、`ssl_tap_{start,stop}`（注：`frida_available`/`frida_probe`/`frida_rpc` 为 JS UI/subOp 字面量；实际 IPC 为 `*_cmd`）。
- 升级 [test_ipc_command_parity.py](../../product/release/frontend/test_ipc_command_parity.py)：覆盖双 `main-*.js`、新混淆串表解码、`GUARDED_PREFIXES` 与 Tier-2/3 分类登记（保持变异红灯校验）。

### 5. 受 0.14.31 硬编码影响的离线门禁与测试适配
- [decode_client_strings.py](../../product/scripts/decode_client_strings.py)：动态探测混淆解码函数与字符串表，自检范围升级为 `[0x0880, 0x589f]`；
- [test_decode.py](../../product/recon/stringtab2/test_decode.py)：升级为 `0.14.32` 真实锚点 `(0x43eb)` 与 `[0x0880, 0x589F]`；
- [test_prepare.py](../../product/recon/dist2/test_prepare.py)：按最大体积定位混淆主包 `main-*.js`；
- [audit_client_endpoints.py](../../product/scripts/audit_client_endpoints.py)：解码混淆 `/api/*` 字面量、修正 `/api/usage/settlement/` 尾斜杠匹配并更新 `0.14.32` 局部端点 `ALLOWLIST`；
- [test_cross_layer_contracts.py](../../product/recon/contracts/test_cross_layer_contracts.py)：适配 `wire-protocol-*.js` 字段白名单迁移；
- [browser-page-wiring.test.mjs](../../product/app/test/browser-page-wiring.test.mjs)：复用 `build/bundle-strings.mjs::extractBundleStrings` 对最大 `main-*.js` 解码字符串表校验 `"没拿到这个对话的浏览器页面"`（取代已轮换的 `_0x190a` 硬编码）。

## 二、全套 6 道门禁实测结果（全部 0 失败）

1. `bash product/scripts/prepare_dist.sh && bash product/scripts/prepare_dist.sh --check`：**通过**（`21s`）
2. `cd product/app && npm test`：**通过**（`265` 文件：`3999` passed / `0` failed / `1` skipped [`bundle-ip-leak.test.mjs` 未置 `IDE_RELEASE_CHECK=1`]，`44s`）
3. `cd product/app/src-tauri && cargo test --locked --lib`：**通过**（`762` passed / `0` failed / `19` ignored，含新增 7 项 Tier-1 单测，`15s`）
4. `cd product/app/automation-framework && cargo test --locked --lib`：**通过**（`94` passed / `0` failed / `13` ignored，`25s`）
5. `cargo check --manifest-path product/app/src-tauri/Cargo.toml`：**通过**（`0` errors，`57` lib warnings / `2` manifest warnings，`33s`）
6. `bash product/recon/run_offline.sh`：**ALL GREEN**（`108` files / `644/644` Python assertions [`recon/protocol/test_protocol_real.py` 需 `MDO_REAL_TEST=1` 跳过] + `19/19` Node [`recon/browser_ext/mock_harness.mjs`] = `663/663` combined assertions，高于底线 `106` 文件 / `632` 断言，`82s`）

## 三、Phase B2 衔接提示

1. **Tier-2 后端能力补齐（13 条）**：`agent_mail_*` / `agent_github_*`、`cyber_defense_*`、`align_sprite_sheet` / `dissect_ui_skin_sheet` 与本地抓包/代理增强 `ensure_capture_tool` / `proxy_set_rules` / `proxy_ws_send` 待按规划实现，并从 `test_ipc_command_parity.py` 的 `TIER2_DEFERRED_B2` 移入 `GUARDED_PREFIXES`。
2. **Code-Map 与自愈/安全深化**：按路线 B2 开展 `src-tauri` 模块扩展；完成后经用户明确指令再执行 `install_app.sh install` 重建 `~/Applications/OpenLumind.app` 并跑实体应用烟测（特别是 `ol_model_dialog.js` 本机探测与预设 UI、设置页与 `relay_topup_*` 非崩溃降级提示）。

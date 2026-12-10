# 2026-12-10 里程碑日志：自定义模型 5 项修复、对话可视化预览与 macOS 全屏关闭黑屏闭环

## 背景与交付内容

本轮合入三块实锤问题修复至主仓库 `dev`，并完成 `OpenLumind.app` v1.2.0 覆盖安装与真机冒烟验证（未 `git push`）：

1. **自定义模型模块 5 项缺陷修复**（`dev` 提交 `a8825a1`）：
   - **P0 同组凭据复用与禁公网空壳**：[models.py](../../product/local_brain_gateway/models.py) 新增 `_find_reusable_credential_ref`（按同 `upstreamBase` 优先同 `group` 复用有效 `credentialRef` + 引用计数保护）并拒绝无凭据落盘公网空壳；[ol_model_store.js](../../product/release/frontend/ol_model_store.js) 同步同批新 key。
   - **P0 放行本机/私网无密钥本地服务**：[models.py](../../product/local_brain_gateway/models.py) 导出 `is_private_or_loopback_base`，[gateway.py](../../product/local_brain_gateway/gateway.py) 放行本机回环/私网无密钥上游且不附带空鉴权头。
   - **P1 打通模型级 HTTP 代理与「测试调用」链路**：`models.py` 校验 `proxy` URL（防控制字符/内嵌凭据/云元数据/8787 自循环），`gateway.py` 通过 `_make_upstream_client` 应用代理并跳过回环，[ol_model_discovery.js](../../product/release/frontend/ol_model_discovery.js) 接管托管拉取与 POST 测试调用。
   - **P1 跨层透传 `x-openlumind-model-id`**：[ai.rs](../../product/app/src-tauri/src/ai.rs) 仅面向本机网关透传 `x-openlumind-model-id`（外部上游零泄漏），`ol_model_store.js` 保持 L0 判据同时携带 `openlumindModelId`。
   - **P2 消除 400 缺密钥触发 6 次无意义重连**：`gateway.py` 4 处缺密钥 400 文案改为「未配置 API 密钥」，[ai-errors.js](../../product/app/src/agent/ai-errors.js) 排除配置类 400 硬错误，新增 [ai-errors-config-400.test.mjs](../../product/app/test/ai-errors-config-400.test.mjs)。

2. **对话内 HTML/可视化预览 `visualize_frame_*` Tauri IPC 实现**（`dev` 提交 `2ed7cc3`）：
   - 新增 [visualize_frame.rs](../../product/app/src-tauri/src/visualize_frame.rs) 并在 [lib.rs](../../product/app/src-tauri/src/lib.rs) 注册 `visualize_frame_reset` / `visualize_frame_open` / `visualize_frame_close`。
   - 懒启动单实例本机回环 `127.0.0.1:0` HTTP 服务，仅接受 `GET /frame/<64-hex-token>`，返回 `Content-Type: text/html; charset=utf-8`、`Cache-Control: no-store`、`X-Content-Type-Options: nosniff`，限制单帧上限 16 MiB、最大存活 64 帧（超限淘汰最旧帧）。
   - 新增 5 条 Rust 单元测试并通过变异验证，[test_ipc_command_parity.py](../../product/release/frontend/test_ipc_command_parity.py) 纳入 `visualize_frame_` 家族与变异守卫。

3. **macOS 原生全屏下点击红灯关闭黑屏卡住修复**（`dev` 提交 `2ed7cc3`）：
   - [lib.rs](../../product/app/src-tauri/src/lib.rs) 新增无锁代数协调器 `MainHideCoordinator`、`hide_main_window_safely(&window)` 与注册命令 `hide_main_window`：非全屏直接隐藏（若已有退全屏缓冲中则不抢先 `orderOut:`）；全屏先 `set_fullscreen(false)`，轮询退出全屏并缓冲 150ms 后再隐藏；`RunEvent::Reopen` 递增代数取消未完成的延迟隐藏。
   - [patch_close_to_background.py](../../product/release/frontend/patch_close_to_background.py) 将主窗口关闭分支从 `_0x459792['hide']()` 改为 `window.__TAURI_INTERNALS__.invoke('hide_main_window')`，同步更新 [test_close_to_background.py](../../product/release/frontend/test_close_to_background.py) 与 [test_ipc_command_parity.py](../../product/release/frontend/test_ipc_command_parity.py)，并补齐 `MainHideCoordinator` 竞态单测。

## 打包、安装与真机冒烟证据

- **新装包**：`~/Applications/OpenLumind.app`（v1.2.0，签名 `Lumind Local Signing`）
- **主二进制 SHA-256**：`dec3f425bbca8a4d271508611d3e029fce4cfbb0f011e2a4739c880fb2d8cd09`（`dec3f425…`）
- **回滚备份**：`OpenLumind.app.bak-20261210-150856`（上一包 `2b3e54a8…`）
- **`install_app.sh verify`**：`files: 1516` / `bundled_skills: 89` / `tools: 87` / `knowledge_chunks: 2046` / `resource_version: 7a4cb842…`，全部通过。
- **真机启动 `/health`**：`status: ok`、`managed: true`、`runtime_protocol: 1`、`tools: 87`、`knowledge_chunks: 2046`。
- **自定义模型配置**：网关 `/api/custom-models` 受每轮启动令牌鉴权保护（无令牌 401）；现有 4 条自定义模型配置完好无损（active 为 `custom:mxbtf5rl0ya0r0`）。

## 回归门禁

- `bash product/scripts/prepare_dist.sh` & `--check`：OK
- `cd product/app && npm test`：3999 passed / 0 failed
- `cd product/app/src-tauri && cargo test --locked --lib`：755 passed / 0 failed / 19 ignored（release lib warnings 保持 58）
- `bash product/recon/run_offline.sh`：108 文件全绿（详见 `current.json`）
- **Git**：代码与状态同步均已提交至主仓库 `dev`；**未执行 `git push`**。

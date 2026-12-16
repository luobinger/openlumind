# 对话压缩根因修复与超时重试闭环（2026-12-16）

## 范围与边界

- 隔离 worktree：`kettu/openlumind-60s`，基线 `a84578b1ca83d11c0465fe65b02f741d2b4bbe02`（任务指定 `feat/skills-delivery-bundle` 尖端）。
- 代码提交：`a1dc69c4469a77661f2e017d38fabb09b5faa3fd`。
- 本轮只做源码、发布前端补丁、测试与门禁；未运行 `install_app.sh install`，未执行 `git push`，未触碰冻结的 `dev` / `main`。
- 已装应用保持 `fc759314` 构建的 `lumind-ide` SHA-256 `943e22fa8d0396b83ff7b3e617ccd3657f0af9be7157bdb526ed868be0c9d0fc`（`943e22fa…`）；本轮修复尚未装入 `~/Applications/OpenLumind.app`。

## 根因

1. `patch_managed_models.py` 的 `openlumind-compact-ceiling-v1` 把 `ZN()` 的自动压缩上限无条件压到 128K，并删除了 `wide===true` 分支；1M 模型因此在约 95K 触发压缩，且 `win()` 的 `after-compact` / `lift` / `thrashing` 抬线无法越过 128K。
2. 压缩后的固定前缀、`Wrn` 保留区与固定 `MSt/OSt`（5K/50K）恢复预算叠加，使下一轮基线过重；网关又固定使用 150K 经济预算与 225K 硬线，会在客户端放宽后抢先折叠或拒绝。
3. `U5n()` 总结请求调用 `G4()` 时仍携带完整工具表、`skillsBlock`、`ideMode` 与推理配置；`ai.rs` 的 `x-ide-step-kind` 白名单漏了 `compact` 与 `fork`，且 `ide_aux` 路径没有剥离推理字段。
4. `ai.rs` 把响应头/首包/空流超时固定在 60 秒，`X7n()` 又继承普通对话的重试阶梯，大输入 prefill 超过 60 秒后会连续重试，放大成超时风暴。

## 修复

- 前端窗口与恢复预算：`ZN()` 升级为 `openlumind-compact-window-v2`，显式数字优先、`wide===true` 返回完整窗口、numeric wide 受模型窗口封顶；auto 按 `min(window, min(320K, max(128K, round(window * 0.35))))` 计算。`l4` 的 `ceiling` 走 auto、`roof` 保留 `wide:true`。`win → beforeApply → l4 → PSt → FSt → MSt` 传递当前有效压缩窗口；`MSt` 单文件恢复预算封顶窗口 3%（且不超过 5K），总量封顶 15%（且不超过 50K）。
- 网关预算：新增请求级 `request_context_budget(headers)`。未显式设置 `OPENLUMIND_CONTEXT_BUDGET` 时，合法 `x-ide-context-window` 按 35% 抬线，范围 150K~320K；显式环境变量优先。预算贯穿 `enforce_context_budget`、`fit_context_budget`、`_finalize`、协议转换复检与 `agent_policy.check_budget`；硬线保持 1.5 倍并绝对封顶 480K。
- 轻量 compact：新增 `patch_compact_runtime.py`，`U5n()` 主路径与 fallback 强制 `ideAux:"compact"`、清空 `toolSchemas`/`toolRegistry`/`skillsBlock`、置空 `ideMode`，并剥离 11 个 `reasoning*/thinking*` 键。`G4 → X7n` 对 compact 只给 `retryLimit=1`、`resumeLimit=0`、`stallRetryLimit=0`、`quietRetries=0` 及 3s/15s 退避边界，普通请求默认不变。
- Rust：`x-ide-step-kind` 放行 `compact` / `fork`；`ai_complete`、`ai_chat_inner`、`ai_chat_stream` 对任意 aux 或 compact step 统一剥离 `reasoning_effort`/`thinking_effort`/`thinking_budget`/`thinking`/`thinking_config`。超时分档为标准 60/60/60/60、high 90/120/120/90、extended 120/180/180/120、compact 或请求体 >=256KiB 为 180/240/240/180，环境覆盖上限提高到 600 秒。

## 验证

- `bash product/scripts/prepare_dist.sh`：exit 0（27.49s）
- `bash product/scripts/prepare_dist.sh --check`：exit 0（25.34s）
- `cd product/app && npm test`：4136 passed / 0 failed / 2 skipped（总计 4138，48.55s）
- `cd product/app/src-tauri && cargo test --locked --lib`：965 passed / 0 failed / 22 ignored（总计 987，15.36s）
- `product/local_brain_gateway/.venv/bin/python product/local_brain_gateway/test_brain.py`：288/288 passed（10.05s）
- 关联网关测试：`test_openai_responses.py` 23/23、`test_stream_resume.py` 25/25、`test_lc1.py` 10/10、`test_policy.py` 16/16
- 定向压缩测试：`test_compact_window.py` 4/4、`test_compact_runtime.py` 6/6、`cargo test --locked --lib ai::` 109/109
- `bash product/recon/run_offline.sh`：129 files / 1041 Python + 19 Node = 1060/1060 ALL GREEN（3m30.00s）

跳过说明：npm 的 2 条 skip 分别是未生成 Vite 预览 `dist-src` 的泄漏扫描和未设置 `OPENLUMIND_WAVE3_A_RESOURCES` 的打包 CLI 联调；Rust 的 22 条 ignored 均为显式标注的真实 Chromium/联网/登录 shell/独立 UI 工具夹具；离线门禁的 1 条 SKIP 是 `recon/protocol/test_protocol_real.py` 的真实上游测试（需 `MDO_REAL_TEST=1`）。

变异自测均先转红后还原全绿：前端覆盖旧 128K 回归、删除 `wide`、忽略显式数字、旧 v1 标记、断开窗口传递、恢复 92 工具/推理/技能、放宽 compact 重试与旧退避；Rust 覆盖删除 `compact`/`fork`、收窄剥离条件、改坏 256KiB 边界与恢复 60 秒；网关覆盖忽略窗口头、去掉 320K/480K 封顶、断开 `_finalize`/`agent_policy` 预算传递。

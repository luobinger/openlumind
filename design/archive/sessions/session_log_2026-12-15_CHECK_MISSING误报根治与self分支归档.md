# 会话日志：CHECK_MISSING 误报根治与 self-improve 分支归档（2026-12-15）

已装应用指纹：`lumind-ide` `78c301db20f23fb917f04954a1011514a096d73ffbbc4031c922b18f570eb0f6`（`78c301db…`），`openlumind-brain` `0250929b6eb503bd1a499119c0303db4d16e18a0975287c2bb1f7394717bc765`（`0250929b…`）；单一状态事实源见 [current.json](current.json)。

## 修复：区分外部写入与工作区变更

- 提交：`feat/skills-delivery-bundle` `9dadbfa1d1a13baa86734a60b641ef375131d953`（`9dadbfa`），位于已装包构建源 `dd1aa66` 之后 1 笔代码提交（中间 3 笔为状态文档提交）。
- 根因：运行账本把任意文件系统写入都等同于工作区受验证内容变更，外部 scratch 写入也会推进账本 rev、武装验证义务并推进 Rust `change_rev`，导致后续误报 `CHECK_MISSING`。
- 修复：
  - 按解析后的真实写入目标与工作区边界判定 `workspaceMutated`；外部 scratch 写入仍如实记 `mutated`/进摘要，但不推进账本 rev、不武装验证义务、不推进 Rust `change_rev`。
  - 复用 Rust `files` 路径解析/写闸（符号链接、规范化、多工作区根）；命令、worker、未知/无法证明目标与相对路径逃逸保持严格。
  - 日记 receipt 增加 `workspaceMutated` 字段并与 Rust `change_rev` 分离，保留旧客户端默认语义。
  - 补齐外部 scratch、工作区相对/绝对/符号链接别名/移动删除/多根/命令/未知目标回归测试与变异自检。
- 改动文件（13 个）：`product/app/src-tauri/src/agent_runtime/journal.rs`、`product/app/src-tauri/src/agent_runtime/tests.rs`、`product/app/src-tauri/src/files.rs`、`product/app/src-tauri/src/lib.rs`、`product/app/test/agent-runtime-evidence.test.mjs`、`product/app/test/wave3-context-host.test.mjs`、`product/recon/agent_runtime/rounds.mjs`、`product/release/frontend/agent/decision.js`、`product/release/frontend/agent/evidence.js`、`product/release/frontend/agent/journal.js`、`product/release/frontend/agent/runtime.js`、`product/release/frontend/ol_context_wave3.js`、`product/release/frontend/patch_context_wave3.py`。

## 验证

- node `86/86`；runtime `7/7`；cargo `agent_runtime` `14/14`；files `47/47`。
- `run_offline.sh`：`123 files`，Python `961/961` + Node `19`，合计 `980/980 ALL GREEN`。
- 两处变异自检均转红，恢复后全绿。
- **未安装**：`~/Applications/OpenLumind.app` 仍为 `dd1aa66` 构建的 `lumind-ide` `78c301db…`（回滚点 `OpenLumind.app.bak-20261215-083846`），源码领先 1 笔代码提交待重装。`dev` `7a0caad` / `main` `6dc2a70` 仍冻结，未 push、未合并。

## self-improve 分支归档

- `self-improve` 分支及其 worktree 已清理；归档 tag `archive/self-improve-6bb178a` 指向 `6bb178a65b63159886327059bf6b0b8ede37f11a`，其 `product/` 与 feat 一致，只独有 `self-improve/` 9 份记录。
- 残留 `kettu/selfimprove` 工作树与分支已清理；旧备份分支 `backup/self-improve-pre-converge-ffd2547` 已按用户要求删除，不再保留；仅保留归档 tag `archive/self-improve-6bb178a`。

## 状态文档与归档

- 2026-12-15 在 `feat/skills-delivery-bundle` 本地提交状态文档：更新 `current.json`、`HANDOFF.md`、`构建与运行状态.md`、`README.md` 与本日志；将旧日志 `session_log_2026-12-12_交付类技能并入.md`、`session_log_2026-12-13_审核复核整改与周收尾.md` 以 `git mv` 归档至 `design/archive/sessions/`，并修正活跃文档链接。
- 主检出中未提交的用户文件与测试副产物（`design/status/evidence/agent_resources_20261213.json` 修改及 `.pnpm-store/`、`generated/`、`images/`、`年底工作汇报.pptx`、`年底工作汇报.slides.html`）未提交、未删除、未覆盖。

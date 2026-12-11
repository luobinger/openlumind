# 路线 B · Phase B2-Wave 1（前端轨）：前端审批 / 网关 / H8 / I1 / B5 / MCP 冻结 UI

> 分工：本工单为双轨并行中的前端轨（worktree `kettu-route-b-phase-b2wa-68c4b1d0`，分支 `kettu/route-b-phase-b2wave-1-01432-p0`，基线 `b92406b`）。Rust 轨（Codex，`...-f198cc43`）同波次并行，本轨未触其任何文件。红线遵守：未 `install_app.sh install`、未 `git push`、未触主仓库与 `~/.lumind/`。

## H4 前端命令审批防绕过（src/main.js + dist 补丁）

- 新增 `_normalizeCmdForGate`（剥 `bash -c` 壳、`$()`/反引号顶出、剥词首尾引号、去转义反斜杠、收路径前缀、剥子 shell 括号）；
- `_isDangerousCmd` 增加归一化复检：藏名高危（`""rm""`、`'git'`、`/bin/rm`、`r\m`）与嵌套执行（`(git push)`、`$(git push)`、反引号、`bash -c "git push"`）判危险；明文 `git push` 与日常 `rm -rf node_modules` 不进危险表；
- `_permRuleMatches` 命令主体双路比对（原文 + 归一化），deny/ask 规则不再被引号绕过；
- `_looksLikeReadOnlyCommand` 首词去引号后判白名单；`mvn/yarn/cargo/gradle` 的 `--version/-v/-V` 移出免审白名单（node/python/npm 等基线保留）；
- dist 侧：`patch_security_gates.py` 新增 `dangerous-cmd-normalize-h4` 规则重写 `w1n`（锚点唯一、幂等、变异验证红），dist 只读分类器本已不含四工具，无需改动；`test_security_gates.py` 新增运行时提取测试。

## H6 网关（brain.py + ol_bootstrap.js）

- `brain.py` 新增 `_neutralize_fake_system_tags` / `_neutralize_external_segments`，在 `prepare` / `prepare_anthropic` 入口只中和工具结果段的伪系统标签（`<system>`、`[SYSTEM]`、`<!-- system -->`、`〔系统指令〕` 等），只拆外壳保留正文；真 user 输入与 system 装配段不动；
- `ol_bootstrap.js` 两条出口（fetch、`http_request`）对非本地目标拒绝含 `[REDACTED` 占位符的 body；
- 测试：`test_brain.py` 新增 §18 三条（中和/保正文/不误杀用户输入），新增 `test_bootstrap_redacted.mjs` 并接入 `prepare_dist.sh`。

## H8 密钥打码零泄漏（JS + Rust）

- JS `_redactSecrets` 编号与未编号渲染全部去掉原文前缀（原 `slice(0,6)/slice(0,2)`、JWT `eyJ…`），统一 `[REDACTED…#n]` / `[REDACTED…]`；保留 URL/PEM 既有零泄漏形态；更新任务 #44 钉子到零泄漏形态，新增「普通字段名/标题文本（`description:`、`Authorization:` 标题）不误打码」回归；
- Rust `secret_vault::hint_of_value` 改为恒定 `••••`（原 head3+tail2 指纹泄漏进索引并经 list 回前端）；
- `conversation_store` 新增 `open_field_checked`：密文解密失败显式报错；`decode_snapshot` 解密/校验失败留警告走备份恢复，不再把密文当明文比 checksum；`conversation_session_load` 解密失败返回显式错误；
- `local_crypto` 加密路径本就无明文回落（`seal` 返回 Result），未改动。

## I1 配置/会话损坏保护

- 前端 `_persistChatHistoryOnce`：`_chatArchiveIncomplete` 守卫前移到 SQLite 写回之前（原仅守 legacy session.json，残缺状态会先覆盖 SQLite 快照）；
- `secret_vault::load_index` 损坏报错不覆盖原文件的既有行为补回归测试（`load_index_corrupt_never_overwrites_original`）；
- 快照层既有「主快照损坏 → 历史备份恢复 + `recovered_from_backup`」保持，新增失败警告；SQLite 无文件重命名语义，未做 `.corrupt-` 改名。

## B5 写路径取消 fuzzy 猜测（双轨同步项）

- `_resolveExisting` 删除 fuzzy fallback 段，只认精确命中；未命中交回 `_resolveRel` 默认落点由调用方既有「文件不存在」提示接手。读路径 fuzzy 本体（`_fuzzyFileCandidates` / `_crossDirBasenameFallback`）保留在 `read_file` 腿上。

## MCP 冻结重批 UI（双轨同步项，不扩范围）

- 摄入层读 `tool.frozen` 标记进 `_mcpToolMap`，冻结工具 descBody 换安全说明；
- 面板卡片显示冻结徽章与逐工具「重新批准」按钮，点击走 `mcp_tool_pin_review` 取 current 指纹 → `mcp_tool_pin_approve` CAS 批准；IPC 未注册时明确提示失败，不静默假装成功。

## 门禁结果

- `prepare_dist.sh` + `--check`：OK（3/3）。
- `npm test`：4005 例，4004 通过，1 红 = `前端调的每个后端命令，Rust 侧都注册了`（`mcp_tool_pin_review/approve` 已被前端调用，但本基线 `lib.rs` 未注册，需 Rust 轨合入后自动转绿；本轨不越界改 lib.rs）。
- `cargo test --lib`（src-tauri）：763 通过 / 0 失败 / 19 ignored。
- `cargo test --lib`（automation-framework）：94 / 0 / 13 ignored。
- `cargo check`：0 errors。
- `run_offline.sh`：108 文件，667/667（ALL GREEN；新增 oracle 构建前置后全绿）。
- `test_brain.py`：138/138。

## 跨轨交接（需 Codex Rust 轨）

1. 在 `lib.rs` 注册 `mcp_tool_pin_review`、`mcp_tool_pin_approve`、`mcp_environment_manifest`（前端 UI 已接线，后端合入即生效；`npm test` 唯一红灯随之转绿）。
2. MCP 环境清单 UI（`mcp_environment_manifest` 展示）本轨有余力边界外未做，留 Rust 轨合入后另行接或明确放弃。
3. `db.rs`：本次 grep 未确认存在「读失败写空默认」的配置覆盖点（`unwrap_or_default` 均为 Redis/Mongo 查询谓词解析）；如需加固，建议 Rust 轨按 `load_index` 式 fail-closed 审计配置读路径。
4. dist 内嵌上游打码渲染（混淆 bundle 内非 `src` 副本）不属本轨补丁面；src 侧已零泄漏，dist 侧编号占位符由 bootstrap 出网拦截兜底。

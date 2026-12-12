# 运行态缺口 → OL 落点

日期：2026-12-12。基线：OL 已装 1.2.0；MDO 0.14.32。
原则：**不复制用户会话正文**；只移植机制、模板与脚本。

| # | MDO 产物 | OL 现状 | 落点 | 风险 | 状态 |
|---|---|---|---|---|---|
| 1 | `~/.mrdayone/shell-snapshot/zsh.sh`（交互式 zsh 函数快照，Agent 命令开头加载） | `shell_env.rs` 只管环境变量/解释器；无快照、无前缀注入 | `src-tauri/src/shell_snapshot.rs`：`refresh()` 经 `probe_shell` 抓 `typeset -f`/`declare -f`，过滤 autoload 桩，写 `<app data>/shell-snapshot/<shell>.sh` 0600；`tasks.rs` 在 posix `-lc` 命令前 source 快照；启动后台刷新一次；命令 `shell_snapshot_refresh/status` | 只取函数；缺快照时零前缀；只 source 快照不跑 `.zshrc` | **已实现**（5 个单测） |
| 2 | `~/.mrdayone/bin/code-map.mjs` / `code-map-init.mjs` / `code-map-hook.mjs`，五个 hook 事件 | `bundled_skills/code-map/scripts/` 只有 `engine.mjs`/`cli.mjs`；无 hook 接线 | 三件套已拷入 `bundled_skills/code-map/scripts/`，`~/.mrdayone`→`~/.openlumind`、品牌替换；`SKILL.md` 已更新入口 | hook 事件要映射到 OL 的工具事件，不能假设 `.claude/settings.json` | **三件套已进 OL；hook 接线未做** |
| 3 | `~/.mrdayone/sessions/INDEX.md` + 每会话 JSON + 每项目 markdown 三节摘要 | `session_registry.rs` 有 `registry.json`，无 INDEX/每会话 JSON/项目摘要 | `session_registry.rs`：`write_roster` 写 `sessions/INDEX.md` + `sessions/<id>.json`；`write_project_summary_in` + `session_summary_write` 写 `projects/<slug>/sessions/<id>.md`（停在哪/做过的事/改过的文件，缺项写「未记录」）；会话 remove 时自动落一份摘要 | id 文件名消毒；缺字段不编造；摘要不含正文 | **INDEX + JSON + 三节摘要已实现** |
| 4 | `~/.mrdayone/skill-runtime/`：bin/ffmpeg、node 依赖（generaluser/spessasynth_core）、py venv 249 MB | 系统 ffmpeg + 冻结网关；无独立运行时 | `product/scripts/provision_skill_runtime.sh`：检测/下载 ffmpeg、`npm ci`、`uv venv`，落 `~/.openlumind/skill-runtime/` | 249 MB 不进仓库；许可证与平台差异 | **未实现**（依赖清单已提取） |
| 5 | `~/.mrdayone/crash.log`：HOST MAIN THREAD STALLED / WEB CONTENT PROCESS TERMINATED / footprint | `platform_b1::crash_log_since` 能读；无 watchdog 写 | `src-tauri/src/watchdog.rs`：`beat`/后台线程对比墙钟写 `HOST MAIN THREAD STALLED waited Ns`；`watchdog_webcontent_terminated`/`watchdog_footprint`；`crash.log` + `crash-events.jsonl`，按 kind 限频 60s；`ol_bootstrap.js` 每 4s beat | 限频、0600、原子追加；不把卡顿写成崩溃；启动前无心跳不报 | **已实现**（5 个单测 + 前端心跳） |
| 6 | `~/Library/Application Support/ai.devin.ide/chat-mirror/tauri___localhost/{open,closed,roster}.json.gz` | 无 chat-mirror | `src-tauri/src/chat_mirror.rs`：`split_mirror` 派生三份，`write_mirror_to` 原子写 0600 gzip；由 `session_registry::write_roster` 在每次 put/remove 时从 registry 重建（open=在册会话，closed=空，真实非伪造）；命令 `chat_mirror_write/read` | 0600；roster 只存 id 不存正文 | **已实现**（4 个单测 + 随 registry 自动重建） |

## 已对齐/不要反向对齐

- `secret-vault.json` 12 条 `{name,hint,updated_ms,note}` + 系统钥匙串：OL `secret_vault_index.json` 同构，已对齐。
- `projects/<slug>/memory/*.md`：OL `files.rs:903` 已实现，已对齐。
- MDO `settings.json` 0644 明文存 apiKey/gatewayApiKey；OL 按 ADR-003 走 0600 保险库。**不要反向对齐**。
- 技能集合：MDO 91 托管 + 93 目录；OL 93 目录，差集为空（MDO 多的 captae/ui-design 是本机安装）。

## 实施顺序建议

1. code-map hook 接线（已有三件套，缺事件映射）。
2. session 项目 markdown 三节摘要（已有 INDEX/JSON，缺续跑摘要）。
3. shell-snapshot（Rust 模块 + 命令前缀）。
4. chat-mirror（导出/节流/原子替换）。
5. watchdog（心跳/子进程终止/footprint）。
6. skill-runtime provisioning（不复制 venv）。

## 本轮验证

- `node --check`：`code-map.mjs` / `code-map-init.mjs` / `code-map-hook.mjs` 全通过。
- `python3 product/recon/skills2/test_bundled_skills.py`：4/4 passed。
- `cargo test --locked --lib session_registry::tests`：4/4 passed（含 roster INDEX/JSON 用例）。
- `cargo test --locked --lib`：815 passed / 0 failed / 20 ignored。
- `bash product/recon/run_offline.sh`：ALL GREEN，116 文件 / 727 Python 断言 / 合计 746/746。

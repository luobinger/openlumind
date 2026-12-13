# 0.14.32 运行态产物提取

本目录提取 MDO 0.14.32 的六类运行态产物，用于对照 OL 缺口。原则：

- 脚本/模板/schema 可以原样拿走；
- 含用户会话内容的文件（sessions/*.json、chat-mirror/*.json.gz、shell-snapshot/zsh.sh）**不复制原文**，只留 schema/template；
- 249 MB 的 skill-runtime venv 不复制，只留依赖清单与 provisioning 方案。

| 目录 | 内容 | 是否含用户数据 | OL 状态（2026-12-12 收口） |
|---|---|---|---|
| `shell-snapshot/` | `zsh.sh` 格式模板 + 生成/加载说明 | 原文含用户函数，已脱敏 | 已在 `main` 落地并随 T09 安装（`shell_snapshot.rs`） |
| `code-map/` | `code-map.mjs` / `code-map-init.mjs` / `code-map-hook.mjs` 历史参考 | 否 | 三件套已于 `1620bd9` 移除，现行 `cli.mjs` / `engine.mjs`，hook 事件已通（`ol_context_wave3.js → /api/ide/context-event → code_map_bridge.py → engine.mjs`） |
| `sessions/` | 会话 JSON schema、INDEX 模板、项目摘要三节模板 | schema 不含正文 | **已在 `main` 全量落地并随 T09 安装**（`session_registry.rs` 含 P1-3 4 项对齐 + 项目三节摘要） |
| `chat-mirror/` | open/closed/roster gzip JSON 的 schema | 原文含正文，已脱敏 | 已在 `main` 落地并随 T09 安装（`chat_mirror.rs`） |
| `skill-runtime/` | node 依赖清单 + 运行时说明 | 否 | 已提供 `provision_skill_runtime.sh`，249MB venv 仍未安装（不进包） |
| `watchdog/` | crash.log 事件样例 + 说明 | 样例已脱敏 | 已在 `main` 落地并随 T09 安装（`watchdog.rs` 含 P0-2 WebView 崩溃风暴熔断） |

## 读取顺序

1. `ALIGNMENT.md`：逐项 OL 落点、风险、下一步。
2. 对应子目录的 `README.md` / `SCHEMA.md`。
3. 需要原文时才看 `code-map/` 与 `skill-runtime/package*.json`；其余原文不要从 MDO 用户目录直接拷进仓库。

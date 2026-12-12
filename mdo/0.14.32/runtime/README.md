# 0.14.32 运行态产物提取

本目录提取 MDO 0.14.32 的六类运行态产物，用于对照 OL 缺口。原则：

- 脚本/模板/schema 可以原样拿走；
- 含用户会话内容的文件（sessions/*.json、chat-mirror/*.json.gz、shell-snapshot/zsh.sh）**不复制原文**，只留 schema/template；
- 249 MB 的 skill-runtime venv 不复制，只留依赖清单与 provisioning 方案。

| 目录 | 内容 | 是否含用户数据 | OL 状态 |
|---|---|---|---|
| `shell-snapshot/` | `zsh.sh` 格式模板 + 生成/加载说明 | 原文含用户函数，已脱敏 | 未实现 |
| `code-map/` | `code-map.mjs` / `code-map-init.mjs` / `code-map-hook.mjs` 三件套 | 否 | 三件套已进 OL skill，hook 事件未接线 |
| `sessions/` | 会话 JSON schema、INDEX 模板、项目摘要三节模板 | schema 不含正文 | **INDEX + 每会话 JSON 已实现**；项目 markdown 摘要未实现 |
| `chat-mirror/` | open/closed/roster gzip JSON 的 schema | 原文含正文，已脱敏 | 未实现 |
| `skill-runtime/` | node 依赖清单 + 运行时说明 | 否 | 未实现（不复制 venv） |
| `watchdog/` | crash.log 事件样例 + 说明 | 样例已脱敏 | 未实现（OL 已有读取端） |

## 读取顺序

1. `ALIGNMENT.md`：逐项 OL 落点、风险、下一步。
2. 对应子目录的 `README.md` / `SCHEMA.md`。
3. 需要原文时才看 `code-map/` 与 `skill-runtime/package*.json`；其余原文不要从 MDO 用户目录直接拷进仓库。

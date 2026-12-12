# 0.14.32 服务端内容（2026-12-12 抓取）

本目录原有的 `01`–`05` 文档是包体/工具/云端的差异分析；`server/` 是**实际抓取下来的服务端装配内容**，用于把 0.14.32 的新行为落成 OL 代码与守卫。

入口：

- [server/README.md](server/README.md) — 范围、安全边界、使用顺序
- [server/alignment/OL-DELTA-MAP.md](server/alignment/OL-DELTA-MAP.md) — 每个增量 → OL 文件 → 夹具
- [server/prompts/INDEX.md](server/prompts/INDEX.md) — agent/chat/plan 三个模式的提示词段落
- [server/tools/TOOL-DELTA.md](server/tools/TOOL-DELTA.md) — 9 个服务端新工具定义
- [server/skills/DIFF-0.14.31.md](server/skills/DIFF-0.14.31.md) — 4 新 + 16 变更技能
- [server/audit/ANTI-DISTILLATION-AUDIT.md](server/audit/ANTI-DISTILLATION-AUDIT.md) — 反蒸馏与抓取边界
- [server/alignment/IMPLEMENTATION-STATUS.md](server/alignment/IMPLEMENTATION-STATUS.md) — 本轮已实施内容、验证结果与未完成项
- [runtime/README.md](runtime/README.md) — 六类运行态产物（shell 快照、code-map 三件套、会话名册、skill-runtime、watchdog、chat-mirror）与 OL 缺口
- [runtime/ALIGNMENT.md](runtime/ALIGNMENT.md) — 运行态缺口 → OL 落点与实施顺序
- [HANDOFF-TASKS.md](HANDOFF-TASKS.md) — 后续 T01–T10 工作单（改动文件/步骤/验收/边界/分支），交给下一个 Agent 执行

一句话结论：服务端增量集中在提示词（尤其 `Doing the task`、`Reasoning`、`Delivering`、`Corrections`、`Temperament`、`Humor`、`Lateral craft`）、9 个新工具和 17 个功能开关。提示词增量已按 pull-only 落进 OL，`reverse-engineering` 两个缺失脚本已补；`probe_env`、`openapi_parser`、`docker_compose_up` 已接入目录与 direct 执行路径，其余 6 个新工具待 handler，见实施状态。

禁止照抄：`Mr. Day One` 身份、`Co-authored-by: Mr. Day One`、`Generated with [Mr. Day One]`、`michaelide.xyz`、`~/.mrdayone` 路径。用 `server/fixtures/test_branding_guard.py` 守。

# OpenLumind 动态状态与交接区（L1 / Status）

> 本目录是全仓**唯一的运行与测试状态区**，严格控制在极少量活跃文件；历史过程日志、验收截图与过期快照已全部迁入 [`../archive/`](../archive/README.md)。

| 文件 | 职责 |
| :--- | :--- |
| [current.json](current.json) | 机器与测试强校验的**单一事实源（SSOT）**：已装包版本/SHA、回滚点、各测试套件通过数 |
| [HANDOFF.md](HANDOFF.md) | **多 Agent 无缝交接看板**：当前分支与已装包差集、本地禁动文件、红线与待指令事项 |
| [构建与运行状态.md](构建与运行状态.md) | 当前构建链路、组件布局与运行态说明 |
| [doc_coverage_baseline.md](doc_coverage_baseline.md) | DocAgent 扫描生成的全仓公开函数文档覆盖率基线（249 文件 / 1,519 公开函数） |
| [复刻进度总览.md](复刻进度总览.md) | v1.2.0 当前基线摘要（历史长流水账已归档） |
| `session_log_*.md` | 最近两份活跃主里程碑记录（当前为 12-12 交付类技能并入、12-13 审核复核整改与周收尾，清单以 [`current.json`](current.json) 的 `latest_session_log` 与 [HANDOFF.md](HANDOFF.md) 为准）；超限时请将旧日志 `git mv` 至 `../archive/sessions/` |

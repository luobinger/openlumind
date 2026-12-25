# OpenLumind 动态状态与交接区（L1 / Status）

> **项目已暂时封存（2026-12-25）**。封存总结与经验沉淀见 [ARCHIVE.md](../../ARCHIVE.md)。复工先看 [HANDOFF.md](HANDOFF.md)，按 [current.json](current.json) 核对最新候选。旧候选的实测结果仅对当时版本有效。

| 文件 | 职责 |
| :--- | :--- |
| [current.json](current.json) | 机器与测试强校验的**单一事实源（SSOT）**：已装包版本/SHA、回滚点、各测试套件通过数 |
| [HANDOFF.md](HANDOFF.md) | **多 Agent 无缝交接看板**：当前分支与已装包差集、本地禁动文件、红线与待指令事项 |
| [构建与运行状态.md](构建与运行状态.md) | 当前构建链路、组件布局与运行态说明 |
| [doc_coverage_baseline.md](doc_coverage_baseline.md) | DocAgent 扫描生成的全仓公开函数文档覆盖率基线（249 文件 / 1,519 公开函数） |
| [复刻进度总览.md](复刻进度总览.md) | v1.2.0 当前基线摘要（历史长流水账已归档） |
| 里程碑日志 | [12 月 24 日阶段验收与开发暂停](session_log_2026-12-24_Next阶段验收与开发暂停.md) · [12 月 21 日独立化与隔离包](session_log_2026-12-21_独立化收口_隔离包构建与扫描门禁全链对齐.md)。活跃区保留最近两份，旧日志归入 `../archive/sessions/` |

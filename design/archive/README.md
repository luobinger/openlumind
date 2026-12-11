# 历史文档归档（禁止作为当前架构或待办依据）

> **致所有开发者与 AI Agent**：本目录下全部文件均为历史记录、早期方案、旧版上游文档或已完成的阶段性报告。  
> **切勿将本目录中的架构描述、二进制名（如 `michael-ide`）、旧域名（如 `code.mrday.one`）、旧计数（如 71 技能 / 893 知识块）或“待办/缺口清单”当作当前仓库事实。**

请改从以下权威入口读取当前状态：

- 仓库总索引：[INDEX.md](../../INDEX.md)
- 产品范围与合同：[PRODUCT.md](../../PRODUCT.md)、[10_OpenLumind_1.0.md](../development/10_OpenLumind_1.0.md)
- 状态单一事实源：[current.json](../status/current.json)、[构建与运行状态.md](../status/构建与运行状态.md)
- 现行开发文档集：[design/development/README.md](../development/README.md)

## 归档目录说明

| 子目录 | 归档内容 | 归档原因 |
| :--- | :--- | :--- |
| `upstream_michael_docs/` | 原上游 Michael-IDE 时期（2025–2026）遗留的诊断、审计、重构与完成报告 | 属于旧上游历史文档，内含大量 `Michael IDE` / 旧路径 / 已解决待办，极易误导 Agent |
| `sessions/` | 2026-11-30 至 2026-12-11 的过程会话日志、各轨 Final 与交接文档（`session_log_*` / `handoff_*`） | 历史过程流水账，当前状态以 `design/status/current.json` 及最新里程碑日志为准 |
| `status_snapshots/` | 早期验收快照、已完成审计清单、旧模块缺口表及早期网关 MVP 报告 | 其中的“未完成项”与旧计数大多已过时或完成 |
| `evidence/` | 2026-12-01 / 12-02 历史取证截图、抓包与提示词对比文本 | 仅留作历史追溯 |
| `architecture_legacy/` | 早期本地化提案、0.14.7→0.14.31 迁移方案与已撤销的快速迭代提案 | 已被 `design/development/01..10` 与当前真实源码取代 |
| `prompts/` | 已退役、无任何运行时入口引用的 5 份旧版系统提示词（`agent.txt` / `agent_lite.txt` / `design_system.txt` / `ui_design_flow.txt` / `ui_design_guide.txt`） | 已被 v3 模块化提示词图取代，仅留作历史追溯 |

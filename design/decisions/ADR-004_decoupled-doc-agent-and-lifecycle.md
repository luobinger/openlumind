---
status: active
verified_at: 2026-12-05
source_of_truth: product/tools/doc_agent/pipeline.py
---

# ADR-004：DocAgent 五智能体流水线独立工具化与四层文档生命周期

## 背景与取舍

1. 历史交接报告要求建立“依赖分析 → 代码阅读 → 拓扑序生成 → 源码验证 → 质量审核”的 DocAgent 五智能体文档能力，并在改函数时强制同步更新文档；但同时生产提示词 `product/server/prompts/reviewer.txt` 刻意要求**只报 correctness / security / performance**，屏蔽风格/文档噪声。
2. 全仓各时期会话日志、上游诊断报告与现行契约混放，导致多 Agent 进入工作区后容易误读旧档案。

## 决策

1. **能力解耦**：保持 `product/server/prompts/reviewer.txt` 低噪声定位不变；将 DocAgent 5 阶段流水线（Kahn 拓扑序强约束）、固定 6 栏位模板、全仓公开函数文档覆盖率基线扫描（`coverage.py`）与 git-diff 公开函数文档同步门禁（`check_doc_sync.py`）独立落地在 `product/tools/doc_agent/`。
2. **四层生命周期文档架构 + 多 Agent 交接协议**：
   - L1（根入口 + `current.json` + `HANDOFF.md`）→ L2（`development/` + `architecture/` + `decisions/ADR-*.md`）→ L3（`ops/`）→ L4（`archive/` 物理冷库，`.rgignore` 工具级屏蔽）。
   - 所有 L2/L3 规范带统一 YAML Frontmatter；`run_offline.sh` 自动运行 SSOT 一致性（`test_status_consistency.py`）与 0 断链+架构护栏（`test_doc_links.py`）。

## 守卫

- `python3 product/recon/doc_agent/test_doc_agent.py`（5/5）
- `python3 product/recon/hygiene/test_doc_links.py` & `test_status_consistency.py`

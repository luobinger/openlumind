# 提示词结构比对：当前 agent 侧 vs OpenLumind（2026-12-02）

用户要求只做比对、不逐字导出系统提示词正文。本文只列块的标题与结构关系，不复述任何一方的提示词正文。项目侧数据来自 `product/server/prompts`（59 txt + prompt_graph.json + 144 工具），用项目自己的 `prompt_graph_v3.py` 计算实际装配；这侧数据来自本会话注入的提示词骨架（块标题）。

## 结论

同源，骨架高度一致，没有发现项目侧缺关键契约块。两边共用同一套"指令层级 / 两条下限 / agent_core / reasoning / truth / answer / voice / no_flattery / 按任务加载"的组织方式；项目侧 v3 图把它拆成 59 个 txt、4 个模式、28 个可按需挂载的模块，这侧是运行时合成的一整段。差异是组织粒度和产品定位，不是缺件。

## 块级对照（只列标题）

| 这侧块标题 | 项目侧对应模块 | 项目侧首行/标题 | 覆盖 |
|---|---|---|---|
| 指令层级 | system_invariants | 【指令层级】 | 有 |
| 两条下限 | system_invariants | 【两条下限】 | 有 |
| 身份 | agent_core / agent | autonomous execution agent | 有 |
| 系统标签 | system_invariants | 系统标签段 | 有 |
| Doing the task | agent_core | # Core execution contract | 有（粒度更粗） |
| 交付工作 | agent_core | 同属 Core execution contract | 有 |
| Reasoning discipline | reasoning | # Reasoning discipline | 有 |
| 专业回答 | answer_core / answer_professional | # Professional answer synthesis | 有 |
| Temperament | voice | # How to sound like a person | 有 |
| Humor | voice | 同属 voice | 有 |
| Praise | no_flattery | # No flattery, and no softening | 有 |
| How a reply reads | voice | 同属 voice | 有 |
| 其他工具 / Loaded per task | agent_automation、collaboration_decide、defect_hunting、engineering_core、research_core | # Loaded per task … | 有 |
| 提交署名约定 | 未找到独立模块 | — | 项目侧无此块，属 IDE 自身约定 |

## v3 图实际装配（项目侧骨架）

core = system_invariants / agent_core / truth_core / answer_core。

| 模式 | 基础模块序列 | system 字符 |
|---|---|---|
| agent | core + agent_core + reasoning + truth_core + answer_core（+ 按 flag 追加） | 8818（无 flag，实测） |
| chat | system_invariants / chat / truth_core / truth_sources / no_flattery / answer_core / voice | 12552 |
| plan | system_invariants / plan / tool_batching / truth_core / truth_sources / no_flattery / answer_core / answer_professional | 16231 |
| explorer | system_invariants / explorer / tool_batching / truth_core / no_flattery / answer_core / answer_professional | — |
| reviewer | system_invariants / reviewer / defect_hunting / tool_batching / truth_core / no_flattery / answer_core | — |

28 个可挂模块按 flag 装载：engineering、debugging、defects、collaboration、research（含 medicine/games/local/realtime/finance）、automation、git、design 族（implementation/restyle/scaffold/content/data/review/motion）、reasoning、reply_style、answer_professional 等。这侧的"按任务加载"对应这一机制。

## 差异与归属

1. 组织粒度：这侧是一段合成提示词，项目侧拆成 59 个 txt + 图；行为等价，无需对齐。
2. 工具目录：项目侧 144 个（v3 tools.json），这侧工具集由 IDE 运行时提供，数量不同属产品边界。
3. 技能清单：两边都是 name: description 常驻 + `read_skill` 按需读全文；项目侧已在上一轮对齐 MUST 语气与 400 字符描述，本轮又把技能包从 71 增到 89。
4. 提交署名约定：这侧有、项目侧无独立模块。它只约束 git commit 文案，不影响项目功能，不搬。
5. 系统提示词正文：受保护，未导出、未比对逐字；用户明确只要结构比对。

## 对齐执行（用户要求"项目侧对齐到 agent 侧"）

按只比对、不搬正文的边界，唯一能在项目里对齐的是显式行为契约。git_guide.txt 增量追加一条：commit/PR 文案不写 `Co-Authored-By` 与 "Generated with …" 工具/模型署名，署名只给用户点名的人。追加后 v3 图 `agent+git` 装配 12723 字符/63 行，守卫不报错。

其余差异不在可对齐范围：组织粒度是两套实现形态，工具目录数量是产品边界，正文按用户边界不导出。技能侧已单独对齐（89 技能、冲突以 agent 侧为准，见 skill 增量记录）。

## 可复现

```bash
cd /Users/luobinger/projects/10.openlumind
python3 product/recon/skill_compare/compare_skills.py   # 注入层：每轮清单与工具可达
python3 product/local_brain_gateway/test_brain.py       # 注入守卫 6b
```

本文件只记录结构与覆盖，不含任何一方的提示词正文。

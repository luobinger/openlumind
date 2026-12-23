---
status: draft
verified_at: 2026-12-21
source_of_truth: PRODUCT.md
---

# Vetta 与 OpenLumind 智能能力对照

**建议先验证 Vetta 桌面端和本地 Agent 整体承载 OpenLumind 的工程规则。** 优先投资两件事。一是让模型在发生具体动作后及时拿到相应指导。二是让用户知道本次修改是否真的通过了约定验证。第三项按实测收益扩充技能和检索。实施边界与验收见[融合方案](vetta-integration-plan.md)。

## 比较口径

- Vetta 取本机 `/Users/luobinger/projects/07.open-vetta`，`main@4cf1dd184`，桌面版 `0.6.62`，桌面插件 API `2.20.0`。按 `docs/adr/0156-desktop-drops-vetta-serv.md` 及 `docs/desktop/build-modes.md`，以当前开源免费、移除 vetta-serv 依赖、用户自带模型的版本为准。模型供应商费用另计。
- OpenLumind 取 `feat/frontend-pure-source@b804f34e` 加 12 月 21 日现场未提交改动。看 [Next 正式源码](../../product/app/src-next/)、[本地网关](../../product/local_brain_gateway/)与[隔离桌面验证记录](../status/session_log_2026-12-21_独立化收口_隔离包构建与扫描门禁全链对齐.md)。正式安装包与当前工作树不能混作同一基线。
- 下文“独有”限于这两个版本中，已在 OpenLumind 找到具体实现、在 Vetta 对应路径未见同等实现的部分。扩展接口可实现、内置已启用、真实模型效果好是三个不同判断。未做整个 Vetta 桌面的端到端验收。
- 表中 Vetta 的 `CA/` 指 `packages/coding-agent/src/`，`RN/` 指 `packages/runtime-node/src/coding/`，`DP/` 指 `apps/desktop/src/main/plugins/`。OpenLumind 的 `G/` 指 `product/local_brain_gateway/`，`A/` 指 `product/app/src-next/features/agent/`。路径均相对各自仓库。

## 一、哪些能力直接沿用，哪些值得融合

| 用户需要的能力 | Vetta 已有依据 | OpenLumind 的实现与差异 | 决策 |
|---|---|---|---|
| 模型接入、流式请求和重试 | `packages/ai`、`CA/execution/turn/turn-retry-controller.ts` | `G/models.py`、`gateway.py` 有协议适配、流恢复及本地模型管理 | 先用 Vetta。逐一复测实际供应商的工具流、取消、断流和恢复，遇到明确缺口再补适配 |
| 组装系统提示词 | `CA/model-context/system-prompt-sources.ts`、`prompt-document.ts` 支持有序块、稳定与动态内容、预算估算 | `G/brain.py` 和 `prompt_graph_v3.py` 有模式、模型、任务信号、后续动作规则 | Vetta 统一组装，只引入选中的规则和文本 |
| 根据任务切换指导 | `CA/model-context/plugin-runtime.ts` 支持轮次和用户追加输入刷新，`vetta-ui-design` 已按设计场景激活工具与提示 | `plan_tail` 能依据刚操作的文件和工具记录调整下一次指导 | **高价值增量**。映射真实事件，补足跨场景选择与同轮去重 |
| 技能发现与按需调用 | `CA/resources/skills/` 有目录发现、描述、禁用自动调用、`invoke_skill` | `G/bundled_skills/` 是可挑选的流程内容，部分依赖脚本、旧工具、路径或子代理 | 保留 Vetta 加载器，按任务迁移内容 |
| 工具目录与延迟发现 | `CA/features/tool-disclosure/`、`packages/runtime-mcp`、插件工具 | `A/toolContract.ts`、`toolSearch.ts` 有独立工具定义与筛选 | 单一目录。映射已发生的事件，避免注册另一套同义工具 |
| 规划、只读与审批 | `CA/features/plan-mode/` 有工具与命令双层策略、角色约束 | OpenLumind 的 Ask 零工具、Plan 只读、Agent 写前审批有隔离窗口记录 | 保留宿主审批，单列 Ask 零工具与拒绝无副作用验收 |
| 子代理与角色 | `packages/runtime-subagents`、`CA/composition/subagent/profiles.ts` | `G/next_resources/prompts_v3/` 有 explorer、reviewer 和分工规范 | 只补审查方法。角色名不能证明权限相同 |
| 目标续跑、停滞与失败恢复 | `CA/features/goal/` 可续跑，连续失败或无进展达到阈值会暂停 | `G/agent_health.py`、`agent_policy.py`、`brain.py` 有重复错误、空转、咨询预算判据 | 沿用宿主。仅评测补充诊断建议是否有用，避免多重重试和自动付费咨询 |
| 长对话与记忆 | `CA/memory/` 有事实、日志、刷新和滚动，`CA/compaction/` 有工作状态恢复 | `G/context_policy.py`、`brain.py` 有上下文压缩和任务状态策略 | 由 Vetta 管。验证状态使用确定性记录，不能靠模型回忆恢复 |
| 工具前后干预 | 插件 Hook 支持执行前、成功、失败、停止等事件，`packages/ecosystem-adapter/src/hooks/runtime.ts` 处理结果 | `A/toolLoop.ts` 消费审批与工具结果，并在交付前复查 | 复用 Hook，先验证丢事件、超时及同轮模型可见性 |
| 修改后有没有真的验证 | Git 预设 `packages/plugins/presets/git/src/git/turnLedger.ts` 有变更快照与归属，Goal 有进度检查 | `A/evidenceLedger.ts` 有约定检查、变更后失效、漏测、失败判定 | **优先级最高的增量**。保留判定语义，修正检查项未登记问题。Git 变更和目标完成均不能证明测试通过 |
| 联动修改是否漏项 | Git 提供差异和操作记录 | `G/code_map_bridge.py`、`G/bundled_skills/code-map/scripts/engine.mjs` 有项目规则、关联文件组与遗漏提示 | 选配。仅显式维护的关联规则可作为验收要求，历史共改只供复查 |
| 资料管理与引用 | `packages/runtime-knowledge/src/query/knowledge-query.ts`、`CA/features/knowledge/` 有标签组合过滤、页面和原始材料管理 | `G/knowledge.py`、`zh_terms.json` 有中文切词、BM25 分块排序和本地语料 | Vetta 管资料。用相同文档评测检索增益，再决定是否增加可重建索引 |
| 浏览器、图片、设计、文档 | `packages/plugins/presets/` 下有 browser、image-gen、vetta-ui-design、office-viewer 等 | OpenLumind 有浏览器桥、专项指南及带脚本技能 | Vetta 先用现成能力。查看、编辑、导出、登录态隔离分别测，不能从预设名称推断等价 |
| 自动化、远程、会话迁移和开发环境 | Vetta 有桌面会话、工具和任务框架 | OpenLumind 有特定的 Tauri 命令、会话数据和项目工作流 | **尚未证明可替换**。产品切换前独立验收，不计入本次智能融合收益 |

## 二、三组可复核的差异

### 1. 提示词能装入，不等于用得好

用当前 [提示词图](../../product/local_brain_gateway/next_resources/prompts_v3/prompt_graph.json)和[编排器](../../product/local_brain_gateway/prompt_graph_v3.py)在无特定模型、空任务标志下运行 `build_system`，再把结果作为唯一新增块交给 Vetta 的 `applySystemPromptOperation` 和 `compileSystemPromptDraft`。五种输出文本均完整保留。

| 模式 | JS 字符串长度 | Vetta 单块估算 token |
|---|---:|---:|
| agent | 16,217 | 4,055 |
| chat | 18,234 | 4,559 |
| plan | 22,523 | 5,631 |
| explorer | 18,185 | 4,547 |
| reviewer | 25,954 | 6,489 |

数值来自内存编译，不含 Vetta 自身提示词、历史和工具定义，也未经模型分词器计量。全量叠加会引入身份、工具名、权限和预算冲突。先测试短规则与条件追加。

在 `src/App.tsx` 写入样例中，OpenLumind 规则直接接收 `write` 或 `edit` 时没有命中，按原工具形态输入后可选出写作、设计、实现、数据和动效五项。这个样例检验的是事件接口，不能据此认定五项都应该发送。首轮只发与请求和实际操作同时相关的指导。

| 36 个动态模块的处置建议 | 模块 ID | 理由 |
|---|---|---|
| 首批提炼 | `engineering`、`debugging`、`defects`、`delivery_contract`、`corrections` | 分别约束读改验、故障复现、缺陷证据、交付说明和用户纠正 |
| 有写入再评测 | `writing`、`defects_write`、`scaffold_commands`、`capture` | 需匹配工具、项目策略和可用产物 |
| 与宿主专长逐项比 | `design`、`design_implementation`、`design_restyle`、`design_scaffold`、`design_content`、`design_data`、`design_review`、`design_motion` | 先排除与设计插件重复的指导 |
| 需确认工具与权限 | `collaboration`、`collaboration_dispatch`、`automation`、`git`、`images` | 不引入额外派工、写入或外发权限 |
| 暂缓研究类 | `research`、`research_isolation`、`research_medicine`、`research_games`、`research_local`、`research_realtime`、`research_finance` | 按业务和可用检索来源选取 |
| 留作可选风格或方法 | `reasoning`、`reply_style`、`answer_professional`、`rule_leverage`、`temperament`、`humor`、`lateral_craft` | 避免重复人格和常驻冗余 |

其中 34 项有 `pull` 指南说明，`defects_write` 与 `research_isolation` 没有。34 是 36 的子集。模式基础块另算。

### 2. 宿主能接受哪些控制

直接调用 Vetta `CA/features/plan-mode/plan-mode-tool-policy.ts` 和命令策略，在内存检查默认 Plan 行为。

| 场景 | 观测 | 对融合的限制 |
|---|---|---|
| `read`、`invoke_skill`、`kb_filter_by_tags` | 可见且策略允许 | 仍需检查技能内容与可读范围 |
| `edit`、`knowledge_search`、`load_guide`、`mcp__local__knowledge_search` | 不可见且策略拒绝 | 不假设普通插件或 MCP 只读工具自动放行 |
| `bash` | 可见，`cat sum.mjs` 允许，`node --test sum.test.mjs` 拒绝 | Plan 不跑验收命令 |
| `spawn_agent` | 可见，explorer 允许，worker 拒绝 | 分派也受角色约束 |

另用 `DP/coding-agent-hook-result.ts` 真实解析器与 `EcosystemHookRuntime`，模拟宿主和插件，依次发送用户输入、编辑前后、Stop。同轮标识一致。`block`、`stop`、`continue` 各得到 0 个续跑片段，`continue-agent` 配一个片段得到 1 个。这里只测了返回值传递，尚未证明桌面真实请求一定消费它。

`DP/coding-agent-hook-adapter.ts` 的普通 Hook 默认超时为 3 秒，异常可能放行。`required: true` 的强制语义限满足版本要求且已注册启用的 PreToolUse。Stop 不具备同等保障。首批插件只提供证据状态和补验建议，任何硬性完成限制都须验证宿主执行路径。

### 3. OpenLumind 也有需要先修正的缺口

[隔离桌面记录](../status/session_log_2026-12-21_独立化收口_隔离包构建与扫描门禁全链对齐.md)中，受控上游演示过拒绝写入后摘要不变、漏验触发 `CHECK_MISSING`、再次修改后触发 `CHECK_STALE`、根目录复验通过。另一次反例中，同名命令在 `other/` 跑了无关测试，聊天入口仍给出 `verified`。原因是入口未登记约定的目录和检查项。[账本](../../product/app/src-next/features/agent/evidenceLedger.ts)接受显式要求时能区分两者。

因此融合验收应把“先登记要验证什么”放在“识别运行结果”之前。重启默认回到新会话、手动能找回旧记录也应作为对照局限保留。两端都不能凭历史聊天文本恢复绿色状态。

## 三、技能和知识的实际价值

| 资产 | 核对结果 | 使用界限 |
|---|---|---|
| [技能目录](../../product/local_brain_gateway/bundled_skills/) | 一级入口 116，沿用默认排除项后 114，14 项禁止模型自动调用，最多 100 项可自动发现 | 另有 88 个嵌套入口。按文件白名单打包，禁止直接递归挂载 |
| 兼容性 | 114 项中 18 项有非空脚本目录，30 项正文命中选定旧工具名。两组可能重叠 | 先审脚本、依赖、权限、路径、引用与输出，再决定可执行范围 |
| 加载结果 | 用户附件报告 112 项直接加载，`app-scripting`、`blender` 经元数据处理后达 114 项 | 本机 Vetta 未装齐加载器依赖，本轮未独立复跑这项。解析成功不能证明执行成功 |
| Vetta 自带内容 | 本次统计两个预设目录下受 Git 跟踪的 `SKILL.md` 共 10 + 3 个 | 没有同目录名仅说明命名不同。宿主还有内置工具、插件和用户技能，数量不能代表能力差值 |
| [知识语料](../../product/local_brain_gateway/next_resources/knowledge/) | 22 个领域、58 个 Markdown 文件，本地索引约 510 块 | 检索样例 `React hooks useEffect` 命中 2 条，齿轮泵和油封样例均未命中。不能据此承诺液压专业覆盖 |

“做一个齿轮泵选型页面，带图表和动画”能触发 UI、数据、动效信号。“分析齿轮泵容积效率下降的原因”没有触发同类专项信号。前者证明页面任务识别，后者提示工业能力仍需单独建设。建议用经授权的产品手册、台架数据和故障案例做独立盲测，检查型号、版本、单位、工况和引用，缺资料时要求明确缺项。

## 四、证据边界与复查入口

本轮实际运行了两个策略探针、五种提示词内存编译和文件清点。桌面案例来自已有记录。尚无同模型质量、成本、延迟及插件真窗口数据。Vetta 对应回归可从 `packages/coding-agent/test/` 下的 `features/plan-mode/plan-mode-policy.test.ts`、`composition/goal-execution.test.ts`、`system-prompt-document.test.ts`、`skill-discovery-port.test.ts` 和 `packages/runtime-knowledge/test/knowledge-tag-filter.test.ts` 开始。OpenLumind 对照见 [Next 受控回放](../../product/app/test/p3-loopback-e2e.test.mjs)、[网关测试](../../product/local_brain_gateway/test_brain.py)及[资源来源声明](../../product/local_brain_gateway/next_resources/NOTICE.md)。

**决策边界**　现有证据足以安排低成本验证。是否终止 [Next 前端计划](../frontend-next/next-development-plan.md)、迁移历史或改变发布架构，须待[融合方案](vetta-integration-plan.md)的替代评审。

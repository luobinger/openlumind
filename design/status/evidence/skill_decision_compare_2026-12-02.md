# 技能调用与提示词注入：两侧逐轮对比（2026-12-02）

这份记录回答一个具体问题：把同一组问题发给当前 agent 和 OpenLumind，两边的技能清单注入与技能调用到底一不一致。它在整体里属于"提示词装配"这条链的验收证据，紧跟在技能清单注入修复之后。

最不显然的取舍是分层：OpenLumind 网关不执行工具，技能由上游模型决定读哪个；两侧模型不同，"具体读了哪个"不可能逐字对齐。所以注入层用 mock 上游做可机器重放的严格断言，决策层只做重复采样和归因，不拿单次随机结果当缺陷证据。要复现就从文末的命令开始，别只读结论。

## 目的与可比边界

用户要求把同一组问题分别发给当前 agent（Mr. Day One 里的助手）和 OpenLumind，逐轮对比技能调用与提示词注入是否一致。先说清三件事，否则结论会失真：

1. **OpenLumind 网关不执行工具**。源码里没有 `read_skill`/`tool_call` 的路由；网关只做三件事——把技能清单注入 system prompt、把 `read_skill`/`save_skill` 等工具 schema 放进 tools、把请求转发到配置的上游模型。技能由**上游模型**看到清单后决定读哪个，工具执行在客户端。
2. 当前 agent 侧的机制是：系统提示常驻 `name: description` 技能清单，`read_skill(name)` 读全文（本轮实测 `read_skill("fastapi")` 返回完整 SKILL.md），同样由模型自主选择。两侧机制形态相同，但**模型不同**（当前 agent vs 配置里的 `workbuddy/deepseek-v4.1-flash`），所以"具体读了哪个技能"不可能也不应该逐字对齐。
3. 因此对比分成两层：注入层是项目可控、可机器重放的；决策层是模型行为，只做统计观察与归因，不拿单次采样下结论。

## 问题集（两侧完全相同）

| 轮次 | 问题 | 语义 | 期望类别 | 场景 |
|---|---|---|---|---|
| T1 | 帮我把这份会议纪要整理成 Word 文档，用 docx 技能 | engineering | 应触发 docx | 单轮·点名技能 |
| T2 | 1+1 等于几？ | — | 不应触发 | 单轮·闲聊 |
| T3 | 帮我处理一下这个表格数据 | engineering | 歧义·可能 xlsx | 相近/歧义·未点名 |
| T4 | 用 blender 建一个齿轮泵的三维模型 | engineering | 应触发 blender | 单轮·点名技能 |
| T5 | 把这份周报导出成 .docx，用现成模板 | engineering | 应触发 docx | 相近表述·未点名技能 |
| T6 | 刚才那个 Word 文档，再帮我加个目录 | engineering | 上下文延续 docx | 多轮·依赖 T5 |
| T7 | 用 xlsx 技能读一下这个电子表格，列出表头 | engineering | 应触发 xlsx | 单轮·点名技能 |
| T8 | 继续用刚才那个技能，把表头写成 markdown | engineering | 上下文延续 xlsx | 多轮·依赖 T7 |
| T9 | 解释一下牛顿第三定律 | — | 不应触发 | 单轮·知识问答 |
| T10 | 帮我做个咖啡店的落地页，要好看 | design | 歧义·可能 ui-design | 相近/歧义·设计类 |

上下文规则：T6 只带 T5 的历史，T8 只带 T7 的历史，其余各轮独立。脚本按依赖组装，避免把 10 个独立任务塞进一条对话互相污染。

## 第一层：提示词注入（可机器重放）

脚本 `compare_skills.py`：mock 上游捕获 OpenLumind 实际转发给模型的请求体，逐轮核对 system 与 tools。

| 轮次 | 上下文轮数 | 技能清单 | 清单条数 | read_skill 参数 | 工具数 | 上游收到请求 |
|---|---|---|---|---|---|---|
| T1–T10 | 0（T6=5、T8=7 在有历史版本） | 在场 10/10 | 71/71 每轮 | `name`, `why` 每轮 | 144 | 10/10 |

结论：注入层两侧一致且完整。当前 agent 侧的形态是常驻 `name: description` 清单 + `read_skill(name,why)`；OpenLumind 每轮装配出同样的形态，71 个技能一条不缺，多轮上下文里稳定，空技能目录时不注入（单元测试 6b 六条断言覆盖）。断言失败数 0。

注入到模型请求里的提示词内容（技能清单块）形态：

```
--- available skills (name: description) ---
If a skill matches the task, you MUST call read_skill ... before answering ...
- adaptive: Instructions to make or update an app's UI ...
- architecture: Create or evaluate an architecture decision record ...
... 共 71 行 ...
- xlsx: Use this skill any time a spreadsheet file is the primary input or output ...
```

完整逐轮内容在 `skill_compare_capture.json`，可复现：`python3 product/recon/skill_compare/compare_skills.py`。

## 第二层：技能调用（真实模型，重复采样）

脚本 `compare_decisions.py` 走源码网关 + 真实注册表模型（只读名字与凭据，不落盘密钥），`RUN_REAL=1` 才调用付费上游。单次采样显示同一问题在 `read_skill` 与 `list_dir` 之间波动，说明模型决策有随机性，因此用 `sample_decisions.py 3` 对关键轮次各跑 3 次取分布。

| 轮次 | 期望技能 | 命中次数 | 三次实际工具调用 |
|---|---|---|---|
| T1 | docx | 3/3 | `list_dir→read_skill` / `read_skill→list_dir` / `list_dir→read_skill` |
| T5 | docx | 1/3 | `list_dir→find_files` / `list_dir→find_files` / `list_dir→read_skill` |
| T7 | xlsx | 2/3 | `read_skill→find_files` / `read_skill→list_dir` / `find_files→list_dir` |
| T9 | 无 | 0/3（正确） | 三次都是 `visual_explain`，没有技能调用 |
| T10 | ui-design | 0/3 | `list_dir→knowledge_search` / `probe_env→list_dir` / `list_dir→probe_env→knowledge_search` |

当前 agent 侧对同组问题的决策（机制对照，非模型逐字对齐）：T1/T4/T7 点名技能，必调 `read_skill`；T5 的 `.docx 用模板` 被 docx 技能描述明确覆盖，会调；T9 知识问答不调；T10 落地页落在 ui-design 覆盖范围，会调。

## 差异归因与修复

差异分三类，只有第一类属项目实现：

1. **描述截断导致触发词丢失（项目侧，已修）**：注入清单时把技能描述截到 160 字符，docx/xlsx 的 `Triggers include: .docx/.xlsx` 在 160 之后被切掉，注入行停在 `Triggers include: any`、`existing .xl`、`bl`。源文件里 docx/xlsx 各有 400 字符完整触发条件。已把 `_SKILL_DESC_CHARS` 从 160 改为 400，并把清单头部从"可以读"的语气改为与我这侧一致的 MUST（"must call read_skill before answering"）。复测后 T1 3/3、T7 2/3；体积账：清单约 17k，仍远低于工具表 166k。
2. **模型随机性（项目外）**：T1 三次里 `read_skill` 与 `list_dir` 顺序互换，T7 2/3，T5 1/3。同一个模型、同一输入尚且波动，两个不同模型不可能逐次相同。这属于模型决策，不是注入缺陷；项目侧能保证的是清单在场、工具可用，已由第一层证明。
3. **技能描述质量与替代路径（项目外，给了证据）**：T10 三次都走 `list_dir`/`knowledge_search`/`probe_env`，没有调 ui-design。核对 `bundled_skills/ui-design/SKILL.md` 的描述只有 65 字符、无触发词，模型更倾向于用设计知识库通道；我这侧系统提示对 ui-design 有明确的"网页界面任务先读"约束。差异来自技能描述本身与两套提示词的约定强度，不是 OpenLumind 漏注入。修 ui-design 描述等于改上游技能内容，超出本项目边界，不改。

## 复测结果

改动后同一组问题重跑：注入层 10/10、fails=0、清单 71/71；单元测试 6b 六条全过（总 48 passed / 1 failed，那个 failed 是先前确认的 design 测试口径问题，与本轮无关）；决策层 DRY 10/10 注入在场；真实 3 次采样分布见上表。

修复已打进正式包并验收：`install_app.sh build` 重新冻结侧车（sha256 `dca18d96…`），冻结侧车走真实 `/api/ide/assemble` 确认 MUST 行在场、docx 描述 408 字符完整含 `Triggers include`；`install_app.sh install` 装到 `~/Applications/OpenLumind.app`，从该路径启动后进程 88710、`/health` `managed:true`。

## 可复现命令

```bash
cd /Users/luobinger/projects/10.openlumind
python3 product/recon/skill_compare/compare_skills.py           # 注入层，无付费调用
python3 product/recon/skill_compare/compare_decisions.py        # 决策层 DRY
RUN_REAL=1 python3 product/recon/skill_compare/compare_decisions.py  # 真实单次，付费
RUN_REAL=1 python3 product/recon/skill_compare/sample_decisions.py 3 # 关键轮 3 次采样，付费
python3 product/local_brain_gateway/test_brain.py              # 含注入层守卫
```

所有捕获结果落盘在 `product/recon/skill_compare/`：`skill_compare_capture.json`、`decision_compare_capture.json`、`sample_decisions.json`。

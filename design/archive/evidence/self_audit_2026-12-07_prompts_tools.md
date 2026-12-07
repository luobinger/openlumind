---
status: archived
archived_at: 2026-12-07
verified_at: 2026-12-07
source_of_truth: product/server/prompts/, product/local_brain_gateway/, product/app/src/, product/server/src/
---

# 提示词与工具自查审核（2026-12-07）

为什么有这份文件：2026-12-07 上午刚对提示词和工具做过一轮补齐，需要有人回头用运行时的真实行为验证「补的东西是否真的接上了」。它是一份**审核记录与修改工单**，不是现行规范；结论按严重度排序，每条带证据位置，后续执行方照单修即可。取舍是：只做结构级对照、不导出提示词正文，所以这份文档能进仓库、能交接；代价是具体措辞的质量（语气、措辞好坏）不在本次覆盖范围内。

这次审核以「成熟的 IDE Agent（Mr. Day One）」为参照，但只做**结构级对照**：比对模块是否覆盖、装配是否接通、提示词点到的东西在运行时是否存在。不逐字导出任何一方的提示词正文，也不改代码。

## 一、审核范围

- 精读：`system_invariants`、`agent_core`、`reader_state`、`truth_core`、`answer_core`、`no_flattery`、`memory`、`images`、`rule_leverage`、`prompt_graph.json`、`prompts/README.md`、`13_提示词结构对照与完善清单.md`、`12_工具逐个调用结果与test_flow_workflow搭建方案.md`。
- 全量扫描：`product/server/prompts/*.txt` 的工具名引用（正则），对照 `tools.json`(144) 与 `tools_01431.json`(87) 两套目录。
- 实跑：
  - Python 装配 `prompt_graph_v3.build_system()`：agent/chat/plan/explorer/reviewer 全模式，以及 engineering/design/research/network_capture/defects_write/images 等关键旗标。
  - `cd product/server && cargo test prompt_graph_is_valid`（结果：编译失败，见 2.5）。
- 没有做：真实启动桌面应用点一遍；没有逐字读完 61 个提示词文件（读的是核心 + 新增模块 + 全量工具名扫描）；没有重跑 87 工具逐个调用（12 号文档已有记录）。

---

## 二、P0：会让功能实际失效或门禁失真的问题

### 2.1 提示词教的工具名，和运行时下发的工具目录系统性错位

**事实。** 网关默认下发收敛后的 87 工具目录：

- `brain.py:131` `_use_consolidated_tools()` 默认返回 True，`OPENLUMIND_TOOL_CATALOG` 默认 `01431`。
- `active_tool_catalog()` 返回 `TOOL_BY_NAME_01431`，即 `tools_01431.json` 的 87 个工具。
- 144 目录只在 `OPENLUMIND_TOOL_CATALOG=legacy144` 时使用。

但提示词正文大量使用 144 时代的细分工具名。实测（脚本对照 87/144 名单，排除字段名与英文词）至少这些文件仍写着 87 里不存在的名字：

| 提示词文件 | 引用了但不在 87 目录的名字 |
|---|---|
| `agent_core.txt` | `run_cmd`、`run_in_terminal` |
| `agent_automation.txt` | `background_monitor`、`read_screen`、`ui_click` |
| `design_components.txt` | `iconify_search` |
| `design_content.txt` | `generate_image` |
| `engineering_core.txt` | `get_diagnostics`、`git_diff`、`run_cmd`、`semantic_search` |
| `explorer.txt` | `cve_search`、`get_diagnostics`、`git_blame`、`git_diff`、`git_log`、`git_status`、`github_repo`、`github_search`、`lsp_definition`、`lsp_references`、`lsp_symbols`、`mdn_search`、`read_logs`、`read_terminal`、`stackoverflow_search` |
| `git_guide.txt` | `get_diagnostics`、`git_blame`、`git_branch`、`git_commit`、`git_conflicts`、`git_diff`、`git_log`、`git_push`、`git_stash_pop`、`git_status`、`run_cmd` |
| `model_notes@deepseek/glm/grok/qwen` | `run_cmd` |
| `plan.txt` | `get_diagnostics`、`git_diff`、`git_log`、`git_status`、`lsp_definition`、`lsp_references`、`read_logs` |
| `research_core.txt` | `arxiv_search`、`clinical_trials_search`、`crossref_search`、`live_environment`、`local_discovery`、`openalex_search`、`pubchem_search`、`pubmed_search`、`search_game_assets`、`steam_search` |
| `research_games/local/medicine/realtime.txt` | 同上对应细分名 |
| `research_prompt.txt` | `lsp_definition`、`lsp_references`、`semantic_search` |
| `subagent_system.txt` / `worker_system.txt` | `await_subagent`、`create_dir`、`format_file`、`get_diagnostics`、`lsp_*`、`run_cmd`、`semantic_search` |
| `memory.txt` | `remember`（87 目录没有；前端执行层有 `case "remember"`，见 `main.js:37546`） |
| `images.txt` | 让模型用 `images` 改图、传参考图，但 `generate` 只有 `kind/prompt/dest/width/height/count/purpose/max_kb/pixel`，没有 `images` 参数；144 的 `generate_image` 也没有 |

**87 目录里的对应入口其实是存在的**：

- `bash` / `terminal` 取代 `run_cmd` / `run_in_terminal`
- `git` 的 action 覆盖 status/diff/log/commit/branch/push/blame/stash/conflicts/clone/worktree
- `lsp` 的 action 覆盖 diagnostics/definition/references/hover/symbols/rename
- `lookup` 的 source 覆盖 cve/osv/wiki/stackoverflow/hackernews/pubmed/arxiv/crossref/openalex/pubchem/clinical_trials/mdn/bundlephobia/steam/iconify/codrops/smashingmag/awwwards/game_assets/photos
- `live` 的 action 覆盖 environment/places/news/time/weather/air_quality/marine/earthquakes/natural_hazards
- `fs` 的 action 覆盖 delete/move/copy/mkdir/format
- `generate` 取代 `generate_image`

**影响。** 模型看到的 tools schema 只有 87 个，提示词却让它调用另外一套名字。结果不是崩溃，而是安静地变差：模型要么找不到工具、要么发出 schema 之外的调用（不同上游是否接受不一致），然后退回猜测或空转一轮。这正是项目自己总结的「代码存在但没人调用」的反面：**提示词说有，运行时没有。**

**修改建议。** 推荐保留 87 目录（收敛是既定目标，token 省 30%），把提示词正文改成合并入口 + 动作参数：

1. `agent_core.txt`：`run_cmd`→`bash`，`run_in_terminal`→`terminal`（并写清 `terminal action=start` 用于长驻/交互程序）。
2. `engineering_core.txt` / `explorer.txt` / `plan.txt` / `git_guide.txt`：`git_status`/`git_diff`/`git_log`/`git_commit`/`git_branch`/`git_push`/`git_blame` 等→`git { action: ... }`；`get_diagnostics`→`lsp { action: "diagnostics" }`；`lsp_definition`/`lsp_references`/`lsp_symbols`→`lsp { action: ... }`；`semantic_search`→`search { mode: "semantic" }`；`read_logs`/`read_terminal`→`terminal { action: "logs"/"read" }`。
3. `research_core.txt` 与各领域模块：`arxiv_search`/`pubmed_search`/`cve_search`/`steam_search`/`iconify_search` 等→`lookup { source: ... }`；`live_environment`/`local_discovery`→`live { action: ... }`。
4. `agent_automation.txt`：`ui_click`/`read_screen`/`background_monitor`→`app` / `computer` 的对应动作（先核对 87 的 `app`/`computer` 参数，再改）。
5. `subagent_system.txt` / `worker_system.txt` / `model_notes@*.txt`：同上替换。
6. `memory.txt`：`remember` 要么加回 87 目录，要么改成写 `~/.openlumind/memory/*.md`（`files.rs` 已放行该路径）。
7. `images.txt`：删掉「用 `images` 改图/传参考图」两句；若确实要参考图能力，先给 `generate` 加 `images` 参数并在执行层接通，再写进提示词。

过渡保护（低成本、立刻见效）：在 `agent_core.txt` 加一条与成熟侧一致的规则——**本轮工具列表里没有的名字不要凭记忆调用，先用 `search_tools` 按名装载；仍然没有就换路**。这能兜住漏改的旧名。

### 2.2 守卫基准错了，所以这类错永远不会被发现

**事实。**

- Rust `prompts_never_name_a_tool_that_does_not_exist`（`product/server/src/prompts.rs:5181` 起）读的是 `prompts/tools.json`（144），不是运行时下发的 87。名字在 144 里存在，断言就绿。
- `product/recon/contracts/test_cross_layer_contracts.py` 的 `test_tool_consumer_parity_with_01431_catalog` 只校验 `tail.tools` 与 `_call_command` 的映射（lookup/live/git/bash），不校验提示词**正文**里点到的工具名。
- `product/recon/prompts_v3/test_tools_v3.py` 只校验 87 目录本身的质量（描述长度、参数、体积），不校验正文引用。
- `run_offline.sh` 只跑 Python + 一个 node 测试，不跑 `product/server` 的 cargo 测试。

**修改建议。**

1. Rust 守卫改为对照 `active_tool_catalog()` 对应的 87（或在 144/87 两种模式下各跑一遍），并保留「合并入口白名单」说明。
2. 在 `product/recon` 新增一个 Python 守卫：遍历 `prompt_graph.json` 的 core/modes/所有 head/tail/pull 模块，提取正文里的工具名，断言 ⊆ 87 目录（或命中的是合并入口）。变异验证：把 `run_in_terminal` 放回 `agent_core.txt`，确认变红。
3. 把 `tool_parity.mjs` 之外再加一条「正文工具名 ⊆ 下发目录」的检查进 `run_offline.sh`，让离线门禁就能拦住。

### 2.3 `images` 模块双端断链，判定落定后基本不生效

**事实。**

- `prompt_graph.json` 的 `images` 模块 `head.flags: ["images"]` + `unjudged_default: true`。
- 客户端 `_ideSemanticProfile()`（`main.js:25460` 起）**没有** `add("images", ...)`，不会产生这个旗标。
- 服务端 `IDE_SEMANTIC_PROFILE_FLAGS`（`prompts.rs:3927`）**没有** `images`，即使客户端发了也会被过滤。
- 实测：`flags=set()` 时 images 在（unjudged 默认），`flags={"engineering"}`、`{"design"}` 等判定落定后 images 消失。

**影响。** 用户明确要「做一张海报/封面」时，意图判定一旦落定，图像规范就不在系统提示里；模型只能靠 `generate` 的 schema 描述自己发挥。上午补的 images 模块实际上只在第一轮露一次面。

**修改建议（二选一，推荐 A）。**

- A. 做成按需 guide：把 `images` 从 `head` 改成 `pull`（或 `tail.tools=["generate"]`），并在 `load_guide` 描述里加 `images`。这样不依赖客户端旗标，模型在生成图片前能取到。
- B. 补双端旗标：客户端加 `add("images", <真实裁决字段>)`，服务端白名单加 `images`。前提是先确认裁决模型真的产出这个字段，不能凭空编字段名。
- 验收：一次「做小红书封面」的对话，装配结果里应出现 `images` 模块。

### 2.4 Rust 侧 `PROMPT_NAMES` 漏了三个新模块

**事实。**

- `prompt_graph.json` 的 core 有 `reader_state`，modules 有 `images`、`rule_leverage`。
- `product/server/src/prompts.rs:4636` 的 `PROMPT_NAMES` 里没有这三个名字（全仓 grep 确认）。
- `read_prompt()`（`prompts.rs:241`）只按文件名读盘，所以装配本身不会报错；但：
  - `prompt_graph_is_valid_and_every_module_is_versioned`（`prompts.rs:5139`）要求图里每个文件都在 `PROMPT_NAMES`，这条会失败。
  - 提示词版本哈希（`prompts.rs:4758` 起遍历 `PROMPT_NAMES`）不包含这三个文件，改动它们不会改变版本号——缓存失效、版本核对都会漏。

**修改建议。** 在 `PROMPT_NAMES` 补 `reader_state`、`images`、`rule_leverage`（保持顺序固定），然后跑 `cargo test prompts -- --test-threads=1`。如果版本快照测试因此变红，按真实内容更新快照，不要放宽断言。

### 2.5 服务端测试根本编译不过，所以 2.4 一直没被发现

**事实。** `cd product/server && cargo test` 有 7 个编译错误，全部是 `include_str!` 指向不存在的 `product/ide/` 文件：

- `src/auth.rs:1645` `../../ide/gate/src/gate.html`
- `src/auth.rs:1648` `../../ide/src/app/Shell.jsx`
- `src/auth.rs:1650` `../../ide/src/main.js`
- `src/route_endpoints.rs:5414` / `5538` `../../ide/src/brand-sprite.js`
- `src/models.rs:15159` `../../ide/src/main.js`
- `src/models.rs:15162` `../../ide/src-tauri/src/ai.rs`

`run_offline.sh` 不跑 cargo，所以离线门禁全绿不代表服务端测试能跑。

**修改建议。** 三选一，按项目取舍：

1. 恢复 `product/ide/` 这些文件（如果它们本就该在仓库里）。
2. 把这些 `include_str!` 改成运行时读取或 `cfg(test)` 可选（读取失败时跳过对应断言）。
3. 删除依赖这些文件的测试，并在测试里写明「引用的前端源码已迁出，不再做源码文本断言」。

无论哪种，修好后必须能跑 `cargo test prompts`，否则 2.2/2.4 的守卫都没有意义。

---

## 三、P1：文档与实现漂移，会误导后续维护

### 3.1 `prompts/README.md` 的 core 描述过时

- README 说 core 是 4 块、约 9KB、`size is pinned by a test; it only shrinks`。
- 实际 `prompt_graph.json` 的 core 是 6 块（加了 `reader_state`、`memory`）。
- 实测字符数：agent 无旗标 **15,366**；加 engineering **19,456**；加 research **26,791**；加 design **24,370**。chat 14,461。
- 代码里没有找到「core 尺寸固定」的断言（grep `pinned|9000|shrink` 无命中）。

**建议。** 更新 README 的 core 列表与真实预算；加一条真实断言（例如 core ≤ 16KB，任何新增需显式抬线并说明理由）。否则 core 会继续悄悄膨胀，本地小上下文模型先受害。

### 3.2 `13_提示词结构对照与完善清单.md` 的「未做」已经过时

- 该文档说「规则博弈未做」，但 `rule_leverage.txt`（11:03）和 `prompt_graph.json` 的 `rule_leverage` 模块（11:04）已经存在，且 `recon/prompts_v3/test_prompt_graph_v3.py` 有 `test_rule_leverage_routing_and_safety_boundaries`。
- 该文档说「纠错方式部分覆盖」，但 `agent_core.txt`（11:04）已经包含完整的 Correction discipline，`test_prompt_graph_v3.py:350` 也有 `test_correction_discipline_in_agent_core`。
- 文档前面说 61 个文件，后面说 63 个。

**建议。** 把这两项标为已完成，更新文件计数；或者把这份文档归档，另写一份当前状态。避免后续执行 Agent 重复做已经做过的事。

### 3.3 `prompt_graph_v3.py` 的 docstring 说 `derived` 不支持，实际已支持

- 文件头（第 20–25 行）写 `derived="defect_classes_writing"` 未移植、`module_text()` 会抛 `DerivedUnsupported`。
- 实测 `flags={"defects_write"}` 装配正常，blocks 里是 `defect_classes_writing`，总字符 21,620，切片内容存在；`test_derived_defect_classes_writing_ported` 也在跑。

**建议。** 更新 docstring，删掉「NOT ported」那段，写明切片由 `defect_classes_for_writing` 的 Python 实现生成。

---

## 四、P2：质量与预算建议

1. **`research` 轮次体积偏大。** `research` 装配 26,791 字符（约 6.7k token），`design` 24,370。本地小上下文模型（8k–16k）会被挤压。建议给每个模式的装配体积设上限并测试；`rule_leverage` 目前挂 `research` + `network_capture`，多数调研并不涉及平台限制，建议降为 `pull` 或更窄的触发。
2. **`memory.txt` 与工具能力不一致。** 见 2.1 第 6 条。如果记忆图能力实际没接通，提示词不该教模型「用 remember 写」。
3. **`images.txt` 承诺了不存在的参数。** 见 2.1 第 7 条。
4. **双目录并存的长期风险。** 前端 `tool-catalog.js` 仍是 144 全量（`git_diff`、`run_in_terminal`、`arxiv_search`、`generate_image` 都在），`_KNOWN_TOOLS` 也来自它；网关默认只发 87。建议明确一条规则：**模型可见的目录以网关下发为准，前端全量目录只做执行层兼容与别名**，并在 CI 里校验两者对同一动作的语义一致。
5. **`defects_write` 的旗标门。** 客户端 `add("defects_write", p.securityRisk && !p.explicitReadOnly)`，服务端白名单有；这条链路是通的，实测装配正常。不需要改。
6. **`rule_leverage` 的安全边界写得对。** 明确禁止绕过 `system_invariants`、SSRF/出网限制和验证码，方向正确；只需注意触发粒度（见第 1 条）。

---

## 五、与我方（成熟 IDE Agent）的结构级对照结论

覆盖已经比较全，缺的不是主题，而是**接线**。逐项判断：

| 主题 | 项目状态 | 说明 |
|---|---|---|
| 指令层级、两条下限、线路注入识别 | 有 | `system_invariants`，结构完整 |
| 身份与硬限制 | 有 | `agent_core` |
| 执行契约（问/答 vs 做、计划止于计划、运行由我启动） | 有 | `agent_core` 第 1–3 条 |
| 推理纪律（任务契约、可证伪、两轮换路） | 有 | `agent_core` + `reasoning` 模块 |
| 交付纪律（不缩范围、坏消息先说、验证证据） | 有 | `agent_core` + `truth_core` |
| 纠错方式（不过度道歉、追问≠认错） | 有 | `agent_core` Correction discipline（13 号文档未更新） |
| 读人（按用户状态调整答法） | 有 | `reader_state`，进 core |
| 记忆（类型、索引、4KB、Why/How） | 有，但工具名错 | `memory.txt` 用 `remember`，87 目录没有 |
| 诚实与证据、外部数据不可信 | 有 | `truth_core` |
| 专业回答、格式、交付边界 | 有 | `answer_core` |
| 反谄媚与表扬边界 | 有 | `no_flattery`，且明确把坏消息归到 `truth_core`，避免两处漂移 |
| 工程实现与验证 | 有 | `engineering_core`，但工具名旧 |
| 排错、缺陷分类 | 有 | `debugging`、`defect_hunting`、`defects_write` |
| 调研与外部证据 | 有 | `research_*`，但细分工具名旧 |
| 多角色协作 | 有 | `collaboration_*` |
| 设计体系 | 有 | `design_*` 十个模块，`iconify_search` 名字旧 |
| 自动化 | 有 | `agent_automation`，旧名 `ui_click` 等 |
| Git | 有 | `git_guide`，旧名 `git_*` |
| 图像 | 有，但双端断链 | `images`，且 `images` 参数不存在 |
| 规则博弈 | 有 | `rule_leverage`，边界写得对 |
| 工具选择（列表里没有时先 search_tools、失败换路） | 部分 | 「失败换路」有；「先 search_tools 再调用」缺，正好是当前问题的兜底 |

## 六、建议的修复顺序

1. 先修 2.5（让服务端测试能编译），否则后面所有守卫都验证不了。
2. 修 2.4（`PROMPT_NAMES` 补三项），跑 `cargo test prompts`。
3. 修 2.2（守卫基准改成 87，并加正文工具名检查），做变异验证。
4. 修 2.1（逐文件替换旧工具名），先改 core 与高频模块（`agent_core`、`engineering_core`、`git_guide`、`plan`、`explorer`），再改 research/design/automation。
5. 修 2.3（`images` 改 pull guide 或补双端旗标）。
6. 修 3.1–3.3（文档漂移），避免后续重复劳动。
7. 最后按第四节的预算建议削一次体积。

## 七、验收命令

```bash
# 装配全模式 + 关键旗标（应无异常，并打印 blocks/字符数）
python3 - <<'PY'
import sys; sys.path.insert(0,'product/local_brain_gateway')
import prompt_graph_v3 as pg
g=pg.load_graph('product/server/prompts/prompt_graph.json'); pg.validate(g)
for mode,flags in [("agent",set()),("agent",{"engineering"}),("agent",{"design"}),("agent",{"research"}),("agent",{"network_capture"}),("agent",{"defects_write"}),("chat",set()),("plan",set()),("explorer",set()),("reviewer",set())]:
    t,b=pg.build_system(g,mode,flags,None,'product/server/prompts')
    print(mode,sorted(flags),len(t),b[:8])
PY

cd product/app && npm test
cd product/app && node test/e2e/tool_parity.mjs
cd product/app/src-tauri && cargo test --locked --lib
bash product/recon/run_offline.sh
# 修好 2.5 后：
cd product/server && cargo test prompts -- --test-threads=1
```

## 八、局限

- 没有启动 `~/Applications/OpenLumind.app` 做真窗口验收；本报告的结论来自源码、装配实测和测试输出。
- 工具名对照用的是正则扫描（全量文件），精读的是核心与新增模块；其余模块的语义是否还有别的漂移，需要按同一方法逐篇过一遍。
- 上游模型对「调用不在 tools 列表里的函数」的行为不一致，所以 2.1 的后果描述是「不稳定、可能空转」，不是「必定报错」；但无论哪种，提示词与目录不一致本身就是缺陷。

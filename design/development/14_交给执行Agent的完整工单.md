---
status: superseded
verified_at: 2026-12-07
source_of_truth: product/server/prompts/prompt_graph.json, product/local_brain_gateway/prompt_graph_v3.py, product/app/src/main.js, product/app/src-tauri/src, product/recon/tool_parity/tool_call_results.json
---

# 交给执行 Agent 的完整工单

> **历史工单快照（已收口，勿再按本文派单）**：本工单 A–G 已于 2026-12-07 落地收口，现行交接与待办统一以 [HANDOFF.md](../status/HANDOFF.md) 和 [current.json](../status/current.json) 为准，勿再按本文派单。

这份文档是给另一个 Agent 执行的，自包含：目标、现状、硬约束、每一项的具体做法、验收命令、交接格式都在这里。不需要读聊天记录，按顺序读本文和它引用的两份文档即可。

**2026-12-07 收口**：工单 A–G 已落地，并覆盖安装到 `~/Applications/OpenLumind.app`（已装 SHA 以 [current.json](../status/current.json) 为准）。`api_keys` / `relay` / `devices` / `mobile` / `plugin` / `smart_routing` / `teach` 仍按本文明确不做。工单 A/B 没有做付费上游实网采样。短分支已删除，工作区在 `dev`，改动尚未提交。下文第二节是执行前的实测快照，不要再当成当前缺口。

---

## 一、总目标

OpenLumind 是 Mr. Day One 的单机版、最原始源码。这一轮的目标是把它在「工具能力」和「系统提示词」两方面对齐成熟版，按本地单机自用的标准排序，不照搬多租户、计费、商用运营那一套。

已经完成的部分不要重做。下面第二节写清哪些已经完成、哪些还欠着。

---

## 二、当前状态（2026-12-07 实测）

### 2.1 工具：已完成

- 87 个工具逐个真实调用测试，最终分布：`ok=77`、`map-empty=8`、`interactive=2`、`reported-failure=0`。
- 结果文件：`product/recon/tool_parity/tool_call_results.json`。
- 补齐了两个真实能力：`sync_with_base_branch`、`agent_config`。
- 修掉两个真实映射 bug：`find_files` 的 `path` 被错写成 `pattern`；`design` 没把 `variants` 传下去。
- 修掉 7 个测试夹具问题，详见 `design/development/12_工具逐个调用结果与test_flow_workflow搭建方案.md`。
- 验证：`npm test` 全绿、`cargo check --lib` 通过、`run_offline.sh` 647/647 全绿。

### 2.2 工具：未完成

8 个 `map-empty` 里：

- `api_keys`、`relay`、`devices`、`mobile`：单机自用不适用，明确不做。
- `plugin`、`smart_routing`：缺子系统，暂不做，等用户明确需求。
- `test_flow`、`workflow`：缺子系统，**方案已写全**，见 `12_...md` 第四节、第五节，等待执行。

### 2.3 提示词：已完成

- 63 个提示词文件全量结构级对照，分三条通道：主图装配、`brain.py` 独立通道、5 个无人引用的旧文件。完整矩阵见 `design/development/13_提示词结构对照与完善清单.md` 第七节。
- 补齐四块：`reader_state.txt`（读人）、`images.txt`（图像生成）、`memory.txt` 追加记忆类型与索引、`no_flattery.txt` 追加表扬边界。
- 装配验证通过：agent 模式 18799 字符，blocks 含 `reader_state`；`run_offline.sh` 全绿。
- 逐字审查页：`design/status/prompt_changes_review_2026-12-07.html`。

### 2.4 提示词：未完成

- 两项能力只写了工单、没实现：规则博弈、纠错方式。见 13 号文档 8.1、8.2。
- 5 个无人引用的旧文件没清理：`agent.txt`、`agent_lite.txt`、`ui_design_guide.txt`、`ui_design_flow.txt`、`design_system.txt`。
- **改动没进安装包**：`~/Applications/OpenLumind.app` 里的 `openlumind-brain` 是 12-07 07:08 打的，`strings` 查不到 `reader_state`。源码改了不等于用户实际用的客户端变了。

---

## 三、硬约束（执行前先读）

1. 当前分支是 `feat/prompt-parity`，不要合并、不要推送、不要切 `main`，除非用户当轮明确要求。
2. 不执行 `install_app.sh install` 覆盖用户已安装的包，除非用户当轮明确说「装」。`build` 只出包，不覆盖已装应用；但正式 `build`/`install`、`build:signed`、`build-signed.sh` 与默认 Tauri `beforeBuildCommand` 共用 `product/scripts/next_acceptance_gate.sh`，`product/scripts/next_acceptance.txt` 当前为 `pending`，未完成真实桌面端验收前会在任何副作用前拒绝并退出 6；验收前用隔离 Next 配置检查 `bash product/scripts/build_next_app.sh --dry-run`。
3. 不碰 `reverse-engineering/`、`.zcode-site.json`、`website/tutorial/*`，不删除或修改工作区里既有的未提交改动。
4. 提示词对照只做结构级，不逐字导出、不复述任何一方的系统提示词正文。写进文件的只能是结构、规则、判断标准和路径。
5. 新增或修改的提示词模块必须能通过 `prompt_graph_v3.build_system()` 装配，并让 `run_offline.sh` 保持全绿。
6. 上下文成本要算：`core` 每加 1KB，所有模式每轮都付。能按 flag 触发的不要放 `core`。
7. 不改变 `system_invariants` 的权限闸和两条下限；规则博弈不能成为绕过用户授权的入口。
8. 新加的守卫测试要做变异验证：把要防的 bug 放回去确认变红，再还原。

---

## 四、工单 A：实现「规则博弈」提示词

**读什么**：`design/development/13_提示词结构对照与完善清单.md` 第 8.1 节。

**要做什么**：给系统提示补一块「碰到平台限制、额度、反爬、授权边界时怎么办」的规则。核心是四步：先查一手规则；把纸面规定和机制实际执行分开；给 2–3 条性质不同的路线并标注风险（合规巧用 / 脆弱擦边 / 封号红线）；写清代价和回退。

**落点（三选一，执行方自己判断）**：

- 新增 `product/server/prompts/rule_leverage.txt`，在 `prompt_graph.json` 的 `modules` 里注册，`head.flags` 挂 `research` 和 `network_capture`。
- 并入 `research_core.txt` 末尾。
- 并入 `engineering_core.txt` 末尾。

**判断标准**：本地单机自用，平台商用限制、多租户配额、计费场景不适用，不要照搬全部。写「怎么判断、怎么标注风险」，不写具体平台的绕过步骤。不能绕开 `system_invariants` 的权限闸和 `product/recon` 的出站策略。

**验收**：构造一个真实场景（例如某个 API 免费额度用完、某个网站要求登录才能看数据），在装配后的系统提示下，模型应当先查一手规则，再区分纸面与实际，给出至少两条性质不同的路线并标注风险，最后说明回退。不要求它真的绕过，要求判断过程完整。

---

## 五、工单 B：实现「纠错方式」提示词

**读什么**：13 号文档第 8.2 节。

**要做什么**：补一块「被用户指出错误之后怎么反应」。核心五条：只在影响用户代码/结论/决定时纠正；一次说清，不写道歉长文；用户只是追问「你确定吗」不等于上一轮错了；同一个错误不反复提；纠正完继续干活。

**落点（三选一，执行方自己判断）**：

- 新增 `product/server/prompts/correction.txt`，挂进 `core`。
- 并入 `agent_core.txt` 的 Delivery discipline。
- 并入 `voice.txt`（注意 `voice` 在 `chat` 模式也加载）。

**判断标准**：和 `truth_core` 分工清楚——`truth_core` 管「说的是不是真的、有没有证据」，纠错块管「发现自己说错之后怎么处理」，不能互相重复。中文语气的「不过度道歉」按项目已有语气写，不要直接翻译英文条目。

**验收**：两种场景各跑一次。第一种，用户指出一个真实错误（某条命令确实跑不通），模型一次承认、给出修正做法、继续干活；第二种，用户只是追问「你确定吗」但上一轮本来是对的，模型回答问题本身，不推翻自己、不道歉。检查回复有没有重复道歉、有没有把旧结论重新审计。

---

## 六、工单 C：清理 5 个无人引用的旧提示词

**现状**：`agent.txt`、`agent_lite.txt`、`ui_design_guide.txt`、`ui_design_flow.txt`、`design_system.txt` 不在 `prompt_graph.json` 里，也不在 `brain.py` 的白名单里。它们不参与任何装配。

**执行前必须做的事**：再确认一次没有别的通道引用。命令：

```bash
cd /Users/luobinger/projects/10.openlumind
grep -rn "agent_lite\|ui_design_guide\|ui_design_flow\|design_system" \
  --include='*.py' --include='*.js' --include='*.mjs' --include='*.rs' --include='*.json' \
  product/ | grep -v node_modules
```

如果只命中前端注释或历史文档，说明确实无人引用。然后按项目文档生命周期规则处理：`git mv` 进 `design/archive/`，不要直接删除，保留追溯。`agent.txt` 要先确认不是某个模式的备用入口；`brain.py` 里出现过 `"agent"` 字样，要区分「模式名」和「文件名」。

**验收**：`build_system()` 各模式装配正常，`run_offline.sh` 全绿，归档区有这 5 个文件。

---

## 七、工单 D：让提示词改动进安装包

**现状**：源码 `product/server/prompts/` 已改，安装包里的 `openlumind-brain` 还是 12-07 07:08 的旧包。`build_brain.py` 会把 `product/server/prompts` 打进 `prompts_v3/`，所以必须重新构建。

**两个动作的区别**：

- `bash product/scripts/install_app.sh build`：只出包，不覆盖 `~/Applications/OpenLumind.app`；当前受 `next_acceptance.txt=pending` 门禁保护，在任何副作用前拒绝，验收后才放行。
- `bash product/scripts/install_app.sh install`：覆盖安装。**必须用户当轮明确同意才能跑**。

**执行顺序**：先 `build`，再 `verify`，确认包里能查到新模块，最后等用户决定是否 `install`。

**验收**：

```bash
# 构建后确认新模块进了二进制
strings ~/Applications/OpenLumind.app/Contents/MacOS/openlumind-brain | grep -c "reader_state"
# 期望：大于 0

# 正式门禁
bash product/recon/run_offline.sh
```

---

## 八、工单 E：搭 `test_flow`

**读什么**：`design/development/12_工具逐个调用结果与test_flow_workflow搭建方案.md` 第四节，里面已有完整方案、schema、落点和验收。这里只给执行顺序，细节以那节为准。

**顺序**：

1. 存储 CRUD：`.openlumind/flows/<name>.json` 的 save/list/show/remove。
2. `run` 执行器：把 step 翻译成 `AutomationCommand`，复用 `main.js:982` 的 `automationCall` → `automation_call` → sidecar `/rpc`，不在 Rust 侧重写执行器。
3. 断言与基线：每步执行后按 `assert` 检查，基线截图存到 `.openlumind/flows/<name>/baseline/`。
4. `run_all`：目录内全部 flow 顺序跑，汇总结果。
5. 前端接线：`tool-policy.js` 登记、`tool-icons.js` 图标、`approval-label.js` 审批文案（部分已有，核对即可）。
6. 测试：`product/app/test/e2e/test_flow.mjs` 已有骨架，补真实执行用例。

**验收**：`test_flow` 在 87 工具测试里从 `map-empty` 变成 `ok`；`run` 能真实移动鼠标或执行命令并回读断言；`run_offline.sh` 全绿。

---

## 九、工单 F：搭 `workflow`

**读什么**：12 号文档第五节。核心约束：不执行任意 JS，用声明式脚本（`phases` / `parallel` / `delegate` / `run` / `check` / `report`），执行器新建 `src/agent/workflow-engine.js`，依赖注入 `delegate` / `runCommand` / `onProgress`，复用 `run._subAgentJobs` 和 `spawn_multiple_agents`。

**顺序**：

1. 引擎骨架：解析脚本、校验阶段、顺序执行。
2. 并行与依赖：`parallel` 内并发，`depends_on` 控制先后。
3. `run` / `check` / `report`：命令执行、检查、汇总。
4. 前端接线：`tool-policy.js` 登记、审批文案。
5. 真跑：用 `tool_parity.mjs` 的桩模型跑一遍完整脚本。
6. 发布包同步：确认 `product/release/frontend/` 和 `product/app/dist` 都拿到。

**验收**：`workflow` 从 `map-empty` 变成 `ok`；一个含并行和依赖的示例脚本真实跑通；`run_offline.sh` 全绿。

---

## 十、工单 G：发布包同步

改完 `product/server/prompts/` 或前端之后，正式包不会自动更新。需要：

1. `cd product/app && npm run verify:next && npm run build:next` 生成纯源码前端 `product/app/dist-next/`（旧 `prepare_dist.sh` / `product/app/dist` 已归档退役，不再可执行）。
2. `bash product/scripts/install_app.sh build` 重新打包（当前 `next_acceptance.txt=pending` 时受 `next_acceptance_gate.sh` 保护，在任何副作用前拒绝；验收后改为 `accepted` 才放行）。
3. `verify_bundle` 与 `run_offline.sh` 全绿。
4. 用户明确同意后才 `install`；当前已装包处于切流后回滚状态，禁止未经明确指令重装/切流。

---

## 十一、每项完成后的统一验收

```bash
cd /Users/luobinger/projects/10.openlumind/product/app && npm test
cd /Users/luobinger/projects/10.openlumind/product/app/src-tauri && cargo test --locked --lib
cd /Users/luobinger/projects/10.openlumind && bash product/recon/run_offline.sh
```

三项全绿才算完成。任何一项红了，先修代码，不要改断言或跳过用例。

---

## 十二、交接格式

每完成一项，按项目已有习惯更新：

1. `design/status/session_log_2026-12-07_<主题>.md`：目标、改了什么、怎么验的（表格带实测值）、没解决的。
2. `design/status/current.json` 与 `design/status/HANDOFF.md`：当前分支、已完成项、待用户拍板项。
3. `design/development/README.md`：如果新增了文档，登记一行。
4. 按主题分开提交，不用 `git add -A`；提交信息中文多行，标题带语义前缀，正文讲为什么。
5. 不提交 `reverse-engineering/`、`.zcode-site.json`、临时产物。

---

## 十三、用户已知的决策（不要重复问）

- 两项提示词工单（规则博弈、纠错方式）由执行 Agent 分析和抉择，不需要再回来问「做不做」。
- 5 个旧文件清理需要执行前再确认引用，但用户已同意方向。
- `install` 覆盖安装必须每次单独确认。
- `plugin`、`smart_routing` 暂不做。
- 单机自用不适用项（`api_keys`、`relay`、`devices`、`mobile`）不补。

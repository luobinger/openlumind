---
status: active
verified_at: 2026-12-07
source_of_truth: product/app/src/main.js, product/app/src-tauri/src/automation.rs, product/app/automation-framework/src, product/server/prompts/tools_01431.json
---

# 工具逐个调用结果与 test_flow / workflow 搭建方案

> **阶段快照提示（2026-12-07 基线盘点）**：本文属于 2026-12-07 基线盘点；文中提及的加密回落、HOME 读越界、F0 开关、87 工具与记忆早期缺口均已在后续迭代修复，现行能力差集与待办统一见 [HANDOFF.md](../status/HANDOFF.md) 与 [mdo_capability_gap_2026-12-15.md](../status/evidence/mdo_capability_gap_2026-12-15.md)。

这份文档给接手的人（或 Agent）用：它记录 87 个工具的实测分布、本轮补齐了什么、剩下 7 个为什么留空，以及 `test_flow`（已完成全部 1–5 阶段）和 `workflow`（已完成全部 1–6 阶段）这两个子系统的搭建方案与验收记录。

---

## 一、当前实测结果

测试入口：

```bash
cd product/app
node test/e2e/tool_parity.mjs
```

结果写到 `product/recon/tool_parity/tool_call_results.json`，每条含 `name` / `mappedType` / `verdict` / `ms` / `result`。

2026-12-07 `test_flow` 与 `workflow` 全部落地后分布：

| verdict | 数量 | 含义 |
|---|---|---|
| `ok` | 47 | 真实执行并返回非错误结果（含主循环 4 个：`run_subagent` / `run_worker` / `search_tools` / `update_plan`，以及新接入的 `test_flow`、`workflow`） |
| `desktop-only` | 31 | 进入真实执行分支并明确返回 `[不可用]`（非 Tauri 环境桌面能力门） |
| `map-empty` | 7 | 执行层还没有这个工具 |
| `interactive` | 2 | `ask_user` / `exit_ask_mode`，设计上停下来等真人 |
| `reported-failure` | 0 | 执行报错即失败（含 `[ERROR]` / `[失败]`），当前已全部清零 |

合计 87，与 `product/server/prompts/tools_01431.json` 的目录一致。

测试台的工作方式：用 `test/e2e/hooks.mjs` 作为 loader，把真实的 `src/main.js` 装载进来，通过 `__testHooks` 拿到 `_mapToolCall`、`_executeToolStepInner` 与 `_runAgenticLoop`，常规工具走「名字 → 内部 call → `_executeToolStepInner`」，4 个主循环工具走 `_runAgenticLoop`（桩 `setModelTurn`），工作区是 `mkdtemp` 出来的临时目录，网络被禁（唯一例外是 `/api/knowledge/search`，返回合法的空结果）。

### 判定口径

- `ok`：执行分支返回，且 content 不以 `[ERROR]` / `[失败]` / `[不可用]` / `[BLOCKED]` / `[tool-args-invalid]` 开头（也不含 `[object Object]`）。
- `desktop-only`：执行分支返回 `[不可用]`，明确提示需桌面 App 环境。
- `map-empty`：`_mapToolCall` 返回 `null`，执行层确实没有这个类型。
- `interactive`：会进入等待用户的流程，e2e 不能替用户点。
- `reported-failure`：执行了但返回错误或异常；**任何 `reported-failure` / `throw` / `timeout` / `blocked` 都会使脚本非零退出**。**这个数字现在必须是 0**。

---

## 二、本轮补齐与修复

### 2.1 新增真实能力

| 工具 | 实现 |
|---|---|
| `sync_with_base_branch` | Rust 新增 `git_merge_branch` / `git_merge_abort`（`src-tauri/src/git.rs`），前端 git 分支加 `merge` / `merge_abort`；`_GIT_MUTATING_OPS` 同步登记，审批照常 |
| `agent_config` | 读写 `~/.openlumind/settings.json` 的 `roles` / `disabled`；list / add / remove / enable / disable；写回后清缓存并重读，`_userRoleMap()` 下一轮派子体就能选中 |
| `test_flow`（阶段 1–5） | 新建 `src/agent/test-flow.js` + `test-flow-image.js`（`save` / `list` / `show` / `remove` / `run` / `run_all` / `baseline` / `gif`），Rust `files.rs` 放行 `~/.openlumind/flows/*`，发布包 `ol_test_flow.js` + `patch_test_flow.py` 接入 `prepare_dist.sh` |
| `workflow`（阶段 1–6） | 新建 `src/agent/workflow-parser.js` + `src/agent/workflow-engine.js`（JSON/YAML 声明式解析、运行前变量/环校验、串行/并发 `maxParallel=4`、`delegate` / `run` / `check` / `report`、非 JS `eval`），接入 `main.js` / `tool-policy.js` / `approval-label.js` / `tool-icons.js` 与 `_STRICT_MUTATING_TOOL_NAMES`；发布包 `ol_workflow.js` + `patch_workflow.py` 接入 `prepare_dist.sh` |

### 2.2 修掉的真实产品缺陷

| 位置 | 问题 | 修复 |
|---|---|---|
| `main.js` `case "find_files"` | `path` 被写成 `args.pattern`，模型传的目录被整个忽略 | `path: String(args.path || "")` |
| `main.js` `case "design"` | 映射没有把 `variants` 传下去，`design_board` 永远收到空数组 | 补 `variants: Array.isArray(args.variants) ? args.variants : []` |
| `main.js` `_canonicalToolName` | `teach` 未进 `_KNOWN_TOOLS` 且与 `search` 编辑距离为 2，被静默劫持成 `search` | `if (key === "teach") return null;` 阻断误匹配（`tool-aliases.test.mjs` 守卫） |
| `main.js` `skillsuggest` | 硬编码扫描 `~/.mrdayone/skills`，且未查内存/本地技能表 | 改为 `_skillsHomeRoot()` / `_skillDiscoveryBases()`（`.openlumind/skills`）+ `_loadSkillsLocal()`/`_fileSkills` |
| `main.js` `web` / `websearch` / `saveskill` | 非 Tauri 下 `mockBackend().invoke` 返回 `{}` 导致 `web_search` 抛 `text.match is not a function`、`web_fetch` 返回 `[object Object]`、`save_skill` 报 `[ERROR]` | 补 `!inTauri` 早退返回 `[不可用]`，并对 `text` 做字符串防呆 |

以上均为产品代码缺陷，已在 `npm test` 与 `tool_parity.mjs` 双重验证。

### 2.3 测试夹具与口径修复

| 项 | 原因 | 修复 |
|---|---|---|
| `bash` / `pwsh` / `terminal` | 夹具没定义 `backend.taskRunCapture`，deepstub 把 `echo ok` 换成了项目类型检查 | 夹具里用 `execFileSync('/bin/sh', ...)` 真实执行 |
| `read_skill` / `suggest_skills` | 临时 HOME 没有技能库，且 `suggest_skills` 传了错误的 `query` 参数 | 用 `H._saveSkillsLocal` + `.openlumind/skills/ui-design/SKILL.md` 预置，入参改 `keywords: ["ui"]` |
| `knowledge_search` | 全局 fetch 被禁网 | 只对 `/api/knowledge/search` 返回 `{results: []}`，验证请求到解析整条链路 |
| `find_files` | `create_project` 用例把全局工作区切到 `/mock/MrDayOne/probe` | 每个用例开始前 `H.setWorkspaceRoots([ROOT])` + `H.setRootPath(ROOT)` |
| `lsp` / `notebook_edit` / `package_source` | 缺少 `probe.js`、`probe.ipynb`、`node_modules/lodash` 与有效参数 | 预置对应临时文件并用 schema 合法参数触发真实分支 |
| `task_get` / `task_update` / `session_view` / `send_message` | 硬编码不存在的 `taskId: "1"` / `to: "main"` | 动态取 `task_create` 刚建的任务 id 与真实会话 `#1` |
| `run_subagent` / `run_worker` / `search_tools` / `update_plan` | 4 个主循环工具直调 `_executeToolStepInner` 必报未识别 | 改走 `H._runAgenticLoop` + 桩 `H.setModelTurn` 实测真实工具回执 |
| `tool_parity.mjs` 失败口径 | 原先未识别 `[ERROR]`/`[失败]` 且始终 exit 0 | 显式分离 `desktop-only` 与 `reported-failure`，任一异常即 exit 1 |

---

## 三、剩余 7 个的逐个结论

### 3.1 单机自用不适用（4 个）

| 工具 | 结论 |
|---|---|
| `api_keys` | 面向联网账号与计费，单机版没有账号体系 |
| `relay` | 中转/分销，单机版没有这条链路 |
| `devices` | 多设备协同，单机版只有一个工作区 |
| `mobile` | 手机自动化，没有对应后端与设备桥 |

结论写进差距清单，不再跟进。

### 3.2 缺子系统（5 个）

| 工具 | 缺的东西 | 本文档是否覆盖 |
|---|---|---|
| `plugin` | 插件目录、manifest、加载器、生命周期 | 否 |
| `smart_routing` | 模型路由策略表 + 请求时的选择引擎 | 否 |
| `teach` | 交互式步骤演示执行器（`steps[{explanation, actions}]`），此前因编辑距离 2 被误路由到 `search` | 否（已阻断误路由） |
| `test_flow` | 阶段 1–5 已全部落地（源码轨 + 发布包轨） | **是，见第四节** |
| `workflow` | 阶段 1–6 已全部落地（源码轨 + 发布包轨） | **是，见第五节** |

`plugin`、`smart_routing` 和 `teach` 暂不做：前两者分别要新建插件加载器和请求选模型引擎，后者需交互式教学步骤执行器；均待用户明确需求后再立项。

---

## 四、test_flow 搭建方案

### 4.1 已核实的事实

**工具 schema**（`product/server/prompts/tools_01431.json`）：

- `required: ["action"]`
- `action`: `save` / `list` / `show` / `run` / `run_all` / `baseline` / `remove`
- `steps`: 对象数组，1–200 条
- 其余参数：`name` / `description` / `app` / `device` / `overwrite` / `dir` / `step` / `gif`

**桌面自动化通道已经存在，不要新建**：

- 前端：`main.js:982` `automationCall: (method, params) => core.invoke("automation_call", { method, params })`
- Rust：`src-tauri/src/automation.rs:323` `automation_call`，起 sidecar 后向 `http://127.0.0.1:<PORT>/rpc` 发 JSON-RPC 2.0，带 `x-automation-token`
- sidecar：`automation-framework/src/http_server.rs:101` 暴露 `/health`、`/api/mouse/move`、`/api/mouse/click`、`/api/keyboard/type`、`/api/task/web_search`、`/api/task/extract_content`、`/api/task/open_and_type`
- 框架内部还有 `browser.rs`、`vision.rs`、`human_input.rs`、`recorder.rs`、`task.rs`

**录制/回放的结构已经有了**：

- `automation-framework/src/recorder.rs:9` `Recording` / `RecordingMetadata`
- `recorder.rs:81` `Replayer`：`from_file`、`next_command`、`progress`、`is_finished`
- `types.rs:132` `AutomationCommand`：`Mouse` / `Keyboard` / `Browser` / `Wait(u64)` / `WaitUntil { condition, timeout_ms }` / `Batch(Vec<AutomationCommand>)`

也就是说：**执行器不用从零写，先把 `test_flow` 的 step 翻译成 `AutomationCommand`，再走 `/rpc`。** 缺的是「flow 存哪、怎么列、怎么跑、跑完怎么断言」。

### 4.2 存储格式

工作区级优先，用户级兜底，沿用现有状态目录约定：

```
<root>/.openlumind/flows/<name>.json        项目内，可进版本库
~/.openlumind/flows/<name>.json             跨项目
```

读取用 `_readFirstExisting`（`main.js:23294`），写入用 `backend.writeTextFile`，路径按 `.openlumind` → `.mrdayone` → `.michael` 的回退顺序。

文件内容：

```json
{
  "version": 1,
  "name": "login-smoke",
  "description": "登录页走一遍",
  "app": "OpenLumind",
  "device": "local",
  "created_at": "2026-12-07T09:00:00+08:00",
  "updated_at": "2026-12-07T09:00:00+08:00",
  "steps": []
}
```

### 4.3 step 格式（OpenLumind 自己的，不照抄参照侧）

参照侧只给了 `items: {type: object}`，没有字段定义。这里定一套能直接映射到 `AutomationCommand` 的最小集合：

| `type` | 字段 | 映射到 |
|---|---|---|
| `wait` | `ms` | `AutomationCommand::Wait(ms)` |
| `wait_until` | `condition`, `timeout_ms` | `WaitUntil` |
| `click` | `x`, `y`, `button?` | `Mouse(MouseAction::Click)` |
| `move` | `x`, `y` | `Mouse(MouseAction::Move)` |
| `type` | `text`, `interval_ms?` | `Keyboard(KeyboardAction::Type)` |
| `key` | `key`, `modifiers?` | `Keyboard(KeyboardAction::Press)` |
| `navigate` | `url` | `Browser(BrowserAction::Navigate)` |
| `assert_text` | `text`, `timeout_ms?` | 轮询屏幕/页面文本 |
| `assert_screenshot` | `baseline`, `threshold?` | 截图 + 比对，见 4.5 |
| `shell` | `command` | 走现有 `cmd` 通道，**必须审批** |

`steps` 里出现的未知 `type` 在 `save` 阶段就拒绝，不要等到 `run` 才发现。

### 4.4 action 语义

- `save`：校验 `name` 与 `steps`，`overwrite=false` 时目标存在就报错；写文件后返回路径与步数。
- `list`：扫两个目录，合并同名（工作区优先），返回 `name / description / steps / updated_at`。
- `show`：返回完整 JSON；`step` 给了就只返回那一步。
- `run`：逐步执行，默认遇错即停，返回每步 `{index, type, ok, ms, error?}`。`app` / `device` 目前只做记录，不参与路由。
- `run_all`：目录内全部跑，汇总 `passed / failed / skipped`。
- `baseline`：跑一遍并写 `<name>.baseline.png` 到 `flows/.baselines/`；没有这一项就说明基线没建。
- `remove`：删文件；`name` 必填，找不到就报错，不静默成功。

### 4.5 断言与基线

`assert_screenshot` 的比对：

1. 用 `automationCall("screenshot", {})` 取当前屏幕。
2. 读基线 PNG。
3. 前端用 canvas 做逐像素差，超过 `threshold`（默认 0.5%）判失败，返回差异比例和差异区域。

不要把比对放到 Rust 侧：`automation-framework` 的 `vision.rs` 是给「看屏幕找元素」用的，像素差在 canvas 里更直接，也更容易在 e2e 里用假图验证。

### 4.6 前端接线

1. `_mapToolCall` 加：

```js
case "test_flow": return {
  type: "testflow",
  action: String(args.action || "list"),
  name: String(args.name || ""),
  description: String(args.description || ""),
  steps: Array.isArray(args.steps) ? args.steps : [],
  app: String(args.app || ""),
  device: String(args.device || ""),
  overwrite: args.overwrite === true,
  dir: String(args.dir || ""),
  step: Number.isFinite(+args.step) ? +args.step : 0,
  gif: args.gif === true,
};
```

2. `_executeToolStepInner` 加 `else if (call.type === "testflow")` 分支，按 4.4 实现。

3. `tool-policy.js` 登记：`save` / `remove` / `baseline` 是写操作，只读模式挡；`run` / `run_all` 会操作桌面，需要审批。

4. `approval-label.js` 加文案：`run` 要说清「会真的移动鼠标、敲键盘、点屏幕」，`remove` 要说清删哪个文件。

5. `tool-icons.js` 加 `testflow` 图标（play/check 一类）与配色。

6. `main.js` 的 strict 名单加 `test_flow`。

### 4.7 分阶段实施

| 阶段 | 交付 | 状态 / 验收 |
|---|---|---|
| 1 | 存储 + `save` / `list` / `show` / `remove` | **已完成**（`test/test-flow.test.mjs`、`files.rs` `flows/*.json` 白名单：写读一致、覆盖保护、坏 JSON 报错） |
| 2 | `run` 执行器：`wait` / `type` / `key` / `click` / `move` / `navigate` / `wait_until` / `shell` | **已完成**（`test/e2e/test_flow.mjs`：`wait(50)` + `shell echo ok` 跑完 2/2；`tool_parity.mjs` `test_flow` 为 `ok`） |
| 3 | `assert_text` / `assert_screenshot` / `baseline` | **已完成**（`src/agent/test-flow-image.js` 纯 JS PNG 解码 + `Canvas` 优先、`compareRgbaImages` 默认阈值 `0.005` + 差异区域聚类；`runAssertText` AX→OCR→Browser 回落；`files.rs` 放行 `flows/.baselines/*.png`；`test/test-flow.test.mjs` 用 0% / 0.25% / 5% 已知像素差异图及尺寸不匹配/缺基线验证阈值） |
| 4 | `run_all` + `gif` | **已完成**（`runAllTestFlows` 汇总 `passed / failed / skipped` 及步骤计数；`runTestFlow` `gif: true` 编码 GIF89a 写 `flows/.runs/<name>.gif` 并 `files.rs` 放行，采集或写盘失败记 `gifError` 且不改测试判定；`test/test-flow.test.mjs` 与 `test/e2e/test_flow.mjs` 两条 flow 实测通过） |
| 5 | 发布包同步 | **已完成**（[ol_test_flow.js](../../design/archive/legacy-frontend-patch/scripts/ol_test_flow.js) + [patch_test_flow.py](../../design/archive/legacy-frontend-patch/patches/patch_test_flow.py) 接入 [prepare_dist.sh](../../design/archive/legacy-frontend-patch/prepare_dist.sh)，同步 `test-flow.js` / `test-flow-image.js` 并清理 `main-*.js` 中的 `.mrdayone/tests` 与残留品牌；[test_test_flow.mjs](../../product/release/frontend/test_test_flow.mjs) 与 [test_test_flow.py](../../product/release/frontend/test_test_flow.py) 在 `dist` 上重跑 Stage 1–4 实测 + 幂等/变异守卫通过） |

### 4.8 明确不做

- 不做「导入参照侧 flow 文件」：格式没有公开契约，硬兼容会变成猜。
- 不把 flow 存进 `~/.mrdayone/`：那是另一个产品目录。
- 不让 `save` 接受任意 shell 当 step：`shell` 只是显式类型，必须走审批。

---

## 五、workflow 搭建方案

### 5.1 已核实的事实

**工具 schema**：

- `required: ["script"]`
- `script`: string
- `args`: 任意 JSON

**现有的子代理能力**（都在前端 `main.js`，不在 Rust）：

- `run_subagent`：只读子代理，映射在 `main.js:37473`
- `run_worker`：可写子代理，映射在 `main.js:37539`
- `await_subagent`：等待作业，`main.js:37504`
- `send_message` / `start_session` / `hand_off_to_session`
- 作业台账：`run._subAgentJobs`（`Map`），`main.js:54662` 的 `spawn_multiple_agents` 已经在并发派发并写台账
- 角色能力矩阵：`src/agent/subagent-roles.js`

**没有的东西**：脚本解析、阶段编排、依赖等待、结果变量、错误策略。这就是 `workflow` 缺的「执行器」。

### 5.2 关键设计决策

**不执行任意 JavaScript。** 理由：

1. 模型生成的脚本运行在前端主作用域里，能碰 `localStorage`、`core.invoke`、DOM——等于把整个应用交给它。
2. 不可静态校验，不能在开始前告诉用户「这轮会改哪些文件、跑哪些命令」。
3. 出错后无法定位是哪一步。

改成**声明式脚本**：`script` 接受 JSON（也接受 YAML，做一层转换），`args` 做变量替换。

### 5.3 脚本格式

```json
{
  "version": 1,
  "name": "feature-delivery",
  "phases": [
    {
      "id": "research",
      "parallel": [
        { "id": "r1", "type": "delegate", "role": "research", "prompt": "摸清 {{args.area}} 的现状", "save_as": "research" },
        { "id": "r2", "type": "delegate", "role": "security", "prompt": "查 {{args.area}} 的边界问题", "save_as": "security" }
      ]
    },
    {
      "id": "build",
      "steps": [
        { "id": "b1", "type": "delegate", "role": "backend", "prompt": "按 {{research}} 和 {{security}} 实现", "save_as": "impl", "depends_on": ["research", "security"] },
        { "id": "v1", "type": "run", "command": "npm test", "save_as": "tests" },
        { "id": "c1", "type": "check", "expr": "{{tests.exitCode}} === 0" }
      ]
    }
  ],
  "report": "研究：{{research}}\n实现：{{impl}}\n测试退出码：{{tests.exitCode}}"
}
```

step 类型：

| `type` | 字段 | 行为 |
|---|---|---|
| `delegate` | `role`, `prompt`, `scope?`, `isolation?`, `save_as` | 调 `run_worker`（写角色）或 `run_subagent`（只读角色），结果按 `save_as` 存进变量表 |
| `run` | `command`, `save_as` | 走现有 `cmd` 通道，保存 `{exitCode, stdout, stderr}` |
| `check` | `expr` | 只支持 `{{var.field}}` 的比较与 `&&` / `\|\|`，不跑 JS |
| `report` | 模板字符串 | 用变量表替换后返回 |
| `phase` | `parallel` 或 `steps` | 阶段容器；`parallel` 内并发，`steps` 内串行 |

变量引用：

- `{{args.x}}`：调用参数。
- `{{stepId}}`：该步的完整结果。
- `{{stepId.field}}`：结果字段。
- 未定义的变量在**开始执行前**报错，不要跑到一半才发现。

### 5.4 执行器

新建 `product/app/src/agent/workflow-engine.js`，纯函数 + 依赖注入：

```js
export async function runWorkflow({ script, args, deps }) { ... }

// deps 由 main.js 传入：
// {
//   delegate: async ({ role, prompt, scope, isolation, kind }) => ({ content, status }),
//   runCommand: async (command) => ({ exitCode, stdout, stderr }),
//   onProgress: (event) => void,
//   maxParallel: 4,
// }
```

为什么单独一个模块：和 `subagent-roles.js` 同一个规矩——引擎不认全局，测试可以拿假的 `delegate` 直接驱动，不用起整个前端。

执行规则：

- 阶段之间严格串行；阶段内 `parallel` 用 `Promise.allSettled`，并发上限 4。
- 默认 fail-fast：任一步失败，后续不再执行，返回已完成的步骤与失败步骤的原始错误。
- `continue_on_error: true` 时继续，但最终报告要逐条标失败。
- 每步可设 `timeout_ms`，默认 600000（10 分钟）。
- 进度通过 `onProgress` 写回工具卡：每步一行，状态 `pending / running / done / failed`。

### 5.5 与现有代码的接缝

1. `_mapToolCall` 加：

```js
case "workflow": return { type: "workflow", script: String(args.script || ""), args: args.args && typeof args.args === "object" ? args.args : {} };
```

2. `_executeToolStepInner` 加 `else if (call.type === "workflow")`：

```js
const parsed = parseWorkflowScript(call.script);   // JSON 或 YAML → 对象
const result = await runWorkflow({
  script: parsed,
  args: call.args,
  deps: {
    delegate: async (spec) => _runWorkflowDelegate(spec, run),
    runCommand: async (command) => _agentRunInTerminal(root, command, step, 600),
    onProgress: (e) => _renderWorkflowProgress(vp, e),
    maxParallel: 4,
  },
});
```

3. `_runWorkflowDelegate` 复用现有的派发路径：

- 只读角色走 `run_subagent` 的同一段逻辑（`main.js:54662` 附近）。
- 可写角色走 `run_worker` 的同一段逻辑。
- 作业 id 加前缀 `wf:`，避免和主 run 的 `_subAgentJobs` 冲突。
- scope 限制沿用 `run_worker` 的规则：写操作越界返回 `[BLOCKED]`。

4. 权限：`workflow` 本身在只读模式下**允许执行**，但内部 `delegate` 派写角色、`run` 跑命令时，各自由它自己的审批门决定。这一点必须在 `tool-policy.js` 写清楚，否则只读模式会整条 workflow 被挡。

5. 审批文案：`workflow` 的审批框要列出「会派几个子代理、各自角色、会不会跑命令」，不要只写「执行工作流？」。

6. 图标与 strict 名单同 `test_flow`。

### 5.6 分阶段实施

| 阶段 | 交付 | 验收 |
|---|---|---|
| 1 | `workflow-engine.js` 骨架：`phase`（串行）+ `delegate` + 变量表 + 报告 | **已完成**（`src/agent/workflow-parser.js` + `workflow-engine.js`、`test/workflow-engine.test.mjs`：YAML/JSON、顺序、变量替换、运行前未定义变量拒止、禁 JS） |
| 2 | `parallel` + `depends_on` + fail-fast + `continue_on_error` | **已完成**（`test/workflow-engine.test.mjs`：`maxParallel=4` 并发上限、`depends_on` 波次与环检测、fail-fast 原错保留、`continue_on_error`、`timeout_ms`） |
| 3 | `run` / `check` / `report` | **已完成**（`test/workflow-engine.test.mjs`：退出码 0/1 双路径、`check` 安全表达式禁止函数调用） |
| 4 | 前端接线 + 进度卡 + 审批文案 | **已完成**（`main.js` / `tool-policy.js` / `approval-label.js` / `tool-icons.js` / `_STRICT_MUTATING_TOOL_NAMES`；`test/e2e/workflow.mjs` 两阶段 `_runAgenticLoop` + `.wf-step--done` + `plan` 只读门通过） |
| 5 | 真跑一条（全链路多子代理实跑） | **已完成**（`test/e2e/workflow.mjs` 实测 `research` + `architect` 并行 + `backend` worker + `run` + `check` + `report` 全链路，`tool_parity.mjs` `workflow` 为 `ok`） |
| 6 | 发布包同步 | **已完成**（[ol_workflow.js](../../design/archive/legacy-frontend-patch/scripts/ol_workflow.js) + [patch_workflow.py](../../design/archive/legacy-frontend-patch/patches/patch_workflow.py) 接入 [prepare_dist.sh](../../design/archive/legacy-frontend-patch/prepare_dist.sh)，同步 `workflow-parser.js` / `workflow-engine.js`，[test_workflow.mjs](../../product/release/frontend/test_workflow.mjs) + [test_workflow.py](../../product/release/frontend/test_workflow.py) 在 `dist` 上重跑 + 变异守卫通过） |

### 5.7 明确不做

- 不做任意 JS 执行器。
- 不做持久化执行记录（第一版只返回结果；需要断点续跑时再加）。
- 不做跨会话的 workflow 调度：`start_session` 已有自己的路，workflow 不接管。

---

## 六、交付约束（给接手的人）

1. 分支：从 `dev` 开 `feat/tool-parity-audit`（已存在），不要推 `main`。
2. 前端要改两处：
   - `product/app/src/`：测试台与历史源码回归。
   - `product/release/frontend/`：正式包真源。只改 `src` 不会进 `~/Applications/OpenLumind.app`。
3. 回归命令：
   ```bash
   cd product/app && npm test
   cd product/app/src-tauri && cargo test --locked --lib
   cd product/app && node test/e2e/tool_parity.mjs
   bash product/recon/run_offline.sh
   ```
4. 不执行 `bash product/scripts/install_app.sh install`，除非用户明确要求。
5. 每补完一个工具，`tool_parity.mjs` 的 `verdict` 必须从 `map-empty` 变成 `ok` 或有明确原因的 `reported-failure`；不接受「映射存在但执行没走到」。
6. 新增的每个守卫测试要做变异验证：把要防的 bug 放回去，确认它变红，再还原。

---

## 七、未决问题

1. `test_flow` 的 step 格式与参照侧不兼容。是否需要「导入参照侧 flow」取决于用户是否有存量 flow 要迁移；目前默认不导入。
2. `workflow` 的 `check` 表达式语法要不要支持函数调用（如 `contains()`）。第一版只做比较，够用再加。
3. `plugin` 与 `smart_routing` 不在本文档范围内，等用户明确要求再单独立项。

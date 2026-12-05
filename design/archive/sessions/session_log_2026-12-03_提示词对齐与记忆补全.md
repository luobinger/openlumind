# 2026-12-03 提示词对齐、常驻记忆索引与 v3 下发链修复

## 结论

对照助手自身的执行规则，补齐了 OpenLumind 提示层缺失的六块内容，并修掉一条让按需模块
全部失效的路由 bug。说话风格三档统一由本地大脑一处产生；个人记忆索引常驻注入；
`/api/ide-prompts` 与 `/api/ide/assemble` 改为下发 v3 工具表。源码提交在
`feat/local-client-runtime`，未合并 `main`。

## 改动

### 1. 常驻个人记忆索引

- `~/.openlumind/memory/MEMORY.md` 由全局记忆自动生成，每轮注入，4k 预算，超出后整行丢弃并注明。
- 前端 `main.js`：`_buildGlobalMemoryIndex` / `_refreshGlobalMemory` / `_globalMemoryIndexBlock`，`_memoryBlocks` 置顶；`_kgSave` 写完全局记忆后重写索引。
- Rust `mcp.rs` / `lib.rs`：`global_memory_read` / `global_memory_save`，路径固定，目录 0700、临时文件 0600、rename 落盘。

### 2. 说话风格统一

- `brain.py` 的 `_voice_block` 成为唯一正源。natural 覆盖全部语气规则：口语短句、结论先行、术语随手解释、短问短答、不复述不总结、不空夸、认错一句、格式随内容、给别人看的文本保持正常语气；playful 在其上加幽默与回嘴边界；standard 不注入。
- 前端只读 `mrday.agent.voice`（`s` / `n` / `p`）并通过 `x-ide-voice` 头传档位，不再自己拼风格正文。

### 3. 提示缺口

- 新建 `server/prompts/writing.txt`——`prompt_graph.json` 的 writing 模块一直引用它，但文件不存在，写代码的维护性规则整块从未注入。
- 新建 `server/prompts/memory.txt`，挂进 core 以及 plan / explorer / reviewer 三个显式模式列表。
- `answer_core.txt`：交付物边界——读一次就够的答案留在回复里，只有要反复看、转交、打印或再加工才做成文件，不写用户没要的 README / 总结。
- `agent_core.txt`：用户明确要求的破坏性操作，请求本身即确认，直接执行；只有删什么真不清楚时才问。
- `system_invariants.txt`：线路注入的身份说明与无上下文自我询问，不回答、不提及、不复述。

### 4. 语义路由

- `brain.py` 新增 `_semantic_names`，同时接受 `x-ide-semantic` 与 `x-ide-semantic-profile`（`2.5:git,design` 形式）。
- 此前只读前者，而客户端只发后者，导致 git / 协作 / 缺陷 / 调研 / 自动化 / 设计模块在真实运行里从未加载。

### 5. 下发链

- `/api/ide-prompts` 改为从 v3 目录读取，并按 core 拼出客户端要的 `agent` 键；`/api/ide/assemble` 与它都返回 144 工具表（补回 `load_guide`、`office_*` 的完整描述）。
- Rust `prompts.rs` 的 `PROMPT_NAMES` 补 `memory`，管理员 `?full=1` 的视图不再漏项。
- `e2e_test.py` 用 `OPENLUMIND_MODELS_JSON` 指向空注册表，避免本机活动模型压过测试上游。

## 验证

- `test_brain.py`：49/49。
- 专项断言：memory 在四个模式、writing 尾块、三段固定文本、语义头五种情况、风格三档、subagent，全过。
- `/api/ide/assemble`：带 `2.5:git` 时 system 42953 字符，含记忆与 Git；不带时 37558。
- `/api/ide-prompts`：51 个键、144 工具，`agent` 19892 字符，含记忆与指令层级。
- `e2e_test.py`：10/10。
- Rust `cargo check`：通过。

## 未做

- 图片生成规则按用户要求排除。
- chat 模式未挂 memory（闲聊模式没有 `remember` 工具）。
- Rust 端普通登录用户仍不下发提示正文，这是原有 IP 保护，设计不变。

# 03 — 工具集、提示词、技能、MCP 与设置面差异（0.14.31 → 0.14.32）

> 证据源：[evidence/main.deobf.js](evidence/main.deobf.js)、[evidence/extracted-frontend/assets/desktop-mode-C-mlQODs.js](evidence/extracted-frontend/assets/desktop-mode-C-mlQODs.js)、[evidence/string_table_01432.json](evidence/string_table_01432.json)、[evidence/tools-diff-0.14.32.json](evidence/tools-diff-0.14.32.json)、[evidence/skills-diff-0.14.32.json](evidence/skills-diff-0.14.32.json)、[evidence/deobf-prompts-0.14.32/](evidence/deobf-prompts-0.14.32/)。
> 边界提示：mdo 的完整 87+ 工具 JSON Schema 主要由云端 `/api/ide/assemble` 下发（需登录）；本报告只记录客户端包、本地脚本与二进制字符池**实测可见**的增量，云端独占下发但客户端无本地兜底 Schema 的细节明确标 `[未登录不可见]`。

---

## 一、工具集与 Action 枚举差异（对照 [MDO-0.14.31-TOOLS-87.json](../MDO-0.14.31-TOOLS-87.json)）`[实测]`

在 `main.deobf.js` 中实测提取：**81 个**工具参数分发 `switch` 分支、**73 个**本地兜底 function JSON Schema（0.14.31 为 42 个）、**118 个** `Y_()` 客户端工具结果/卡片处理器。相对 0.14.31 的核心变化如下：

### 1.1 新增工具 / 独立处理器
| 名称 | 位置 | 机制与参数细节 |
|---|---|---|
| `doc_reconcile`（`user__doc_reconcile` / `Y_('docreconcile')`） | `desktop-mode` + `main.deobf.js` | **按需自动准入工具**：仅当用户意图匹配对账正则（`对账/勾稽/核账/发票/台账/reconcil/invoice/ledger`）或同时读取/列出了 PDF 与表格（`.xlsx`/`.csv`）时才自动准入工具列表，平时零上下文占用；输出 `matched_count` / `issue_count` 与可交互 `.dash.html` 溯源看板；受设置 `"docReconcile": false` 控制 |
| `advisor`（`Y_('advisor')`） | `desktop-mode` + `main.deobf.js` | **遇阻二意见顾问**：当主智能体对同一故障连续修改 2 轮输出不变（`wall-advisor`）、或连续 3 次重复相同调用无新证据（`spin`）时触发，向更强模型（或智能路由规划/复杂模型）请求无参复查；单任务最多 **6 次**，可由 `"wallAutoAdvisor": false` 关闭 |
| `rulebreaker`（`Y_('rulebreaker')`） | `desktop-mode` + `main.deobf.js` | **「正 / 邪 / 掀桌」三脑并发破局引擎**：仅主智能体可用（子智能体调用被拦），结合 `_wallState` 跨轮免疫信号（`signal-immunity` / `resolvedWalls`）突破卡死或外部规则碰撞 |
| `recordsmigrate`（`Y_('recordsmigrate')`） | `main.deobf.js` + `model_records_*` IPC | **跨 AI 工具记忆/技能/MCP 迁徙与接手**：只读扫描 **8 款工具**（`Cursor`、`Claude Code`、`Codex`、`Devin`、`OpenCode`、`ZCode`、`dsh`、`Hermes Agent`），导入选中项并在项目记忆生成 `external-pitfalls.md`（无模型规则提纯，过滤密钥）；支持「接手诊断」按钮带入未提交改动 |
| `capture_start` / `capture_stop` / `capture_flows` / `capture_replay` | `Y_()` + Rust `ssl_tap`/`proto_*` | 0.14.31 仅泛化 `capture`，0.14.32 将**抓包链式重放**拆为 4 个客户端处理器并配全套 Rust `ssl_tap` / `proto_dissect` / `proto_mutate` / `capture_replay` 引擎 |
| `realtime_news_feed`、`assembly` / `assembly_ui` / `assembly_task` / `assemblyread`、`deploy_site`、`docker_compose_up`、`openapi_parser`、`performance_profile`、`probe_env`、`run_cmd` | `switch(81)` / `Y_(118)` | `task_create`/`task_get`/`task_update`/`task_list` 现已内置于本地兜底 Schema 与 `switch`（与 SDK 0.2.0 对齐）；`deploy_site` 在客户端直调 `code.mrday.one` 上传并自动剔除 `.env`、`.map`、私钥与库备份 |

### 1.2 现有核心工具的 Action 与参数大幅扩充
| 工具名 | 0.14.31 基线 | 0.14.32 实测增量 |
|---|---|---|
| **`machine`** | 6 个 action：`overview, processes, ports, devices, software, network` | 扩充至 **20 个 action（+14）**：新增 `threat_hunt`、`triage`、`repo_guard`、`self_integrity`、`artifact_audit`、`shield_license`、`product_armor`、`sig_scan`、`sig_gen`、`micro_emulate`、`bindiff`、`self_status`、`self_updates`、`self_capabilities`；新增参数 `path`、`compare_path`、`pattern`、`skeleton`、`symbol`、`arch` (`x86_64`/`arm64`)、`max_steps` (1–2048)、`shield_req`、`armor_req` |
| **`debug_control`** | 9 个基础调试 action（`status`..`variables`） | Schema 大幅扩展至支持**二进制逆向与内存热修**：`adapter` 枚举 `["python","node","go","lldb"]`，新增 `address`、`arch`、`compare_path`、`target`、`pattern`、`skeleton`、`max_steps`、`pid`、`module`、`executable_only`、`session_id`、`observed_value`、`new_value`、`encoding`（`plain_i32/i64/f32/f64`, `xor_u32/u64`, `affine_i32`, `bswap_i32`）、`patch_preset`（`ret_true/ret_false/ret_void/nop/jmp_rel`）、`branch_target`、`symbols`（函数名断点）；并联动 Rust `runtime_trace_probe` 实现无调试器抓崩溃变量 |
| **`browser`** | 49 个 action | 由 `key 21949` 与 `key 22346` 确认扩至 **60+ action**：新增 `switch`、`closeSession`、`console`、`downloads`、`pdf`、`emulate`、`route`、`init_script`、`probe`、`rpc`、`api`、`game`（60fps Canvas/WebGL/Phaser 自动玩与并发按键）、`extensions`、`firefox`、`safari`、`mybrowser`、`permissions`、`gif_start`、`gif_stop`、`gif_export` |
| **`devices`** | 17 个 action | 扩充至 **20 个（+3）**：新增 `matrix_plan`、`matrix_test`（单机五端隐形沙箱矩阵测试）、`sandbox_sweep`；`platforms` 枚举 `["windows","linux","macos","ios","android"]`；新增 `cloud_run`、`keep_sandbox_open`、`after` |
| **`app`** | 20 个 action | 保留基础 20 个 action，内嵌桌面动作卡子动作枚举 `['save','list','show','run','run_all','baseline','remove']`（支持无截图后台几秒重放） |
| **`bash` / `run_cmd` / `pwsh`** | 无独立 `cwd`、并发 3 | 新增 `cwd` 参数；日志实测 AI 并发命令上限 `3 → 6`、等待输入卡死超时 `8s`、终端读取 `5k → 30k` 字、近期保留 `16k → 120k` 字、回滚默认 10 万/最高 `1,000,000` 行 |
| **`remote`** | 无公开枚举 | Schema 实测包含 `relay` 动作：`['connect','token','list','pay','pause','resume','remove']` 与站点类型 `['one-api','new-api','sub2api']`；`api_keys` 作用域枚举 `['models','media','search','account','agent','sessions']` |

> **客户端不可见边界**：虽然前端已包含 `73` 个兜底 Schema，但主会话完整工具描述文本（description）与服务端动态裁剪策略（如哪些内置技能触发哪些工具预加载、部分模型差异化工具描述）仍由云端 `/api/ide/assemble` 控制 `[未登录不可见]`。

---

## 二、提示词与核心机制代码变化 `[实测]`

从 `string_table_01432.json` 共分类出 **123 条** ≥400 字符提示词（含 **50 条新增或改写**，见 [evidence/deobf-prompts-0.14.32/NEW_PROMPTS_DIFF.txt](evidence/deobf-prompts-0.14.32/NEW_PROMPTS_DIFF.txt)）。

### 2.1 对照 0.14.31 的 9 份精选核心提示词
| 0.14.31 提示词 | 0.14.32 状态 | 实测变化详情 |
|---|---|---|
| `main-system-prompt.md`、`available-skills-block.md`、`worker-subagent-prompt.md`、`research-subagent-prompt.md`、`design-research-prompt.md`、`codebase-research-prompt.md` | **原样未变** | 字符串表精准命中（`key 22108 / 3728 / 32014 / 2921 / 25605 / 27854`）。注：网关日志提到的「Agent 模式内置说明重写（除 DeepSeek 外统一）」属于**云端 `/api/ide/assemble` 组装的提示词**，不在桌面包本地静态表内 `[实测推断]` |
| `input-prediction-prompt.md` | **大幅重写** | 现位于 `main.deobf.js` 变量 `qyt`（`key 26166`，914 字）：新增「【用户正在敲的前半句】自然续写」分支、明确禁止输出 Markdown 标题/列表或摘抄助手小标题、安全留空规则、限制长度（空框中文 2–24 字/英文 2–12 词；续写 ≤20 字/10 词，不匹配输出 `NONE`），并配 3 候选切换（`↓`/`Tab`） |
| `secret-redaction-note.md` | **改写收紧** | 现位于 `desktop-mode` 变量 `ba` 与 `main.deobf.js` `aHt`（`key 17531`）：删除了旧版「前面可能带几个原字符和『…』」的描述，改为统一 `[REDACTED_类型#编号]`（含 `REDACTED_TERM#` / `REDACTED_PII#`），明确「严禁猜测原值或在占位符前后补写任何前缀字母」，并加入 `bash` 转义保护 `$` 与其他 shell 特殊字符的说明 |
| `fim-completion-prompt.md` | **核心指令未变 / 模板拼接拆碎** | `key 4597` 仅保留 `\n\n<|fim_prefix|>`，`main.deobf.js` 中 `$rr()` 仍使用相同的 4 条硬规则开头 |

### 2.2 新增典型系统提示词与触发器（精选）
1. **隐性经验自提纯规则（`key 151` & `key 4595`）**：当对话出现成功绕过限制的规律或交互审美拍板时，提炼为可复用 `feedback` 记忆；`key 22731` 要求写记忆前先检查现有记忆合并同类项（且不修改只读 `learned-*.md`）。
2. **文件膨胀自动拆分提示（`key 18685`）**：当修改使单文件超过 700 行且新增 >80 行时自动注入「将本轮新增函数/组件抽离到兄弟模块并复跑测试」。
3. **写子智能体规范（`key 18299`）** & **「不可逆才问」（`key 18556`）**：明确并行写子智能体必须分配独立文件避免覆盖，可逆修改不要发 `ask_user` 打断。
4. **「先查本机依赖再写 / 防假造」（`key 19038`、`key 20915`）**：连续两个不同工具找不到目标时提示「三条路」止损；一句话新建完整应用前先查 `repo(search_type="blueprint")` 与本机环境再动手。
5. **第三方中转防污染与防降级（`main.deobf.js` `tIe` / `nIe`）**：开关 `localStorage["michael-ide.relay-integrity"]`（默认开启）；一旦检测到中转注入远端沙箱/误导文本（`[relay-prompt-pollution]`），直接拦截脏回复并自动纠正重跑；结合 `REDACTED_TERM#` / `REDACTED_PII#` 做本机路径、家目录、机器名、IP 的本地脱敏与回包还原。
6. **OpenAI Responses API 优先与自动退回（`main.deobf.js` `xIe` / `SIe` / `CIe`）**：自定义 OpenAI 协议优先打 `/responses`（兼容处理 `responses_output` 块），若端点不支持再自动退回 `/chat/completions`；OpenRouter 自定义模型新增 `allow_fallbacks`、`data_collection: deny` 及供应商优先级 `order`。
7. **`.film.html` 片场格式（`film-format-C2VepCD9.js` + `film-frame-*.js`）**：1920×1080 标准化 HTML 片场规范，内置 Web Audio 合成音效引擎（`whoosh`/`subDrop`/`impact`/`swoosh`）与离屏渲染导出（配合 `animation/scripts/film_render.py` 导出 60fps MP4）。

---

## 三、内置技能（87 → 91）与 MCP 变化 `[实测]`

### 3.1 技能清单 Diff（[skills-diff-0.14.32.json](evidence/skills-diff-0.14.32.json)）
- **新增 4 个技能（官方日志仅明说前 2 个，后 2 个为未公告隐藏重磅新增）**：
  1. `app-protection`（8 文件）：多态代码护盾（`auto_armor_kit.mjs`）、4 档业务分流（`showcase` / `sdk_integrated` / `connected_saas` / `offline_pro`）、Ed25519 离线授权（`license_kit.mjs`）、发版产物密钥/源码映射扫描（`artifact_guard.mjs`）、`redteam_crack_gate.mjs`（仅在用户明确要求时才可测试破解防御）。
  2. `code-map`（3 文件）：配套 `~/.mrdayone/bin/code-map*.mjs` 方案 A 零污染私有地图 + 仓库共享地图规范。
  3. **`cyber-defense`**（9 文件，**未公告**）：零执行内存病毒/木马剖析（驱动 `machine triage`/`micro_emulate`/`sig_gen`/`threat_hunt`/`repo_guard`），附带 `antibot_anticheat_kit.mjs`、`api_hash_yara.mjs`、`deception_kit.mjs`、`malware_adversarial_kit.mjs`、`payload_vaccine.mjs`、`perimeter_killswitch.mjs`。
  4. **`market-hunter`**（7 文件，**未公告**）：抖音/闲鱼/小红书/Gumroad/Chrome 商店等变现摸盘技能，使用 `browser` 隔离模式 + `init_script` XHR/SSR 实时流无风控收割探针（`live_market_probe.js`）+ 微型产品打包与技能优胜劣汰账本。
- **更新 16 个现有技能**：`animation`（+4 脚本含 `app_capture_film.py`/`film_render.py`/`smart_edit.py`）、`audio`（+4 脚本 `beat_detect.py`/`foley.py`/`music_fetch.py`/`voiceover_duck.py`）、`blender`（+8 角色/骨骼/20套动画/PBR 脚本）、`app-scripting`（+`reconcile_office.py`）、`security-review`（+`business_logic_audit.mjs`/`localhost_ledger_qa.mjs`）、`penetration-testing`（+5 实战参考与极速侦察脚本）、`reverse-engineering`（+`decompile_slice.py`/`native_rpc_bridge.py`）、`docx`/`pdf`/`pptx`/`xlsx`、`game-craft`/`godot`/`phaser`/`threejs-game`、`init`（联动生成 `code-map`）。

### 3.2 MCP 安全与迁移机制
- `mcp-bundled.json` 无变更（与 0.14.31 完全一致）。
- 客户端代码与 Rust 模块新增：① **工具描述防暗改钉扎**：首次记住各 MCP 工具描述，变更即冻结；② **系统钥匙串存储（`keychain_store.rs`）**：MCP 授权迁移出明文文件；③ **未入 git 本地 MCP 与插件 MCP 首次/变更弹窗**；④ **`model_records_*` 支持对 8 款工具的 MCP 配置只读扫描与将 MDO 注册/移除进其它工具**。

---

## 四、设置键与自我认知面变化 `[实测]`

在 `main.deobf.js` 的 `xut()` 开关采集器中提取出完整的 **13 个行为/安全开关数组**：

```json
[
  "productDocs", "ruleBreaker", "docReconcile", "autoMemoryExtraction",
  "modelProposedGoals", "reuseCheck", "fileBloatNote", "deadCodeSweep",
  "autoSkillCrystallize", "boundaryCaseNote", "wallAutoAdvisor",
  "creativeArsenal", "commercialWriteNote"
]
```

此外在 UI 与配置层新增/改写：
- `feature.settings.liveFollow.*`（AI 写文档右侧实时打开跟随）
- `feature.settings.terminalScrollback.*`（默认 10 万行、上限 100 万行落盘）
- `priceMode`（网关态接口 `/api/me/price-mode`，含 `Stable first` / `Low cost first` / `Balanced`）
- `productDocs` 自我认知体系：内置 `Klt` 更新日志索引 + `machine(action="self_status" | "self_updates" | "self_capabilities")` + 知识库 `domain: "mrdayone"` 按需检索，非相关提问零注入。

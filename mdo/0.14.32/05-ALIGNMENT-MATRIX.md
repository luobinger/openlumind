# 05 — OpenLumind 对齐矩阵与升级路线评估（基于 mdo 0.14.32 逆向）

> 状态：待用户审阅拍板（本阶段未改动任何 `product/` 或 `design/` 文件）。
> 对比基线：OpenLumind `v1.2.0`（`dev` 分支 `78e06df`，已装 `dec3f425…`），所有现状结论均直接查证源码得出。

---

## 一、总体评估与两条升级路线对比

### 1.1 定量兼容性实测（基于 0.14.32 解包物 vs `product/release/frontend/`）`[实测]`
使用只读脚本对 `product/release/frontend/patch_*.py` 与 `managed_bootstrap/patch_managed_models.py` 共 **15 个补丁脚本**逐一检验 0.14.32 前端资源（[evidence/extracted-frontend/](evidence/extracted-frontend/)）：
- **直接通过（2/15）**：`patch_accent.py`、`patch_brand.py`（注：仍需补充检查新增 chunk `desktop-mode`/`film-format` 的品牌残留）。
- **轻量重锚定（2/15）**：`patch_brand_table.py`（`_0x190a`/`_0x2a6e` → `_0x55b2`/`_0x148d`）、`patch_mse_exempt.py`（`i18n-*.js` 中 `function De(e)` → `function Te(e)`）。
- **必须重新定位混淆符号/重写锚点（11/15）**：`patch_about_metadata.py`、`patch_no_simplified_prompt.py`、`patch_managed_models.py`、`patch_skill_fallback.py`、`patch_replay.py`、`patch_close_to_background.py`、`patch_rea_mcp_hooks.py`、`patch_security_gates.py`、`patch_user_paths.py`、`patch_test_flow.py`、`patch_workflow.py`（原因：0.14.32 重新随机化了全部 `_0x*` 与压缩函数名 `qVn`/`FZn`/`Kqn`/`XYt`/`FJt` 等）。
- **IPC 门禁硬约束**：`prepare_dist.sh` 强制执行 `test_ipc_command_parity.py`，要求前端调用的每条受控 IPC 必须在 `src-tauri/src/lib.rs` 注册。0.14.32 前端共调用 **347** 个非插件 IPC，其中 **68 个**尚未在 OL `lib.rs`（479 个 handler）注册（含 **36 个 0.14.32 全新增**）。
- **前端布局资源差异**：`layout-picker-*.js` 仍引用 12 个 `.webp`，但 0.14.32 新增 `game-boot` 硬编码返回 `false` 禁用游戏布局，并拆出了 `desktop-mode`（1.1 MB）与 5 个语种 `i18n-*` chunk。

### 1.2 两条路线对比

| 维度 | 路线 A：增量移植（保留 0.14.31 前端基线） | 路线 B：升级 `frontend-baseline.zip` 至 0.14.32 |
|---|---|---|
| **现有补丁冲击** | **0 破坏**（15/15 补丁原样通过，`prepare_dist.sh` 零回归） | **13/15 需重锚点**，且需适配 `test_ipc_command_parity.py` 与 `68` 条缺失 IPC |
| **可落地能力覆盖率** | **~80% 核心高价值能力可落地**（Rust 安全/Git/沙箱/MCP/终端/文件/本地发现、Gateway 自愈顾问/自动回退/假成功/代码质量/Prompts/Skills、`code-map`、中转脱敏与防污染、`ol_*.js` UI 扩展） | **100%**（额外直接获得 0.14.32 原生前端 UI 能力） |
| **独占/难外挂特性** | 缺失：AI 写文档右侧流式实时跟随 + 新文档查看器、`.film.html` 片场编辑器、Esc 防误丢改动、错误卡一键换模型、3 条输入预测、5 语种/Agent 布局懒加载、新版开场动画 | **全部原生获得** |
| **实施风险与周期** | 低风险、可按波次逐项验收交付 | 中高风险、需先过「重锚点 + IPC 补齐 + 全量 3,999 npm test / offline 门禁」首道门槛 |

> **工程建议（推荐先 A 后 B）**：先用**路线 A**分 2–3 个小波次快速把 0.14.32 的**安全加固（P0）、Agent 自愈闭环（P0/P1）、Git/沙箱/MCP/终端（P0/P1）、`code-map` 与高价值技能（P1）**零回归落到 OpenLumind 1.2.x；待核心后端/网关稳定后，如需 `.film.html`、文档实时流式跟随等原生 UI，再单开一轮专做**路线 B 前端基线换代**。

---

## 二、全量差异对齐矩阵

> 对齐判定说明：`必须对齐(P0)` / `高价值对齐(P1)` / `按需对齐(P2)` / `低优先/跨平台(P3)` / `已有/部分已有` / `不适用(mdo云端商业逻辑)`。

### 域 A：Agent 自治、自愈与工作流（12 项）

| ID | 0.14.32 变化 | OpenLumind 现状 | 对齐判定 | 优先级 | OL 落点文件 | 依赖基线? | 验证方式 |
|---|---|---|---|---|---|---|---|
| A1 | **遇阻二意见 `advisor`（`wallAutoAdvisor`）**：同错连撞 2 轮或调用空转 3 次自动向更强/规划模型求助（≤6 次/任务），支持跳过开关 `[实测: desktop-mode.js]` | `brain.py` 无自动破局顾问工具与 `_wallState` 追踪 `[实测: brain.py]` | 必须对齐 | **P0** | `local_brain_gateway/brain.py`, `prompt_graph_v3.py`, `server/prompts/tools_01431.json` | 否（网关+工具） | 构造连续 2 次相同报错回放单测，验证触发强模型建议与 6 次上限 |
| A2 | **越改越糟自动回退 + DevServer 崩溃感知**：连续 2 轮只增报错自动回退本任务改过的文件到最少报错版 `[实测: changelog L8]` | 有 `file_history`/`snapshots` 但无连续增错自动回滚闭环 `[实测: brain.py]` | 高价值对齐 | **P1** | `local_brain_gateway/brain.py`, `src-tauri/src/files.rs` | 否 | 模拟连续 2 轮测试错误上升验证自动回退且不碰未改文件 |
| A3 | **假成功检测与首错标注**：检出 0 测试运行、空构建、旧页面、错端口、长日志标第一处报错 `[实测: changelog L9]` | 已有 RBA (`eval_research_before_action.py`)，缺统一假成功结果校验钩子 `[实测]` | 必须对齐 | **P0** | `local_brain_gateway/brain.py`, `server/prompts/prompt_graph.json` | 否 | 单测覆盖 `0 tests ran` / 空构建输出拦截与提示注入 |
| A4 | **环境自修与 8 秒 stdin 阻塞超时 + 磁盘/OOM 提示**：自动切 JDK/Node/Python、绕失效本机代理、8s 杀卡住命令、大安装前查磁盘 `[实测: changelog L10]` | `terminal.rs` 有基础超时，缺 8s 无输入自动探测终止、构建前 `disk_free` 检查与代理自绕 `[实测: terminal.rs]` | 高价值对齐 | **P1** | `src-tauri/src/terminal.rs`, `shell_env.rs`, `files.rs` (`disk_free`) | 否 | 执行交互阻塞命令（如 `read`）验证 8s 内中止并给出提示 |
| A5 | **三脑破局引擎 `rulebreaker`**（正/邪/掀桌并发推理 + `signal-immunity`） `[实测: desktop-mode.js]` | 暂无；已有独立评审概念 `[实测]` | 按需对齐 | **P2** | `local_brain_gateway/brain.py`, `server/prompts/tools_01431.json` | 轻量 UI 或纯工具 | 触发卡死场景验证主智能体调用并受子智能体禁调限制 |
| A6 | **无调试器崩溃抓变量（`runtime_trace_probe`）** `[实测: main-0.14.32.txt]` | `debug.rs` 仅支持标准断点调试 `[实测]` | 按需对齐 | **P2** | `src-tauri/src/debug.rs` | 否 | Node/Python 崩溃测试脚本输出局部变量快照 |
| A7 | **自主模式 `/auto` 增强**：2s 续做、Telegram 发截图收验证码、战报卡、`set standby` 不抢跑 `[实测: changelog L22]` | `openlumind_agent.rs`、`openlumind_ext7.rs`、`ol_agentbar.js` 已具备自主状态机与防跑机制 `[实测]` | 已有/部分已有 | **P2** | `ol_agentbar.js`, `openlumind_agent.rs` | 部分 UI | 如需 Telegram 截图闭环可补充 `/api/devices/push` 本地替代通道 |
| A8 | **中途插话分级（插队/推翻/补充）、任务清单持久化、防思考打转、>10 步目标锚定、长任务降思考档** `[实测: changelog L24-30]` | 已有 `MainHideCoordinator` 与基础任务流，缺持久化防模型偷改与常规写文件自动降一档思考 `[实测]` | 高价值对齐 | **P1** | `local_brain_gateway/brain.py`, `src-tauri/src/conversation_store.rs` | 部分（清单 UI 交互） | 验证重启后任务卡保留及纯问答不触碰任务清单 |
| A9 | **省去收尾模型调用**（悬停摘要取首句）+ **后台监控延至 30 分钟** + **自定义巡检脚本（10s–24h, ≤15s）** `[实测: changelog L27-28]` | 目前收尾仍走常规总结 `[实测]` | 按需对齐 | **P2** | `local_brain_gateway/brain.py`, `src-tauri/src/tasks.rs` | 部分 | 验证后台监控卡片与 30 分钟超时配置 |
| A10 | **只读子智能体开放 `git status/log`、项目测试与单包检查**（修 `create-order` 类名误拦）+ `PermissionDenied` 钩子输出传回模型 `[实测: changelog L33, 40]` | OL 只读子智能体与钩子输出传递需同步校验 `[实测]` | 高价值对齐 | **P1** | `local_brain_gateway/brain.py`, `release/frontend/ol_bootstrap.js` | 否 | 子智能体执行 `git status` 与 `pytest test_create_order` 通过 |
| A11 | **无需先选文件夹自动建项目**（未开目录说「做一个 X」默认路径建工程）+ 关审批项目外/外接盘直接创建 `[实测: changelog L18, 32]` | `files.rs` 需选定工作区，缺无工作区默认建工程与 `ensure_and_register_workspace_root` `[实测]` | 按需对齐 | **P2** | `src-tauri/src/files.rs` (`ensure_and_register_workspace_root`) | 需前端接提示 | 空工作区下发「做一个计算器」验证自动建目录并挂载 |
| A12 | **跨轮提示词重构（Gateway 2026-12-10）**：除 DeepSeek 外统一 Agent 指令、开头先复述理解、按需直出配图、一次先交可点击核心主界面 `[实测: changelog L310-319]` | OL 使用 `prompt_graph_v3.py`（31 模块）+ 0.14.31 提示词 `[实测: prompt_graph.json]` | 高价值对齐 | **P1** | `server/prompts/*.txt`, `prompt_graph.json`, `local_brain_gateway/prompt_graph_v3.py` | 否 | 跑 `server` 134 条 prompt 测试 + 真实任务首句复述抽检 |

---

### 域 B：代码质量、防幻觉与文件编辑（7 项）

| ID | 0.14.32 变化 | OpenLumind 现状 | 对齐判定 | 优先级 | OL 落点文件 | 依赖基线? | 验证方式 |
|---|---|---|---|---|---|---|---|
| B1 | **写代码三大提醒开关**（`commercialWriteNote` / `fileBloatNote` / `boundaryCaseNote`）+ **700 行 +80 行自动拆分**（`key 18685`）+ **禁止「其余代码不变」省略写法** `[实测: main.deobf.js, key 18685]` | OL `prompt_graph` 有基础 `defects_write`，缺本地写后启发式拦截（占位按钮/相对路径 DB/未注册命令/700+80 拆分/省略拦截） `[实测]` | 高价值对齐 | **P1** | `local_brain_gateway/brain.py`, `src-tauri/src/files.rs` | 否 | 写入含 `// 其余代码不变` 与 >700 行文件单测验证拦截与提示 |
| B2 | **真实依赖 import 实时核对（`codebase_health_imports.rs` / `codebase_health_scan`）** `[实测: main-0.14.32.txt]` | OL 无安装依赖 import 核查器 `[实测]` | 高价值对齐 | **P1** | `src-tauri/src/files.rs` / 新增 `codebase_health.rs` | 否 | 写入引用不存在 npm/pip 包名验证当场标红提醒 |
| B3 | **未查证事实标记「没查证」**（直连/自定义模型同步支持且不破代码块）+ **死代码清理提示（`deadCodeSweep`）** `[实测: changelog L44, 50]` | OL 已有 `truth_core.txt` 约束，但缺本地代码级输出扫描标注与死代码扫尾卡 `[实测]` | 按需对齐 | **P2** | `local_brain_gateway/brain.py` | 按钮依赖前端 | 验证直连模型输出未查证 CVE/价格时自动标注且不损坏代码块 |
| B4 | **新项目本地预置依赖直拷加速**（React/Vue/游戏免每次 `npm install`） `[实测: changelog L45]` | `web_scaffold.rs` 每次需联网安装 `[实测]` | 按需对齐 | **P2** | `src-tauri/src/web_scaffold.rs` | 否 | 离线创建 React 骨架验证秒级就绪 |
| B5 | **编辑精确度与安全硬修**：多匹配列出行号、保留混用换行、禁止删/移项目根目录/家目录/磁盘根、`../` 合法路径放行、路径不存在不猜同名文件、批次等待中遇停/计划不抢跑 `[实测: changelog L51-64]` | `files.rs` 已有部分边界检查，需核查「禁止删项目根目录本身」「混用换行保留」「多匹配列行号」「存在感同步免重读」 `[实测: files.rs]` | 必须对齐 | **P0** | `src-tauri/src/files.rs` | 否 | Rust 单元测试：尝试 `delete_path` 项目根目录拒绝、CRLF/LF 混用不破坏 |
| B6 | **网页 & PDF 自动验收加码**（无效按钮、占位词、拉伸图、卡片对齐、PDF 孤立标题/半页空白）+ **数据库连接复用** `[实测: changelog L52-53]` | `db.rs` 每次 `db_query` 重新连；验收仅基础截图 `[实测]` | 按需对齐 | **P2** | `src-tauri/src/db.rs`, `server/prompts/design_verification.txt` | 否 | 连续 2 次 `db_query` 验证连接复用；PDF/网页检出拉伸图片 |
| B7 | **票据台账对账按需工具 `doc_reconcile`（`docReconcile`）** + 公司抬头导出 `.mrdayone/brand.json`（`office-brand-*.js`） `[实测: desktop-mode.js, assets]` | OL 无 `doc_reconcile` 与企业抬头 `brand.json` 导出 `[实测]` | 按需对齐 | **P2** | `local_brain_gateway/brain.py`, `src-tauri/src/office_xlsx.rs` | 部分（前端导出） | 对话提「对账/发票」才挂载工具，平时 0 token |

---

### 域 C：终端、Shell 与网络代理（4 项）

| ID | 0.14.32 变化 | OpenLumind 现状 | 对齐判定 | 优先级 | OL 落点文件 | 依赖基线? | 验证方式 |
|---|---|---|---|---|---|---|---|
| C1 | **`bash`/`pwsh` 单条命令独立 `cwd`** + **并发上限 3 → 6** `[实测: main.deobf.js, changelog L67-69]` | `tools_01431.json` 中 `bash` **缺少 `cwd` 字段**，并发上限仍为 3 `[实测: tools_01431.json]` | 必须对齐 | **P0** | `server/prompts/tools_01431.json`, `local_brain_gateway/brain.py`, `src-tauri/src/terminal.rs` | 否 | 带 `cwd` 调用 `bash` 验证不改变主目录且受 `deny/ask` 规则校验 |
| C2 | **终端大历史与大输出落盘**（`terminal/spool_io.rs`、`output_spool.rs`）：回滚 10 万~100 万行、AI 单次读 30k / 保留 120k、>2MB 存全量文件；拖入 1500 行/48k 字 `[实测: main-0.14.32.txt]` | `terminal.rs` 无磁盘落盘 spool，读取/截断阈值仍为旧版 `[实测: terminal.rs]` | 高价值对齐 | **P1** | `src-tauri/src/terminal.rs` | 回滚需前端配合，2MB 落盘不用 | 跑出 >2MB 输出命令验证完整落盘路径交给 AI 读取 |
| C3 | **支持 `socks5://` 代理 + 无效代理明确报错 + mac/Linux 跟随系统代理** `[实测: main-0.14.32.txt, changelog L73]` | `net_guard.rs` / `proxy.rs` 需核查 `socks5://` 与 macOS 系统代理读取 `[实测: net_guard.rs]` | 高价值对齐 | **P1** | `src-tauri/src/proxy.rs`, `net.rs`, `net_guard.rs` | 否 | 配无效代理报错不静默直连；配 `socks5://` 正常走通 |
| C4 | **`.zshrc` 后台进程防挂死 + 回收整组 shell + 识别更多工具（外接盘 conda / 云 CLI / py 启动器）+ 不借用用户重命名终端页签** `[实测: changelog L74-79]` | `shell_env.rs` 已读 `.zshrc`，缺挂死进程组回收与外接盘 conda 探测 `[实测: shell_env.rs]` | 高价值对齐 | **P1** | `src-tauri/src/shell_env.rs`, `terminal.rs` | 否 | 在测试 `.zshrc` 起 sleep 子进程验证 `shell_env_probe` 超时后无孤儿进程 |

---

### 域 D：模型生态、本机发现与中转安全（6 项）

| ID | 0.14.32 变化 | OpenLumind 现状 | 对齐判定 | 优先级 | OL 落点文件 | 依赖基线? | 验证方式 |
|---|---|---|---|---|---|---|---|
| D1 | **本机模型零配置自动发现**：后台探测 `11434`(Ollama) / `1234`(LM Studio) / `8000`(vLLM) / `8080`(llama.cpp) / `1337`(Jan)，免登录直接进模型菜单 `[实测: main-0.14.32.txt]` | `ol_model_discovery.js` + `models.py` 已有离线开窗与手动无密钥本地服务支持，**缺自动扫描 5 端口注入模型菜单** `[实测: ol_model_discovery.js]` | 高价值对齐 | **P1** | `src-tauri/src/local_discovery.rs`, `local_brain_gateway/models.py`, `release/frontend/ol_model_discovery.js` | 否 | 本地起 Ollama/mock 11434 端口验证模型菜单自动列出 |
| D2 | **自定义「OpenAI」协议默认优先 Responses API（`/v1/responses`）**，不支持再自动退回 `/v1/chat/completions` `[实测: main.deobf.js SIe()]` | `ol_model_discovery.js` 仅对 `xai`/`xai_responses` 走 `/v1/responses`，普通 `openai` 仍默认 `/v1/chat/completions` `[实测: ol_model_discovery.js]` | 高价值对齐 | **P1** | `release/frontend/ol_model_discovery.js`, `local_brain_gateway/models.py`, `src-tauri/src/ai.rs` | 否 | 模拟不支持 `/responses` 的站点自动退回 `/chat/completions` 通过 |
| D3 | **OpenRouter 供应商偏好（`allow_fallbacks`、`data_collection: deny`、`order`）+ sub2api 分组倍率展示 + 真实思考档不降级（保留 `max`/`xhigh`）** `[实测: main.deobf.js, changelog L106, 110, 113]` | `ol_model_dialog.js` 无 OpenRouter 偏好表单、`sub2api` 倍率探测；`ai.rs` 需核查 `max`/`xhigh` 是否被截断 `[实测]` | 高价值对齐 | **P1** | `release/frontend/ol_model_dialog.js`, `local_brain_gateway/models.py`, `src-tauri/src/ai.rs` | 否 | 发请求校验 payload 含 `provider: { allow_fallbacks, data_collection, order }` 及原始 `effort` |
| D4 | **第三方中转脱敏（`REDACTED_TERM#` / `REDACTED_PII#`）+ 防中转污染/偷换（`[relay-prompt-pollution]`）+ 中转错误不误报登录过期** `[实测: main.deobf.js, desktop-mode.js]` | `secret_vault.rs` 无 `REDACTED_TERM`/`REDACTED_PII` 路径/IP 代号替换及上游沙箱假象拦截重跑 `[实测: secret_vault.rs]` | 必须对齐 | **P0** | `local_brain_gateway/brain.py`, `src-tauri/src/secret_vault.rs`, `src-tauri/src/ai.rs` | 否 | 构造含 `$HOME`/内网 IP 请求验证脱敏发往中转且回包还原；模拟中转伪造沙箱提示被拦截重跑 |
| D5 | **价格模式（`Stable first` / `Low cost first` / `Balanced`）+ `/api/models` 18 模型与中性英文分组 + OpenRouter 原价透传** `[实测: cloud-probe/]` | OL 为自配自定义模型+本机网关架构，无 mdo 商业中转池；但可参考中性分组命名 `[实测: models.py]` | **不适用(mdo云端商业逻辑)** | **跳过** | — | — | 无需接入 mdo 云端路由池 |
| D6 | **内容审核误拦时先换他家公司模型重试 + 畸形工具调用修复** `[实测: changelog L109, 117]` | OL 刚修完 400 缺密钥重试，但缺自定义多模型池审核误拦跨厂重试与 JSON 参数轻度修复 `[实测: brain.py]` | 按需对齐 | **P2** | `local_brain_gateway/brain.py`, `src-tauri/src/ai.rs` | 否 | 模拟中转返回半截/单引号 tool_call JSON 自动修复通过 |

---

### 域 E：界面、文档查看与片场文件（5 项）

| ID | 0.14.32 变化 | OpenLumind 现状 | 对齐判定 | 优先级 | OL 落点文件 | 依赖基线? | 验证方式 |
|---|---|---|---|---|---|---|---|
| E1 | **AI 写文档边写边看（Live follow）+ 新版文档查看器（高亮批注对齐、窄屏浮层、字体页宽、行内并发冲突保双份）** `[实测: changelog L13, 142-145]` | 使用 0.14.31 查看器（无流式实时打开与新批注交互） `[实测]` | 按需对齐 | **P2** | 需升级前端基线 | **是**（路线 B） | 切换至路线 B 后打开长文档实时跟随验证 |
| E2 | **`.film.html` 片场文件编辑器 + 内置合成音效 + 一键 60fps MP4 + 视频时间码「定格改这幕」** `[实测: film-format-*.js]` | OL 新增了 `visualize_frame_*` 对话可视化预览，但无 `.film.html` 编辑器与 60fps MP4 导出 `[实测: visualize_frame.rs]` | 按需对齐 | **P2** | 需升级前端基线（或结合 `visualize_frame.rs` 与新 `animation` 脚本） | **是**（路线 B） | 若留路线 A，可先只移植 `animation` 的 `film_render.py` 命令行生成 |
| E3 | **Esc 二次确认防丢改动 + 反馈草稿保留 + 出错卡一键换同档模型 + 3 条输入预测（`qyt` 提示词 + 半句续写 + `↓/Tab`）** `[实测: changelog L82-86, main.deobf.js]` | 输入预测与单模型重试均为 0.14.31 形态 `[实测]` | 高价值对齐（预测提示词可先改） | **P1（提示词）/ P2（UI）** | 提示词：`local_brain_gateway/`；UI：需路线 B 或 `ol_*.js` | UI 部分依赖基线 | 先验证 `qyt` 新提示词可独立落地，UI 交互随路线 B |
| E4 | **危险确认框默认焦点「取消」+ 停轮自动关闭审批按拒绝算 + 图表/小部件防悬浮误触发 + 灰字通知消隐** `[实测: changelog L91, 101, 217]` | 已有基础审批框，需补「停轮时关闭并按拒绝处理」与默认取消焦点防误删 `[实测: ol_bootstrap.js]` | 必须对齐 | **P0** | `release/frontend/patch_security_gates.py`, `ol_bootstrap.js` | 否 | 弹出删除确认按回车不触发删除；点击停止时弹窗自动拒绝 |
| E5 | **隐藏「游戏」布局（`game-boot` 恒假）+ 真实开场动画 + 5 语种/Agent 布局懒加载 + 速度优先编译优化** `[实测: manifest-diff]` | OL 仍含 `game-light/dark` 12 张预览图 `[实测: prepare_dist.sh]` | 低优先/按需 | **P3** | `product/app/src-tauri/Cargo.toml`（可评估 `opt-level=3`） | UI 部分依赖基线 | Cargo release 配置核对 |

---

### 域 F：自我认知、记忆、Code Map 与技能（6 项）

| ID | 0.14.32 变化 | OpenLumind 现状 | 对齐判定 | 优先级 | OL 落点文件 | 依赖基线? | 验证方式 |
|---|---|---|---|---|---|---|---|
| F1 | **自我认知 `productDocs` + 实时状态检查**（知道自身版本/配额/开关/MCP/本机模型/近期崩溃，无关问题零注入） `[实测: main.deobf.js Vlt/Alt]` | OL 已有 `server/knowledge/mrdayone/`（122 篇且有本地改动），但未做成按问自动检索自身真账与版本号的 `productDocs` 闭环 `[实测]` | 高价值对齐 | **P1** | `local_brain_gateway/knowledge.py`, `brain.py`, `server/knowledge/openlumind/`（**注意身份对齐为 OpenLumind**） | 否 | 问「你是什么版本/现在用什么模型/配了哪些 MCP」实时准确作答，问写代码时 0 注入 |
| F2 | **内置代码地图 `code-map`（`~/.mrdayone/bin/code-map*.mjs` 方案 A 零污染冷启动 + `code-map` 技能 + `init` 联动）** `[实测: ~/.mrdayone/bin/]` | OL 无 `code-map` 引擎与 `bundled_skills/code-map` `[实测]` | **高价值对齐** | **P1** | `local_brain_gateway/bundled_skills/code-map/`, `local_brain_gateway/local_skills.py`, `brain.py`（改目录为 `~/.openlumind/bin/`） | 否 | 在测试仓库首次对话验证 `~/.openlumind/projects/<slug>/code-map/` 静默生成与 `〔必改〕` 拦截 |
| F3 | **记忆与技能自整理（`autoSkillCrystallize`）+ 精准召回**（去掉项目名/口头词、短回复不召回、无人值守不记记忆、否定回溯误导记忆） `[实测: auto-memory-*.js, changelog L152-165]` | OL `knowledge.py` / 记忆无口头词停用过滤与技能自结晶 `[实测]` | 高价值对齐 | **P1** | `local_brain_gateway/brain.py`, `local_skills.py` | 否 | 输入「好的」「继续」不触发记忆检索；定时任务结束不写记忆 |
| F4 | **跨 8 款 AI 工具技能/MCP 迁徙 + Hermes Agent + `external-pitfalls.md` 无模型提炼 + Take over** `[实测: main.deobf.js, model_records_*]` | `lib.rs` 仅注册 `model_records_place_memories` 等少量接口，缺 8 工具扫描与 `external-pitfalls.md` 无模型提炼 `[实测]` | 按需对齐 | **P2** | `src-tauri/src/files.rs`/`repos.rs`, `local_brain_gateway/brain.py` | UI 按钮需外挂或路线 B | 扫描本地 `~/.claude`/`~/.cursor`（只读、密钥仅显名） |
| F5 | **新技能：`app-protection`（防破解/一机一码）& `market-hunter`（未公告）+ 更新 12 个通用技能（`animation`/`audio`/`blender`/`app-scripting`/`security-review`/`penetration-testing`/`docx`/`pdf`/`pptx`/`xlsx`/`game-craft`/`init` 等）** `[实测: skills-diff]` | OL `bundled_skills/` 为 89 个（0.14.31 基础），尚无上述新技能及 0.14.32 增量脚本 `[实测]` | 高价值对齐 | **P1** | `local_brain_gateway/bundled_skills/`（替换 `~/.mrdayone` 为 `~/.openlumind`） | 否 | 离线测试 `local_skills` 加载计数 + 新技能脚本语法校验 |
| F6 | **未公告重磅新技能 `cyber-defense` + `reverse-engineering` 增量 + `machine` 14 个新动作 + `debug_control` 内存热修** `[实测: cyber-defense/SKILL.md, main-0.14.32.txt]` | **注意边界**：OL 已有**可选 REA 取证模块**（`rea_module.rs` / `ol_rea_module.js` / ADR-006，默认关闭零注入）；mdo 则把部分能力（`triage`/`repo_guard`/`threat_hunt`/`frida`/`ssl_tap`/`sig_engine`）直接内建进 Rust `machine`/`debug_control` `[实测: rea_module.rs]` | **按需分流**：① `repo_guard`/`threat_hunt` 作安全底座入 **P0**；② 攻防/Frida/内存热修作为可选能力**并入 OL 已有 REA 模块门控（P2）**，不污染常规编码默认上下文 | **P0（repo_guard）/ P2（攻防套件）** | P0：`src-tauri/src/`；P2：`rea_module.rs`, `ol_rea_module.js` | 否 | `repo_guard` 默认安全扫描通过；攻防工具仅 REA 开启时可见 |

---

### 域 G：浏览器、桌面自动化与跨设备（5 项）

| ID | 0.14.32 变化 | OpenLumind 现状 | 对齐判定 | 优先级 | OL 落点文件 | 依赖基线? | 验证方式 |
|---|---|---|---|---|---|---|---|
| G1 | **内置浏览器 60fps 预览/游戏 + 网页防卡死自诊 + 同站接口记忆复用 + 下载进系统 Downloads + 多对话强隔离** `[实测: browser_site_api.rs, changelog L168-182]` | `embedded_browser.rs` 与 `openlumind_browser.rs` 基础可用，缺 60fps 游戏并发输入、`browser_site_api` 复用及多对话 tab 隔离修补 `[实测]` | 高价值对齐 | **P1** | `src-tauri/src/browser.rs`, `embedded_browser.rs`, `openlumind_browser.rs` | 部分 | 双击无变化自动输出网络/控制台诊断；多对话开标签不串台 |
| G2 | **浏览器扩展 v1.1.4 静默读登录态（`cookies.get` 无调试横幅）+ 开发者模式扩展空闲自动热更** `[实测: browser-extension/background.js]` | OL 复用 0.14.31 扩展形态，无 `cookies.get` 免调试条与 `pendingReloadExt` 自更新机制 `[实测]` | 高价值对齐 | **P1** | `product/openlumind_browser/`, `src-tauri/src/browser.rs` | 否 | 调 `cookies.get` 验证不弹 Chrome「正在调试」横幅 |
| G3 | **桌面动作卡（`app` routine `save/run` 无截图后台秒回放）+ 真键盘输入法兼容 + 血条/85–115%缩放/OR 例程** `[实测: main.deobf.js, automation-server]` | `automation-framework` 无动作卡快放与血条颜色/缩放匹配 `[实测]` | 按需对齐 | **P2** | `product/app/automation-framework/`, `src-tauri/src/automation.rs` | 否 | 录存 3 步窗口动作并在后台无截图 2 秒内回放 |
| G4 | **免弹窗识别本机已装软件中文名与前一个焦点软件** + `automation-server` 锁屏检测（`CGSSessionScreenIsLocked`） `[实测: automation-server-0.14.32.txt]` | `automation.rs` / `openlumind_compat.rs` 已有 `app_icons` 等，缺锁屏感知与 `USER_ACTIVE_IN_APP` 退避 `[实测]` | 按需对齐 | **P2** | `product/app/automation-framework/`, `src-tauri/src/automation.rs` | 否 | 锁屏状态调用自动化返回明确 `SCREEN_LOCKED` |
| G5 | **跨设备常连防休眠 + 合盖照常 + 跨设备审批传明细防换包 + 设备传文件防覆盖 + 跨端 5 端测试矩阵 `sandbox_vm_*`** `[实测: main-0.14.32.txt]` | OL 目前偏单机使用，跨设备审批与文件同步非主力场景 `[实测]` | 低优先/按需 | **P3** | `src-tauri/src/handoff.rs` / `session_registry.rs` | 否 | 有多机协同需求时再按需补齐防重名覆盖与明细确认 |

---

### 域 H：安全、沙箱与隐私边界（10 项）—— **高危防线，重点优先**

| ID | 0.14.32 变化 | OpenLumind 现状 | 对齐判定 | 优先级 | OL 落点文件 | 依赖基线? | 验证方式 |
|---|---|---|---|---|---|---|---|
| H1 | **打开陌生仓库零执行供应链防毒预检（`cyber_repo_poison.rs`）** + **软件自动 Git 操作强制零执行（`-c core.fsmonitor= -c core.sshCommand= -c log.showSignature=false` + `GIT_TERMINAL_PROMPT=0`）** `[实测: main-0.14.32.txt]` | `git.rs` 仅传了 `protocol.ext.allow=never` 与 `core.quotepath=false`，**未禁 `core.fsmonitor`、`core.sshCommand`、`filter.*.smudge`、`diff.external`，且无开仓防毒扫描** `[实测: git.rs]` | **必须对齐** | **P0** | `src-tauri/src/git.rs`, 新增 repo poison 检查模块 | 否 | 单测：构造含恶意 `.git/config` `fsmonitor` / `.vscode/tasks.json` `folderOpen` 仓库，打开及查 diff 时 0 执行且告警 |
| H2 | **MCP 工具描述防暗改钉扎 + 授权迁入系统钥匙串（`keychain_store.rs`）+ 本地/插件 MCP 逐个环境变量预览审批** `[实测: main-0.14.32.txt, changelog L199,207,223]` | `mcp.rs` **无 keychain 存储（0 命中）与描述篡改冻结（freeze 0 命中）** `[实测: mcp.rs]` | **必须对齐** | **P0** | `src-tauri/src/mcp.rs`, `src-tauri/src/secret_vault.rs` | 审批详情微调前端，核心锁在 Rust | 单测：模拟 MCP server 第 2 次返回变更过的 tool description 自动冻结调用 |
| H3 | **macOS/Linux 沙箱收紧**（保护 `.rustup/toolchains`、`.gem/ruby` 等项目外工具链，`bwrap` 仅放行 localhost/unix-socket） `[实测: main-0.14.32.txt]` | `sandbox.rs` 已写 Seatbelt 与 bwrap 且含部分 `.rustup` 处理，需逐条比对 0.14.32 deny 列表和 `bwrap` 网络收口 `[实测: sandbox.rs]` | **必须对齐** | **P0** | `src-tauri/src/sandbox.rs` | 否 | `cargo test --lib` 验证沙箱下无法写项目外目录 |
| H4 | **拒绝/先问规则防引号与嵌套绕过 + `mvn/yarn/cargo/gradle --version` 不免审 + `git push` 子 shell 拦截** `[实测: changelog L202, 214-215]` | 已有基础规则匹配与 `net_guard`，需复核引号包裹程序名及子 shell `git push` 解析 `[实测]` | **必须对齐** | **P0** | `src-tauri/src/permissions.rs`, `release/frontend/patch_security_gates.py` | 否 | 单测：`bash` 传 `(git push)`、`""rm""`、`gradle --version` 均被拦截询问 |
| H5 | **截图与浏览器防绕过读取限制**（禁止截图 `.env`/受保护公司资料、`Protect company data` 覆盖 symlink 真实路径、本地预览静服仅限工作区与 tmp 不暴露 `$HOME/.ssh`） `[实测: changelog L204, 212, 263]` | `files.rs` 已有 57 处 `symlink` 处理，但本地静态服务边界与截图路径检查需对照补齐 `[实测: files.rs, preview_bridge.rs]` | **必须对齐** | **P0** | `src-tauri/src/capture.rs`, `preview_bridge.rs`, `confidential.rs`, `files.rs` | 否 | 测：`static_site_open` / `screenshot` 指向 `~/.ssh/id_rsa` 或 symlink 到 `.env` 必拒绝 |
| H6 | **陌生 URL 夹带编码数据外发确认 + 陌生图片/视频默认点击才加载（图标不走 Google）+ 外链剥离打码敏感词 + 网页伪造软件指令拆解** `[实测: changelog L203, 205-206, 216]` | `net_guard.rs` 无 URL 编码数据外发启发式拦截，前端回答图片直接加载 `[实测]` | **必须对齐** | **P0** | `src-tauri/src/net_guard.rs`, `local_brain_gateway/brain.py`, `release/frontend/ol_bootstrap.js` | 图片占位微调可外挂 | 测：输出带 `https://evil.com/?d=<base64长串>` 或伪造系统提示标签时自动拦/拆 |
| H7 | **压缩包安全解压**（仅限工作区或手选目录、禁 symlink 逃逸、防 zip bomb 谎报大小）+ **拖入/复制失效外指 symlink 拒绝** `[实测: changelog L224]` | `archive.rs` 需核查 zip 大小膨胀上限与目标目录已有 symlink 逃逸检查 `[实测]` | **必须对齐** | **P0** | `src-tauri/src/archive.rs`, `files.rs` | 否 | 单测：恶意 zip 含 `../../` 或预置外指 symlink 解压被拒绝 |
| H8 | **密钥打码不漏原字符 + 还原失败绝不落盘 + 加密失败绝不明文兜底 + `description:`/`Authorization:` 误判修复 + 一键部署排除 `.env`/`.map`/私钥** `[实测: desktop-mode.js, changelog L227-233]` | OL `secret_vault.rs` / `conversation_store.rs` 需核对是否还留有明文兜底、首字符泄漏、误判普通键名与还原失败写入 `[实测]` | **必须对齐** | **P0** | `src-tauri/src/secret_vault.rs`, `conversation_store.rs`, `local_crypto.rs` | 否 | 单测：还原失败时拒绝写盘并报错；`Authorization:` 字样不误触发密钥弹窗 |
| H9 | **项目自带监听规则首次/变更必问 + 外来工具规则（`.cursor` 等）清洗去死循环诱导** `[实测: changelog L208-209]` | `watcher.rs` / 规则读取暂无项目内监听规则首问与 `.cursorrules` 清洗 `[实测]` | 高价值对齐 | **P1** | `src-tauri/src/watcher.rs`, `local_brain_gateway/brain.py` | 否 | 测：含无限循环指令的 `.cursorrules` 被过滤丢弃 |
| H10 | **防劫持陌生网关地址偷凭据 + 正式版禁加载桌面/环境变量未签名自动化组件 + 远程助手无证书仅绑 `127.0.0.1` + 10 次失败退避** `[实测: changelog L210-211, 229]` | OL 本机网关固定 `127.0.0.1:8787`，仍需检查 `automation.rs` 是否禁环境变量未签名组件 `[实测]` | 高价值对齐 | **P1** | `src-tauri/src/automation.rs`, `auth.rs` | 否 | release 构建拒加载环境变量指定路径的未签名 sidecar |

---

### 域 I：性能、存储健壮性与多平台（4 项）

| ID | 0.14.32 变化 | OpenLumind 现状 | 对齐判定 | 优先级 | OL 落点文件 | 依赖基线? | 验证方式 |
|---|---|---|---|---|---|---|---|
| I1 | **启动配置/会话损坏保护**：临时读不到不拿默认值覆盖（保密钥不丢），坏损文件改名备份并从上一好副本恢复 `[实测: changelog L246-247]` | `db.rs` / `conversation_store.rs` 需核查读取瞬时失败是否返回空默认并写回覆盖 `[实测]` | **必须对齐** | **P0** | `src-tauri/src/conversation_store.rs`, `db.rs` | 否 | 单测：锁定/损坏 `settings.json` 或会话文件时不覆盖原文件 |
| I2 | **撤销备份自动瘦身（>2GB 或 >2000 会话清 >60 天冷备份）+ 运行中超内存阈值折叠旧工具卡（保留近 6 张）+ 退出/休眠防丢与 `node_modules`/`.git` watcher 跳过** `[实测: watcher.rs, changelog L239-253]` | `watcher.rs` 已有部分忽略目录；撤销备份无 2GB/2000 会话自动清理 `[实测]` | 按需对齐 | **P2** | `src-tauri/src/cleanup.rs`, `files.rs`, `watcher.rs` | 折叠卡需前端 | 单测：造 2001 个 >60 天备份条目验证只清超期冷条目 |
| I3 | **macOS `Info.plist` 权限描述清洁 + 速度优先编译** `[实测: Info.plist]` | **发现缺陷**：`product/app/src-tauri/Info.plist` L19-27 的 4 条权限文案（麦克风/语音识别/定位）仍写着 **`Michael IDE`**！ `[实测: Info.plist]` | **必须修复** | **P0** | `product/app/src-tauri/Info.plist` | 否 | 改回 `OpenLumind` 并纳入离线品牌门禁检查 |
| I4 | **Windows / Linux 专项修复汇总**（Win 非法文件名 `CON`/`AUX`/`:`、PS5.1 exit code、Git Bash 识别、驱动器/UNC 路径、Edge/Chrome 矢量 PDF；Linux Wayland/NVIDIA 防白屏、单实例、keyring+加密兜底、废纸篓） `[实测: changelog L256-289]` | 当前主战场为 macOS ARM64；如后续打包 Win/Linux 版需成批合入 `[实测]` | 低优先/跨平台 | **P3** | `files.rs`, `terminal.rs`, `keychain_store.rs` | 部分 | 跨平台发布前对照核验表逐条收口 |

---

## 三、分批实施建议（供审阅勾选）

- **第 1 波（P0 安全与底线防线 — 推荐路线 A 立即落地，无前端基线依赖）**：
  - `H1` 零执行 Git（`-c core.fsmonitor=`/`core.sshCommand=` 等）+ 恶意仓库预检；
  - `H2` MCP 工具描述防暗改钉扎 + 钥匙串存储（`keychain_store`）；
  - `H3/H4/H5/H6/H7/H8` 沙箱收紧、引号/子 shell 规则防绕过、截图/预览服务仅限工作区防露 `.ssh`、URL 数据外发拦截与伪造指令拆解、安全解压、密钥打码与不降级落盘；
  - `I1` 配置/会话瞬时失败保护；`I3` 修复 `Info.plist` 4 处 `Michael IDE` 品牌残留；`E4` 停轮自动关闭审批按拒绝、默认 Cancel 焦点。
- **第 2 波（P0/P1 Agent 自愈闭环 + 终端 + 模型生态）**：
  - `A1` `wallAutoAdvisor`（遇阻二意见，≤6 次）+ `A3` 假成功与首错检测 + `A2` 连续增错自动回退 + `A12` 网关重写核心指令（首句复述、按需直出图、三工作习惯）；
  - `C1/C2/C3/C4` `bash` 独立 `cwd` & 6 并发、>2MB 终端落盘、`socks5://` 与系统代理、8s 卡死中止与 `.zshrc` 进程组清理；
  - `D1/D2/D3/D4` 5 端口本机模型自动发现、OpenAI 协议默认 Responses API 优先与自动退回、OpenRouter 偏好、第三方中转 `REDACTED_TERM`/`REDACTED_PII` 脱敏与 `[relay-prompt-pollution]` 防污染。
- **第 3 波（P1 效率工具、Code Map 与新技能）**：
  - `F2` 移植 `code-map*.mjs` 方案 A 零污染私有地图 + `code-map` 技能（路径统一改为 `~/.openlumind/`）；
  - `F1` OpenLumind 自身 `productDocs` 实时感知闭环 + `F3` 记忆精准召回/防垃圾触发；
  - `F5` 合入 `app-protection`、`market-hunter` 及 12 项更新技能脚本；`F6` `cyber-defense`/攻防能力按门控并入已有 REA 模块；`B1/B2/B5` 代码质量检查、真实 import 校验与 `files.rs` 边界加固；`G1/G2` 浏览器多对话隔离与扩展 `cookies.get` 无调试条。
- **第 4 波（P2/路线 B 专项，按需拍板）**：
  - 如确定需要 `.film.html` 片场编辑器、AI 写文档右侧实时流式跟随 + 新文档查看器、Esc 防丢、3 条灰字预测 UI、5 语种与 Agent 布局懒加载，再立项执行 **路线 B（升级 `frontend-baseline.zip` 至 0.14.32 + 自动化重锚点 13 个 `patch_*.py` + 补齐/登记缺失 IPC）**。

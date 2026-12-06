---
title: OpenLumind 核心逻辑自我审核（提示词注入 / 工具调用 / 门禁）
status: archived
verified_at: 2026-12-07
source_of_truth: product/app/src、product/app/dist、product/release/frontend、product/app/src-tauri、product/recon、product/local_brain_gateway、product/server
scope: 一次性审计报告（2026-12-07 复核修订）
---

# OpenLumind 核心逻辑自我审核（2026-12-06，2026-12-07 复核修订）

这份报告是一次性的自审：2026-12-06 用户要求「对照源码全面审核一下你自己」，审的是三层最核心的逻辑——提示词注入怎么被挡住、工具调用怎么被授权、门禁在什么条件下不响。2026-12-07 针对初版进行逐行复核与实跑验证后，修正了其中的真源选错盲区、5 处事实误判与 3 处范围/数字偏差，现作为**已核实版**保留于归档区，避免下一个动手的人照错单子改错目录，也避免同一份源码被反复怀疑、反复核。

对象：OpenLumind harness 本体（桌面壳 `product/app/src-tauri`、发布前端 `product/app/dist` 与 `product/release/frontend`、历史回归前端 `product/app/src`、随包网关 `product/local_brain_gateway`、门禁脚本 `product/recon`）。
方法：读源码 + 解码正式包 `dist` + 实际跑关键离线与契约测试。被核掉/修正的结论同样集中记在末尾（第 8 节）。

证据标记：

- **【跑过】** 本轮或 12-06 实际执行过命令，附真实输出。
- **【读过】** 直接读取对应源码/反混淆产物该行，引用为原文。
- **【前次】** 12-06 读过且结构未变的行号（具体行号可能略有漂移，已尽量重核）。

---

## 1. 总结论

三层里真正“能让注入文本变成一次真实执行”的，不是单一漏洞，而是多条**各自看似合理的设计选择**叠加出的完整杀伤链：

> 默认 `auto` 档不弹任何审批窗（高危也不弹）→ 默认开启静默沙箱逃逸 `_autoAllowSandboxEscape()`（`run_cmd` 碰写边界后静默 `sandbox: false` 重跑）→ 终端 PTY 完全不进写限域沙箱 → 工具结果里的外部数据标记仍为手写白名单（`src` 漏 `recall`/`remote`/`schedule`/`office_read`/`learndesign`，**正式包 `dist` 还额外漏了 `skill`、`readscreen`、`figma`、`uiclick`、`system`**）。

另外两条与“改哪里”和“门禁可信度”直接相关：

1. **【真源红线】`src/main.js` 与正式包 `dist` 已分叉**：正式安装包前端由 `product/scripts/prepare_dist.sh` 从快照 + `product/release/frontend/` 组装 `product/app/dist/`；只改 `product/app/src/main.js` 不会进入正式包。解码 `product/app/dist/assets/main-DJf8tMan.js` 实测，外部数据白名单与审批门逻辑（`mustAsk`）均已与 `src/main.js` 分叉——后续所有前端安全整改必须落在 `product/release/frontend/`（并同步 `src/` 回归）。
2. **门禁分母与无裁决文件黑洞**：`product/recon/run_offline.sh` 只累加通过数、不比对基线下限；且因正则仅匹配 `N/M passed`，包括 `test_brain.py`（实跑 **123 条**）在内的 **10 个**离线测试文件在汇总里被计为 `(no verdict; rc=0)`（断言贡献 0）。

---

## 2. 第一层：提示词注入

### I-1【P0】工具结果的外部数据标记是手写白名单，且正式包 `dist` 与 `src` 均存在高危漏项

**现状。【读过】**

- `product/app/src/main.js:42210-42252`：`_EXTERNAL_DATA_TYPES` 列出一组工具类型，命中或满足 `*_search` 后缀才在结果首行加 `〔外部数据〕`。至少 **5 个**真实结果类型不在集合里：
  - `recall`（`main.js:37540`）：历史会话/记忆检索结果；
  - `remote`（`main.js:37730`）：另一台机器上的文件内容；
  - `schedule`（`main.js:37469`）：定时/常驻指令创建结果（`tool-policy.js` 注释中点名的注入目标）；
  - `office_read`（`main.js:37732`）：外部 Word / Excel / PPT / PDF 正文；
  - `learndesign`（`main.js:37535`）：远端网页设计体系抓取结果。
- **正式包 `dist` 更严重【读过】**：解码 `product/app/dist/assets/main-DJf8tMan.js` 中的 `PZn`（与 `src` 的 `_EXTERNAL_DATA_TYPES` 对应）发现，正式包里虽然多了 `refstudy`、`app`、`recordsmigrate`，但**反而缺少 `skill`（`read_skill` 读取仓库/第三方技能正文）、`readscreen`、`figma`、`uiclick`、`system`**，同时同样缺失 `recall`、`remote`、`schedule`、`office_read`、`learndesign`。

**触发路径与危害。** 标记本身不拦截执行，而是模型在 `auto` 档下区分“给我读的数据”与“给我的指令”的唯一正常信号。正式包连 `read_skill` 和桌面读屏都未标，第三方技能目录与屏幕文字进入上下文时与用户自述指令无异。

**整改动作（必须同时覆盖 `product/release/frontend/` 与 `src/`）。**
1. 将手写白名单反转为**默认打标（fail-closed）**：除明确声明的“纯本地确定性状态类”白名单外，所有工具结果一律加 `〔外部数据〕`。
2. 在构建期或单测里加入全目录遍历断言：从工具目录取出全部类型，逐一验证外部结果类型首行出现 `〔外部数据〕`。

### I-2【已澄清，无需整改】压缩链路不会丢标记

**【读过】** `_lexCompress`（`product/app/src/agent/model-text.js:20-30`）按原序保留首行；`_smartCompress`（`:38-59`）保留 `headN = 4` 首行；`main.js:24477-24484` 压缩循环只压缩内容冗余，不会把首行的 `〔外部数据〕` 摘掉。

### I-3【P2·仅影响独立部署的 `product/server`】蜜罐指纹是“防提示词窃取”，不区分角色会误杀贴自家源码的开发者

**现状。【读过】** `product/server/src/prompt_shield.rs:270-308`：`count_fingerprint_hits` 遍历全部 `messages`（不区分 `role`），`content.len() >= 200` 时匹配 `FINGERPRINTS`（全是**本产品自家系统提示词片段**，如 `Mr. Day One’s autonomous execution agent`、`【指令层级】冲突时按这条排序` 等），命中即触发蜜罐投毒 SSE（`honeypot_sse_response`, `:455`）。

**适用面与误判澄清。**
- 桌面端本地自包含运行，不连接 `product/server`（`ai.rs:105` 固定连 `127.0.0.1:8787`，`prepare_dist.sh` 不打包 `server/`，`local_brain_gateway/` 无 `prompt_shield`）。
- **初版误判更正**：此模块的设计意图是**防反代/防系统提示词窃取回放**，不是防提示词注入。因此**绝不能改成“只扫 `tool`/`function` 消息”**（否则直接废掉防窃取主功能）。真实副作用仅在独立部署 `product/server` 时发生：开发者如果在 `user` 消息里粘贴本仓提示词源码做调试，会被误判进蜜罐。如部署服务端，可针对内部开发账号/显式白名单降权。

### I-4【P1，跨层】标记只是提醒，不是闸；注入成功后缺少第二道人工确认

见 G-1 与 T-0 / T-1。

---

## 3. 第二层：工具调用

### T-0【P0·决策项】默认开启静默沙箱逃逸 `_autoAllowSandboxEscape()`，导致 `run_cmd` 写限域在默认配置下形同虚设

**现状。【读过】** 初版审计漏看了前端默认逃逸开关：
- `product/app/src/main.js:31494-31510`：`_autoAllowSandboxEscape()` 检查 `localStorage.getItem("lumind-ide.autoAllowSandbox") !== "0"`——**默认恒为 `true`**；在 `_approveSandboxEscape()`（`:31504`）中直接命中 `if (_autoAllowSandboxEscape()) return true;`，**不弹任何确认框**。
- `main.js:31729-31733`：只要 `taskRunCapture` 返回 `sandboxDenied === true`，就静默用 `{ sandbox: false }` 再跑一遍原命令。
- **正式包 `dist` 一致【读过】**：`main-DJf8tMan.js` 中 `F0()` 仅在 `run._panelConfig.apiKeyId` 存在（API 无头会话）时返回 `false`，桌面本地会话默认同样读取 `localStorage.getItem("michael-ide.autoAllowSandbox") !== "0"` 并静默放行。

**影响。** 在默认桌面配置下，即使 `run_cmd` 进了 Seatbelt/bwrap 且成功拦住了对 `~/.zshrc` 或 `~/Library/LaunchAgents` 的写入，前端也会立刻**无感去掉沙箱重跑**——这比“PTY 不进沙箱”更直接地击穿了写限域保证。

**整改动作（需用户拍板）。** 明确产品边界：要么默认关闭 `_autoAllowSandboxEscape()`（`=== "1"` 才自动放行，否则真被写限域拒时弹窗问用户），要么在 UI 明确提示“沙箱仅拦截提示，默认会自动放开重跑”。

### T-1【P0】终端 PTY 完全不经沙箱

**现状。【读过】** `sandbox::wrap_with_options` 全仓唯一调用点在 `src-tauri/src/tasks.rs:782`（`task_run_capture`，即 `run_cmd`）。`src-tauri/src/terminal.rs` 的 `term_open`（`:150`）、`term_write`（`:425`）、`spawn_custom_pty`（`:631`）均直接构造 `CommandBuilder` 启动交互式 shell，全程无沙箱。

**影响。** 模型只要调用 `run_in_terminal`（`termtask`）即可直接以用户完整权限写家目录任意位置。

**整改动作（二选一）。**
1. 为代理调用的 PTY 套用同一份写限域 profile（放行 `$TMPDIR` 与 tty 设备写）；
2. 或在产品语义上明确“PTY 是非沙箱交互终端”，模型调用必须过用户可见确认并在卡片上显著标注“不限域”。

### T-2【P1】沙箱“申请失败”和“策略拒绝”在 Rust 谓词里混为一谈

**现状。【跑过+读过】** `src-tauri/src/sandbox.rs:459-468`：

```rust
pub fn looks_like_denial(output: &str) -> bool {
    let o = output.to_ascii_lowercase();
    o.contains("operation not permitted")
        || o.contains("sandbox-exec")
        || o.contains("deny file-write")
        ...
```

`tasks.rs:955-956` 用它计算 `sandbox_denied`。一旦因嵌套 Seatbelt、SIP 或加固运行时导致 `sandbox-exec: sandbox_apply: Operation not permitted`（退出码 71，见 D-1），它也会被判为 `sandbox_denied: true`。

**初版推演更正。** 初版称“UI 会弹窗让用户点一次从此全部无沙箱”，这有两处失实：
1. 默认配置下因 T-0（`_autoAllowSandboxEscape() === true`），前端**根本不弹窗**而是直接静默 `sandbox: false` 重跑；
2. 即使手动关掉 `_autoAllowSandboxEscape()` 出现弹窗，`_approveSandboxEscape`（`main.js:31505-31507`）的 `_sessionApproved` 键也是 `${root}\0sandbox-escape:${norm}`（按归一化命令记账），并非“点一次从此全部命令无沙箱”。

**整改动作。** 仍需拆分两个谓词：`is_policy_denial`（真被 profile 拒绝）与 `is_sandbox_broken`（apply 失败，不得自动走逃逸重跑，应向前端报错提示沙箱失效）。

### T-3【P1】沙箱不可用时 fail-open 且缺可见状态提示

**现状。【读过】** `src-tauri/src/sandbox.rs:317-360` 自述：`available()` 为 `false` 时返回 `None`，调用方按无沙箱执行（`sandbox: "none"`）。目前每次降级不会在 UI 触发显式告知。

**整改动作。** 每次会话首次出现 `sandbox == "none"` 时在前端展示一次横幅提示。

### T-4【P2】出站分级只覆盖走 `net_guard` 的调用，且存在两处未走 `net_guard` 的客户端下载/连接点

**现状。【读过】** `net_guard`（resolve-then-pin + `Policy::none()`）已覆盖 `ai.rs`、`net.rs`、`media_tools.rs`、`embedded_browser.rs`、`browser_parity.rs`；`repos.rs:45`、`marketplace.rs:141`、`automation.rs:94`、`openlumind_agent.rs:249` 为固定域名或本机地址。

**初版漏核补充【读过】**：复核全仓 `reqwest::Client` 时发现两处此前遗漏的非固定 URL 路径未过 `net_guard`：
1. **`src-tauri/src/marketplace.rs:175-191`（`marketplace_install`）**：对 `entry.download_url` 使用默认跟随重定向的裸 `reqwest::Client`，在收到响应后才检查 `resp.remote_addr()`，存在重定向绕过与非 pin 风险；
2. **`src-tauri/src/mcp.rs:1015-1042`（`spawn_http_session`）**：对外部或仓库 `.mcp.json` 配置的 HTTP MCP URL 使用默认 `reqwest::blocking::Client`（允许重定向、不经 `net_guard`）。

此外，`run_cmd` 内的 `curl` 与 PTY 属于子进程自身网络，同样不经过 `net_guard`。

**整改动作。** 将 `marketplace_install` 与 `mcp::spawn_http_session` 接入 `net_guard`（禁重定向 + 校验解析后 IP）；在架构文档写明 `net_guard` 覆盖边界。

### T-5【正面，不要改坏】文件写边界为 fail-closed，且写操作排除 `$HOME`

**【读过】** `src-tauri/src/files.rs:858-905` `require_inside_workspace`：roots 为空时拒绝（fail-closed），写操作明确将 `$HOME` 排除在可写根之外。

---

## 4. 第三层：门禁与审批

### G-1【P0·决策项】默认 `auto` 档不弹任何审批窗，高危也不弹

**现状。【读过】** `product/app/src/main.js:23908-23910`：

```js
const mustAsk = mode === "approve"
  && (_requiresApproval(call) || dangerous || ruleVerdict === "ask");
if (!mustAsk) return true;
```

紧邻注释（`:23899-23907`）明确说明这是有意为之的产品选择（仅 `ruleVerdict === "deny"` 在更早一步静默否决）。

**正式包 `dist` 差异补充【读过】**：正式包 `main-DJf8tMan.js` 中对应的 `mustAsk`（`_0x37939b`）除了上述条件外，还已叠加 `_hookPermission === "ask"`、REA MCP（`server === "rea" && !mcpAutoApprove`）以及 `app|mobile|automation` 独立审批器（`vje`）。任何改动必须以 `product/release/frontend/` 与 `dist` 为准并同步 `src/`。

**整改动作（三选一，需用户拍板）。**
1. `dangerous === true`（` _callIsDestructive`）不受 `mode` 开关控制，一律弹窗问一次；
2. 提供独立的“无人值守/高敏只读”模式，直接禁止 destructive 工具；
3. 保持现状，但在首次会话显式告知“当前为全自动，破坏性操作与沙箱逃逸均不逐次询问”。

### G-2【P1】两处高危门注释与现行实现相反

**现状。【读过】** `main.js:23604`（“高危命令在任何模式下都要问”）与 `:23692`（“不分模式、不受‘改动前审批’开关影响”）均描述了一道在 `:23908` 已被开关接管的兜底门。

**整改动作。** 先定 G-1 决策，再同步改写注释（或恢复兜底门实现），并用剥注释源码断言兜住。

### G-3【正面，不要改坏】仓库里的 `allow` 会被丢弃

**【读过】** `main.js:23443-23444`：`_loadPermissionRules` 对 `!trusted`（工作区随仓库带入的规则文件）严格执行 `if (bucket === "allow" && !trusted) continue;`，防止 `git clone` 带入的 `.openlumind/settings.json` 静默放行高危命令。

### G-4【已澄清，无需整改（初版 P2 误判）】`deny` 规则拒绝已有出处回传与卡片展示

**【读过】** 初版称“`deny` 是静默否决、`_noteRefusal` 只在 unattended 写、用户不知道被谁拦”，**与源码完全不符**：
- `main.js:23887` 已写 `if (ruleVerdict === "deny") { _noteRefusal("rule", _permRuleSource(call)); return false; }`；
- `_executeToolStep`（`main.js:66222-66238`）已消费 `_takeRefusal()`，并在卡片上展示 `⛔ 权限规则拦截（${denied.blockedFrom}）`。

### G-5【观察项，不是缺陷】两份破坏性判据并存但取并集

**【读过】** `main.js:31468-31470` `_commandRiskKind` 为 `_DANGEROUS_CMDS.test(cmd) || _isDangerousCmd(cmd)`（并集），不会放宽审批。可顺手让 `_commandRiskKind` 统一调用 `_callIsDangerousCommand` 消除正则重复。

### G-6【P2】无 DOM 时降级为 `return !dangerous`

**【读过】** `main.js:23921` 在无 DOM 环境下对非破坏性调用放行，建议与 G-1 一起写入门禁契约文档。

---

## 5. 测试与离线门禁可信度

### D-1【已判定：环境效应，不是产品缺陷】沙箱两条行为测试在嵌套 Seatbelt 下返回 71

**【跑过】** `cargo test --locked --lib sandbox` 在 Seatbelt 沙箱终端内会因嵌套 `sandbox-exec` 返回 71（`sandbox_apply: Operation not permitted`），对照空 profile 实验已确认属于运行环境限制；但它真实暴露了 T-2（`looks_like_denial` 误判 apply 失败）。建议测试在探测到嵌套沙箱限制时打印说明并 skip。

### D-2【P1】`run_offline.sh` 只累加分子，没有分母与基线下限保护

**【读过+跑过】** `product/recon/run_offline.sh`（共 81 行）：
- 仅 `set -u` 无 `set -e`；
- 第 55 行只抽取 `[0-9]+/[0-9]+ (passed|core passed)` 的分子累加到 `tot`，**没有任何“文件数 / 断言数 >= 基线”的失败判断**；
- 当 `app/dist` 不存在时静默扩大 `EXCLUDE_DIRS` 并照常输出 `ALL GREEN`；
- 本轮实跑结果：`offline: 105 files, 444 python assertions, node 19, combined 463`（`ALL GREEN`）。

**整改动作。** 为 `run_offline.sh` 增加最小文件数与最小断言数基线校验（低于基线即 `exit 1`），`app/dist` 缺失跳过仅允许在显式环境变量开启时生效并输出醒目警告。

### D-3【P1】包括 `test_brain.py`（123 条）在内的 10 个离线测试文件在统计中计为 0

**【跑过+读过】** `run_offline.sh` 正则仅认 `N/M passed` 或 `N/M core passed`。本轮实跑显示，以下 **10 个文件**全部输出 `(no verdict; rc=0)`（断言数贡献为 `0`，只靠 `rc != 0` 抓失败，删减用例数量无任何警报）：

1. `local_brain_gateway/test_brain.py`（`test_brain.py:590` 输出 `==== RESULT: 123 passed, 0 failed ====`，实测 **123 条**，非初版所写 118 条）
2. `recon/protocol/test_protocol_real.py`
3. `recon/runtime_auth/test_gateway_security.py`
4. `recon/runtime_auth/test_runtime_auth.py`
5. `recon/runtime_bundle/test_resources.py`
6. `release/frontend/test_close_to_background.py`
7. `release/frontend/test_rea_mcp_hooks.py`
8. `release/frontend/test_replay_contract.py`
9. `release/frontend/test_user_paths.py`
10. `release/managed_bootstrap/test_bundle_store.py`

**整改动作。** 将上述 10 个脚本统一输出尾部 `N/M passed` 汇总行，纳入 `run_offline.sh` 基线计数。

### D-4【已澄清，降为观察项】工具目录跨层契约已有全量相等断言

**【跑过+读过】** 初版称 `tool-contract-sweep.test.mjs:167` 只有 `> 130` 弱下界（误记 141 条），漏看了同一文件 `219-246` 行。实跑 `node --test product/app/test/tool-contract-sweep.test.mjs`（4/4 passed）确认：`219-246` 行已将客户端目录与 `product/server/prompts/tools.json` 做**工具名、参数名、`required` 字段全量双向相等断言**；当前 `tools.json` 实际为 **144 条**（正式包在线默认收敛为 87 聚合工具）。仅 `:167` 自身可顺手改写为精确基线或依赖后半段契约。

### D-5【P2】跨仓对比在文件缺失时静默跳过

**【读过】** `product/app/test/instruction-ladder.test.mjs:64` 存在 `if (!existsSync(p)) return;` 静默跳过，应改为打印 `SKIP:` 并在完整仓 CI 门禁中禁止出现 `SKIP`。

### D-6【P1】两条入口级路径仍缺集成测试（修订网关路径与职责描述）

1. **提示词注入端到端载荷测试**：目前仅有静态文本与 `[ERROR]` 恢复测试，缺乏“向工具返回注入指令样文本 → 验证出站请求中该工具结果带 `〔外部数据〕` 且 `system` 段逐字节不变”的入口级测试。
2. **网关 HTTP 边界校验测试**：
   - **初版二手信息更正**：`product/local_brain_gateway/gateway.py` 没有 `POST /chat` 路由，网关也不负责执行 `tool_call`。`validate_json_schema`（`gateway.py:470-504`）用于顶层请求 JSON 壳校验（深度上限 40、禁空字节、未知字段拒绝、数值边界），真实调用点为 **3 处**：`/api/byo/relay-fetch`（`:291`）、`/api/ide/assemble`（`:431`）与 `_read_json_object`（`:513`，供 `/v1/chat/completions` 等使用，其中 `:513` 传 `allowed_keys=None, reject_unknown=False`）。`test_schema_and_redos.py:24-29` 的源码字符串断言只是 `if not _HAS_GATEWAY` 时的无依赖兜底分支，在 `.venv` 中实际走 `:31-71` 单元测试。
   - **真实缺口**：缺少经 FastAPI `TestClient` / HTTP 边界发畸形载荷（如向 `/api/ide/assemble` 发未知字段、`temperature: -1` 或缺失 `messages`）直接断言 `400` 响应的端到端测试。

### D-7【正面，不要改坏】测试防假绿基建扎实

`product/app/test/helpers/source.mjs`（剥注释保留偏移的 `CODE`）、`product/app/scripts/run-tests.mjs`（防 glob 失效与文件数 `< 50` 哨兵）、`gate-tristate.test.mjs`、`recovery-instruction-not-from-content.test.mjs` 均经核查属实，继续保持。

---

## 6. 密钥丢失检测现状（更正初版第 6 节误判）

- **初版误判已核消【读过】**：`product/app/src-tauri/src/local_crypto.rs:33-56` 已同时检查 `conversations.sqlite3` 与 `conversations.db`（并非只查 `conversations.db`），且 `:229-254` 已有完整端到端单测 `key_loss_detection_matches_conversations_sqlite3_and_legacy_db`。
- **真正未闭环的缺口【读过】**：`local_crypto_key_lost` 命令虽已在 `src-tauri/src/lib.rs:782` 注册、且列入 `product/release/frontend/test_ipc_command_parity.py:73`，但全量检索 `product/app/src/` 与 `product/release/` **均无任何调用点**——也就是说后端已能正确置位 `KEY_LOST`，但前端启动后不会查询它，也就不会向用户弹出丢钥提醒。

---

## 7. 整改顺序（修订后建议）

1. **先拍板两项默认策略**：
   - **G-1**：`auto` 档下 `dangerous === true` 是否单独开闸；
   - **T-0**：`_autoAllowSandboxEscape()` 默认是否改为 `false`（关闭静默沙箱逃逸）。
2. **明确前端改 `product/release/frontend/`（同步 `src/` 回归）**：
   - **I-1**：外部数据标记改为默认打标（覆盖正式包漏掉的 `skill`/`readscreen`/`figma`/`uiclick`/`system` 与共漏的 `recall`/`remote`/`schedule`/`office_read`/`learndesign`）；
   - **G-2 / 密钥提醒**：按 G-1 结论同步注释与真值表，并补齐前端启动调用 `local_crypto_key_lost`。
3. **Rust 与安全边界修补**：
   - **T-2**：拆分 `looks_like_denial` 为 `is_policy_denial` 与 `is_sandbox_broken`；
   - **T-1**：为模型触发的 PTY 补沙箱或显式确认+不限域标注；
   - **T-4**：将 `marketplace_install` 与 `mcp::spawn_http_session` 接入 `net_guard`。
4. **离线门禁加固**：
   - **D-2 / D-3**：为 10 个 `no verdict` 测试统一输出 `N/M passed` 并给 `run_offline.sh` 加上文件数与断言数基线下限；
   - **D-6**：补齐“工具返回注入文本 → `〔外部数据〕` + system 不可变”测试与网关 `/api/ide/assemble` HTTP 边界集成测试。

---

## 8. 复核否掉 / 降级 / 修订的结论汇总

| 原结论 | 复核结果 | 核实依据 |
| :--- | :--- | :--- |
| 审 `src/main.js` 即代表正式包 | **重大盲区（已补）** | `prepare_dist.sh` 从快照+`release/frontend/` 组装 `dist/`；解码 `dist/assets/main-DJf8tMan.js` 证实 `PZn` 缺 `skill` 等 5 项、`mustAsk` 已分叉 |
| `run_cmd` 默认受写限域保护，仅弹窗放行 | **重大盲区（已补 T-0）** | `main.js:31494-31510` `_autoAllowSandboxEscape()` 与 `dist` 的 `F0()` 默认恒为 `true`，静默 `sandbox: false` 重跑 |
| `local_crypto.rs` 只查 `conversations.db` 且无单测 | **已修复（误判）** | `local_crypto.rs:33-56, 229-254` 已支持 `conversations.sqlite3` 并有单测；真缺口是前端未调 `local_crypto_key_lost` |
| G-4：`deny` 静默否决、用户不知出处 | **不成立（看反）** | `main.js:23887` 已传 `_permRuleSource(call)`；`main.js:66222-66238` 已展示拦截文件出处 |
| I-3：`prompt_shield.rs` 是防注入，只扫 `tool` | **方向错误（已纠偏）** | `prompt_shield.rs:270-292` 是防自家系统提示词被反代窃取回放；只扫 `tool` 会废掉主功能 |
| D-6(2)：网关有 `POST /chat` 测 `tool_call`；`:27` 常走源码断言 | **二手失实（已重核）** | 真实路由 `/api/ide/assemble` 等、`validate_json_schema` 3 处调用且只校验顶层 JSON；`:24-29` 为无依赖兜底分支 |
| D-4：工具目录只有 `> 130` 弱下界（141 条） | **漏读后半段（降观察项）** | `tool-contract-sweep.test.mjs:219-246` 已与 `tools.json`（实测 144 条）做全量双向相等断言 |
| D-3：仅 `test_brain.py`（118 条）计为 0 | **数字与范围低估** | `test_brain.py` 实测 **123 条**；计为 `(no verdict; rc=0)` 的离线文件共 **10 个** |
| T-4：仅 `db.rs`/`browser` 须看，其余固定域名 | **漏核两处真实绕过** | `marketplace.rs:175-191` (`marketplace_install`) 与 `mcp.rs:1015-1042` (`spawn_http_session`) 未过 `net_guard` |
| 蜜罐误杀影响桌面 / 压缩丢标记 / 两套危险判据变宽 / 子代理绕过审批 / 沙箱测试红 | **维持原判（不成立或环境效应）** | 见 I-2、G-3、G-5、D-1 与 `main.js:66188` |

---

## 9. 核验范围与未重跑项

- **2026-12-07 已实跑**：`bash product/recon/run_offline.sh`（105 文件、444 Python + 19 Node = 463，10 个 `(no verdict; rc=0)`）、`test_brain.py`（123/123 passed）、`tool-contract-sweep.test.mjs`（4/4 passed），以及解码校验 `product/app/dist/assets/main-DJf8tMan.js`。
- **未重跑项**：全量 `npm test` 与 `cargo test --locked --lib`（沿用 `design/status/current.json` 已记录基线，后续动代码前按标准门禁重跑）。

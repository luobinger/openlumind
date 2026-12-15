# MDO 0.14.32 与 OpenLumind 能力差集（2026-12-15，15:24 初诊只读快照）

> **快照说明**：本文 **§1–§5 为 2026-12-15 15:24 初诊时的只读静态快照**，保留作基线对照；后续已落地修复与最新状态统一以 **§6**、`design/status/current.json` 与 `design/status/HANDOFF.md` 为准。

说明：这是一张能力差集表，不改代码。MDO 侧依据本会话实际可见的工具定义（48 个内置工具 + 5 个 MCP 服务共 23 个工具 + 3 个用户扩展工具）与系统技能清单；OL 侧依据 `product/local_brain_gateway/brain.py` 的 `active_tool_catalog()`（92 个工具）、`bundled_skills`（116 个技能目录）与现有源码。多租户、计费、云端账号/模型分发不属于本地单机自用范围，不列入。

## 1. 结论

- 工具名字：MDO 本次可见的 48 个内置工具在 OL 92 目录中全部存在；OL 多出 44 个旧/扩展工具。差距不在“有没有这个名字”，在参数的多少、动作的多少、以及同一条动作背后有没有真实实现。
- 技能名字：OL 116 个技能覆盖本机 91 个随包技能 + 3 个用户技能 + 22 个内置通道技能。91 个随包技能中 67 个逐字相同，24 个差异为 runtime contract 块、品牌路径替换、unreal 增量补丁与 code-map 重写；22 个内置通道技能里有 9 个存在问题（见 §3）。
- 运行行为：已有总案与工单（`design/architecture/agent-runtime/00_总开发计划.md`）另计 45–80 人日，不含在本表里；本表先给“能力缺口—证据—可验收场景”。

## 2. 工具能力差集

| 能力项 | MDO 0.14.32 | OL 当前 | 类型 | 优先级 | 验收场景（同级提示词） |
|---|---|---|---|---|---|
| browser | 70 个 action；含 mybrowser（用户自己 Chrome）、firefox/safari、route/emulate/console/downloads/pdf、init_script/probe/rpc/api、game、gif_*、extensions 等 | 49 个 action；缺 21 个：api, browsers, closeSession, console, downloads, emulate, extensions, firefox, game, gif_export, gif_start, gif_stop, init_script, mybrowser, pdf, permissions, probe, route, rpc, safari, switch | 实现缺口 | P1 | 登录态复用用户 Chrome 抓页面、下载/打印页面、给页面装路由拦截、跑 gif 流 |
| capture | 16 个 action：rules/ssl_tap/frida_probe/frida_rpc/diff/dissect/verify_sign/auth_matrix/oob/export/blueprint/ws_send 等 | 仅 start/flows/stop/replay 四个 | 实现缺口 | P1 | 对本地服务做多身份越权差分（auth_matrix）、抓包 diff、WebSocket 发送 |
| http_request | 14 个参数：concurrency_check、session 槽位、impersonate、proxy、follow_redirects、body_b64、body_hex 等 | 8 个参数：session 仅 auto/browser/none；无并发、代理、伪装、重定向开关、二进制 body | 实现缺口 | P1 | 并发 10 次请求同一接口观察竞态；两个命名 session 轮流请求做越权对照 |
| lookup | 22 个 source（含 music、sfx）；含 kind/category/commercial 筛选 | 20 个 source（无 music、sfx）；11 个参数（无 kind/category/commercial） | 实现缺口 | P1 | 配乐卡点：按 music 来源找音乐并下载；按 sfx 找拟音 |
| scaffold | action 含 create/web/game/deploy；支持 desktop/engine/framework/style；8 个 game engine | schema 只有 action/path/preset/name；action 无 create；无 engine/framework/style/desktop 声明 | schema+实现缺口 | P1 | 用 `scaffold(action="game", engine="phaser", style=...)` 起游戏基座 |
| game 模板 | 七套 studio 基座 + Godot/Unreal 自动安装与工具连接 | `game.rs` 只有 godot / threejs / babylon / phaser 的朴素模板；未找到 Unreal/Godot 自动安装或七套母版 | 实现缺口 | P1 | 从一句话生成可玩竖向切片（当前只能骨架） |
| design | 12 个 action（含 skin）；23 个参数（app/design/points/install/images/contrast/scheme 等） | 11 个 action（无 skin）；11 个参数；客户端 handler 只接 figma 与 designboard | 实现缺口 | P1 | 先用 `design(action="study")` 看参考站、theme 算双主题、board 摆方向 |
| machine | 20 个 action：threat_hunt/triage/repo_guard/self_integrity/artifact_audit/sig_scan/sig_gen/micro_emulate/bindiff/self_updates 等 | 8 个 action：overview/processes/ports/devices/software/network/self_status/self_capabilities | 实现缺口 | P2 | 进程/端口查完继续威胁排查、二进制签名/绑定对比 |
| debug_control | 29 个 action：含 memory、launch/terminate、sig_scan、micro_emulate、mem_read、aob_scan、invariant_diff、pointer_scan、patch_code 等 | 9 个 action：status/await_stop/evaluate/continue/set_breakpoints/clear_breakpoints/step/pause/variables | 实现缺口 | P2 | 内存读写、结构解剖、补丁与恢复、微模拟 |
| design/web scaffold 参数声明 | style/framework/engine 均在 schema 中 | 客户端 handler 实际能读 engine/style/framework，但发给模型的 schema 没声明（game-dev/ui-design 都踩到） | schema 缺口 | P1 | 模型能在不猜字段的情况下选择风格/引擎 |
| 旧/扩展工具 | MDO 本次可见工具集无对应（部分为 OL 历史扩展） | OL 多 44 个；其中 7 个在 2026-12-07 实测是 map-empty：api_keys、devices、mobile、plugin、relay、smart_routing、teach | 空壳/待核实 | P2 | 逐个从真实入口调用，区分单机不适用与真实现 |

核实命令：`python3 - <<'PY'` 载入 `brain.active_tool_catalog()` 读取 92 个工具；OL 的 browser/capture/debug_control/machine/design/scaffold/http_request/lookup schema 与上表逐项对照。现有 `product/recon/tool_parity/tool_call_results.json` 为 2026-12-07 的 87 工具实测，当前 92 工具目录尚未重跑。

## 3. 技能差集

| 技能 | 问题 | 类型 | 优先级 |
|---|---|---|---|
| find-bugs | 第 6 行武器库引用 `capture(action="auth_matrix")`、`http_request(session="slot:...", concurrency_check=10)`，OL 都没有；脚本路径 `~/.openlumind/skills/security-review/scripts/...` 实际不存在（在 bundled_skills/security-review/scripts）；第 19 行 `.mrdayone/verify.md` | 文本与环境不符 | P0 |
| wechat-article / xiaohongshu | 引用不存在的 `photo_search`；应改为 `lookup(source="photos")` + `download_file` | 文本与环境不符 | P0 |
| video-edit | 第 8 行 `lookup(source="music"\|"sfx")` 不在 OL lookup 来源枚举；脚本本身存在（animation/audio） | 文本与环境不符 | P0 |
| run / verify / driver | 多处 `.mrdayone/launch.json`、`.mrdayone/verify.md`、`.mrdayone/driver/`；OL `_STATE_DIR` 已是 `.openlumind`（旧目录仅读兼容） | 路径过时 | P0 |
| workflow-authoring | 全文按 MDO 的 JS API（`export const meta`、`agent()`、`parallel()`、`pipeline()`、`budget`）写；OL workflow 引擎只接受声明式 JSON/YAML（phases/steps/parallel/delegate/run/check/report），旧 JS 只有回落入口，dist 无 pipeline 实现 | 能力模型不符 | P0 |
| game-dev | 依赖 `scaffold(action="game", engine=...)` 七套母版与 Godot/Unreal 自动安装/工具连接；OL 无对应实现（见 §2） | 能力模型不符 | P0/P1 |
| slides | 第 13/48 行允许一条 Google Fonts `<link>`，与刚统一的 ui-design「不连 fonts.googleapis.com」冲突（受大陆离线影响） | 规则冲突 | P2 |
| native-ui-design | 58 行重写版，非 MDO 原文；缺 Python 桌面 `scaffold(material\|apple\|fluent, flet\|pyside)`、先对照本次已写界面、先落主屏骨架再逐屏迭代 | 简化版 | P2 |
| ui-design | 已补全（b25cd17）；第 32 行 `scaffold(... style=...)` 的 style 不在 OL schema（handler 支持） | schema 缺口 | P2 |
| 其余 13 个内置通道技能 | 文件完整，工具名与引用路径静态核对未见问题：build-app、design-canvas、docs、dashboard、doc-translate、harmonyos、miniprogram、review、dep-audit、cve、verify、run、driver（后两个仅路径问题） | 无实质问题 | — |

说明：MDO 内置通道技能的完整正文在本机磁盘没有明文副本；本轮 `read_skill` 除 cve 外只返回一句转述，所以“是否逐字等于 MDO”只能做到结构完整性与工具/路径可执行性核对。

## 4. 尚未覆盖的运行行为与平台能力

- 多智能体：OL 有 `run_subagent`（14 role）/`run_worker`（9 role）与声明式 workflow；缺 MDO 的 JS workflow 引擎、`pipeline()`、Ultracode 触发与 worktree 隔离的完整对应（现有测试仅覆盖声明式两阶段与旧 JS 回落）。
- 扩展机制：现有对照文档（`design/status/evidence/mdo_ol_architecture_compare_2026-12-12.md`）记录 OL 缺 hooks、plugin/panels、site-apis、自定义子智能体文件（`~/.mrdayone/agents/*.md`）。
- 资源分发：MDO 服务端版本化提示词/技能/知识库与模板库（6400 套，OL 按主题拉到 36 套）；OL 是随包固化，更新靠重新打包安装。
- 提示词结构：`design/development/13_提示词结构对照与完善清单.md` 已有 63 个文件的结构级对照；设计模块已在 b25cd17 对齐。其他模块未在本轮重审。

## 5. 建议顺序

1. 先修 P0 技能文本（5 组，见 §3）；这是纯文字，当天可完成，但只能让技能在 OL 说真话。
2. 补 P1 工具深度：browser 缺失动作、capture 的 auth_matrix/抓包 diff、http_request 并发槽位、lookup music/sfx、scaffold 参数声明与 game 模板、design 动作/参数。每项都按“同一句提示词在 OL 跑出真实结果”验收。
3. P2：machine/debug_control 扩展动作、旧扩展工具空壳清理或实现、hooks/plugin/site-apis 等运行时机制。
4. 独立于技能表的总案工单（`design/architecture/agent-runtime/tickets/`）按原顺序推进；不重复建计划。

## 6. 已落地（2026-12-15，feat/skills-delivery-bundle）

- P0 技能文字修正已提交 `3230ce2`（find-bugs、wechat-article、xiaohongshu、video-edit、run/verify/driver、workflow-authoring、game-dev、native-ui-design、slides 与守卫）。
- P1 第一批（本轮，代码）：
  - `http_request`（Rust `net.rs` + schema）：补齐 `body_hex` / `body_b64`、`follow_redirects`（最多 5 跳且逐跳重新过 egress 校验）、`proxy`、`impersonate`（补浏览器默认头）、`session_id`，响应增加 `final_url` 与多条 `set_cookies`；新增 `net::local_concurrency_qa` 命令（仅回环，2–32 并发，返回状态分布/业务成功/软拒绝/响应差异）。前端 0.14.32 dist 已自带对应 HTTP 执行器与多身份槽，schema 与 Rust 已同步接通。
  - `capture` schema 开放 `auth_matrix`（slots/role_headers/clear）——由前端 `msg-time` 的越权矩阵实现调用 `http_request` 身份槽完成，不依赖抓包代理运行时。
  - `scaffold` schema 补齐 `engine` / `framework` / `style` / `tokens_css` / `create`，Rust `web_scaffold` 新增 Flet 与 PySide6 桌面脚手架（material/apple/fluent 预设），兑现 `native-ui-design` 里已有的入口。
  - 新增契约守卫 `test_cross_layer_contracts.py::test_http_capture_scaffold_schema_matches_rust_executors`（已做变异验证）。
- P1 浏览器扩展第一批（2026-12-15 晚）：browser 动作 `console`、`network`（持久日志 + 请求详情/响应预览）、`emulate`（配色/节流/时区/语言/地理/UA）、`init_script`（add/list/remove/clear）已在 Rust 与工具 schema 接通，真实 Chrome 端到端测试通过。
- P1 浏览器扩展第二批（2026-12-15 晚）：`route`（fetch/XHR 请求改写/阻断 + hits + clear）与 `downloads`（会话下载目录列表）已接通，真实 Chrome 端到端测试通过。
- 第三～五批（2026-12-15 晚）：`browser` 补齐 `probe`、`rpc`、`extensions`、`check`、`peek`、`resolve_ref`（当前 `tools_01431.json` 57 action + 12 个 Rust 扩展命令），来源新增 `egolite`/`builtin`；`mobile.rs` 新增 11 个命令并修复 Xcode `DEVELOPER_DIR` 检测；`automation_call` 加入用户 Chrome 红线（`COMPUTER_CHROME_GUARD`）。
- 第六～八批（2026-12-15 晚）：`mobile` schema 补齐 `pull`/`forward`；iOS 模拟器补截图倍率与 `sim.info`/`sim.hid`(`HID_UNSUPPORTED`)/`sim.ui`(`AX_UNAVAILABLE`)；发布前端上下文宿主新增超长自动交接新会话。
- 教学浮层 ACL 与提示词全面加固（2026-12-15 晚，`c1080b24` + `2edbfc9e..f60ec628` + `51767675`）：补齐 `teach-overlay` ACL 与 `test_teach_overlay.py`；完成三轨根因修复（`http_ext` 重定向/mobile 异步与安全/`web_scaffold` 边界、browser observer/route/probe/plugins 与 `guard_user_chrome_with_pid`、dist 接线/自动交接返工/技能提示词契约守卫、`EnvGuard` 锁）及提示词 P0/P1/P2 审计修复（伪系统标签中和、禁符号链接泄密、清 Mr. Day One 残留、双端 `context_extras` 与 `advisor` 一致、`audio`/`animation`/`design_research_prompt` 无效工具名清理）。七项联合门禁全绿（`run_offline.sh` 126 files / 1021/1021 ALL GREEN）。
- 仍未做（继续 P1/P2）：`capture` 抓包代理运行时（`start`/`flows`/`replay` 仍为兼容桩）、`lookup` music/sfx 来源、`game` 七套 studio 基座与引擎自动安装、`design` 12 动作完整实现、iOS CoreSimulator HID 与辅助功能树（`AX_UNAVAILABLE`）。

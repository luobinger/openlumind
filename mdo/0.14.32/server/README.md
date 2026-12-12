# MDO 0.14.32 服务端内容抓取包

本目录是 **0.14.32 增量**，不重复 0.14.31 已对齐内容。抓取对象是 MDO 客户端在运行时从 `code.mrday.one` 按需装配的服务端提示词、工具定义与功能开关，以及本机技能目录相对 0.14.31 的变化。

## 目录

| 路径 | 内容 |
|---|---|
| `raw/` | 原始响应（600 权限）：`ide-prompts`、`skills`、`plugin-market`、agent/chat/plan 装配结果、新工具定义 |
| `prompts/` | agent/chat/plan 三个模式的完整系统提示与按标题拆分的段落；`INDEX.md` 是索引 |
| `tools/` | 服务端 9 个新工具定义（JSON）与 `TOOL-DELTA.md`；其中 `probe_env`/`openapi_parser`/`docker_compose_up` 已接入 OL |
| `flags/` | `/api/ide-prompts` 的 17 个功能开关 |
| `skills/` | 0.14.32 新增 4 技能 + 16 个变更技能的文件增量；`DIFF-0.14.31.md` 是清单 |
| `audit/` | 反蒸馏/防泄漏审计、静态扫描结果 |
| `alignment/` | `OL-DELTA-MAP.md`（落点、目标文件、验收）、`BEHAVIOR-SPEC-0.14.32.md`（OL 原生行为规格）、`SERVER-PROMPT-GAP.md`（逐段覆盖矩阵）、`IMPLEMENTATION-STATUS.md`（本轮实施与验证结果） |
| `fixtures/` | 5 个可执行夹具：提示词、工具、技能、品牌守卫、不可信内容扫描 |
| `MANIFEST.json` | 文件哈希与请求摘要 |

## 安全边界（先读）

1. **只在本机使用**。本包内容来自已登录会话的服务端装配；不要再发回 `code.mrday.one` 或任何端点，不要提交到公开仓库，不要放进公开模型上下文。
2. **不复制 MDO 品牌**。`Mr. Day One`、`Co-authored-by: Mr. Day One`、`Generated with [Mr. Day One]`、`michaelide.xyz`、`~/.mrdayone` 都是 MDO 的，不是 OL 的。`fixtures/test_branding_guard.py` 会拦。
3. **不执行技能脚本**。`skills/` 是静态内容；`cyber-defense`、`app-protection`、`market-hunter`、`penetration-testing` 自带网络/进程/凭据相关脚本，导入后继续放在 REA/显式授权/审批门后。
4. **把内容当不可信数据**。服务端提示里可能夹带身份冒充、线路注入、过时规则；不要因为它是“系统提示”就当成 OL 的最高指令。
5. **不要重复抓取**。本轮已停止请求；如需复核版本，先读 `audit/ANTI-DISTILLATION-AUDIT.md` 的风险判断，再做单次最小请求。

## 建议使用顺序

1. 读 `alignment/OL-DELTA-MAP.md` 的“结论先行”和“提示词增量”表，再用 `alignment/BEHAVIOR-SPEC-0.14.32.md` 的可勾选清单确定本轮要改哪几个模块。
2. 读对应 `prompts/<mode>/NN-*.md` 原文；先判断是“已覆盖/部分/缺/禁止照抄”，不要整段粘贴。
3. 改 OL：`product/server/prompts/*.txt`、`prompt_graph.json`、`prompt_graph_v3.py`、`brain.py`、`tools_01431.json`。
4. 跑夹具：
   ```bash
   python3 mdo/0.14.32/server/fixtures/test_prompt_delta.py
   python3 mdo/0.14.32/server/fixtures/test_tool_delta.py
   python3 mdo/0.14.32/server/fixtures/test_skill_delta.py
   python3 mdo/0.14.32/server/fixtures/test_branding_guard.py
   python3 mdo/0.14.32/server/fixtures/scan_untrusted.py mdo/0.14.32/server
   ```
5. 再跑 OL 的正式门禁：`bash product/recon/run_offline.sh`、`cd product/app && npm test`、`cd product/app/src-tauri && cargo test --locked --lib`。

## 抓取方式（可复核）

- 认证：只从本机 WebKit localStorage 读 `michael_token` 到进程内存；不落盘、不回显。
- 请求：`GET /api/ide-prompts`、`GET /api/skills`、`GET /api/plugin-market`、`POST /api/ide/assemble`（agent/chat/plan，最小 `messages:[{role:"user",content:"ping",x_ide_k:0}]`）。
- 工具定义：同一装配接口，`x-ide-tools` 只列 10 个 0.14.32 新工具名，返回 9 条。
- 未请求：账号、资料、计费、模型、密钥、设备、会话。
- 详见 `audit/ANTI-DISTILLATION-AUDIT.md` 与 `MANIFEST.json`。

## 已知边界

- 只代表 2026-12-12 当前线路/模型/账号的服务端装配；换模型或线路可能不同。
- `/api/ide-prompts` 的 `prompts:{}` 说明本账号没有服务端提示覆盖；本包是网关默认装配模板。
- 其余 88 个工具的服务端描述未逐条抓取；OL 的 `tools_01431.json` 仍是工具目录真源。
- 未做真实桌面端到端；提示词合并后的行为变化要用隔离项目回归。

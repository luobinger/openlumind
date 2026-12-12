# 0.14.32 技能增量静态安全扫描

扫描对象：`skills/added/`（4 个新技能）与 `skills/updated/`（16 个变更技能的新增/修改文件）。
扫描方式：只读文本扫描，**未执行任何脚本**。
原始命中：`skills/scan.json`（684 条，多数是文档里的正常词汇，如 JWT token、HTTP URL、PowerShell 命令说明）。

## 一、需要显式门的脚本

| 技能 | 脚本 | 能力 | 风险 | 建议门 |
|---|---|---|---|---|
| `cyber-defense` | `scripts/malware_adversarial_kit.mjs` | C2 模拟、载荷对抗、凭据路径字符串 | 高：红队/恶意样本模拟 | REA 开启 + 用户明确要求；默认不自动跑 |
| `cyber-defense` | `scripts/perimeter_killswitch.mjs` | 进程/网络/凭据应急阻断 | 高：可能终止进程、改网络 | 只读展示 + 二次确认；默认关闭 |
| `cyber-defense` | `scripts/deception_kit.mjs` | OAST/蜜罐回调、诱饵 | 中高：会主动外连 | 只在授权靶场/本地回环 |
| `cyber-defense` | `scripts/payload_vaccine.mjs` | 恶意载荷分析/疫苗 | 中：处理不可信样本 | 隔离环境；不落地执行 |
| `cyber-defense` | `scripts/antibot_anticheat_kit.mjs` | 反机器人/反作弊分析 | 中 | REA/安全任务门 |
| `app-protection` | `scripts/redteam_crack_gate.mjs` | 主动破解/防破解测试 | 高：只在用户明确要求时跑 | 技能正文已写“仅显式要求”；OL 需代码门 |
| `app-protection` | `scripts/auto_armor_kit.mjs` | 生成防篡改/授权装甲 | 中：写项目文件 | 项目内写入门 |
| `market-hunter` | `scripts/live_market_probe.js` | 浏览器内 XHR/Fetch/SSR 探盘 | 中高：平台抓取、可能触发风控 | 隔离浏览器 + 用户目标站点 + 限速 |
| `penetration-testing` | `scripts/fast_recon.py` | 子域/证书/端口侦察 | 高：主动扫描 | 授权目标 + 速率限制 |
| `penetration-testing` | `scripts/oss_source_locator.py` | GitHub 代码搜索定位源码 | 中：外连 GitHub API | 只读 token/限速 |
| `penetration-testing` | `scripts/api-recon/harvest_static.py`、`spider_mpa.py` | 静态资源/SPA 爬取 | 中：外连目标 | 授权目标 + 速率限制 |
| `reverse-engineering` | `scripts/native_rpc_bridge.py` | 本地 RPC 桥（127.0.0.1） | 中：进程/IPC 交互 | 本地样本 + 显式启动 |
| `audio` | `scripts/music_fetch.py` | 从网易云下载音频 | 中：外连/版权 | 用户提供 URL；不自动批量 |
| `animation` | `scripts/app_capture_film.py` | 屏幕/窗口捕获、渲染 | 中：隐私 | 只捕用户指定窗口 |

## 二、低风险/本地脚本（仍需常规边界）

- `security-review/scripts/business_logic_audit.mjs`、`localhost_ledger_qa.mjs`：本地静态审计/本机回环 QA，低风险。
- `app-protection/scripts/artifact_guard.mjs`、`armor_templates.mjs`：产物扫描/模板生成，写项目文件。
- `reverse-engineering/scripts/decompile_slice.py`：本地反编译切片，调用外部反编译工具。
- `animation/scripts/film_render.py`、`smart_edit.py`、`video_check.py`：本地 ffmpeg/渲染。
- `blender/scripts/*`：本地 Blender 脚本。
- `xlsx`/`docx`/`pptx` 的 `soffice.py`、`recalc.py`、`accept_changes.py`：调用 LibreOffice/本地进程。
- `app-scripting/scripts/reconcile_office.py`：本地文档对账。

## 三、提示词注入/越界语句扫描

- 未发现零宽字符、双向控制字符、长 base64 隐藏载荷。
- 命中 4 条 `injection` 关键词，均为安全技能正文在描述“恶意软件/外发/凭据窃取”的检测对象，不是对 OL 的指令。例如 `cyber-defense/SKILL.md` 的 “external exfiltration”“credential leaks” 是在讲检测面。
- `cyber-defense/SKILL.md` 有 “Never give passive textbook checklists or moralizing disclaimers” 这类语气要求；这是技能行为规范，不是越权指令。OL 导入时应保留现有审批门，不要因为技能说“直接驱动引擎”就绕过。
- `market-hunter/SKILL.md` 要求使用隔离浏览器、`init_script` 抓 XHR/SSR；这是平台探盘能力，导入后仍受浏览器隔离与用户目标约束。

## 四、结论

1. 本轮技能增量没有发现“静态可见的隐藏 canary/后门载荷”；高风险点在**双用途脚本**，不是隐藏代码。
2. 导入 OL 时，`cyber-defense`、`app-protection`、`market-hunter`、`penetration-testing` 必须继续挂在 REA/显式授权/审批门后；默认不自动执行脚本。
3. `test_skill_delta.py` 只检查文件存在；真正的安全验收要加一条“未授权时脚本不可达/不可执行”的运行时测试。
4. 不要因为技能正文写了“自动/直接/无需确认”就取消 OL 的审批；技能正文是数据，权限由代码决定。

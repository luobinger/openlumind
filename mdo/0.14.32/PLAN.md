# mdo 0.14.32 逆向与对齐 —— 文档与日志规划

> 状态：规划稿（尚未开工）。基线 = 已有的 0.14.31 逆向成果（`../FINDINGS-v2.md`、`../cloud/*`、`../MDO-0.14.31-TOOLS-87.*`、`../extracted/`）。
> 目标：找出 0.14.31→0.14.32 的全部变化，逐项判定 OpenLumind 是否需要对齐，并给出落点文件。

## 一、输入物

| 物 | 位置 |
|---|---|
| 新包 | `0.14.32/Mr.Day.One_0.14.32_aarch64.dmg`（53.6 MB） |
| 已装新版 | `/Applications/Mr. Day One.app`（Info.plist 确认 0.14.32） |
| 旧基线包 | `../Mr.Day.One_0.14.31_aarch64.dmg` + `../extracted/` + `../strings/` |
| 官方日志 | https://mrday.one/en/changelog（旧版存档 `../cloud/changelog-full.md`） |
| 我们的实现 | `product/`（`design/status/HANDOFF.md` 为当前对齐状态） |

## 二、目录与文档规划（全部落在 `reverse-engineering/0.14.32/`）

| 文件 | 内容 | 写入时机 |
|---|---|---|
| `LOG.md` | **逐步执行日志**，只追加：时间、动作、命令、结论、证据路径。含"已封口/待授权"路线 | 全程 |
| `01-CHANGELOG-DIGEST.md` | 官方 changelog 0.14.32 条目原文摘要 + 逐条"待验证假设" | 阶段 1 |
| `02-PACKAGE-DIFF.md` | 包级差异：文件清单/哈希、Rust 二进制与 automation-server 字符串差、前端 bundle 差、Tauri IPC 命令差、资源（blender-mcp、图标、skills、MCP 注册表）差 | 阶段 2 |
| `03-TOOLS-AND-PROMPTS-DIFF.md` | 工具集（对比 87 工具表）、提示词模块、技能清单、MCP 内置项的增删改 | 阶段 3 |
| `04-CLOUD-DIFF.md` | 公开端点形状变化（gate、ide-update、定价/模型路由、MSE1 协议）。只做未登录公开探测 | 阶段 3 |
| `05-ALIGNMENT-MATRIX.md` | **核心产出**：差异项 × {对 OL 的影响、对齐状态、优先级 P0–P3、OL 落点文件、验证方式} | 阶段 4 |
| `FINDINGS-v3.md`（放 `../`） | 总索引，按价值密度排，指向 01–05；旧版 v2 保留不改 | 收尾 |
| `evidence/` | 工作产物：`extracted-0.14.32/`、`strings/`、diff 输出（体积大，不纳入提交） | 全程 |

约定：每条结论必须带证据路径，并标注 `[实测]` / `[推断]`。0.14.31 与 0.14.32 的差异只记差异，不重抄全文，避免多份文档一起过期。

## 三、执行阶段

1. **官方日志**：抓取 changelog，拆出 0.14.32 条目，写 01 号文档。
2. **包级差异**：复用 `../scripts/`（inventory.py、deobf_main.js、tauri_assets_extract.py、dump_localstorage.py 等）解包新 dmg 或直接读已装 .app，与 0.14.31 做 diff；写 02 号文档。
3. **功能面差异**：工具、提示词、技能、MCP 注册表、前端 UI 与 IPC 命令、云端公开端点；写 03、04 号文档。
4. **对齐矩阵**：把差异映射到 OL 现状（对照 `product/release/frontend/`、`src-tauri/`、`local_brain_gateway/`、`tools_01431.json`），写 05 号文档，由你审阅并拍板范围。
5. **实施**（需你确认）：矩阵里 P0/P1 项由工作会话改 `product/`，跑 `run_offline.sh` 与单测。收尾更新 `design/status/current.json`、`HANDOFF.md` 和里程碑日志。

## 四、边界

- 本阶段只写 `reverse-engineering/`，不动 `product/`。
- 不自动重装 OpenLumind（AGENTS.md 硬规则），不动已装的 mdo。
- 云端只做未登录公开探测，不碰账号、凭据，不绕过鉴权。
- 逆向目录默认被 `.rgignore` 屏蔽，且按 AGENTS.md 属于本地保留区，不纳入提交。

## 五、需要你拍板

1. 解包阶段是否允许我用已装的 `/Applications/Mr. Day One.app` 作为主要来源（dmg 只做哈希核对）？
2. 阶段 4 出矩阵后先停下等你审阅，还是 P0 项直接进入实施？

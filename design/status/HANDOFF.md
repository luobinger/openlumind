# 多 Agent 协同交接看板（HANDOFF）

> **致任何新接入工作区的 Agent**：请在本看板 + `current.json` 用 10 秒对齐当前真相，**先确认下方“源码 vs 已装包差集”与“红线”，再开始动手**。

## 1. 当前工作区即时状态（Snapshot）

| 维度 | 当前真相 | 说明 |
| :--- | :--- | :--- |
| **当前分支** | `dev`（本地领先 `origin/dev` 与 `origin/main`） | `origin/dev` 停在 `19b49ac`，`origin/main` 停在 `0edd49d`；后续改动均已在本地 `dev` 提交 |
| **已装应用（`~/Applications/OpenLumind.app`）** | `lumind-ide` `704c60fe…`（回滚点 `OpenLumind.app.bak-20261205-201831`） | 已含：SSRF `net_guard.rs`、网关严格 Schema/ReDoS、DocAgent、`conversations.sqlite3` 丢钥检测修复 |
| **源码领先于已装包的未打包改动** | Commit `f041921` 起：**原生子 `WKWebView` 内置浏览器（`embedded_browser.rs` + `ol_local_link_opener.js` 双模外开）** + `::1` 修复 + 文档架构升级 | **按用户明确红线，未经其当轮明确指令禁止重装应用**，因此当前安装的 `OpenLumind.app` 暂不含 `embedded_browser` |
| **工作区本地非提交目录/文件（勿删勿提交）** | `reverse-engineering/`（~252 MB）、`.zcode-site.json`、`website/tutorial/*` | 属于用户本地保留或其它并行通道产出，严禁纳入 `git commit` 或覆盖清理 |

## 2. 新 Agent 接手标准动作（3 步）

1. **读真相（30 秒）**：依次读 [AGENTS.md](../../AGENTS.md) → [current.json](current.json) → 本文件 → 目标源码模块（`src-tauri/` / `local_brain_gateway/` / `release/frontend/` / `tools/`）。**切勿从 `design/archive/` 或 `reverse-engineering/` 读取当前架构或待办**。
2. **明确要改哪一层**：
   - 改发行窗口 UI/链接/启动行为 → 改 `product/release/frontend/` + `product/app/src-tauri/`，跑 `bash product/scripts/prepare_dist.sh`。
   - 只改 `product/app/src/` 不会进入正式包（它仅服务 `npm test` 回归）。
   - `product/app/source-release/` 不进正式包。
3. **收尾与交接闭环**：
   - 运行与改动面匹配的验证：`npm test`、`cargo test --locked --lib`、`bash product/recon/run_offline.sh`。
   - 同步更新 `design/status/current.json`、本文件 `HANDOFF.md` 与最新里程碑日志；若有临时报告/旧日志，顺手 `git mv` 进 `design/archive/`。
   - **只有用户当轮明确下达指令**，才可执行 `install_app.sh install`、`git push` 或修改 `~/.openlumind/`（`~/.lumind` 与 `~/.mrdayone/` 为只读禁区）。

## 3. 待用户指令动作（Blocked Until Explicit User Instruction）

- [ ] 重新打包并安装 `~/Applications/OpenLumind.app`（使 `embedded_browser` 原生子 `WKWebView` 在真窗口生效：`bash product/scripts/install_app.sh build && install && verify`）。
- [ ] 将 `dev` 最新提交推送到 `origin/dev` 并按发布快照同步到 `origin/main`。

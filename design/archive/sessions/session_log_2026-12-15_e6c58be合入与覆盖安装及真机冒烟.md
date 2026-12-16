# 会话日志：e6c58be 合入与覆盖安装及真机冒烟（2026-12-15）

已装应用指纹：`lumind-ide` `011ea9ef0306be806d5076360fc3f6de0dce83cd5ae0eb185fd9ff65fac120a7`（`011ea9ef…`），`openlumind-brain` `aec917719d4ee97005c8f344a61ca50c53edcbc6489556454f25c41ff75c4bc2`（`aec91771…`）；单一状态事实源见 [current.json](current.json)。

## 1. 快进合入与 worktree 清理

- 在主检出 `/Users/luobinger/projects/10.openlumind` 上，将 `feat/skills-delivery-bundle` 自 `c64273d` 快进合回 `e6c58be3e71d055a5a2ff98f3a3b42ca995d041a`（`git merge --ff-only e6c58be`），合入内容为 `fix(agent-runtime): 收紧必检项提取、支持隐式子目录与裸脚本匹配并透出补救目录`（5 文件，`+572 / -52`）。
- 清理临时 worktree `/Users/luobinger/projects/10.openlumind-worktrees/kettu-agent-runtime-90bf5530` 并删除分支 `kettu/agent-runtime`。
- `dev`（`7a0caad`）与 `main`（`6dc2a70`）保持冻结状态，未改动、未合并、未 `git push`。

## 2. 构建、覆盖安装与随包代码核查

- 安装前确认无运行中 `lumind-ide` / `openlumind-brain` 进程，`:8787` 空闲。
- 依次执行 `install_app.sh build`（exit 0，345s）、`install_app.sh install`（exit 0，3s）与 `install_app.sh verify`（exit 0，1s）：
  - 新 `lumind-ide` SHA-256：`011ea9ef0306be806d5076360fc3f6de0dce83cd5ae0eb185fd9ff65fac120a7`（`011ea9ef…`）。
  - 新 `openlumind-brain` SHA-256：`aec917719d4ee97005c8f344a61ca50c53edcbc6489556454f25c41ff75c4bc2`（`aec91771…`）。
  - 回滚备份：`~/Applications/OpenLumind.app.bak-20261215-104653`（备份上一包 `dd1aa66` 构建的 `78c301db…`）。
  - `--check-resources`：`{"bundled_skills": 116, "files": 1624, "knowledge_chunks": 2046, "resource_version": "8e766aae518de2c279fd4dc4f149749ed320da70058745eab2b25905aa5764ad", "tools": 92, "tools_legacy_v3": 144, "tools_v2": 142}`。
  - `openlumind-browser-host --check-extension`：`chrome-extension://fbeopeefklpncoppagkjephphmmjknfa/`；`test_bundled_host.py` `3/3 passed`。
- 随包二进制/嵌入式前端实证核查：
  - `lumind-ide` 明文符号包含 `classify_workspace_targets` 与 `workspaceMutated`（`9dadbfa`）。
  - 从已安装 `lumind-ide` 二进制内直接 brotli 解压 `/assets/agent/evidence.js`（49,624 B，`d2193649…`）、`/assets/agent/decision.js`（17,089 B，`875342e4…`）、`/assets/agent/runtime.js`（26,825 B，`c36d24cc…`），与 `dist/` 逐字节一致，明确包含 `checkMatchesEvidence`、`explicitDir`、`formatExpectedCommand`（`e6c58be`）及 `workspaceMutated`（`9dadbfa`）。

## 3. 真机验证与回归

- 拉起 `open ~/Applications/OpenLumind.app`，进程路径确认为 `/Users/luobinger/Applications/OpenLumind.app/Contents/MacOS/lumind-ide`（PID 70829）与 `openlumind-brain`（PID 70917 / 70920）。
- `GET http://127.0.0.1:8787/health` 返回 HTTP 200：`{"status":"ok","gateway":"local-brain","prompts":"/private/var/folders/xv/qlc_052s45d0kt3tdq8gz0lh0000gn/T/_MEI00011505yGgP5a/prompts","knowledge_chunks":2046,"tools":92,"tools_legacy_v3":144,"version":"0dc6858f668a08c5","managed":true,"runtime_protocol":1,"pid":70920}`；随包 `_MEI*` 含 117 项技能目录（含说明文档/116 技能）与 36 个 `prompts_v3` 模块。
- 无令牌访问 `GET http://127.0.0.1:8787/api/custom-models` 返回 HTTP 401 `{"error": "local_runtime_unauthorized"}`；`~/.openlumind/custom-models.json` 安装前后均不存在（未生成/污染）；`~/.lumind` 与 `~/.mrdayone` 未触碰；`~/.openlumind/projects/` 只读核查完好。
- `osascript -e 'tell application "OpenLumind" to quit'` 优雅退出后无残留进程、`:8787` 已释放；`~/.openlumind/crash.log`（178 行 / 4,624 B）与 `crash-events.jsonl`（100 行 / 7,070 B）前后零新增。
- 随包真机/浏览器 E2E 与全量测试：
  - `OPENLUMIND_CHAT_E2E=1 OPENLUMIND_E2E_BRAIN=/Users/luobinger/Applications/OpenLumind.app/Contents/MacOS/openlumind-brain python3 -B product/recon/agent_runtime/test_runtime.py`：`26/26 passed`（8m54s，含 `greeting.py --binary` 与 `chat.py --paired-binary`）。
  - `cd product/app && node --test test/agent-runtime-evidence.test.mjs test/wave3-context-host.test.mjs`：91 tests / 90 pass / 0 fail / 1 skip（缺 `OPENLUMIND_WAVE3_A_RESOURCES`）。
  - `cd product/app && npm test`：4137 tests / 4136 pass / 0 fail / 1 skipped（46s）。
  - `bash product/recon/run_offline.sh`：`123 files`，Python `961/961` + Node `19`，合计 `980/980 ALL GREEN`（2m25s）。

## 4. 状态文档收口

- 将旧日志 `session_log_2026-12-15_feat分支交付包覆盖安装.md` 以 `git mv` 归档至 `design/archive/sessions/`，并同步更新 `current.json`、`HANDOFF.md`、`构建与运行状态.md`、`复刻进度总览.md`、`README.md`、`INDEX.md`、`website/public/INDEX.md` 与本日志；未触碰未跟踪用户文件与 `agent_resources_20261213.json`。

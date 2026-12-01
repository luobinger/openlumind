# 窗口验收状态（2026-12-01，服务端已证 / GUI 受阻）

> 承接 `handoff_2026-12-01_local-client-runtime.md`。本文件只记**验收进展**，不改功能。
> 分支 `feat/local-client-runtime` @ `7f101e8`。旧 docker 容器 `Exited`，随包网关接管 8787。

## 一、服务端验收（已完成，运行态实测）
按 `open "$HOME/Applications/OpenLumind.app"`（普通 `open`，非 `open -n`，只开一个 UI）拉起后：

- UI 进程 `michael-ide`（PID 77762）+ 随包网关 `openlumind-brain`（LISTEN PID 77780，`OPENLUMIND_PARENT_PID=77762`，`OPENLUMIND_MANAGED_RUNTIME=1`）。
- `/health` = `{"gateway":"local-brain","prompts":"…/_MEI00012fd26awUYH/prompts","knowledge_chunks":893,"tools":142,"version":"493acf809e00246a","managed":true,"runtime_protocol":1}`。
- 运行令牌：从网关进程环境读得 `OPENLUMIND_RUNTIME_TOKEN`（64 hex，仅进程内、不落盘）。
- 带令牌实测：
  - `GET /api/skills` → **1 条**（仅 `local-offline`）——**没有 71 内置技能**。
  - `GET /api/ide-prompts` → `version=493acf809e00246a`、`tools=142` —— **v2 提示词（0908），不是 v3**。

> **结论（从源码推断升级为运行实证）**：App 随包冻结网关 = **v2 提示词 + 0 内置技能**。根因：`build_brain.py` 只打 `sources/Devin-Desktop-0908/server` 的 `prompts`+`knowledge`，未打 `server/prompts`(v3) 与 `bundled_skills`(71)。修法见 [冻结论_自包含网关需打包v3提示词与71技能](../architecture/冻结论_自包含网关需打包v3提示词与71技能.md)。

## 二、GUI 窗口验收（受阻，需人工或授权）
- 截图（屏幕录制）：**可用**。System Events 读取前台应用名：可用。
- **AppleScript/System Events 控制窗口：被拒**——`osascript` 报 `err “osascript”不允许辅助访问`（未授予"辅助功能"）。
- 因此我**无法移动/点击** OpenLumind 窗口；且该窗口滑到负坐标主屏外（handoff 记录的现象，本构建无"拉回"修复）。
- handoff 列的 4 项 GUI 验收（**保存一组云端模型并发送流式对话 / 确认搜索由客户端自己出公网 / 菜单退出后进程真结束且 8787 放开 / Reopen 建窗**）**需要人工操作**，或给终端/`osascript` 授予"辅助功能"后再由 Agent 驱控。

## 三、当前进程 / 端口（供接手）
- `michael-ide` 77762（UI）、`openlumind-brain` 77778/77780（网关；PyInstaller 可能父子两进程）、端口 8787 由 PID 77780 监听。
- docker `openlumind-local-brain` = `Exited (0)`，未恢复（按 handoff：窗口验收完再 `docker start`，用 `/health` 的 `/app/prompts` 确认是旧容器）。

## 四、下一步（择一）
1. **人工做 4 项 GUI 验收**（或授权辅助功能）→ 完成后 `docker start openlumind-local-brain` 恢复旧容器并核对 `/app/prompts`。
2. **（推荐、不需 GUI）授权修冻结包**：改 `build_brain.py` 把 `server/prompts`(v3) + `bundled_skills` 打进冻结网关、`frozen_entry` 指好 env，重建 `openlumind-brain` 并 `install_app.sh build/install`，使 App 自带网关达到 **v3 + 72 技能**（与本分支 HEAD 的 docker 形态一致）。注：会动到本分支未提交的本地化 WIP，且触发一次 tauri 构建（按约定应在功能收口后做）。

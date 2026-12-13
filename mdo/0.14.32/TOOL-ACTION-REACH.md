# 工具 action 可达性审计（T02 工作底稿）

日期：2026-12-12。目的：把 T02「action 增量」从一句口号变成逐工具的"广告动作 → 源码映射 → 后端执行"对照，避免对已完成的重复投入。

证据：`product/server/prompts/tools_01431.json`（广告的 action enum）+ `product/app/src/main.js`（`_mapToolCall` 映射与执行分支）+ `product/app/src-tauri/src/lib.rs`（后端命令注册）。

## 结论速览

| 工具 | 广告 action 数 | 源码映射 | 后端 | 判定 |
|---|---|---|---|---|
| `machine` | 8（已同步） | `patch_machine_probe.py` 路由至 `machine_probe_command`（`827ece7`） | `src-tauri/src/machine.rs::machine_probe` | **已完成并安装**：已由 `827ece7` 接线并随 T09 安装（6 只读 + 2 自述可达；14 逆向/防篡改明确 `supported:false`） |
| `devices` | 17 | **无 `case "devices"`** | 无 | **仍缺映射**：单机 4 项（status/activity/inventory/copy_setup）未开始，其余 15 个云端 action N/A |
| `capture` | 4 | `capture` 已按 action 拆成 `capture_start/stop/flows/replay` | `openlumind_compat::capture_start/stop/flows/replay` 已注册 | **已具备**（不要重复）：拆分已在单一 `capture` 入口内实现 |
| `remote` | 3 | `{type:"remote", op:<action>}`；执行只认 `connect/disconnect` | `remote` 分支存在 | **商业项 N/A**：`relay/pay/pause/...` 属 MDO 付费中转，单机不适用（N/A）；`connect/status` 可用 |
| `browser` | 49 | 有完整 `case "browser"` + 大执行分支 | `embedded_browser/openlumind_browser` | **未逐项核**：+20 action 仍未逐 action 核对后端，目录保持 49 |
| `system` | 不在目录 | `case "system"` | `system_open_app/list_apps/app_windows/focus/menu/menu_items/frontmost` | 正常 |

## 逐项

### machine —— 已由 `827ece7` 接线并随 T09 安装
- 历史问题（`main.js:37921`）曾将 `machine` 映射到 `{type:"system", op}`；执行层 `src-tauri/src/machine.rs::machine_probe` 已在 `1620bd9` 合入，`5717a9d` 同步了 8 个 action schema，**`827ece7`（`product/release/frontend/patch_machine_probe.py`）已完成混淆包前端路由补丁接线并随 T09 安装生效**（`dist/assets/main-CGE5mEQB.js` 已验证注入 `machine_probe_command`）。14 个逆向/防篡改 action 明确返回 `supported:false`（N/A）。

### devices —— 仍缺映射
- `grep case "devices"` 在 `main.js` **零命中**，17 个 action 没有任何入口。单机 4 项（status/activity/inventory/copy_setup）仍待先补 Rust 执行层与前端映射；其余 15 个云端 action 明确 N/A。

### capture —— 已具备，不要重复
- `main.js:37922` 已把 `capture` 的 action 分派成 `capture_start/stop/flows/replay` 四种 `type`；`lib.rs:890-893` 四个后端命令都已注册。MDO 把它们做成 4 个独立工具，OL 用单一 `capture` 工具 + action 分派实现同等能力。**不需要**再新增 4 个目录项。

### remote —— 部分，商业项不引入
- 映射 `{type:"remote", op:action}`，执行只对 `connect/disconnect` 有意义（`main.js:44905`）。`relay/token/list/pay/pause/resume/remove` 是 MDO 的付费中转/账号体系，OL 单机无此模型 → **不引入**，在 TOOL-DELTA 记 N/A。

### browser —— 大量已实现，逐 action 核对
- `case "browser"`（`main.js:37831`）后跟大执行分支，49 个 action 里多数已有实现。MDO 新增的 20 个（switch/closeSession/console/downloads/pdf/emulate/route/init_script/probe/rpc/api/game/extensions/firefox/safari/mybrowser/permissions/gif_*）需要**逐 action 核对源码是否有执行分支**，有的才进 enum，没有的先补后端，不批量塞。

## T02 前端路由收口说明（2026-12-12 晚间更新）

`machine` 前端路由阻塞已由 `827ece7`（`patch_machine_probe.py`）解除并随 T09 安装。剩余可选 action 项仅为：`devices` 单机 4 项（缺前后端映射）与 `browser` +20 action（未逐项核后端）；`capture` 已具备勿重复，`remote` relay/pay/pause 等商业项 N/A。

## 不重复清单（已确认无需再做）
- responses↔chat 回退：已有。
- 动态工具窗口（x-ide-tools/loadable/semantic-profile）：已有。
- 反应式上下文预算折叠：已有。
- idle 旧工具结果清理：本轮已补（T11）。
- capture 拆分：已有（单一 capture + action 分派 + 四后端命令）。
- remote relay 商业项：单机不适用。

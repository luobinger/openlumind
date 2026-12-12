# 工具 action 可达性审计（T02 工作底稿）

日期：2026-12-12。目的：把 T02「action 增量」从一句口号变成逐工具的"广告动作 → 源码映射 → 后端执行"对照，避免对已完成的重复投入。

证据：`product/server/prompts/tools_01431.json`（广告的 action enum）+ `product/app/src/main.js`（`_mapToolCall` 映射与执行分支）+ `product/app/src-tauri/src/lib.rs`（后端命令注册）。

## 结论速览

| 工具 | 广告 action 数 | 源码映射 | 后端 | 判定 |
|---|---|---|---|---|
| `machine` | 6 | 映射到 `{type:"system", op:<action>}` | 无对应 system op（只有 frontmost 等） | **坏**：6 个 action 全部落空到 `system_frontmost`。执行层已补（`machine_probe`），前端未接线 |
| `devices` | 17 | **无 `case "devices"`** | 无 | **缺**：完全没映射，17 个 action 不可达 |
| `capture` | 4 | `capture` 已按 action 拆成 `capture_start/stop/flows/replay` | `openlumind_compat::capture_start/stop/flows/replay` 已注册 | **已具备**（不要重复）：拆分已在单一 `capture` 入口内实现 |
| `remote` | 3 | `{type:"remote", op:<action>}`；执行只认 `connect/disconnect` | `remote` 分支存在 | **部分**：`relay/pay/pause/...` 属 MDO 商业中转，单机不适用；`connect/status` 可用 |
| `browser` | 49 | 有完整 `case "browser"` + 大执行分支 | `embedded_browser/openlumind_browser` | **大量已实现**：+20 action 需逐 action 核对，非本轮 |
| `system` | 不在目录 | `case "system"` | `system_open_app/list_apps/app_windows/focus/menu/menu_items/frontmost` | 正常 |

## 逐项

### machine —— 坏，执行层已补
- 映射（`main.js:37921`）：`case "machine": {const _op=String(args.action||"status").toLowerCase(); return {type:"system", op:_op==="list"?"list_apps":_op, ...}}`。
- 执行（`main.js:66352`）：`system` 只认 `open/apps/windows/focus/menu/menu_items/frontmost`，其余落到 `system_frontmost`。所以 overview/processes/ports/devices/software/network 全错。
- 已补：`src-tauri/src/machine.rs` 的 `machine_probe` 命令（6 个真实只读 action + 14 个安全/逆向 action 明示 `supported:false`）。**前端未接线**（见阻塞）。

### devices —— 缺
- `grep case "devices"` 在 `main.js` **零命中**，17 个 action 没有任何入口。需要：先做 Rust 设备动作执行层，再做前端映射；属独立大块。

### capture —— 已具备，不要重复
- `main.js:37922` 已把 `capture` 的 action 分派成 `capture_start/stop/flows/replay` 四种 `type`；`lib.rs:890-893` 四个后端命令都已注册。MDO 把它们做成 4 个独立工具，OL 用单一 `capture` 工具 + action 分派实现同等能力。**不需要**再新增 4 个目录项。

### remote —— 部分，商业项不引入
- 映射 `{type:"remote", op:action}`，执行只对 `connect/disconnect` 有意义（`main.js:44905`）。`relay/token/list/pay/pause/resume/remove` 是 MDO 的付费中转/账号体系，OL 单机无此模型 → **不引入**，在 TOOL-DELTA 记 N/A。

### browser —— 大量已实现，逐 action 核对
- `case "browser"`（`main.js:37831`）后跟大执行分支，49 个 action 里多数已有实现。MDO 新增的 20 个（switch/closeSession/console/downloads/pdf/emulate/route/init_script/probe/rpc/api/game/extensions/firefox/safari/mybrowser/permissions/gif_*）需要**逐 action 核对源码是否有执行分支**，有的才进 enum，没有的先补后端，不批量塞。

## T02 的真实阻塞

`machine`/`devices`/`browser` 的**前端路由**都在 0.14.32 混淆基线 `dist` 里：字符串（含工具名与 `"system"`）走字符表解码，`case"machine"` 不是字面量，无法像 `patch_context_wave3.py` 那样按字面锚定做正则替换。因此：

- 选项 A：为 release 前端写基于**解码后字符串索引**的补丁（比现有逐字面补丁复杂得多），再重建 `dist`；需要构建验证。
- 选项 B：升级 `frontend-baseline.zip` 到可读源码/或换新基线。
- 两条都要**构建 + 安装**才能端到端验证，卡在 T09 授权。

在授权/构建之前，能安全交付的只有**后端执行层**（machine 已交付），前端接线不能假装完成。

## 不重复清单（已确认无需再做）
- responses↔chat 回退：已有。
- 动态工具窗口（x-ide-tools/loadable/semantic-profile）：已有。
- 反应式上下文预算折叠：已有。
- idle 旧工具结果清理：本轮已补（T11）。
- capture 拆分：已有（单一 capture + action 分派 + 四后端命令）。
- remote relay 商业项：单机不适用。

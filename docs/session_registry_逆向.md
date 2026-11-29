# session_registry 逆向（V1，新建于 0.14.12）

## 身份/证据（0.14.31 二进制）
- 源路径：`src-tauri/src/session_registry.rs`（panic 位置含 `:133`）；符号 `michael_ide_lib::session_registry`。
- Tauri 命令面：`session_registry_list`、`session_registry_put`、`session_registry_remove`、`session_registry_beat`。
- 关键字段/串：`sessionIds`、`session_registry_awakeuntil`（`awakeUntil`）、`heartbeat`、`stale`。

## 重建推断（假设，待 V2）
- 一个**跨窗口/跨进程的会话登记表**：每个会话登记 `sessionId` + `awakeUntil`（心跳过期的绝对时间戳），`beat` 续期、`put` 注册、`remove` 注销、`list` 枚举未过期会话，`stale` 项被清理。
- 存储：很可能是 app_data_dir 下的 `registry.json`（伴随 `heartbeat`/`stale` 逻辑）；也可能复用 sqlite。**待运行时确认文件名与 schema**。

## 验证目标
1. **V1（当前）**：命令面/字段/语义已从字符串+符号还原（本文件）。
2. **V2**：运行 app → 调 `session_registry_put/beat` → 观察落盘文件（`registry.json`）出现 `{sessionIds, *.awakeUntil}`，`list` 返回之，超 TTL 后 `stale` 移除。判别实验：改系统时间/停心跳，看条目过期。
3. **V3**：重建物 `session_registry.py`（put/list/remove/beat/prune）+ 与 app 的 registry.json 互读。

## 备注
- 该模块与 `session_registry_beat` 心跳、多窗口共享会话相关；与 `session.json`（recent-projects，另一个文件）不同，勿混。

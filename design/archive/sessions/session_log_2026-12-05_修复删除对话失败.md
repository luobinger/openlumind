# 2026-12-05 修复点击删除对话失败（「对话没被删掉」）

> 分支：`dev`（基于 `1dcc582`）
> 本轮先落代码与日志文档，完成全量测试后执行签名打包与安装校验，测试结果与产物哈希在文末补齐。

## 一、问题现象

- 点击会话的「删除」（侧边栏右键菜单或「全部会话」弹窗）时，删除失败并弹出提示「有 1 个会话没删掉，已放回列表。」（用户侧感知为弹窗提示对话没被删掉），且会话确实仍留在列表与本地数据库中。
- 点击「移除」（侧边栏「从左栏移除」或「从分组移除」）可以正常移除。

## 二、根因

**0.14.31 正式前端与 0.14.7 基线 Rust 后端的 IPC 命令不一致**：

1. 前端删除会话走 `deleteSessions` → `A9n()`（位于 `product/app/dist/assets/main-DJf8tMan.js`，由 `settings-skeleton-B3hwwcAo.js` 与全部会话弹窗共同触发），核心调用为：
   - `invoke("conversation_session_delete", { sessionId })`
   - 以及启动恢复 `restoreChatHistory` 时调用 `invoke("conversation_deleted_sessions")` 拉取已删墓碑集 `KZ`。
2. Rust 后端 `product/app/src-tauri/src/lib.rs`（`generate_handler!`）与 `conversation_store.rs` 只注册了 11 个既有 `conversation_*` 命令，**缺少 `conversation_session_delete` 与 `conversation_deleted_sessions`**。
3. Tauri 执行 `invoke("conversation_session_delete", ...)` 直接报 command not found；`A9n()` 捕获后将 `sessionId` 移出内存已删集 `KZ`、弹出 `desktop.deleteFailed` 提示并派发 `mrday:sessions-changed` 刷新列表。由于 SQLite `conversation_sessions` 表未被删除（`conversation_snapshot_save` 仅做 `UPSERT`），刷新时 `conversation_sessions_index` 立即把该会话重新查回列表。
4. 「从左栏移除」（`desktop.removeFolder` → `ie()`）与「从分组移除」（`desktop.removeFromSection`）均为纯前端 `localStorage` 操作，不调用缺失的 Tauri 命令，因此表现正常。

## 三、改动

1. **`product/app/src-tauri/src/conversation_store.rs`**
   - `setup_schema` 新增墓碑表 `conversation_deleted_sessions(session_id TEXT PRIMARY KEY, deleted_at INTEGER NOT NULL)`。
   - 新增 `conversation_session_delete(app, session_id)`：
     - 校验 `session_id`（非空且长度 ≤ 160）；
     - 事务内写入墓碑表、`DELETE FROM conversation_sessions WHERE session_id = ?`（依赖已开启的 `foreign_keys(true)` 与 `ON DELETE CASCADE` 自动级联删除 `conversation_transcript_segments`、`conversation_transcript_events`、`conversation_transcript_content_chunks`、`conversation_rendered` 四张子表）；
     - 同步清理 `conversation_state` 与 `conversation_state_history` 快照中的对应会话条目，并修正 `activeIdx` 偏移；
     - 尽力清理对应流式草稿文件（`stream_draft_clear`）。
   - 新增 `conversation_deleted_sessions(app)`：返回墓碑表中的所有 `session_id`，供前端启动恢复过滤旧镜像。
   - 防复活保护：`conversation_snapshot_save`、`hydrate_snapshot`、`migrate_legacy_transcripts` 与 `conversation_transcript_append` 均跳过或剥离已入墓碑表的会话，防止并发写入或旧备份把它写回数据库。
   - 新增单测：
     - `delete_commands_are_registered_in_the_app_handler`：校验两个命令在 `lib.rs` 的 `generate_handler!` 中已注册；
     - `delete_session_cascades_scrubs_snapshots_and_prevents_resurrection`：覆盖 5 张表级联删除、幂等重删、非法 ID 校验、当前快照及历史备份清理与 `activeIdx` 偏移修正、旧快照 `hydrate_snapshot` 不复活。
2. **`product/app/src-tauri/src/lib.rs`**
   - 在 `generate_handler![]` 注册 `conversation_store::conversation_session_delete` 与 `conversation_store::conversation_deleted_sessions`。

### 顺带记录的关联缺失命令（未阻塞本次删除）
- `session_memory_delete`、`file_history_remove`：在 `A9n()` 中各有独立 `try/catch`，不阻断删除成功路径。
- 同批 0.14.31 前端新增但后端尚未实现的 `conversation_session_fork`、`conversation_transcript_append_batch`、`conversation_window_*` 留待后续按需补齐。

## 四、验证

| 项目 | 结果 |
| --- | --- |
| `cd product/app/src-tauri && cargo test conversation_store` | 16 通过 / 0 失败（含新增 2 项删除与注册单测） |
| `cd product/app/src-tauri && cargo test --lib` | 695 通过 / 0 失败 / 19 ignored |
| `cd product/app/src-tauri && cargo check --lib` | 通过（50 项既有 warning，本改动零新增 warning） |
| `cd product/app && npm test` | 3979 通过 / 0 失败 / 0 跳过 |
| `bash product/recon/run_offline.sh` | 97 文件 / 435 项 ALL GREEN（416 Python + 19 Node） |
| `bash product/scripts/prepare_dist.sh --check` | OK（全补丁链与既有回归 PASS） |

## 五、打包与装包

- `bash product/scripts/install_app.sh build`：成功，构建产物 `product/app/target/release/bundle/macos/OpenLumind.app`（`bundle id ai.openlumind`，签名 `Lumind Local Signing`），随包资源 `{bundled_skills:89, files:1516, knowledge_chunks:2046, resource_version:44514b5e…, tools:144, tools_v2:142}`，浏览器桥协议回归 3/3 通过。
- `bash product/scripts/install_app.sh install && verify`：已覆盖安装到 `~/Applications/OpenLumind.app`，`michael-ide` SHA-256 `1bd05002e7e69af988bc0583b20ee1d672c78c52a9af63d87056532bd1583044`；保留回滚点 `OpenLumind.app.bak-20261205-081444`。
- 装包内核验：已确认 `~/Applications/OpenLumind.app/Contents/MacOS/michael-ide` 包含 `conversation_session_delete` 与 `conversation_deleted_sessions` 命令及对应墓碑/快照清理 SQL。

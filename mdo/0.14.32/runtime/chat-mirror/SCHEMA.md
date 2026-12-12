# chat-mirror（MDO 运行态）

路径：`~/Library/Application Support/ai.devin.ide/chat-mirror/tauri___localhost/`，三个 gzip JSON：

- `open.json.gz`：`{sessions:[{id,name,mode,model,modelGroup,gatewayRouteId,project,memory:{...},pendingSends,modelPrefs,created,updatedAt}], closedSessions:[], activeIdx, savedAt}`
- `closed.json.gz`：`{closedSessions:[{id,name,mode,model,...,memory:{recent,transcript,summaries,fileEvidence,corrections,userLedger},...}], savedAt}`
- `roster.json.gz`：`{ids:[...], activeIdx, closed:[...], savedAt}`

用途：给外部进程/工具读的会话镜像，不依赖 SQLite 解密。含用户会话内容，**不要复制原文**。

## OL 现状

OL 没有 chat-mirror；会话在 `~/.openlumind/` 的 SQLite/JSON 里。

## OL 落点

- 新增 `product/app/src-tauri/src/chat_mirror.rs`：从会话存储导出 `open/closed/roster` 三份 gzip JSON，路径 `~/.openlumind/chat-mirror/`。
- 写入节流 + 原子替换；关闭会话时移到 closed；roster 只存 id/索引，不存正文。
- 测试：两个会话 → roster ids 正确；关闭一个 → open 少一个、closed 多一个；gzip 可解、无明文 token。

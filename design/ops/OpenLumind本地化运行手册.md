---
status: active
verified_at: 2026-12-05
source_of_truth: product/scripts/install_app.sh
---

# OpenLumind 运行手册（v1.0.0）

## 启动与退出

打开 `~/Applications/OpenLumind.app`。桌面壳自动拉起随包网关 `openlumind-brain`，占 `127.0.0.1:8787`。确认托管模式：

```bash
curl -s http://127.0.0.1:8787/health
# 期望 managed:true、runtime_protocol:1
```

退出用菜单「退出 OpenLumind」，进程结束、8787 释放。用 `lsof -iTCP:8787 -sTCP:LISTEN` 确认端口已放开。桌面版不需要 Docker；`product/docker` 只用于单独部署网关，不要和桌面包同时占 8787。

## 模型

正式 v1.0.0 完整前端的模型由随包本地网关注册表代发：用户在应用模型设置里填写云端模型地址、API Key 与模型名，由托管存储同步到本机网关（密钥存于本机 `0600` 文件保险库 `model-credentials.json`，不写进 `localStorage`，也不再走系统 keyring）。聊天请求一律经本地网关（`127.0.0.1:8787`）代发至用户选定的云端上游；窗口左下角显示当前模型。

历史极简 `source-release` 候选（已归档退役）的「客户端直接连云端模型」不是正式包的行为，不要照它操作。

## 会话与搜索

会话列表在左侧，选中可恢复历史消息；长会话先读最后一页，「加载更早的消息」按页补。新对话清空当前视图。消息和工具结果都落 `conversations.sqlite3`（`lc1:` 加密），重启后可恢复。

需要事实或出处时，模型可调用本机 `web_search` / `web_fetch` 工具，由客户端自己出公网；结果作为单独一行显示，随后是最终答复。搜索不经网关。

## 数据位置

- 用户数据：`~/Library/Application Support/ai.openlumind/`（会话库、密钥凭据等）。
- 本地用户级配置：`~/.openlumind/`（规则、习惯、浏览器桥令牌）。
- 应用：`~/Applications/OpenLumind.app`。

## 日志与故障

- 网关 WARN 出现 `MSE pubkey fetch ... 127.0.0.1:8787` 且没有桌面网关时，是没拉起随包网关的预期噪声。
- 窗口时隐时现（页面重建）时不要假设应用退出，重新查窗口；无崩溃报告且进程在就是这种情况。
- 8787 被占时先确认是不是另一个 OpenLumind 实例或源码网关 `openlumind.sh`，不要并行起两个。

## 构建与回归

见 [交付说明](交付说明_OpenLumind.md) 与 [构建与运行状态](../status/构建与运行状态.md)。历史版本（v0.14.7 / 0.14.31 复刻、mdo 对接、docker 网关）的记录已封存于 `design/status/` 带日期的 session log，不代表当前运行方式。

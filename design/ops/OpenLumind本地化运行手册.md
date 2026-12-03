# OpenLumind 运行手册（v1.0.0）

## 启动与退出

打开 `~/Applications/OpenLumind.app`。桌面壳自动拉起随包网关 `openlumind-brain`，占 `127.0.0.1:8787`。确认托管模式：

```bash
curl -s http://127.0.0.1:8787/health
# 期望 managed:true、runtime_protocol:1
```

退出用菜单「退出 OpenLumind」，进程结束、8787 释放。用 `lsof -iTCP:8787 -sTCP:LISTEN` 确认端口已放开。桌面版不需要 Docker；`product/docker` 只用于单独部署网关，不要和桌面包同时占 8787。

## 模型

正式 v1.0.0 完整前端的模型走网关注册表代发：模型在网关里登记（原 workbuddy 模型，密钥在 keyring），窗口左侧底部显示当前模型（如 `openlumind · local`）。切换模型在窗口的模型入口里选已登记的模型；地址、密钥和协议由网关侧管理，不在窗口里填云端地址。

极简 `source-release` 候选的「窗口内填地址 / API Key / 协议、客户端直连」不是正式包的行为，不要照它操作。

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

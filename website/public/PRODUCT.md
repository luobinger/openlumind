# OpenLumind

OpenLumind 的正式桌面窗口是 `~/Applications/OpenLumind.app`。1.0 的核心流程是打开应用、配置自己的模型、流式对话、直接联网搜索、正常退出。会话和模型设置保存在本机，重新打开能继续使用。移动端、支付、钱包和邮件不在 1.0 范围内。

桌面壳负责本机能力和随包网关的生命周期，网关提供本地知识、工具和模型注册表。用户在应用模型设置里填写云端模型地址、密钥与模型名，托管存储将其同步到本地网关注册表（密钥存于本机 `0600` 文件保险库 `model-credentials.json`，不写进 `localStorage` 也不再走 keyring），聊天请求经本地网关（`127.0.0.1:8787`）代发至用户选定的云端模型；搜索和普通网页访问由桌面客户端本机命令直连公网，不经网关。

v1.0.0 基线是完整对齐 0.14.31、复刻完成度约 90% 的版本，界面和功能与图2一致。发布入口是 `product/scripts/install_app.sh build`：由 `prepare_dist.sh` 从固定快照 materialize 出完整前端 `product/app/dist`，再打进正式包；`source-release` 极简前端（其「客户端直连模型」行为）不进正式包。详细入口和基线状态见 [INDEX.md](INDEX.md)。

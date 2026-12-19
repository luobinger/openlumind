# OpenLumind

OpenLumind 的正式桌面窗口是 `~/Applications/OpenLumind.app`。1.0 的核心流程是打开应用、配置自己的模型、流式对话、直接联网搜索、正常退出。会话和模型设置保存在本机，重新打开能继续使用。移动端、支付、钱包和邮件不在 1.0 范围内。

桌面壳负责本机能力和随包网关的生命周期，网关提供本地知识、工具和模型注册表。用户在应用模型设置里填写云端模型地址、密钥与模型名，托管存储将其同步到本地网关注册表（密钥存于本机 `0600` 文件保险库 `model-credentials.json`，不写进 `localStorage` 也不再走 keyring），聊天请求经本地网关（`127.0.0.1:8787`）代发至用户选定的云端模型；搜索和普通网页访问由桌面客户端本机命令直连公网，不经网关。

v1.0.0 基线是完整对齐 0.14.31、复刻完成度约 90% 的版本，界面和功能与图2一致。当前正式前端为 `product/app/src-next/` 纯源码，发布入口是 `product/scripts/install_app.sh build`：先经 `product/scripts/next_acceptance_gate.sh` 检查 `next_acceptance.txt`（当前 `pending`，正式 build/install、build:signed、build-signed.sh 与默认 Tauri beforeBuildCommand 在任何副作用前拒绝，验收后才放行），再执行 `npm run verify:next` 与 `npm run build:next` 生成 `product/app/dist-next/` 并打进正式包；旧补丁链（`prepare_dist.sh`、`frontend-baseline.zip`、`patch_*.py`、`ol_*.js`）与 `source-release/` 极简前端已归档退役，不进正式包。已装包状态、回滚点与源码差集统一以 [current.json](design/status/current.json) 为准。详细入口和基线状态见 [INDEX.md](INDEX.md)。

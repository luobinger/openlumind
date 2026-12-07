---
status: active
verified_at: 2026-12-07
source_of_truth: design/status/current.json
---

# OpenLumind 交付说明（v1.2.0）

## 产品范围

OpenLumind 是 macOS 桌面应用，正式窗口 `~/Applications/OpenLumind.app`，版本 `1.2.0`（实时已装 SHA 见 [current.json](../status/current.json)），标识 `ai.openlumind`，签名 `Lumind Local Signing`。核心链路覆盖打开、配置模型、流式对话（含研究前置双层门控）、本机检索与退出恢复；移动端、支付、钱包、邮件不在范围内。

用户在应用模型设置里填写云端模型地址、密钥与模型名，托管存储将其同步到本地网关注册表（密钥存于本机 `0600` 文件保险库 `model-credentials.json`，不写进 `localStorage`）；聊天请求经本地网关（`127.0.0.1:8787`）代发至用户选定的云端模型。搜索和网页访问由客户端本机命令出公网，不经网关。会话和消息落本机 AppData 的 `conversations.sqlite3`，重启可恢复。

## 组成

| 部分 | 位置 | 作用 |
|---|---|---|
| 桌面壳 | `product/app/src-tauri` | 本机命令、会话库、随包网关生命周期 |
| 正式前端 | `product/release/frontend-baseline.zip` → `prepare_dist.sh` | 从固定快照 materialize 出完整前端 `product/app/dist`（v1.2.0 完整前端基线） |
| 随包网关 | `openlumind-brain` | 本地知识、工具、模型注册表；启动时占 127.0.0.1:8787 |
| 浏览器桥 | `openlumind-browser-host` + MV3 扩展 | 随包发布，注册到本机 Chrome profile |
| 自动化侧车 | `automation-server` | 本机自动化能力 |

`product/app/source-release` 极简候选和旧 `product/app/src` 只作历史/测试实现，不进入正式发布链，也不打开它们的产物。

## 构建与安装

```bash
bash product/scripts/install_app.sh build     # 产出 release 包，不覆盖已装应用
bash product/scripts/install_app.sh install   # 备份后覆盖 ~/Applications/OpenLumind.app
bash product/scripts/install_app.sh verify    # 身份 / 签名 / 侧车 / 随包资源校验
bash product/scripts/install_app.sh rollback  # 从最新备份回滚
```

`build` 调 `prepare_dist.sh` 从固定快照生成完整前端 `app/dist`，用默认 `tauri.conf.json` + `tauri.browser-bridge.conf.json` 打包；随包网关、浏览器桥和签名保持原样。备份命名 `OpenLumind.app.bak-<时间戳>`。

## 运行与校验

打开应用后网关自动拉起，`/health` 返回 `managed:true`。退出用菜单「退出 OpenLumind」，进程结束并释放 8787。同一台机器不要并行跑另一个占 8787 的网关入口；桌面版不依赖 Docker。

```bash
bash product/recon/run_offline.sh
cd product/app && npm test
```

当前交付基线与最新校验数字以单一事实源 [current.json](../status/current.json) 和 [构建与运行状态](../status/构建与运行状态.md) 为准（历史快照不再在本页重复硬编码）。发布链契约见 [开发手册 02](../development/02_源码基线与构建运行.md)；极简前端接管导致界面退化、已回滚到完整基线的经过见 [界面基线校正](../archive/sessions/session_log_2026-12-03_界面基线校正.md)。

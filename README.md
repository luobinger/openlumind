# OpenLumind

> **项目状态：已暂时封存（2026-12-25）**。不再继续开发、验收、安装或发布。封存总结、架构沉淀、踩坑教训与重启指南见 [ARCHIVE.md](ARCHIVE.md)，实时交接状态见 [HANDOFF.md](design/status/HANDOFF.md) 与 [current.json](design/status/current.json)。

OpenLumind 是一个 macOS 桌面应用。正式窗口是 `~/Applications/OpenLumind.app`，应用自己启动并回收随包网关。用户在应用里配置自己的云端模型 API，由随包本地网关注册表代发（密钥存于本机 `0600` 文件保险库）；搜索和普通网页访问由客户端本机命令直接联网。桌面版不需要 Docker 或另起后台服务。

从 [开发索引](INDEX.md) 进入。桌面壳在 `product/app/src-tauri`，网关在 `product/local_brain_gateway`。当前发布基线为 **v1.2.0**（在完整对齐 0.14.31 的界面基础上合入调研前置行为双层驱动与可选 REA 取证模块；实时已装 SHA 与回归数见 [current.json](design/status/current.json) 与 [HANDOFF.md](design/status/HANDOFF.md)）：正式前端为 `product/app/src-next/` 纯源码，经 `npm run verify:next` 与 `npm run build:next` 生成 `product/app/dist-next/`，再由 `install_app.sh build` 加壳和随包网关打包；旧补丁链（`prepare_dist.sh`、`frontend-baseline.zip`、`patch_*.py`、`ol_*.js`）与 `source-release/` 已归档退役，旧 `product/app/src` 只承载历史源码测试。

```bash
bash product/scripts/install_app.sh build   # 当前 next_acceptance.txt=pending，正式入口在任何副作用前拒绝
bash product/scripts/install_app.sh verify
bash product/recon/run_offline.sh
```

正式入口共用 `product/scripts/next_acceptance_gate.sh`：`next_acceptance.txt` 当前保持 `pending`，未完成真实桌面端验收前 `install_app.sh build/install`、`build:signed`、`build-signed.sh` 与默认 Tauri `beforeBuildCommand` 都会在副作用前拒绝；隔离 Next 配置检查用 `bash product/scripts/build_next_app.sh --dry-run`。`build` 只生成包，不覆盖安装中的应用。源码网关的开发入口是 `openlumind.sh`；可选容器仅用于单独部署网关。同一台机器不要同时用两个入口占用桌面包的 8787 端口。

旧参考、取证和上游对照已退出开发口径；外部归档仅供保存。日常构建、运行和产品验收不得依赖归档路径或上游样本。正式窗口使用 `src-next/` 纯源码前端（`dist-next/` 构建产物），旧补丁链与 `source-release/` 极简前端均已退役归档，不再作为正式发布入口。

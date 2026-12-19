# OpenLumind 产品代码

`app/src-tauri` 是桌面壳，`local_brain_gateway` 是本地网关，`openlumind_browser` 是浏览器桥。`server/prompts` 和 `server/knowledge` 是当前运行资源，源码网关不读旧源码快照。桌面包自己管理随包网关，不需要 Docker。

正式前端为 `app/src-next/` 纯源码，`scripts/install_app.sh build` 先经 `scripts/next_acceptance_gate.sh` 检查 `scripts/next_acceptance.txt`（当前 `pending`，正式 `build`/`install`、`build:signed`、`build-signed.sh` 与默认 Tauri `beforeBuildCommand` 在任何副作用前拒绝），放行后跑 `npm run verify:next` 与 `npm run build:next` 生成 `app/dist-next/`，再构建签名包；隔离 Next 配置检查用 `bash scripts/build_next_app.sh --dry-run`。旧补丁链（`release/frontend-baseline.zip`、`scripts/prepare_dist.sh`、`patch_*.py`、`ol_*.js`）与 `app/source-release/` 已归档至 `design/archive/`，不再参与构建；原有 `app/src` 仍承载旧界面的测试，不能当作正式界面。

`recon/run_offline.sh` 运行无需桌面 UI 和真实模型凭据的产品回归；目录名是历史遗留，里面仍有运行协议代码和真实产品测试。纯历史对照已退出日常检查。外部归档不参与构建。

安装、回滚和产品范围见 [开发索引](../INDEX.md)。

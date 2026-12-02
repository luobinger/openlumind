# OpenLumind 产品代码

`app/src-tauri` 是桌面壳，`local_brain_gateway` 是本地网关，`openlumind_browser` 是浏览器桥。`server/prompts` 和 `server/knowledge` 是当前运行资源，源码网关不读旧源码快照。桌面包自己管理随包网关，不需要 Docker。

`release/frontend-baseline.zip` 是过渡期固定前端输入。`scripts/prepare_dist.sh` 校验 SHA-256 后生成 `app/dist`，并接入 `release/frontend` 和 `release/managed_bootstrap`；`scripts/install_app.sh build` 构建签名包。原有 `app/src` 仍承载旧界面的测试，不能当作正式界面。

`recon/run_offline.sh` 运行无需桌面 UI 和真实模型凭据的产品回归；目录名是历史遗留，里面仍有运行协议代码和真实产品测试。纯历史对照已退出日常检查。外部归档不参与构建。

安装、回滚和产品范围见 [开发索引](../INDEX.md)。

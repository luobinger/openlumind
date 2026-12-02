# OpenLumind

OpenLumind 是一个 macOS 桌面应用。正式窗口是 `~/Applications/OpenLumind.app`，应用自己启动并回收随包网关。模型使用用户在应用里选择的 API；搜索和普通网页访问仍正常联网。桌面版不需要 Docker 或另起后台服务。

从 [开发索引](INDEX.md) 进入。桌面壳在 `product/app/src-tauri`，网关在 `product/local_brain_gateway`，源码前端在 `product/app/source-release`。正式打包先由 `source-release` 编出 `product/app/dist-release-source`，再加壳和随包网关；不再 materialize 固定快照。旧 `product/app/src` 仍承载历史源码测试，不能用它替换正式窗口。

```bash
bash product/scripts/install_app.sh build
bash product/scripts/install_app.sh verify
bash product/recon/run_offline.sh
```

`build` 只生成包，不覆盖安装中的应用。源码网关的开发入口是 `openlumind.sh`；可选容器仅用于单独部署网关。同一台机器不要同时用两个入口占用桌面包的 8787 端口。

旧参考、取证和上游对照已退出开发口径；外部归档仅供保存。日常构建、运行和产品验收不得依赖归档路径或上游样本。正式窗口的前端已由维护中的源码接管，固定快照只留在 `product/release` 作历史基线，不再进入发布链。

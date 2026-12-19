# OpenLumind 运维与发布手册（L3）

> 本目录存放可直接按步骤执行的构建、安装、运行校验与回滚手册；实际命令最终以 `product/scripts/` 下脚本实现为准。

- [发布与回滚清单.md](发布与回滚清单.md)：`install_app.sh build/install/verify/rollback` 标准操作清单（构建走 `src-next/` -> `dist-next/` 纯源码链；正式入口共用 `next_acceptance_gate.sh`，`next_acceptance.txt` 为 `pending` 时 `build`/`install`/`build:signed`/`build-signed.sh`/默认 Tauri `beforeBuildCommand` 在任何副作用前拒绝；注意：**禁止未经用户明确指令自动执行 `install`**）。
- [OpenLumind本地化运行手册.md](OpenLumind本地化运行手册.md)：桌面包启停、`127.0.0.1:8787` `/health` 校验与本地数据/权限排查步骤。
- [交付说明_OpenLumind.md](交付说明_OpenLumind.md)：v1.0.0 产品范围、打包形态与非范围声明。

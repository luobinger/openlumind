# OpenLumind — 工作目录说明

OpenLumind 是现在这份产品。要看、要装的是 `~/Applications/OpenLumind.app`。开发改的是它这条线上的壳（`product/app/src-tauri`）和网关（`product/local_brain_gateway`），界面用现在这份 `product/app/dist`，不把 `product/app/src` 编进去。`product/app/src` 是旧界面源码，留在仓库里，退出默认打包。

Mr. Day One 出大版本时可以逆向，只为挑值得借鉴的行为，再用我们自己的壳和网关写进这个包。不换它的安装包，不刷它的模块名单。`reference/`、`product/recon`、案例本和旧交接是当时的记录，不改写成今天的说法，也不删。

> **接手先看：[INDEX.md](INDEX.md) = 全项目总索引 / 交接指南；[MANIFEST.md](MANIFEST.md) = 全量文件清单（自动生成）。**

工作目录按**内容性质**分成三个区，另有三个顶层入口脚本：

```
10.openlumind/
├── README.md                 ← 本文：目录说明与入口
├── INDEX.md                  ← 全项目总索引 / 交接指南（给接手的 agent）
├── MANIFEST.md               全量文件清单（git 跟踪 + 在办，自动生成）
├── PRODUCT.md                产品定义（是什么、和官方的关系、交付口径）
├── docker-compose.yml        本地网关容器（唯一定义处，构建上下文指向 product/）
├── build_app.sh              编旧界面（Vite 编 product/app/src），不要用来打要打开的包
├── run_app.sh                跑 Tauri dev，同样走旧界面，不要开给用户看
├── openlumind.sh             起本地大脑网关（宿主直跑，非容器）
│
├── product/                  【项目内容】可运行的产品与重建代码
├── design/                   【设计内容】设计/逆向/方案/状态/案例本（只有文档与证据，无运行代码）
└── reference/                【样本参考】官方发行的安装包原件（只读，不进 git）
```

判断一个文件该放哪：**能跑、能构建、被产品加载 → `product/`；解释为什么这样设计、证据是什么 → `design/`；别人给的原始物件 → `reference/`。**

## product/ — 项目内容

| 目录 | 是什么 | 关键入口 |
|---|---|---|
| `app/` | 客户端。要打开的界面在 `dist/`（已打好的当前界面）。`src/` 是旧界面，`src-tauri/` 是现在这份壳 | `product/scripts/install_app.sh`；不要用 `build_app.sh` 或 `build_source_frontend.sh` 打给用户看的包 |
| `local_brain_gateway/` | 本地「大脑」网关（FastAPI）：提示词装配、工具注入、知识 RAG、MSE 加解密、自定义模型路由、客户端遥测落盘 | `gateway.py`、`run_local.sh`、`recon/localapi2/` 守卫 |
| `recon/` | 逆向重建物与守卫测试：每个模块一个批次目录（`desktop2/`、`media2/`、`browser_v3/`…），`run_all.sh` 一键全跑 | `recon/run_all.sh` |
| `openlumind_core/` | 能力覆盖注册表，125 个官方模块的 V0–V3 分级主索引 | `CAPABILITY_MATRIX.md`、`capabilities.py` |
| `openlumind_browser/` | 浏览器桥：Chrome 扩展 + native messaging 宿主 | `native_host.py`、`extension/` |
| `scripts/` | 构建/运维/取证工具（身份隔离、扩展安装、窗口截图、模型注册表 CLI…） | `ls scripts/` |
| `docker/` | 网关镜像定义 | `docker/local_brain/Dockerfile` |
| `runtime/` | 网关运行时数据（自定义模型注册表、MSE 密钥、遥测 sink），**不进 git** | `runtime/local_brain/` |
| `logo/` | 品牌资产（图标/启动图源文件） | `logo/01_icon/` |
| `server/`、`ide/` | 官方服务端与官网源码副本（对照用；`app/` 的测试会读 `server/` 的规格文件，两者必须同级） | — |
| `sources/` | 官方源码基线快照（0.14.7 / 0908），容器构建的提示词与知识来源，**不进 git** | — |

三条命令覆盖日常：

```bash
bash product/recon/run_all.sh                    # 全量守卫测试（96 文件 / 398 断言 / 19 node）
bash product/recon/run_offline.sh                # 不依赖运行态的子集（CI 跑这个：78 文件 / 337 + 19 node）
bash product/scripts/prepare_dist.sh             # 让现在这份 app/dist 可构建（补丁+校验，幂等）
bash product/scripts/install_app.sh build        # 打现在这个包：当前界面 + 壳 + 随包网关
# 要看的是 ~/Applications/OpenLumind.app。不要跑 build_app.sh 或 build_source_frontend.sh。
```

## design/ — 设计内容

只有文档与证据，没有可执行产物。索引见 [`design/README.md`](design/README.md)。

| 子目录 | 放什么 |
|---|---|
| `architecture/` | 设计方案：大脑本地化、自定义模型模块、浏览器桥、提示词/知识注入、一致性边界、增量追踪 |
| `reverse/` | 逆向结论与证据：加密（lc1）、协议（MSE/browser_ext/gateway_route）、模块差分与缺口、运行时数据字典、真实客户端抓包契约、云端资产盘点 |
| `ops/` | 运行手册与交付说明（怎么装、怎么跑、怎么接模型） |
| `status/` | 进度主索引、会话日志、交接文档、运行态验证记录 |
| `casebook/` | 逆向案例本：`case.json`（目标/证据/结论）、`hypotheses.md`（H-0001…）、`symbols.md`、`timeline/`（27 版时间线）、`cloud2/`（云端资产快照）、`notes/` |

## reference/ — 样本参考

`reference/installers/` 保存官方 0.14.31 的五个发行包（dmg / exe / AppImage / deb / rpm），只作样本与差分来源，`.gitignore` 排除。

## 约定

- 所有脚本按「自己所在目录」定位仓库，不写死绝对路径；移动目录后先跑 `bash product/recon/run_all.sh`。
- 容器构建上下文是 `product/`，忽略规则在 `product/.dockerignore`；`docker-compose.yml` 留在根目录作为唯一入口。
- 提交纪律：单独跑测试 → exit 0 → 全量绿 → 才提交；变异验证前先断言目标文本存在。
- 设计文档里的命令都已按新路径书写（`product/...`）；文档互链用相对路径。

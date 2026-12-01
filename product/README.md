# product/ — 项目内容（可运行的产品与重建代码）

这个目录里的东西**能被构建、被运行、被测试**，或者被它们加载。设计与证据不在这里，在 [`../design/`](../design/README.md)。要打开的界面是 `app/dist`，`app/src` 是旧界面，不进默认打包。

## 地图

```
product/
├── app/                    客户端（Tauri v2 + React）
│   ├── src/                前端源码（0.14.7 基座）
│   ├── src-tauri/          Rust 后端（命令面、IPC、本地能力）
│   ├── dist/               官方 0.14.31 前端产物 + 注入补丁（运行形态）
│   └── test/              前端逻辑测试（npm test；部分用例读 ../server 规格文件）
├── local_brain_gateway/   本地「大脑」网关（FastAPI）
│   ├── gateway.py          /v1/* 转发 + MSE 中间件 + 可选流量记录器
│   ├── local_api.py        /api/* 本地面（登录、模型、心跳、遥测落盘）
│   ├── brain.py            提示词装配、工具注入、知识 RAG、子代理人格、预算
│   ├── mse_server*.py      MSE 通道（P-384 ECDH + HKDF-SHA384 + AES-256-GCM）
│   └── run_local.sh        宿主直跑入口（容器入口见 docker/）
├── recon/                  逆向重建物与守卫测试（一个模块一个批次目录）
│   ├── run_all.sh          全量一键跑（当前 87 文件 / 345 断言 / 19 node）
│   ├── mse/ protocol/      线协议与加密通道
│   ├── browser_ext/ browser_v3/ handoff/  浏览器簇
│   ├── desktop2/ media2/ sync2/ guard2/ remote2/ git2/ git3/   批处理簇
│   ├── localapi2/ capture2/               本轮新增：真实客户端契约与流量记录
│   └── appui/              运行态 UI 取证截图
├── openlumind_core/        125 个官方模块的 V0–V3 能力矩阵
├── openlumind_browser/     浏览器桥：MV3 扩展 + native messaging 宿主
├── scripts/                构建/运维/取证工具
├── docker/                 网关镜像（local_brain/Dockerfile）
├── runtime/                网关运行态数据（council: custom-models.json / mse 密钥 / sink/）
├── logo/                   品牌资产
├── server/ ide/            官方服务端与官网源码副本（对照用，app/ 测试读它）
└── sources/                官方源码基线快照（容器构建的 prompts/knowledge 来源，不进 git）
```

## 常用命令

```bash
# 全量守卫测试（在仓库根执行）
bash product/recon/run_all.sh

# 本地网关：容器（推荐，常驻）
docker compose up -d local-brain          # 127.0.0.1:8787
# 本地网关：宿主直跑（开发用）
bash product/local_brain_gateway/run_local.sh

# 客户端构建 / 开发运行
bash build_app.sh
bash run_app.sh

# 单个模块测试
product/local_brain_gateway/.venv/bin/python product/recon/localapi2/test_local_api_shapes.py

# 让 app/dist 变成“可构建”（三个补丁 + bootstrap + 五道校验；幂等）
bash product/scripts/prepare_dist.sh          # --check 只校验

# 不依赖任何运行态的子集（CI 跑的就是它：72 文件 / 304 断言）
bash product/recon/run_offline.sh

# 覆盖度复算（矩阵由它生成，别手改）
python3 product/openlumind_core/recount.py --markdown
```

## 两条硬约定

- **相对定位**：脚本一律按 `dirname $0` 找仓库根，不写死绝对路径；把整个 `product/` 挪走也能跑（容器构建上下文就是 `product/`，忽略规则在 `product/.dockerignore`）。
- **改代码前先看守卫**：`recon/*/test_*.py` 是「缺陷形状」的钉子。修 bug 先让测试红，再让全量绿；变异验证前先断言目标文本存在。

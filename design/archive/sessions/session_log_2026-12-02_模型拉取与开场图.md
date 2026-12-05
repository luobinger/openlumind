# 模型拉取与开场预览图（2026-12-02）

## 经服务器转发时「拉取模型」失败

用户截图里选的是「OpenAI 兼容 + 经服务器转发」，点「拉取模型」后显示红字「连不上：网关没问到这家」。

根因在请求合同：当前发行界面的 `tVe` 调用 `POST /api/byo/relay-fetch`，JSON 里带 `base_url`、`method:'GET'`、`url`、`headers`、`body:null`、`timeout_secs`，期望 `status` 与 `body` 两个字段；本地网关没有这个路由，catch-all 回了 `{"ok":true,"local":true}`。界面把外层 HTTP 200 当作成功，但解析后没有模型，于是报「没问到这家」。

修复在 `product/local_brain_gateway/gateway.py`：新路由只接受托管会话、GET、指向给定 HTTPS 地址的 `/models` 或 `/v1/models`，转发时只带模型列表需要的请求头，限制响应大小，返回原生 `status/body`。其它路径（界面会探测的可选计费/分组接口）返回内层 404，不把网关变成任意 URL 代理。

`product/recon/managed_bootstrap/test_relay_discovery.py` 与 `release_discovery.mjs` 从发布包中取真实传输和解析代码，连接隔离的托管 ASGI 网关，Mock 只替换上游 HTTP 连接。基线退出 1，修复后 `PASS / KILLED 2/2 passed`。新的 release 包内网关实测请求 OpenCSG 的模型目录：HTTP 200、23 个模型，包含 `deepseek-v4.1-flash-1017`。没有保存用户密钥。

## 首次选布局缺图

用户截图里三张卡片只有问号。`layout-picker-*.js` 实际引用 12 张本地 `/assets/*-light|dark-zh|en.webp`，原 `product/app/dist` 一张也没有。图片取自参考页 `https://mrday.one/app/assets/`，与组件中的文件名逐一对应；12 张均为 1024×640 WEBP 且可解码，存放在 `product/recon/frontend_extract/layout-previews/`。

`prepare_dist.sh` 现在在应用补丁时拷贝 12 张图，并在 `--check` 下逐字节核对，缺图会报错；本次在拷贝前实测 `--check` 报 `layout-picker: missing or changed preview ...`。发布组件在浏览器里加载后，三张卡片均从本地 `dist/assets` 解码为 1024×640。参考页只用来取原图，不改客户端来源口径。

## 安装到应用目录（用户确认后执行）

1.0 五步验收口径完成后，除已装包外又构建了一版正式 `1.0.0` release 包：三处版本均为 `1.0.0`，包内 `CFBundleShortVersionString` 同为 `1.0.0`，签名、网关资源和 12 张预览图全部通过；快进合并 `main` 前不替换当前安装。

用户确认替换的上一版包在 `/Applications/OpenLumind.app`（`michael-ide` SHA-256 `1751de97…`）。安装后核对：bundle id `ai.openlumind`、签名 `Lumind Local Signing`、`codesign --verify --deep --strict` 通过；网关 `--check-resources` 返回 1345 文件 / 2046 知识块 / 142 工具；12 张预览图全部嵌入安装包的 `michael-ide`。从该路径启动后，进程 `65007` 在运行、`/health` 返回 `managed:true`、`status:ok`。旧版安装包里 0/12 张图，新版 12/12，两项修复同时生效。

## 发布到 GitHub（独立快照）

独立发布快照 `.mrdayone/outputs/openlumind-snapshot` 从 `d9aebd1` 更新到 `1.0.0` 并推送到 `https://github.com/luobinger/openlumind.git`。HTTPS 被本机代理拦（要用户名），改用 SSH remote `git@github.com:luobinger/openlumind.git`；远端 `main` 从 `4b81227` 快进到 `5d1166a`，只推快照自身两笔，不继承开发历史。快照是完全自包含的精简实现（网关 88 行改 135 行，非开发版 758 行的镜像），本次同步三处版本号、按快照风格移植的 `/api/byo/relay-fetch`（保留 HTTPS/路径白名单/令牌不透传/大小上限，不带捕获中间件）和 README 能力边界。

用快照自身复验：`build_brain.py` 从快照源码构建出侧车（SHA-256 `be837a7c…`），`smoke_gateway.py` 全程通过（授权证明、401、空注册表、模型注册、JSON/SSE 转发、父进程关闭）；relay 五类安全边界（非 HTTPS、非模型路径、令牌透传、非 GET、无令牌 401）逐条通过。扫描快照 149 个受跟踪文件，`ai.rs:893` 的 "system prompt" 命中的是行为描述注释、不是提示词原文，属误报；提示词与工具目录本就返回空。本地开发仓库的 `main`/`feat` 合并在 `fbe3c78`，与快照是两条独立历史。

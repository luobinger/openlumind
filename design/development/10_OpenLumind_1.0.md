# 10 OpenLumind 1.0

2026-12-01 定的执行合同。01 到 09 仍是背景：架构、两条构建链、网关、补丁清单都以那些文档为准。和本文冲突时，1.0 的范围、版本号和「先对齐官方再开发」以本文为准。09 的补丁迁移机制继续用，目标收成下面这五步，不再把 125 个模块补齐当成入场条件。

## 1.0 是终点，不是今天

今天能打开的包是基线，不是 1.0。界面是现在这份 `product/app/dist`，发布走 `install_app.sh`。五步还没在这个窗口里做完，所以版本号先不动。

1.0 完成是指下面五步都在现在这个包里做到。现在这个包就是 `~/Applications/OpenLumind.app`，界面是 `product/app/dist`，不是 `product/app/src` 编出来的旧窗口：

1. 打开应用，壳拉起随包网关，`/health` 是托管模式。
2. 设置里能保存一组云端地址、密钥和模型名。密钥不回显，地址不能填 `127.0.0.1:8787`。
3. 用这组模型发出一条流式对话，正文出现在窗口里。
4. 搜索由客户端自己出公网，不走网关，也不收成只能连模型地址。
5. 菜单退出后进程结束，8787 放开。窗口若再滑出屏幕，拉回必须在现在这个包里。

五步都过之前，`product/app/package.json` 的 `version` 保持 `0.14.7`。过了再改成 `1.0.0`。数字先改、发布链还是官方包，看起来像已经发过版。

## 源码

只改这四块：

| 块 | 路径 |
|---|---|
| 界面 | `product/app/dist`（现在这份，不编 `product/app/src`） |
| 壳 | `product/app/src-tauri` |
| 大脑 | `product/local_brain_gateway` |
| 提示词、知识、技能 | `product/server` |

`product/app/src` 是旧界面源码。留在仓库里，退出默认打包，不删。要打开的界面是已经在 `product/app/dist` 里的这份。

工作区继续开在仓库根 `/Users/luobinger/projects/10.openlumind`。不新建项目目录，不把窗口切进 `product/`。构建入口和 `docker-compose.yml` 都在根上。

## 基线

分支留在 `feat/local-client-runtime`。写本文时，这次提交之前的代码尖端是 `5336954`，`main` 也指着它。早先交接说 main 落后、工作区里还有没提交的运行时，已经不对：随包网关和本地运行时在 `5336954` 里。

基线是打在包含本文这次提交上的标签 `openlumind-baseline`。不把「当前工作区」当成基线。`reference/` 里的原件不进这次提交。装好的 `~/Applications/OpenLumind.app` 就是现在要看的版本，不是回滚包。五步做完再把这条分支合进 `main`。

## 怎么打这个包

要打开的包走 `install_app.sh`：现在这份 `product/app/dist` 加已经打上的补丁，再加壳和随包网关。这条是默认打包。不再往这条上加新的界面补丁；新行为写进壳和网关。

`build_source_frontend.sh` 和根上的 `build_app.sh` 编的是 `product/app/src`，打出来是旧界面。不跑，也不打开它们的产物。官方打包文件、`reference/` 里的原件先留着，不删。删了现在这份界面就编不回这个包。

## 官方新版本

以后按 OpenLumind 自己的路线改现在这个包。Mr. Day One 出大版本时可以逆向，只为看哪些行为值得借鉴，再用我们自己的壳和网关写进 `~/Applications/OpenLumind.app` 这条线。不把它的新安装包换进来，不刷它的模块名单，也不为了跟着它改已经定过的边界。

## 明确不做

- 不把官方二进制里的 125 个模块补进壳里当完工条件。壳里现在没有、产品又用不到的模块留在 `product/recon`。用到某一个，再写进壳，并且接到界面上。
- 不做移动端、支付、钱包、邮件。
- 不追求和官方 0.14.31 的全部界面一致。也不把旧界面源码编出来当现在这个窗口。
- 不把仓库里的旧产品名、旧包名从 `reference/`、`design/` 的记录、许可证、git 历史和官方打包文件里抹掉。那些是来历。用户看得见的新界面、新安装包名、新写的文档用 OpenLumind。可执行文件名和 `package.json` 的包名仍是旧的。改名单独做，不夹在这五步里，也不做一次全库替换。

## 顺序

1. 把本文打成标签 `openlumind-baseline`。运行时已经在 `5336954`，不再单独提交。
2. `install_app.sh build` 打出的仍是现在这个包：`product/app/dist` 加壳加随包网关。不跑 `build_source_frontend.sh`。
3. 按五步做进现在这个包的壳和网关，做完一步再做下一步。对照的就是 `~/Applications/OpenLumind.app`，不编 `product/app/src`，也不在界面打包文件上再打补丁。
4. 五步都过，`version` 改为 `1.0.0`。默认安装仍是现在这条：`product/app/dist` + 壳 + 随包网关。
5. 再把这条分支合进 `main`。

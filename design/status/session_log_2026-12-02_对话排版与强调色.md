# 对话排版与强调色（2026-12-02）

## 目标

用户给了两张参考图：当前对话输出"非常拥挤、色彩单调"，要求强调色改成 `#d97757`，正文要有层次（字号阶梯、留白、颜色分类），并且浅色模式下也要保持。

## 先摸清的基线

`product/app/dist` 是逆向解包的官方前端，界面由两套样式叠加：

- `app-CQ06crGr.css`：基础层。assistant 正文 13.5px / 1.7、段距 9px、h2 只比正文大 1.5px、内联代码是灰底。
- `ui-font-*.css`：v2 皮肤层。用 `:root[data-ui-mode=desktop][data-desk-skin=v2] .msg.assistant .msg__body>.agent-seg>h2` 这类 6 类选择器把标题定在 20/17.5/16px，正文 15px / 1.8。

第一版覆盖表只写了 `.msg__body h2`，实测 h2 停在 16.5px——被皮肤层压住。最后用 `:root:root` 前缀（相同结构、多两个伪类）把皮肤一并盖掉，实测才拿到 19px。

强调色也不止一个变量：`--accent` 之外还有 `--accent-solid`、`--accent-on`、`--accent-soft`，用户气泡的渐变终点还写死了 `#0a6fe0`。另外 dist 的 CSS 里共替换了 102 处 `#1a73e8` 及其透明度变体（首轮 101 处，补上 `!important` 边界后再替换 1 处）（设置面板、登录页、思考标题、焦点环），只换变量会留下橘蓝混搭。

## 改了什么

新增 `product/recon/frontend_extract/ol-theme.css`（可读源文件，不是手改压缩 CSS）：

- 亮/暗两套变量：`--accent:#d97757`，实底按钮用 `--accent-solid`（亮 `#bc5a37`、暗 `#c4643f`）；`--accent-on` 亮色白字、暗色深棕 `#1c110c`，不能把亮色白字的对比度描述套到暗色；
- 正文 15px / 1.88，段距 1.08em，列表项 0.45em；
- 标题 22 / 19 / 16.5px，上间距 30 / 28 / 22px；
- 内联代码橘色淡底 + 加深字（亮 `#a94b27`、暗 `#ecab8a`），代码块加边框和圆角；
- 用户气泡渐变终点换成 `--accent-solid`，去掉蓝色尾巴。

新增 `product/recon/frontend_extract/patch_accent.py`：把 dist CSS 里的 `#1a73e8` 换成 `var(--accent)`，8 位 hex 折成 rgba。带 `--check`，残留即非零退出。

`product/scripts/prepare_dist.sh` 加两步（幂等）：拷贝 `ol-theme.css` 并在 `</head>` 前挂 link；跑 accent sweep。`--check` 模式同时校验主题文件一致、link 存在、无蓝色残留。

## 怎么验的

| 检查 | 实测 |
|---|---|
| `prepare_dist.sh` apply → check | 两次都 OK；accent sweep 先替换 101 处，补扫 1 处，最终扫描无残留 |
| 预览页注入真实 DOM（`.msg.assistant > .msg__body > .agent-seg`） | 正文 15px / line-height 28.2px；h2 19px、颜色 `#1b1917`；h3 16.5px；p margin 16.2px；li 6.75px；首元素 margin-top 0 |
| 暗色变量 | `--accent #d97757`、`--ol-heading #f2ede8`、代码 `#ecab8a`、正文 `#d6d6d6`、底 `#0f0f10` |
| 全 css 残留扫描 | 无 `#1a73e8`；仅"桌面版"外链保留深蓝 `#1e3a73`（对比度考虑） |
| `install_app.sh build` + `install` | 签名、bundle id、brain 资源检查全过 |
| 真实应用 | `~/Applications/OpenLumind.app` 启动，浅色与深色各截一张：浅色正文松、代码橘色；深色正文亮灰、工具行暗灰、代码 `#ecab8a` |

## 后续与范围

本轮仅验证主题与排版，未覆盖整轮会话重启恢复；后续用户报告的逐段操作栏问题及修复见[整轮会话恢复日志](session_log_2026-12-02_整轮会话恢复.md)。浏览器测试内容是临时注入的排版样本，不等于真实消息流程验收。

代码随 `feat/local-client-runtime` 本轮提交归档；不合并 main，不推送远端。

# 会话日志：长任务里图片变占位框、回复被打断（2026-12-01 晚）

> 用户报「openlumind 在运行中频繁出现这种情况」，两张截图：恢复出来的消息里图片是
> 「图片太大，重启后没有保留」的空框，消息底部是「生成到这里被打断了」。
> 本轮查清是同一条链上三个体积上限在互相踩，改掉其中最贵的那一处，并重新打包。

## 1. 根因

两句话都来自流式草稿恢复机制（`product/app/src/agent/draft-recovery.js`）：

- `SHED_MEDIA_SRC`（第 56 行附近）生成一个写着「图片太大，重启后没有保留」的 SVG，替掉 `<img>`。
- `markRecoveredMessage` 的默认 label 是「生成到这里被软件重启打断」；
  用户截图底部那句是 i18n 表里的 `pageEnd.line.unknown`——**系统没给出原因的打断**。

链条：

1. 流式期间每 3 秒把在途 `.msg` 克隆成静止 HTML 落盘（Rust `stream_draft_snapshot`）。
2. 这份 HTML 超过 `LIVE_HTML_MAX_CHARS = 2_000_000` 就先调 `shedInlineMedia`，把 data URL 图
   换成占位；还超再 `shedLargestBlocks` 收工具卡展开区。
3. 一轮长任务里 AI 连着截图校验页面，每张截图是几百 KB 到几 MB 的 data URL，2MB 很快撞上。
4. 这一轮如果被打断（重启 / 界面进程被结束），恢复时塞回去的是那份**已经 shed 过**的快照——
   图就永久变成占位框。

同一份 base64 还压着另两处：

| 位置 | 上限 | 实测 |
|---|---|---|
| 流式快照 | 2,000,000 字符 | 触发 shed 的直接原因 |
| localStorage 会话镜像 | WKWebView 约 5MB | sqlite 5.0MB + wal 5.8MB，两个会话键 3,500,400 + 905,012 字节，已顶满并弹过「浏览器本地存储已满」 |
| WebView 进程内存 | 系统给界面的上限 | 本轮实测 WebContent 1.1GB |

## 2. 改了什么

思路：三处的重量是同一份像素，在**图片进入 DOM 的那一刻**压一次，三处一起降。
没有改 dist 里那个混淆的主 chunk（字符串索引表，改了不可维护），改的是
每次重建都会重新拷进 dist 的 `ol_bootstrap.js`。

### 2.1 运行时（真正生效的一处）

`product/recon/frontend_extract/ol_bootstrap.js` 加两个 IIFE：

- **媒体体积闸**：`MutationObserver` 扫新增节点里的 `<img>`，src 是 `data:image/*` 且超过
  320KB 的，用 canvas 就地重编码成 JPEG（长边 1600、质量 0.72），换掉 `src` 并记
  `data-slim="<原长度>"`。没解码完的图挂一次 `load` 再来；本身就是小图的不动。
  DOM 里没有大 base64 了，克隆出去的快照自然不超限，`shedInlineMedia` 不会触发。
- **配额兜底**：包一层 `Storage.prototype.setItem`。原样写失败时，只把超长的内嵌 base64
  换成一句「（图片太大，本地应急副本未保留）」再重试一次——文本、工具结果、会话结构照常保留，
  不再整份历史写不进去。

`product/scripts/prepare_dist.sh` 增加两条守卫：bootstrap 里必须有 `__olMediaSlimmer`
和 `__olQuotaGuard`，被误删时构建直接失败。

### 2.2 源码树（下次从这里构建时生效）

`product/app/src/agent/draft-recovery.js` 新增 `shrinkInlineMedia(root)`，并在
`liveMessageHtml` 开头、克隆之前调用。位置必须是这里：`shedInlineMedia` 收到的是 detached
克隆，克隆上的 `<img>` 从没解码，`naturalWidth` 是 0，画不出 canvas；只有原节点能 `drawImage`。

参数：`MEDIA_MAX_EDGE = 1600`、`MEDIA_JPEG_QUALITY = 0.72`、`MEDIA_MIN_BYTES = 320KB`。

## 3. 怎么验的

| 验证 | 命令 / 位置 | 结果 |
|---|---|---|
| 浏览器里真压一次 | 草稿页 + 真实 `ol_bootstrap.js`，3000×2000 噪点 PNG | 27,523,546 → 983,619 字符（3.6%），265ms，输出 1600×1067 JPEG |
| 单测 | `node --test product/app/test/draft-recovery.test.mjs` | 13 全过 |
| 变异验证 | 去掉 `liveMessageHtml` 里那行压缩 | 「压过之后快照不再丢图」变红，还原后转绿 |
| dist 补丁 | `bash product/scripts/prepare_dist.sh` | 4/4 通过，bootstrap 41850 字节 |

噪点图是最坏情况（白噪声压不动），真实截图通常 2–4MB，压完约 150–300KB，远低于 2MB 上限。

## 4. 没解决的

- **11 次 `app_start` 的触发者没查明**。两小时内 worklog 里 11 次启动，前几次间隔 47–288 秒
  （像开发时反复重编重启），后面 15–24 分钟一次。最近一次之前一轮 `run_start 1796123505621`
  之后没有 `run_end`，直接是 `app_start 1796124241206`——即生成中被重启。没有
  DiagnosticReports 崩溃记录，unified log 也没捞到明确原因。压图能降低界面内存，但如果是
  `pageEnd.line.released`（离开时释放界面内存）或手动重启触发的，这一处不解决它。
- **已经落进历史的占位框不会自动回填**。本轮只保证以后不再产生新的。
- **发给模型的图片仍按原图算**。压缩只发生在 DOM，不改上下文里的 base64，所以长任务里
  上下文涨得照样快；那部分由 `/compact` 和上下文预算管，不在本轮范围。

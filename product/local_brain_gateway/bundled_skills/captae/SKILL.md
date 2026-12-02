---
name: captae
description: 用户给了视频、音频或图片链接，或要下载、转格式、做字幕、剪片段、拼接、查以前下过的、问这条片子讲什么时用。
---

# Captae

本机媒体工具，文件都在用户自己的磁盘上。Mr. Day One 里通过 MCP 服务 `captae` 调用，二进制是 `/Applications/Captae.app/Contents/MacOS/captae`（不在 PATH 上），启动参数是 `mcp --stdio`。桌面应用开着时，请求交给应用，用户能在窗口里看进度；没开时由命令行进程自己做。

工具名要带前缀（说明里的短名对应关系）：

| 调用名 | 何时用 |
|---|---|
| `mcp__captae__download` | 用户给了链接要保存。YouTube、Bilibili、直链、m3u8 都可以。默认等到下完，返回 `path`、`asset_id`、`type`（video / audio / image） |
| `mcp__captae__library_query` | 「以前下过的」「找 xx」。`q` 搜标题、描述、标签和语音转写；可按 `type`（video / audio / image，或浏览器扩展存的 page / site）、`source`、`days`、`tags`、`category` 过滤 |
| `mcp__captae__share_video` | 要**看懂**一条片子讲什么。返回带时间戳的 Markdown 转写和若干关键帧，不用自己看片；准备好的文件在 `bundle_dir` |
| `mcp__captae__subtitle` | 要字幕文件。先用网站自带字幕，没有就本地转写 |
| `mcp__captae__convert` | 换格式：MP4 / WebM / MOV / ProRes 422 / MP3 / AAC / FLAC / WAV / PNG / JPG / WebP / AVIF |
| `mcp__captae__trim` | 按起止时间切一段。时间可以是秒或 `mm:ss`；`replace_audio` 传音频条目 id 或文件路径可以换声音 |
| `mcp__captae__concat` | 按顺序把几条视频拼成一条。`inputs` 至少两个，条目 id 或本地路径都行 |
| `mcp__captae__library_add_tag` | 给条目打标签，方便以后找 |
| `mcp__captae__library_categories` | 看资料库怎么分的：分类像文件夹，每条最多一个；还有未分类数量 |
| `mcp__captae__library_set_category` | 用户要归档。能对上就用已有分类名，新名字会新建分类。这样归过的，Captae 自动整理不会再挪 |
| `mcp__captae__preset_list` / `mcp__captae__preset_run` | 用户保存的一键流程。用户点名某个预设时，先 `preset_list` |

多数工具认 `asset_id`（download 或 library_query 返回的）或本地 `path`。优先用 `asset_id`。

用户可以在 Captae 里关掉「让 AI 用 Captae」，或关掉单个工具。关掉的不会出现在工具列表里。

`convert`、`trim`、`subtitle` 默认自动起名，放在原文件旁边（或 `output_dir`），重名加「(2)」。要指定文件名就传 `output` 的完整路径（扩展名要和结果一致，不写会补上）。`output` 已存在则失败码 `OUTPUT_EXISTS`，不会覆盖。

## 怎么做

- 下之前先查。用户要的可能已经在资料库里，先 `library_query`，没有再 `download`。
- 要知道片子说了什么，用 `share_video`。不要只下载然后回一句「下好了」。
- 很大的下载，或一次好几条，传 `wait: false`。拿到任务 id 就可以先回复，用户在 Captae 窗口里看进度。
- 跟用户说路径用白话，比如「存到了影片 › Captae」，除非他们要完整路径。
- 不要替用户决定删除或覆盖。Captae 没有删除工具，普通模式也不会覆盖已有文件。
- 每次调用会先问用户（approve: ask），这是预期行为。

## 播放列表和直播

- 链接是播放列表、多视频帖子，或 B 站多 P 时，`download` 不会马上全下。它返回 `status: "choose"` 和 `entries`（每条有 `id`、序号 `n`、标题、时长）。用户没说要哪几条就先问，再用同一个 `url` 加上 `items` 调一次。`items` 接受 `entries[].id` 或序号，`["all"]` 表示全部。
- 正在直播时，`download` 失败码是 `live`。用户要录就加 `record_live: true`，从现在开始录，`max_minutes` 是最长分钟数：默认 10，最多 180，可以小数（超过 180 或不是正数会 `BAD_ARGS`）。到点自动停，录到的部分存成可播放文件。返回 `path`、`asset_id`，以及 `recording`：`seconds`、`max_seconds`、`note`（为什么停：到点、直播结束、或用户在 Captae 里点了「停止并保存」）。用户要录很久，先问时长。不想干等就 `wait: false`。录出来的文件会比设定长几秒（从直播播放列表里最新的几段开始）。
- 直播还没开始，`code` 是 `live_upcoming`，`startsAt` 是开始时间。
- 同一条直播链接每次录的内容不同：资料库里以前录过，不代表现在不用再录（Captae 查「已经下过？」时，录过的直播也不算）。

## 拼接（concat）

- `inputs` 的顺序就是成片播放顺序，例如 `[12, 15, "~/Movies/outro.mp4"]`。
- 编码、分辨率、帧率都一样时直接拼，不重编码，快且不损画质。否则以第一条为准：其它的缩放（不够就加黑边）并对齐帧率，结果重编码成 MP4，更慢。没有声音的片段会补静音。
- 只能拼视频，音频和图片会报错。结果进资料库，返回 `path` 和 `asset_id`。

## 基础模式和高级模式

默认是基础模式，只有上面这些参数，编码和下载方式由 Captae 自己定。

用户在 Captae「AI 助手」页打开高级模式之后，还可以传：

- `download` 的 `ytdlp_args`、`aria2_args`、`aria2_threads`：网页链接走 yt-dlp，只认 `ytdlp_args`；直链走 aria2，只认 `aria2_args` 和 `aria2_threads`；m3u8 由 Captae 自己下，两个都不认。传错了会 `BAD_ARGS`
- `convert` / `trim` 的 `ffmpeg_args`：加在输出文件前面
- `convert` / `trim` / `subtitle` 的 `overwrite`：和 `output` 一起用，文件已存在就覆盖。原文件本身永远不能被覆盖

这些参数原样交给 yt-dlp / aria2 / ffmpeg。只在用户明确要某个细节时用，覆盖文件前先跟用户确认。基础模式下会以 `ADVANCED_MODE_OFF` 拒绝；告诉用户去哪打开，不要反复重试。

## 错误

工具失败时 `isError` 为真，内容是 JSON：`error`（机器读的码）和 `message`（给人看的一句，语言跟用户的 Captae 界面）。常见的：

| error | 含义 | 怎么处理 |
|---|---|---|
| `ACCESS_OFF` | 用户关了「让 AI 助手使用 Captae」 | 告诉用户。不要重试 |
| `TOOL_OFF` | 用户关了这一个工具 | 同上 |
| `ADVANCED_MODE_OFF` | 用了高级参数 | 去掉再试，或请用户打开高级模式 |
| `BAD_ARGS` | 高级参数给错了引擎 | 按 `message` 换成对的参数 |
| `OUTPUT_EXISTS` | `output` 那个文件已经在 | 换文件名。用户明确要覆盖，高级模式下加 `overwrite: true` |
| `BAD_OUTPUT` | `output` 不是完整路径、扩展名不对、或指到了原文件自己 | 按 `message` 改 |
| `OUTPUT_NOT_WRITABLE` | 保存位置写不了（比如外接盘没插） | 告诉用户，或换地方 |
| `FILE_NOT_FOUND` | `path` 的文件不存在 | 核对路径，或先 `library_query` |
| `DOWNLOAD_FAILED` | 下载没成功。还有 `code`、`next`、`raw` | 把 `message` 和 `next` 告诉用户 |
| `PRESET_NOT_FOUND` / `PRESET_NOT_ALLOWED` / `PRESET_FAILED` | 没有这个预设 / 用户没允许 AI 用 / 跑的时候失败了 | 先 `preset_list` |
| `CANCELLED` | 用户在 Captae 里取消了 | 告诉用户已取消。不要自己重试 |
| `FAILED` | 其它失败，比如文件被挪走了 | 把 `message` 告诉用户；条目找不到就再查一次库 |

`DOWNLOAD_FAILED` 的 `code`：

| code | 含义 | 怎么处理 |
|---|---|---|
| `need_login` | 要登录才能看（年龄、会员、私密；不登录时付费内容只有预览） | 请用户在 Captae 里登录这个站（任务上的「登录 X」，或「设置 › 已登录的网站」），或用浏览器里的 Captae 扩展下（用的是浏览器的登录）。不要去要用户的登录信息 |
| `need_verify` | 网站要确认不是机器人 | 请用户在 Captae 的任务上点「验证」，然后再试 |
| `drm` | DRM 保护，下不了 | 告诉用户。不要重试 |
| `geo` / `blocked` | 地区不可用 / 网络拦住了 | 请用户换网络或检查代理后再试 |
| `unavailable` | 视频被删、不存在、或链接失效 | 告诉用户 |
| `unsupported` | 下载引擎读不了这个站（或是图片帖） | 请用户在浏览器打开页面，用 Captae 扩展下载 |
| `no_media` | 页面上没有视频或音频 | 告诉用户 |
| `live` / `live_upcoming` | 正在直播 / 还没开始 | 见上面「播放列表和直播」 |
| `rate_limited` | 网站要求慢一点 | Captae 会自己等一会儿再试，不用你重试 |
| `network` | 网络不稳 | 可以重试一次 |
| `disk` | 保存位置满了或不能写 | 告诉用户 |
| `tool` | Captae 某个下载组件有问题 | 请用户在设置里「检查更新」或「修复」 |
| `unknown` | 其它 | 把 `message` 告诉用户 |

每次调用都会记在 Captae 的「最近调用」里，用户能看到你做了什么。

# 会话日志：新会话发请求必弹钥匙串授权（2026-12-01 晚）

> 用户报「每次开新会话发请求时会弹窗」，截图是「openlumind-brain 想要访问你的钥匙串中的
> 密钥 ai.openlumind.model-credentials，请输入『登录』钥匙串的密码」。本轮把它改成不再
> 碰钥匙串，并重新打包装好。下面每条结论都带本轮实测输出。

## 1. 根因

弹窗的申请者是 `openlumind-brain`，图标是通用 `exec`——不是稳定签名的 App，而是一个路径
每次都变的可执行副本。

链条：

1. `product/scripts/brain.spec` 是 PyInstaller **onefile**（`EXE` 直接出单文件，没有 `COLLECT`）。
2. onefile 启动时把自身解包到 `/var/folders/.../_MEIxxxx/`，真正执行 Python 的是那份副本；
   `curl /health` 返回的 `prompts` 路径正是 `_MEI00011877SMSM3B/...`，每次重启都换。
3. 钥匙串 ACL 的「始终允许」记的是申请访问的二进制身份。副本路径/镜像每次都不同，
   所以授权永远记不住——每发一次对话请求（`resolve_upstream_key` → `credentials.read`）
   就弹一次，且要输登录密码。

验证：用源码解释器对三个 `credentialRef` 各试读一次（5 s 闹钟），结果

```text
TIMEOUT(弹窗) model:09b425d6-37e1-49b8-93ef-286f7f6118b6
ERROR model:926896a8-5dc7-4838-ae1c-ad0f66499a30 CredentialError 钥匙串读取失败，请检查系统权限
ERROR model:1136c220-a07d-4b9d-b432-8e40be39f817 CredentialError 钥匙串读取失败，请检查系统权限
```

即连写入当时的解释器都读不回来，钥匙串这条路在本产品形态下不可用。

## 2. 改了什么

`product/local_brain_gateway/credentials.py` 换成 0600 本地文件后端：

| 事项 | 之前 | 现在 |
|---|---|---|
| 默认后端 | `keyring.backends.macOS.Keyring` | `FileVault`：`~/Library/Application Support/ai.openlumind/model-credentials.json` |
| 写 | `set_password(SERVICE, ref, secret)` | 临时文件 + `fchmod 0600` + `os.replace` |
| 读 | `get_password`（每次触发 ACL） | 读 JSON 表；表里没有时才尝试迁移一次旧条目 |
| 缺失 | 抛「钥匙串中不存在」 | 抛「模型密钥不存在，请重新设置模型密钥」，绝不回退空 key |
| `MacOSKeychain` | 唯一后端 | 只用于读一次旧条目的迁移，失败返回 None |

安全边界与「钥匙串条目允许所有应用访问」相同：本机同用户进程本来就能读到；区别只是没有
交互弹窗。契约已写进 `design/development/08_安全边界与凭据.md` §5 与
`03_本地网关与模型控制面.md` §5。

## 3. 怎么验的

| 检查 | 结果 |
|---|---|
| 文件后端单元行为（写→读→删→缺失报错、0600） | 19/19 通过（`product/recon/model_credentials/test_model_credentials.py`） |
| 新守卫 `DefaultBackendTests` | 通过；把默认后端改回 `MacOSKeychain` 后该用例 **FAIL**，还原后 19/19 绿（变异验证） |
| 既有变异检查 `mutation_check.py` | 3 条全部 KILLED（守卫仍会红） |
| 装好的 8787 端到端对话 | 带 `x-openlumind-model-id: custom:mx3376e6ybqe4l` 发「用一句话说明什么是齿轮」→ `status=200 ct=application/mse-sealed elapsed=6.6s`，**全程无弹窗** |
| 重新打包安装 | `install_app.sh build` + `install`；`michael-ide` sha256 `15056b33…`、`openlumind-brain` sha256 `c0e589ed…`；重启后 `/health` 200 |
| 重启验证 | 旧 pid 33218 杀掉 → 端口释放 → `open -a ~/Applications/OpenLumind.app` → 新 pid 71808 |
| 全量离线守卫 | `run_offline.sh` **92 文件 / 431 Python 断言 / 19 node = 450 ALL GREEN**（比上一轮多 1 条，就是新增的 `DefaultBackendTests`） |

安装后 `GET /health` 里 `prompts` 仍指向 `_MEI00011877SMSM3B/prompts`——这正是 onefile 每次启动新解包一份的现场证据，也是钥匙串 ACL 认不住这个进程的原因（`knowledge_chunks=2046`、`tools=142`、`pid=71808`、`version=493acf809e00246a`）。

## 4. 现有三个模型的密钥

旧值只存在于钥匙串且读不出来，本地中转 `http://127.0.0.1:3425/v1`（magpie.app）**不校验
Authorization**——本轮实测不带任何 key 直接 `POST /v1/chat/completions` 返回 200 正文。
因此把三个 `credentialRef` 在文件里都写了占位值 `magpie`，接口照常通。用户在界面里改成
任何真实 key 都会走 `FileVault` 覆盖，不再弹窗。

## 5. 没做的

- 旧钥匙串条目没删（读它就会弹窗）。要清可在「钥匙串访问」里删服务
  `ai.openlumind.model-credentials`。
- 打包仍是 onefile。改 onedir 能省掉每次启动 25 MB 解包、也不再产生临时副本身份，但涉及
  `install_app.sh` 安装布局与 Rust 侧路径，本轮不动。
- `x-ide-byo-model` 缺失时，`_resolve_route` 仍按显示名匹配；客户端实际会发
  `x-openlumind-model-id`，本轮用 id 头验证过。裸名请求会被 `brain.prepare` 改写后匹配不到，
  这是既有行为，未在本次范围内改。

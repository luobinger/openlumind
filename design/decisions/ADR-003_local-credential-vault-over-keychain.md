---
status: active
verified_at: 2026-12-05
source_of_truth: product/local_brain_gateway/models.py
---

# ADR-003：上游模型密钥改存本机 0600 原子文件保险库，不再使用 macOS 钥匙串

## 背景与事故

随包网关 `openlumind-brain` 使用 PyInstaller onefile 打包，每次启动会将自身解包至随机临时目录 `/var/folders/.../_MEIxxxx/` 后再执行。macOS 钥匙串的 ACL「始终允许」绑定申请者二进制路径/身份；临时目录每次启动都会变化，导致用户每新建一个会话发请求就弹出“openlumind-brain 想要访问你的钥匙串中的密钥”。

## 决策

1. 所有用户自定义上游模型密钥统一写入 `~/Library/Application Support/ai.openlumind/model-credentials.json`（Unix `0600`，临时文件写入 + `os.replace` 原子替换），模型注册表 `custom-models.json` 与前端 `localStorage` 只保留无权限占位符与 `credentialRef`。
2. `MacOSKeychain` 仅保留“文件保险库缺少对应引用时一次性迁移读取”分支；读不到即明确报错“模型密钥不存在，请重新设置”，绝不回落为空密钥匿名直发。
3. 模型列表拉取（`ol_model_discovery.js` + `/api/byo/relay-fetch`）在密钥框回填占位符时由网关回注册表取真密钥代发，避免把占位符或 `x-openlumind-token` 带给外部上游。

## 守卫

- `product/recon/model_credentials/test_model_credentials.py::DefaultBackendTests`
- `product/release/managed_bootstrap/test_bundle_store.py` & `test_relay_discovery.py`

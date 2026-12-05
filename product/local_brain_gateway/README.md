# OpenLumind Local Brain Gateway (`product/local_brain_gateway`)

OpenLumind 正式随包本地大脑网关（PyInstaller 打包为 `openlumind-brain`，桌面应用启动时自动拉起并在退出时回收，默认监听 `127.0.0.1:8787`）。

## 核心职责

- **提示词与工具装配**（`brain.py`）：基于 `product/server/prompts/`（v3 `prompt_graph.json`）与 `tools.json` + 0.14.31 扩展工具目录，按 `x-ide-mode` / `x-ide-tools` / `x-ide-loadable` / `x-ide-semantic-profile` 组装系统提示词、工具 schema（`/health` 报告 `tools: 144`、`tools_v2: 142`）并执行跨模式去重与上下文预算裁剪。
- **本地知识与技能库**：随包提供 **89 条内置技能**与 **2,046 个知识块**（`product/server/knowledge/`），支持 `/api/skills/{name}` 正文读取与语义检索注入。
- **模型控制面与协议翻译**（`models.py`、`gateway.py`）：管理自定义模型注册表与本机 `0600` 凭据保险库（`model-credentials.json`），统一承接 `/v1/chat/completions`、`/v1/messages`（Anthropic）、`/v1/responses`（xAI/OpenAI Responses）流式与非流式转发。
- **安全边界**：托管模式强制 `x-openlumind-token` 进程内随机令牌、MSE1（ECDSA P-384）信封校验、本地 CORS 白名单、严格 JSON Schema 未知字段拒收与边界校验，以及出网 SSRF + IP pinning。

## 开发与验证

```bash
# 直接运行源码网关（注意不要与已打开桌面应用的 8787 端口冲突）
bash openlumind.sh

# 检查随包资源完整性
~/Applications/OpenLumind.app/Contents/MacOS/openlumind-brain --check-resources

# 运行离线回归与网关安全/Schema 测试
bash product/recon/run_offline.sh
product/app/target/brain-build/.venv/bin/python3 product/recon/runtime_auth/test_schema_and_redos.py
product/app/target/brain-build/.venv/bin/python3 -m unittest product/recon/runtime_auth/test_gateway_security.py
```

详细职责与架构契约见 [03_本地网关与模型控制面.md](../../design/development/03_本地网关与模型控制面.md) 与 [04_提示词工具知识注入.md](../../design/development/04_提示词工具知识注入.md)。

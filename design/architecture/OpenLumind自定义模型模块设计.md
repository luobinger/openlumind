---
status: active
verified_at: 2026-12-05
source_of_truth: product/local_brain_gateway/models.py
---

# OpenLumind 自定义模型模块设计（现行架构）

> 本文件描述 OpenLumind v1.0.0 正式桌面包的自定义模型配置、凭据存储与网关转发架构。历史逆向草稿与已废弃的 `custom:magpie-local` 默认种子方案已归档，不再适用。

## 1. 目标

让任意 OpenAI / Anthropic / xAI / 本机兼容端点在 OpenLumind 中都获得与内置大脑一致的能力：完整 v3 系统提示词、完整工具 schema（`tools: 144` / `tools_v2: 142`）、任务计划、子智能体、知识检索与 89 条技能注入全部保留；完全本地运行，不访问任何旧云端服务。

## 2. 模块边界

| 模块 | 位置 | 职责 |
| :--- | :--- | :--- |
| 托管模型存储 | `product/release/frontend/ol_model_store.js` | 拦截设置页自定义模型的增删改查，将模型元信息与密钥同步至本地网关注册表，密钥不落 `localStorage` |
| 模型列表发现 | `product/release/frontend/ol_model_discovery.js`、`gateway.py` `/api/byo/relay-fetch` | 新建模型时经本地网关代发拉取上游 `/models`；编辑已有模型且密钥框为占位符时由网关回注册表取真 key 代发 |
| 模型注册表与保险库 | `product/local_brain_gateway/models.py` | 维护自定义模型目录与本机 `0600` 凭据文件 `model-credentials.json`（不走系统钥匙串弹窗） |
| 提示词与工具装配 | `product/local_brain_gateway/brain.py` | 按 `x-ide-mode` / `x-ide-tools` / `x-ide-loadable` / `x-ide-semantic-profile` 组装 v3 提示词、工具与知识 |
| 协议转发网关 | `product/local_brain_gateway/gateway.py` | 承接 `/v1/chat/completions`、`/v1/messages`、`/v1/responses`，按配置协议翻译并流式转发至用户上游 |
| 本地身份与令牌边界 | `product/local_brain_gateway/runtime.py`、`ol_bootstrap.js` | 托管模式使用每进程随机 `x-openlumind-token`，外发请求自动剥离任何内部令牌；无默认预置模型种子 |

## 3. 请求流

1. 用户在设置页添加自定义模型（`baseUrl`、`apiKey`、`model`、`protocol`），由 `ol_model_store.js` 同步到 `127.0.0.1:8787` 的本地网关注册表。
2. 发起对话时，客户端携带进程内托管令牌与 `x-ide-*` 头请求本地网关 `http://127.0.0.1:8787`。
3. `brain.py` 完成提示词/工具/知识装配与上下文预算裁剪。
4. `gateway.py` 与 `models.py` 从本机 `0600` 凭据库取出对应上游 `apiKey`，按 `protocol`（`openai` / `anthropic` / `xai`）转发到用户配置的上游模型端点，流式返回客户端。
5. 联网搜索与普通网页访问由桌面客户端 Rust 侧经统一 `net_guard.rs` 直连公网，不经模型网关。

详细安全约束与验证守卫见 [03_本地网关与模型控制面.md](../development/03_本地网关与模型控制面.md) 与 [08_安全边界与凭据.md](../development/08_安全边界与凭据.md)。

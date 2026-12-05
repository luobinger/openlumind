# 2026-12-04 编辑自定义模型回显/拉取修复 + Token 消耗与缓存命中率优化 + 自动压缩调参

> 分支：`dev` → 合入 `main`。已装产物：`~/Applications/OpenLumind.app`（`michael-ide` SHA-256 `fc36ef56e5cdb5e1d01e8b36c52ffafae73e363d5eb8e0424e85f4c6e2efc462`，回滚点 `OpenLumind.app.bak-20261204-185459`）。

## 一、编辑已保存的自定义模型：地址被改成 127.0.0.1:8787、密钥为空、拉取报「密钥不对」

### 根因（同一条链路）
1. 主 bundle 的 `cH()` 读取存储后对每条记录 `.map(nn)`，`nn()`（package chunk，导出名 `Pt`）是**白名单重建**，只留 `id/group/name/baseUrl/apiKey/protocol/price/context/...`，把 `upstreamBase`、`hasUpstreamKey` 丢掉。
2. `ol_model_store.js` 的 `settings()` 依赖这两个字段回显：丢了就回退成 `baseUrl=http://127.0.0.1:8787`、`apiKey=''`。
3. 地址变本机网关后，旧发现路径走 `invoke('http_request')` 直连 `127.0.0.1:8787/v1/models`，不带 `x-openlumind-token`（Tauri v2 的 `__TAURI_INTERNALS__.invoke` 是 `defineProperty` 只读，`ol_bootstrap.js` 的包装赋值静默失效），被 `RuntimeAuth` 401，界面显示「密钥不对，或这个密钥没有列模型的权限」。
4. 即使回显修好，仍有两处会让「已保存占位符」拉取失败：`ol_model_discovery.js` 只接管 `https:` 上游（本机/内网 `http://` 不进占位符分支）；`x-ide-byo-key` 直接放 `••••••••（已保存）`，真实 `Headers` 会抛 ByteString `TypeError`。

### 修复
- `product/release/frontend/ol_model_store.js`：`settings()` 按 `id` 回查托管存储已确认记录（`confirmed`）补回 `upstreamBase` / `hasUpstreamKey`。
- `product/release/frontend/ol_model_discovery.js`：占位符一律走网关 `/v1/models`（http/https 均可，不再受 `viaGateway` 限制）；`x-ide-byo-key` 改传纯 ASCII `****`；401/403 映射为明确的密钥错误并透传网关错误详情。
- `product/local_brain_gateway/gateway.py`：`_relay_model_list` 在 `/models` 404 且基址不含 `/v1` 时回退 `/v1/models`。
- 测试：`test_model_discovery.mjs`（真实 `new Headers` 校验、本机 HTTP 上游用例）、`bundle_store.cjs`（模拟 `cH()` 剥字段后 `settings()` 仍还原地址与占位符）。

## 二、Token 消耗异常高

数据来源：`~/Library/Application Support/ai.openlumind/request-ledger.json` 的 328 次真实调用（输入 80.6M，缓存 39.1M）。多轮 Agent 必须重发「前缀 + 历史」，这本身合理；异常来自以下 4 处：

1. `/api/ide/assemble` 返回 `_client_tools()`（全部 144 个工具，≈164 KB ≈ 5 万 token），而客户端 `x-ide-tools` 实际只请求约 33 个（≈1.3 万 token）。→ 改为只返回 `brain.prepare` 筛选后的 `tools`。
2. 客户端先 `/api/ide/assemble`，再剥掉 `x-ide-*` 头发 `/v1/chat/completions`；网关又跑一遍 `brain.prepare()`，37 KB 系统提示词 + 89 条技能清单 + 144 工具被**重复装配**（新会话只发「你好」就 73K input）。→ 新增 `_is_already_assembled()` 幂等守卫（无 `x-ide-*` 头且 system 以网关装配指纹开头时直通）。
3. `x-ide-tools` 含 `read_file@media` 这类 `@capability` 后缀，原样按名查表查不到。→ `_names()` 去掉 `@…` 并去重。
4. 1M 窗口模型压缩线过高（见第四节）。

## 三、缓存命中率低

1. **真缓存击穿**：`AUTO_KNOWLEDGE` 把基于最新一句用户提问检索出的知识块拼进 `messages[0]`（system），每个新回合 system 变一次（账本里 73 次人类回合全部 `diverged=0`），整段历史 KV 缓存失效，只剩工具定义前缀命中。→ 改为 `_inject_knowledge_tail()`：插到最新真实 user 消息之前（Anthropic 合并进该 user 消息），`messages[0]` 跨回合逐字节稳定；`latest_user_request` / 首条用户消息改为跳过 harness 注入消息。
2. **统计翻倍（假低命中）**：`ai.rs` 只要见到 `cache_read_input_tokens` 就 `prompt = prompt_raw + cached + cache_creation`（Anthropic 规则）。OpenAI 兼容中转（workbuddy 等）同时给 `prompt_tokens`（已含缓存）、`prompt_tokens_details.cached_tokens`、`cache_read_input_tokens`，被重复相加，226,552/225,024（99.3%）被读成 451,576/225,024（49.8%）。→ 新增 `is_openai_cached` / `is_anthropic_usage` 判别，仅 Anthropic 形态才相加；补单测 `openai_relay_with_both_prompt_tokens_and_cache_read_does_not_double_count`。

## 四、自动压缩摘要调参

- 客户端：`patch_managed_models.py` 新增 `wire_compact_ceiling()`，把发行 bundle 中 `cP()` 的默认压缩上限从 500K/1M 收紧为 **128,000**（用户显式数字设置仍优先）。实际触发约 108K（后台预压缩约 96K）。幂等标记 `/*openlumind-compact-ceiling-v1*/`。
- 历史源码 `product/app/src/main.js`：LLM 压缩触发线 `min(120000, 窗口×0.5)`；`MAX_HISTORY_TOKENS` 保持 `min(240000, 窗口×0.6)`（与既有守卫测试一致）。
- 网关兜底：`brain.py` 默认 `CONTEXT_BUDGET` 300000 → **150000**（硬上限 ×1.5 = 225000，`OPENLUMIND_CONTEXT_BUDGET` 可覆盖）。顺序为：客户端语义摘要（~108K）→ 网关机械折叠（150K）→ 拒绝（225K）。

## 五、验证

| 项目 | 结果 |
| --- | --- |
| `local_brain_gateway/test_brain.py` | 98 passed / 0 failed（新增第 13 节：跨轮 system 稳定、二次装配幂等、工具子集、预算默认值） |
| `release/frontend/test_model_discovery.mjs` | 4/4 |
| `app/test/prefix-cache.test.mjs`、`logic.test.mjs` 相关守卫 | 通过（同步更新 Rust 用量判据断言） |
| `cargo test --offline --lib` | 693 passed / 0 failed / 19 ignored |
| `bash product/recon/run_offline.sh` | 97 文件 / 435 项 ALL GREEN |
| `prepare_dist.sh`（apply + `--check`） | PASS |
| `install_app.sh build/install/verify` | PASS；`/health` → `status:ok, managed:true, tools:144, knowledge_chunks:2046` |

## 六、验收与观察建议
- 编辑 `magpie`：对接地址应显示 `http://127.0.0.1:3425/v1`，密钥为 `••••••••（已保存）`，直接「拉取模型」应成功。
- 新会话首轮 input 应从 ~73K 明显下降；`request-ledger.json` 里同一会话相邻回合 `diverged` 应不再恒为 0，`cached/in` 应显著上升。
- 长会话到 ~108K 应出现「已智能压缩对话上下文」。

## 七、已知边界
- 幂等守卫靠 system 开头指纹识别；指纹由 `_assembled_markers()` 从提示词文件首行自动取，改提示词首行无需手改。
- 占位符拉取依赖网关按 `upstreamBase` **精确匹配**注册表；同时改了上游地址则需重新填一次密钥。

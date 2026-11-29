# Local Brain Gateway（MVP 骨架）

把 Mr. Day One 服务端的"注入大脑"搬回本地：按 `x-ide-mode` 拼系统提示词、按 `x-ide-tools` 注入工具描述，
再转发到你的模型。修复 0.14.31"提示词/工具描述不在客户端、离开网关就退化"的问题。

## 运行
```bash
cd local_brain_gateway
pip install -r requirements.txt
PROMPTS_DIR="/Users/luobinger/Desktop/temp/sources/Devin-Desktop-0908/server/prompts" \
UPSTREAM_BASE="https://your-llm-host/v1" \
UPSTREAM_KEY="sk-你的key" \
UPSTREAM_MODEL="你的模型名" \
python gateway.py
# 监听 http://127.0.0.1:8787
```

## 客户端接线（0.14.31）
- 设置 `base_url = http://127.0.0.1:8787/v1`（providerMode 用 gateway 或 custom 均可；不填 byo 就用网关配置）。
- 断网测：关外网，除"自动更新"外，对话/工具调用应恢复官方强度（因为提示词与工具描述由本网关注入）。

## 已实现 / 未实现
- 已实现：模式→模块拼装(prompt_graph)、x-ide-tools 工具描述注入、OpenAI `/v1/chat/completions` 流式转发、`/api/models`、`/api/ide-prompts`(普通空/`?full=1`审计)、`/api/me` 桩。
- 待补(按需)：`assemble_into` 的语义路由细节(context-only 早退/design 检测/知识检索注入/预算)、`/v1/messages`(Anthropic)、`/responses` 语义转换、子代理提示词。
- 校验：`/api/ide-prompts?full=1` 可审计当前注入的提示词全文与工具表。

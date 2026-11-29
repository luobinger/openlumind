# OpenLumind

本地优先的 Mr. Day One（ai.devin.ide）客户端逆向与本地化重建项目。
目标：把"云端大脑 + 官方客户端"还原为一个**完全本地、可自定义 API** 的可用客户端，并保留对其行为的等价理解。

## 目录结构
```
10.openlumind/
├── docs/                  # 全部分析/方案/结论报告（逆向、加密、云端资产、版本、复刻路线）
├── local_brain_gateway/   # 【已实现】本地"大脑"网关：复刻服务端 assemble_into
│   ├── knowledge.py       #   BM25 知识检索 + zh_terms 中文扩展 + 自动注入块
│   ├── brain.py           #   prompt_graph 装配 / 工具策略 / 子代理人格 / design 蓝图+颜色契约 / context-only / 工具预算
│   ├── gateway.py         #   FastAPI：/v1/chat/completions,/v1/messages,/v1/responses,/api/{models,ide-prompts,me}
│   ├── test_brain.py      #   单测 43/43
│   └── e2e_test.py        #   端到端 10/10（模拟客户端→网关→假上游）
├── sources/               # 源码基线（Devin-Desktop-0908 克隆：ide/=Mr. Day One v0.4.14，server/=后端）
├── scripts/               # probe_remote.py（云资产探针）/ fetch_build.sh（拉历史版本构建）
└── .reverse/mrdayone/     # 逆向案例账本：symbols/hypotheses、triage 脚本、timeline（27 版时间线）、cloud2（云端资产）
```

## 现状
- **大脑已本地化**：local_brain_gateway 复刻了服务端的提示词装配、工具注入/回填、知识 RAG、design 蓝图+颜色契约、子代理人格、context-only、工具预算；单测 43/43、端到端 10/10。
- **版本时间线已钉死**：v0.4.14→v0.14.31 共 27 个发布二进制实测，见 `docs/…` 与 `.reverse/mrdayone/timeline/`。
- **复刻路线已成型**：`docs/复刻作战地图.md`（88 个缺口模块的版本有序 backlog）。

## 运行本地大脑网关
```bash
cd local_brain_gateway
python3 -m venv .venv && . .venv/bin/activate && pip install -r requirements.txt
PROMPTS_DIR=../sources/Devin-Desktop-0908/server/prompts \
KNOWLEDGE_DIR=../sources/Devin-Desktop-0908/server/knowledge \
UPSTREAM_BASE=https://你的/v1 UPSTREAM_KEY=sk-… UPSTREAM_MODEL=你的模型 python gateway.py   # 127.0.0.1:8787
```
客户端接线：`base_url=http://127.0.0.1:8787/v1`。

## 关键文档（docs/）
- `MrDayOne-RE-report.md` 逆向总览 · `MrDayOne-vs-source-diff.md` 源码对照
- `加密强度评估_军规级.md` · `本地化客户端构建方案.md` · `大脑本地化解决方案.md`
- `会员与自定义模型对提示词注入的影响_结论.md` · `当前客户端0.14.31_提示词路径核查.md`
- `技能与工具_本地vs云端_证据.md` · `远端可拉取资产盘点.md` · `复刻作战地图.md`

## 本地化运行
- 见 `docs/OpenLumind本地化运行手册.md`：`local_brain_gateway/run_local.sh` 一键起本地大脑，客户端 base_url 指向 `http://127.0.0.1:8787/v1`，后端接自定义模型。已实测非流式+流式端到端。

## 下一步
按 `docs/复刻作战地图.md`：地基簇（0.14.7 `local_crypto` 用自有 AEAD + `browser_ext`）→ 浏览器接管核心（0.14.12）→ office/媒体 → 平台化。

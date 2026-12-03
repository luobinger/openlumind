# 0908 v2 兼容输入

来源：Devin-Desktop-0908（MIT，见 `LICENSE`）。本目录每个输入都与本地源码快照、旧版 `brain-resources.zip` 中对应的单文件 SHA256 核对过。该历史 ZIP 的 SHA256 是 `62beb791dccd588392ee010915b92c33117e314f2a0d7ce68ca62d67ab9155ee`，ZIP 本身不随仓库分发。

`SHA256SUMS` 是选取清单：26 个活动提示词模块、图、142 个工具的静态声明、数据库与设计知识各一篇、原始许可证。不是全部历史知识库；不含可执行技能。本目录是 OpenLumind 源码运行和发布的 v2 默认提示词输入。知识优先读 `product/server/knowledge`，缺失时使用这里的兼容子集。`PROMPTS_DIR`、`KNOWLEDGE_DIR` 仍可分别指定经授权的本地目录。

从仓库根执行 `python3 product/scripts/build_brain.py --check-legacy-inputs` 可校验摘要、图引用与索引规模。这个入口只检查 v2，不生成 ZIP 或执行冻结构建。

# 跨 Agent 全局字体资产与排版规范 (Global Typography System)

全局统一字体物理路径：`/Users/luobinger/.local/share/agent-assets/fonts/`
已为各 Agent 建立标准软链接：
- `~/.hermes/assets/fonts`
- `~/.codex/assets/fonts`
- `~/.claude/assets/fonts`

> **状态核实（2026-09-12 更新）**：上述物理路径**当前不存在**——它指向本知识库的 `fonts/`，而该目录已于 2026-09-10 清理中移除。因此三个软链现在是**末端悬空的断链**（较 2026-09-10 记录的「空目录」更差），末端访问报 `No such file or directory`，Agent 目前**无法经此路径获得本地字体**。本文档在字体层面为**规范定义**，不是库存清单——请按下方字族搭配从 Google Fonts CDN 引用，不要把本库当作字体来源。
>
> 原有字体镜像（352 文件 / 72 MB，按源主机分目录）已从本知识库移除：实测零消费端引用，且全部来源为公开 CDN 可随时重取。若需离线字体，应在中间层把该软链重新指向（或新建）一个真实目录后下载填入，而非在本库重建副本——本库已明确不含字体二进制。

---

## 核心字族与黄金搭配法则

在生成 HTML、前端 UI、Canvas 导出、PDF 文档或高规格报告时，所有 Agent（Hermes、Codex、Claude Code）必须严格按以下场景与规范调用字体，杜绝千篇一律的 AI 模板味：

### 1. 权威产业/商业深度研报（Editorial & Financial Times 风格）
- **大标题 (Hero / Headline)**: `Instrument Serif`, `Fraunces`
- **副标题与引言 (Subheading & Quotes)**: `Fraunces (Italic)`
- **正文与高密度段落 (Body)**: `Inter`, `DM Sans`
- **数据、BOM 成本表、数字与元标签 (Data / Metrics / Mono)**: `JetBrains Mono`, `Space Mono`
- **配色主张**: 暖纸底色 (`#FBF9F5` / `#FAF8F5`) + 油墨深色 (`#111111`) + 极克制印章强调色 (`#8C241B` 暗赭石红)。严禁浮夸 AI 蓝光与暗色发光仪表盘。

### 2. 现代顶级 SaaS / 开发者工具界面（Linear / Vercel 级别）
- **操作区与主导航**: `Geist`, `Inter Tight`, `Inter`
- **代码与终端**: `JetBrains Mono`
- **几何展示**: `Instrument Sans`, `Manrope`

### 3. 工业重器与硬科技产品
- **超粗展示标题**: `Anton`, `Barlow ExtraBold`, `Orbitron`
- **正文与参数**: `Barlow`, `Manrope`

---

## Web / HTML 调用方式

如需在 HTML 中内嵌字体，可直接通过 Google Fonts CDN 引用对应字族，或直接通过本地路径 `@font-face` 引入：

```html
<link rel="preconnect" href="https://fonts.googleapis.com">
<link rel="preconnect" href="https://fonts.gstatic.com" crossorigin>
<link href="https://fonts.googleapis.com/css2?family=DM+Sans:ital,opsz,wght@0,9..40,400..700;1,9..40,400..700&family=Fraunces:ital,opsz,wght@0,9..144,400..800;1,9..144,400..800&family=Instrument+Serif:ital@0;1&family=Inter:wght@300;400;500;600;700&family=JetBrains+Mono:wght@400;500;600&family=Space+Mono:wght@400;700&display=swap" rel="stylesheet">
```

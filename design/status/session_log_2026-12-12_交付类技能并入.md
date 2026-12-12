# 交付类技能并入 bundled_skills（2026-12-12）

## 目标

把 agent 侧 23 个 OL 原本没有的「做交付物」技能增量并入 `product/local_brain_gateway/bundled_skills/`，让 OL 的技能目录真正能发现、能通过 `read_skill` 读到全文。用户当轮明确要求「全部加进去，同时要能真正生效」，并同意开分支改。

## 来源与方法

技能在 agent 侧分两处：`~/.mrdayone/skills/`（磁盘上有本体）和应用内置（本机无文件、二进制里也没有明文，只能经技能接口取）。逐个执行如下：

| 技能 | 来源 |
| :--- | :--- |
| ego-browser、macos-app-location-permission | 从 `~/.mrdayone/skills/` 整目录复制（含 references/scripts/assets） |
| workflow-authoring、build-app、find-bugs、verify、run、driver、game-dev、slides、design-canvas、docs、dashboard、dep-audit、cve、wechat-article、xiaohongshu、miniprogram、harmonyos、video-edit、doc-translate、review | 经 `read_skill` 取正文，补 frontmatter 落盘为 `SKILL.md` |
| native-ui-design | 该技能正文由 IDE 以系统注入方式提供，未以可复制文件存在，按其结构要点重写为独立规范（平台设计语言、语义色、系统字号、平台图标、官方生成器、浅/深/最大字号三张截图验收） |

统一处理：新增整包、不改动已存在的 93 个技能；两份带 `~/.mrdayone/` 绝对路径的运行时说明（video-edit 的 ffmpeg/python、doc-translate 的 python/soffice）改写成「先确认本机解释器与工具，缺了找装了的，别往项目里 pip install」，避免把 MDO 数据目录硬编码进 OL。删除复制过来的 `.mrdayone-skill.json`（MDO 侧元数据）。

## 验证（本轮实测）

- `local_skills.list_skills()`：技能总数 93 → **116**，23 个全部在列、description 与正文均非空。
- 变异验证：把 `build-app` 移出目录后清单变为不在（False），移回后恢复（True）——扫描确实读磁盘，不是假绿。
- 网关单测：`python3 -m unittest test_brain test_lc1 test_openai_responses` → **143 passed, 0 failed**（含「x-ide-tools 含 read_skill 时正常注入技能清单」）。
- 应用侧 `npm test`：**4038 passed / 0 failed / 1 skipped（4039 条）**，51 秒，exit 0。
- 离线门禁 `bash product/recon/run_offline.sh`：**ALL GREEN**，116 文件、python 732/732、combined 751/751（floor 115/722）；其中 `hygiene/test_status_consistency.py` 曾因新日志缺少已装 sha 报红，补写 `installed_sha256` 后 2/2 通过。

## 还没解决 / 需要下一手

- **工具侧缺口**：技能能读到，但 OL 的精简工具集里没有 `scaffold`、`run_subagent`、`preview`、`generate`、`slides` 渲染、`screenshot` 等，部分技能的操作步骤在 OL 里跑不通。技能正文已写清「缺能力要如实说明」，但真正可用需要按 1.0 范围补工具或收窄技能适用范围。
- `slides`、`design-canvas` 等技能的附属脚本（渲染、截图导出）只有 SKILL.md 指令，没有随包脚本；属「技能可读、脚本不可执行」状态。
- 已装包 `~/Applications/OpenLumind.app` 仍是 93 技能，`installed_sha256` 仍为 `3957bec0280d69e6ba94ffb4292fffe1363e3f901abf7a9f4c91a1bfc20f18b3`；本次未重装（按红线需用户明确指令）。
- `native-ui-design` 是结构重写版，不是原文件逐字复制；如需逐字对齐，等 agent 侧提供可复制的本体。

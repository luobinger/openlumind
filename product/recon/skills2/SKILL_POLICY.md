# 技能策略（Skill Policy）— 定稿

> 结论一句话：OpenLumind 产品**内置并支持 71 个技能**（策展集，质量可控）；客户端 0.14.31 二进制里另有
> 共 **220 个真实技能**，其余 **151 个**作为「已测量、未接入」的内容广度缺口登记，不盲目导入。

## 事实（可复现）

- 从 `/Applications/Mr. Day One.app/Contents/MacOS/Mr. Day One` 抽取：**222 个 frontmatter 块 / 220 个唯一技能名**，
  与 `design/casebook/extracted/skill_names.txt` 逐名一致，正文确实内嵌 → 220 是真实技能，不是提取噪声。
  复现：`python3 product/scripts/audit_client_skills.py --json product/recon/skills2/client_skill_manifest.json`
- 产品 `product/local_brain_gateway/bundled_skills/` = **71** 个（与客户端 69 同名，另 `gh-fix-ci` / `ui-design` 为本地命名变体），
  由网关 `/api/skills` 列出（加 1 个用户技能 = 72）。

## 为什么只接 71，不批量导入 151

1. 二进制里的技能是 **SKILL.md + references + LICENSE 交织拼接**的连续语料（每个 frontmatter 块可达 100KB+，
   `references/` 出现 1884 次、`/SKILL.md` 多为正文内的路径引用而非文件边界），**没有干净的逐技能文件分隔**。
2. 强行按 frontmatter 切块会把 references 附录与 license 一起塞进 SKILL.md，产生 11MB 级低质内容，
   违反本仓库「宁可漏报，也不要误报」的质量底线，且会让 `read_skill` 回一堆噪声。
3. 缺的 151 个集中在游戏/音频/3D/视频等垂直域，对本产品（AI 编码 IDE 复刻）不是核心路径。

## 因此

- `bundled_skills` 的 71 个就是**受支持的技能集**；`recon/skills2/test_skill_inventory.py` 钉住 71、220、151 三个数，
  一旦有人误删技能或清单/二进制漂移就红。
- 151 缺口属**内容广度 CAP**（可做但有质量成本），不是下载遗漏。若将来要补，路径是：
  按 frontmatter 抽块 + 人工/脚本切掉 references 与 license 尾巴 × 逐篇质量校验，再逐批加入 `bundled_skills/`。
- 权威清单：`product/recon/skills2/client_skill_manifest.json`（220 名 + description）。

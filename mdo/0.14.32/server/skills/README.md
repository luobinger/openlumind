# 0.14.32 技能增量

- `added/`：0.14.32 新增的 4 个技能上游原文（`app-protection`、`code-map`、`cyber-defense`、`market-hunter`），含 `.mrdayone-skill.json` 与 `LICENSE`。
- `updated/`：16 个内容变更技能里**新增或修改的文件**，保持原相对路径；未复制未变化的文件。
- `manifest-0.14.32.json`：MDO 0.14.32 的 `skills-bundled.json`（91 条托管记录）。
- `DIFF-0.14.31.md`：与 0.14.31 快照的逐技能差异，以及 OL `bundled_skills` 的文件集合差。
- `SAFETY-SCAN.md` / `scan.json`：静态安全扫描；只读，未执行任何脚本。

## 应用建议

1. 不要用 `added/` 覆盖 OL 的 4 个本地改写版；OL 版本含 OpenLumind 运行时契约与品牌替换。先对照 `DIFF-0.14.31.md` 判断哪些上游增量还没进 OL。
2. 真正缺的文件：`reverse-engineering/scripts/decompile_slice.py`、`scripts/native_rpc_bridge.py`。其余新增脚本大多已在 OL。
3. `pdf` 的 `forms.md`/`FORMS.md`、`reference.md`/`REFERENCE.md` 在 macOS 大小写不敏感文件系统上等价，不要重复建两份。
4. `blender/scripts/render_preview.py`、`penetration-testing/PHASES-EXTENDED.md` 是 OL 多出来的文件，不是上游增量；不要为了“对齐”删除。
5. `cyber-defense`、`app-protection`、`market-hunter`、`penetration-testing` 的脚本继续放在 REA/显式授权/审批门后；不要自动执行。

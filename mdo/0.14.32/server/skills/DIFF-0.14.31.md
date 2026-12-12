# 0.14.32 技能增量（对照 0.14.31 快照）

- 0.14.31 技能目录：89
- 0.14.32 技能目录：93
- 新增技能：4
- 内容变更技能：16


## 新增技能

- `app-protection`：8 文件，104,044 B
- `code-map`：3 文件，7,437 B
- `cyber-defense`：9 文件，90,013 B
- `market-hunter`：7 文件，92,379 B

## 内容变更技能


### `animation` (+4 -0 ~4)
- 新增 `scripts/_film_boot.py`
- 新增 `scripts/app_capture_film.py`
- 新增 `scripts/film_render.py`
- 新增 `scripts/smart_edit.py`
- 修改 `SKILL.md`
- 修改 `scripts/_motion.py`
- 修改 `scripts/frames.py`
- 修改 `scripts/video_check.py`

### `app-scripting` (+1 -0 ~2)
- 新增 `scripts/reconcile_office.py`
- 修改 `SKILL.md`
- 修改 `bridges/python_bridge.py`

### `audio` (+4 -0 ~1)
- 新增 `scripts/beat_detect.py`
- 新增 `scripts/foley.py`
- 新增 `scripts/music_fetch.py`
- 新增 `scripts/voiceover_duck.py`
- 修改 `SKILL.md`

### `blender` (+8 -0 ~6)
- 新增 `scripts/_character_parts.py`
- 新增 `scripts/_motion_clips.py`
- 新增 `scripts/_rig_templates.py`
- 新增 `scripts/apply_animations.py`
- 新增 `scripts/character_base.py`
- 新增 `scripts/pbr_studio.py`
- 新增 `scripts/rig_character.py`
- 新增 `scripts/rig_check.py`
- 修改 `SKILL.md`
- 修改 `scripts/_common.py`
- 修改 `scripts/export_glb.py`
- 修改 `scripts/inspect_model.py`
- 修改 `scripts/look.py`
- 修改 `scripts/sprite_sheet.py`

### `docx` (+0 -0 ~2)
- 修改 `scripts/accept_changes.py`
- 修改 `scripts/office/soffice.py`

### `game-craft` (+0 -0 ~2)
- 修改 `SKILL.md`
- 修改 `references/disciplines/create-game-assets/SKILL.md`

### `godot` (+0 -0 ~1)
- 修改 `SKILL.md`

### `init` (+0 -0 ~1)
- 修改 `SKILL.md`

### `pdf` (+0 -0 ~6)
- 修改 `scripts/check_bounding_boxes.py`
- 修改 `scripts/create_validation_image.py`
- 修改 `scripts/extract_form_field_info.py`
- 修改 `scripts/extract_form_structure.py`
- 修改 `scripts/fill_fillable_fields.py`
- 修改 `scripts/fill_pdf_form_with_annotations.py`

### `penetration-testing` (+5 -1 ~3)
- 新增 `references/infra-cloud-post.md`
- 新增 `references/modern-spa-and-oss.md`
- 新增 `references/web-api-exploitation.md`
- 新增 `scripts/fast_recon.py`
- 新增 `scripts/oss_source_locator.py`
- 删除 `PHASES-EXTENDED.md`
- 修改 `SKILL.md`
- 修改 `scripts/api-recon/harvest_static.py`
- 修改 `scripts/api-recon/spider_mpa.py`

### `phaser` (+0 -0 ~1)
- 修改 `SKILL.md`

### `pptx` (+0 -0 ~2)
- 修改 `scripts/office/soffice.py`
- 修改 `scripts/thumbnail.py`

### `reverse-engineering` (+2 -0 ~1)
- 新增 `scripts/decompile_slice.py`
- 新增 `scripts/native_rpc_bridge.py`
- 修改 `SKILL.md`

### `security-review` (+2 -0 ~1)
- 新增 `scripts/business_logic_audit.mjs`
- 新增 `scripts/localhost_ledger_qa.mjs`
- 修改 `SKILL.md`

### `threejs-game` (+0 -0 ~1)
- 修改 `SKILL.md`

### `xlsx` (+0 -0 ~2)
- 修改 `scripts/office/soffice.py`
- 修改 `scripts/recalc.py`

## OL `bundled_skills` 对照

- `app-protection`：OL 已存在；上游 8 文件，OL 6 文件
  - OL 缺：.mrdayone-skill.json, LICENSE
- `code-map`：OL 已存在；上游 3 文件，OL 4 文件
  - OL 缺：.mrdayone-skill.json, LICENSE
  - OL 多：references/events.md, scripts/cli.mjs, scripts/engine.mjs
- `cyber-defense`：OL 已存在；上游 9 文件，OL 7 文件
  - OL 缺：.mrdayone-skill.json, LICENSE
- `market-hunter`：OL 已存在；上游 7 文件，OL 5 文件
  - OL 缺：.mrdayone-skill.json, LICENSE

### `reverse-engineering` 文件集合差

- OL 缺：scripts/decompile_slice.py, scripts/native_rpc_bridge.py

### `blender` 文件集合差

- OL 多：scripts/render_preview.py

### `penetration-testing` 文件集合差

- OL 多：PHASES-EXTENDED.md

### `pdf` 文件集合差

- OL 缺：FORMS.md, REFERENCE.md
- OL 多：forms.md, reference.md

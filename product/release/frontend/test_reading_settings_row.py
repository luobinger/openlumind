#!/usr/bin/env python3
"""Release guards for the body-reading font size setting in System Settings.

Verifies on the real shipped dist bundles:
1. main-*.js wraps both appearance-tab render registrations so the
   `__olReadingSettingsRow` hook runs for the visible panel and for the settings
   search index built in a detached container.
2. The shipped ol-preferences.js mounts a searchable 正文字号 row (data-search-label)
   with the 14–20 px range wired to the shared reading settings state.
3. The editor font-size label is renamed to 编辑器字号 in Simplified Chinese while
   the appearance reading-size row stays 正文字号.
4. UI font switching, light custom-skin selector, DOM-only heading/lead semantics.
5. Four-color reading palettes (three multi-color + monochrome) shipped in source
   and dist, the single structured list-meta highlight registered as
   `ol-reading-meta`, and regex highlighting removed.
6. Idempotency + mutation guards against the pinned frontend baseline.
"""
from __future__ import annotations

import os
import re
import sys
import unittest
import zipfile
from pathlib import Path

HERE = Path(__file__).resolve().parent
ROOT = HERE.parents[2]
sys.path.insert(0, str(HERE))

import patch_reading_settings_row as prsr  # noqa: E402

DIST = Path(os.environ.get("OPENLUMIND_DIST") or (ROOT / "product" / "app" / "dist"))


def _baseline_main() -> str:
    with zipfile.ZipFile(ROOT / "product" / "release" / "frontend-baseline.zip") as archive:
        for name in archive.namelist():
            if re.fullmatch(r"assets/main-[^/]+\.js", name):
                text = archive.read(name).decode("utf-8")
                if "function dKt(" in text:
                    return text
    raise AssertionError("baseline main chunk not found")


def _zh_i18n() -> str:
    for path in sorted((DIST / "assets").glob("i18n-*.js")):
        text = path.read_text(encoding="utf-8", errors="ignore")
        if '"feature.settings.fontSize.label":`编辑器字号`' in text or '"feature.settings.fontSize.label":`字号`' in text:
            return text
    raise AssertionError("Simplified Chinese i18n chunk with fontSize label not found")


def _strip_css_comments(text: str) -> str:
    return re.sub(r"/\*.*?\*/", "", text, flags=re.S)


class ReadingSettingsRowTests(unittest.TestCase):
    def test_dist_wraps_both_appearance_render_registrations(self) -> None:
        main_src = prsr.find_main(DIST).read_text(encoding="utf-8")
        self.assertEqual(main_src.count(prsr.NEW), 2)
        self.assertNotIn(prsr.OLD, main_src)
        # 一处负责可见面板渲染，一处负责设置搜索的离线索引容器。
        self.assertGreaterEqual(main_src.count("'settings':Hor,'appearance':"), 1)
        self.assertIn("var tsr={'settings':Hor,'appearance':", main_src)

    def test_preferences_script_mounts_searchable_row(self) -> None:
        dist_prefs = (DIST / "assets" / "ol-preferences.js").read_text(encoding="utf-8")
        src_prefs = (HERE / "ui" / "preferences.js").read_text(encoding="utf-8")
        self.assertEqual(dist_prefs, src_prefs)
        self.assertIn("globalThis.__olReadingSettingsRow = readingSettingsRow;", dist_prefs)
        self.assertIn('data-search-label="正文字号"', dist_prefs)
        self.assertIn('class="settings-row ol-reading-size-row"', dist_prefs)
        self.assertIn('min="14" max="20"', dist_prefs)
        self.assertIn("setSize(state.size + Number(button.dataset.olStep))", dist_prefs)

    def test_editor_font_size_label_renamed_to_editor_scope(self) -> None:
        i18n = _zh_i18n()
        self.assertIn('"feature.settings.fontSize.label":`编辑器字号`', i18n)
        self.assertNotIn('"feature.settings.fontSize.label":`字号`', i18n)

    def test_structured_meta_highlight_and_four_color_palettes_shipped(self) -> None:
        """源码与 dist 必须移除正则猜词上色，只保留结构化第四色，并完整交付四档配色。"""
        ui = HERE / "ui"
        prefs_js = (ui / "preferences.js").read_text(encoding="utf-8")
        prefs_css = _strip_css_comments((ui / "preferences.css").read_text(encoding="utf-8"))
        reading_css = _strip_css_comments((ui / "reading.css").read_text(encoding="utf-8"))
        dist_prefs = (DIST / "assets" / "ol-preferences.js").read_text(encoding="utf-8")
        dist_css = _strip_css_comments((DIST / "assets" / "ol-workbench.css").read_text(encoding="utf-8"))

        banned_common = (
            "ol-reading-label", "ol-reading-value", "ol-reading-time", "data-ol-guide",
            "acceptMetric", "acceptClock", "const metric =", "const clock =",
            "const lead =", "const guide =", "分层阅读", "暖橘 / 青绿", "青绿 / 暖橘",
            "松烟赤铜", "书卷琥珀", "靛岚丹砂",
        )
        banned_js = ("metric", "clock")
        for name, text, extra in (
            ("preferences.js", prefs_js, banned_js),
            ("preferences.css", prefs_css, ()),
            ("reading.css", reading_css, ()),
            ("dist ol-preferences.js", dist_prefs, banned_js),
            ("dist ol-workbench.css", dist_css, ()),
        ):
            for token in (*banned_common, *extra):
                self.assertNotIn(token, text, f"{name} still contains {token!r}")

        for name, text in (("source", prefs_js), ("dist", dist_prefs)):
            self.assertIn("palette: ['正文配色', ['画廊三原', '宋瓷绯陶', '霁紫鎏金', '单色']]", text, name)
            self.assertIn("palette: '画廊三原'", text, name)
            self.assertIn("data-ol-heading", text, name)
            self.assertIn("data-ol-lead", text, name)
            self.assertIn("effectiveChildren", text, name)
            # 唯一结构化第四色：ol-reading-meta，单色与游戏模式关闭。
            self.assertIn("ol-reading-meta", text, name)
            self.assertIn("CSS.highlights", text, name)
            self.assertIn("new Highlight", text, name)
            self.assertIn("StaticRange", text, name)
            self.assertIn("WeakMap", text, name)
            self.assertIn(r"/^\s*([（(][^（）()\n]{1,60}[）)])/", text, name)
            self.assertIn("state.palette !== '单色'", text, name)
            self.assertIn("root.dataset.game !== 'on'", text, name)
            self.assertEqual(re.findall(r"highlights\.set\('([^']+)'", text), ["ol-reading-meta"], name)
            for token in ('[contenteditable="true"]', ".agent-tool-step", ".think-card", "pre", ".monaco-editor", ".xterm"):
                self.assertIn(token, text, name)

        # 实时预览使用标准 Markdown HTML 展示四色与字形/块级层次。
        for token in (
            "<h1>", "<h2>", "<mark>", "<em>", "<strong><em>", "<u>", "<li><strong>",
            "（精度 ±0.2%）", "href=\"#\"", "<blockquote>", "<table>", "<code>",
            "<pre><code>", "ol-reading-preview-label",
        ):
            self.assertIn(token, prefs_js)

        palettes = {
            "画廊三原": {
                "light": [
                    ("--ol-title", "#1E4D8C"), ("--ol-section", "#3E6B38"),
                    ("--ol-marker", "var(--ol-section)"), ("--ol-emphasis", "#9E3346"),
                    ("--ol-meta", "#8A6118"), ("--ol-prose-link", "var(--ol-meta)"),
                    ("--ol-quote-bg", "#eff4ed"), ("--ol-table-head", "#ebf1f8"),
                    ("--ol-snippet-bg", "#f0f0f3"), ("--ol-mark-bg", "rgba(158, 51, 70, 0.09)"),
                ],
                "dark": [
                    ("--ol-title", "#95BFF0"), ("--ol-section", "#93BE85"),
                    ("--ol-marker", "var(--ol-section)"), ("--ol-emphasis", "#E68596"),
                    ("--ol-meta", "#D9BA7B"),
                    ("--ol-quote-bg", "#172116"), ("--ol-table-head", "#161f2b"),
                    ("--ol-snippet-bg", "#1e1e22"), ("--ol-mark-bg", "rgba(230, 133, 150, 0.14)"),
                ],
            },
            "宋瓷绯陶": {
                "light": [
                    ("--ol-title", "#1F3B5C"), ("--ol-section", "#1A6D60"),
                    ("--ol-marker", "var(--ol-section)"), ("--ol-emphasis", "#B54128"),
                    ("--ol-meta", "#8A621B"), ("--ol-prose-link", "var(--ol-meta)"),
                    ("--ol-quote-bg", "#edf4f2"), ("--ol-table-head", "#edf1f5"),
                    ("--ol-snippet-bg", "#f0eff3"), ("--ol-mark-bg", "rgba(181, 65, 40, 0.09)"),
                ],
                "dark": [
                    ("--ol-title", "#E4ECF4"), ("--ol-section", "#66C4B0"),
                    ("--ol-marker", "var(--ol-section)"), ("--ol-emphasis", "#E88B72"),
                    ("--ol-meta", "#D9BE82"),
                    ("--ol-quote-bg", "#142220"), ("--ol-table-head", "#191f26"),
                    ("--ol-snippet-bg", "#1d1e22"), ("--ol-mark-bg", "rgba(232, 139, 114, 0.14)"),
                ],
            },
            "霁紫鎏金": {
                "light": [
                    ("--ol-title", "#3B387A"), ("--ol-section", "#1B6B60"),
                    ("--ol-marker", "var(--ol-section)"), ("--ol-emphasis", "#91580E"),
                    ("--ol-meta", "#9C4256"), ("--ol-prose-link", "var(--ol-meta)"),
                    ("--ol-quote-bg", "#edf4f2"), ("--ol-table-head", "#efeff7"),
                    ("--ol-snippet-bg", "#f1f0f4"), ("--ol-mark-bg", "rgba(145, 88, 14, 0.10)"),
                ],
                "dark": [
                    ("--ol-title", "#B2B8F2"), ("--ol-section", "#68C2B0"),
                    ("--ol-marker", "var(--ol-section)"), ("--ol-emphasis", "#E5B96B"),
                    ("--ol-meta", "#DC96A4"),
                    ("--ol-quote-bg", "#142220"), ("--ol-table-head", "#1a1b2b"),
                    ("--ol-snippet-bg", "#1e1e24"), ("--ol-mark-bg", "rgba(229, 185, 107, 0.14)"),
                ],
            },
            "单色": {
                "light": [
                    ("--ol-title", "var(--ol-ink)"), ("--ol-section", "var(--ol-ink)"),
                    ("--ol-marker", "var(--ol-muted)"), ("--ol-emphasis", "var(--ol-ink)"),
                    ("--ol-meta", "var(--ol-muted)"), ("--ol-prose-link", "var(--ol-link)"),
                    ("--ol-quote-bg", "var(--ol-soft)"), ("--ol-quote-border", "var(--ol-line)"),
                    ("--ol-table-head", "var(--ol-soft)"), ("--ol-snippet-bg", "var(--ol-soft)"),
                    ("--ol-mark-bg", "var(--ol-selected)"),
                ],
            },
        }
        for css_name, css in (("preferences.css", prefs_css), ("dist ol-workbench.css", dist_css)):
            for palette, modes in palettes.items():
                light_selector = f':root:root[data-ol-palette="{palette}"]'
                for mode, declarations in modes.items():
                    selector = light_selector if mode == "light" else (
                        f'{light_selector}:is([data-theme="dark"], .dark:not([data-theme="light"]))'
                    )
                    marker = selector + " {"
                    self.assertIn(marker, css, f"{css_name} missing {selector}")
                    start = css.index(marker) + len(marker)
                    end = css.index("}", start)
                    block = " ".join(css[start:end].split())
                    for prop, value in declarations:
                        self.assertIn(f"{prop}: {value};", block, f"{css_name} {selector} missing {prop}")
            self.assertIn("::highlight(ol-reading-meta) { color: var(--ol-meta); }", css, css_name)

        reading_flat = " ".join(reading_css.split())
        for expected in (
            "& > h1 { color: var(--ol-title); font-size: 1.3125em; font-weight: 700;",
            "& > h2 { color: var(--ol-title); font-size: 1.125em; font-weight: 700;",
            "& > h2:not(:first-child) { margin-top: calc(var(--ol-gap) + 14px); padding-top: 12px; border-top: 1px solid var(--ol-line); }",
            "& > :is(p, ul, ol, blockquote) strong, & > strong { color: var(--ol-emphasis, var(--ol-ink)); font-weight: 650; }",
            "& > p[data-ol-heading] > strong:first-child { color: var(--ol-title); font-size: 1.08em; font-weight: 700; }",
            "& > p[data-ol-lead] > strong:first-child,",
            "& > :is(ul, ol) li[data-ol-lead] > strong:first-child,",
            "& > :is(ul, ol) li[data-ol-lead] > p:first-child > strong:first-child { color: var(--ol-section); font-size: 1em; font-weight: 600; }",
            "& > :is(p, ul, ol, blockquote, .md-table, table) em, & > em { font-style: italic; color: var(--ol-ink); }",
            "& > :is(p, ul, ol, blockquote, .md-table, table) a[href], & > a[href] { color: var(--ol-prose-link, var(--ol-link)); text-decoration: underline; text-underline-offset: .22em; text-decoration-thickness: 1px; }",
            "& > :is(p, ul, ol, blockquote, .md-table, table) :is(u, ins), & > :is(u, ins) { text-decoration: underline; text-decoration-color: var(--ol-emphasis, var(--ol-ink)); text-underline-offset: .22em; text-decoration-thickness: 1.5px; }",
            "border-left: 3px solid var(--ol-quote-border, var(--ol-section));",
            "border-radius: 0 var(--ol-radius) var(--ol-radius) 0;",
            "margin: calc(var(--ol-gap) + 4px) 0; padding: .7em 1.05em;",
            "margin: calc(var(--ol-gap) + 4px) 0; border-radius: 8px; border: 1px solid var(--ol-line);",
        ):
            self.assertIn(expected, reading_flat)
        mark_block = re.search(
            r"& > :is\(p, ul, ol, blockquote, \.md-table, table\) mark:not\(\[class\]\),\s*"
            r"& > mark:not\(\[class\]\) \{.*?box-decoration-break: clone;\s*\}",
            reading_css, flags=re.S,
        )
        self.assertIsNotNone(mark_block, "mark rule missing in reading.css")
        self.assertIn("font-style: normal;", mark_block.group(0))
        self.assertIn("font-weight: 650;", mark_block.group(0))
        strong_em_block = re.search(
            r"& > :is\(p, ul, ol, blockquote, \.md-table, table\) :is\(strong em, em strong\),\s*"
            r"& > :is\(strong em, em strong\) \{.*?box-decoration-break: clone;\s*\}",
            reading_css, flags=re.S,
        )
        self.assertIsNotNone(strong_em_block, "strong em rule missing in reading.css")
        self.assertIn("font-style: italic;", strong_em_block.group(0))
        self.assertNotIn("font-style: normal", strong_em_block.group(0))
        for expected in (
            "background: var(--ol-mark-bg, var(--ol-warm-bg));",
            "color: var(--ol-emphasis, var(--ol-ink));",
            "font-weight: 650;",
        ):
            self.assertIn(expected, strong_em_block.group(0))
        for block in (mark_block.group(0), strong_em_block.group(0)):
            self.assertNotIn("--ol-cool-bg", block)
            self.assertNotIn("--ol-cool", block)

    def test_ui_font_chain_and_custom_skin_selector(self) -> None:
        """静态守卫：字体变量必须穿透 .feature-panel，皮肤亮色不依赖显式 light。"""
        ui = HERE / "ui"
        material = _strip_css_comments((ui / "material.css").read_text(encoding="utf-8"))
        self.assertIn("--ol-ui-system:", material)
        self.assertEqual(material.count("--ol-ui: var(--font, var(--ol-ui-system));"), 2)
        self.assertIn(":root .feature-panel", material)
        self.assertIn("--ol-font: var(--ol-ui);", material)

        settings = _strip_css_comments((ui / "settings.css").read_text(encoding="utf-8"))
        self.assertNotIn("--font: var(--ol-ui)", settings)

        reading = _strip_css_comments((ui / "reading.css").read_text(encoding="utf-8"))
        self.assertIn(':root:root[data-skin="on"]:not([data-theme="dark"]):not([data-game="on"])', reading)
        self.assertNotIn('[data-skin="on"][data-theme="light"]', reading)

        dist_css = _strip_css_comments((DIST / "assets" / "ol-workbench.css").read_text(encoding="utf-8"))
        self.assertEqual(dist_css.count("--ol-ui: var(--font, var(--ol-ui-system));"), 2)
        self.assertNotIn("--font: var(--ol-ui)", dist_css)
        self.assertIn(':root:root[data-skin="on"]:not([data-theme="dark"]):not([data-game="on"])', dist_css)

    def test_review_guards_game_mode_font_skin_palette_accent(self) -> None:
        ui = HERE / "ui"
        for name in ("material.css", "controls.css", "reading.css", "workspace.css", "preferences.css"):
            text = (ui / name).read_text(encoding="utf-8")
            self.assertNotIn('data-ui-mode="game"', text, name)
        prefs_css = (ui / "preferences.css").read_text(encoding="utf-8")
        self.assertIn(':root[data-game="on"] .ol-reading-button { display: none; }', prefs_css)

        # 界面字体开关：material.css 不得再覆盖 --font。
        material = (ui / "material.css").read_text(encoding="utf-8")
        self.assertNotIn("--font: var(--ol-ui)", material)
        # 自定义皮肤半透规则仍被后加载的样式表保留。
        self.assertIn('[data-skin="on"]', (ui / "controls.css").read_text(encoding="utf-8"))
        self.assertIn("var(--editor-bg-opaque) 82%", (ui / "reading.css").read_text(encoding="utf-8"))
        self.assertIn("var(--ol-surface-blur)", (ui / "workspace.css").read_text(encoding="utf-8"))

        # 色板精简 + 强调色补丁同步到青绿。
        palette = re.sub(r"/\*.*?\*/", "", (ui / "palette.css").read_text(encoding="utf-8"), flags=re.S)
        self.assertIn("--brand:", palette)
        self.assertNotIn("@theme", palette)
        prep = (ROOT / "product/scripts/prepare_dist.sh").read_text(encoding="utf-8")
        prep_code = "\n".join(line for line in prep.splitlines() if not line.lstrip().startswith("#"))
        self.assertNotIn("@layer olPalette", prep_code)
        import patch_accent
        self.assertEqual(patch_accent.ACCENT_HEX, "#007460")
        for asset in (DIST / "assets").glob("*.css"):
            text = asset.read_text(encoding="utf-8", errors="ignore")
            self.assertNotIn("rgba(217,119,87,", text, asset.name)
            self.assertNotIn("rgba(217, 119, 87,", text, asset.name)

        # 设置行并入「正文阅读」分组，并在缺少外观网格时不插入。
        prefs_js = (ui / "preferences.js").read_text(encoding="utf-8")
        self.assertIn("ol-reading-open-row", prefs_js)
        self.assertIn("if (!grid) return;", prefs_js)
        self.assertNotIn("else container.append(group)", prefs_js)
        self.assertIn("if (entry.isConnected && quick.isConnected) return;", prefs_js)
        self.assertNotIn(".appearance-theme-grid", prefs_js.split("function mount(")[1].split("function readingSettingsRow")[0])

    def test_idempotency_and_baseline_mutation(self) -> None:
        main_src = prsr.find_main(DIST).read_text(encoding="utf-8")
        self.assertEqual(prsr.patch_main(main_src), main_src)

        baseline = _baseline_main()
        self.assertEqual(baseline.count(prsr.OLD), 2)
        patched = prsr.patch_main(baseline)
        self.assertEqual(patched.count(prsr.NEW), 2)
        self.assertEqual(prsr.patch_main(patched), patched)

        # 只包住一个注册点（搜索或面板漏一个）必须判失败。
        half = baseline.replace(prsr.OLD, prsr.NEW, 1)
        with self.assertRaises(ValueError):
            prsr.patch_main(half)


if __name__ == "__main__":
    suite = unittest.defaultTestLoader.loadTestsFromTestCase(ReadingSettingsRowTests)
    result = unittest.TextTestRunner(verbosity=2).run(suite)
    passed = result.testsRun - len(result.failures) - len(result.errors)
    print(f"{passed}/{result.testsRun} passed")
    raise SystemExit(0 if result.wasSuccessful() else 1)

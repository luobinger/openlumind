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
5. Three-color reading palettes shipped in source and dist, and regex highlighting removed.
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

    def test_regex_highlight_removed_and_three_color_palettes_shipped(self) -> None:
        """源码与 dist 必须彻底移除正则猜词上色，并完整交付三套三色配色与单色。"""
        ui = HERE / "ui"
        prefs_js = (ui / "preferences.js").read_text(encoding="utf-8")
        prefs_css = _strip_css_comments((ui / "preferences.css").read_text(encoding="utf-8"))
        reading_css = _strip_css_comments((ui / "reading.css").read_text(encoding="utf-8"))
        dist_prefs = (DIST / "assets" / "ol-preferences.js").read_text(encoding="utf-8")
        dist_css = _strip_css_comments((DIST / "assets" / "ol-workbench.css").read_text(encoding="utf-8"))

        banned = (
            "CSS.highlights", "::highlight(", "new Highlight", "StaticRange",
            "ol-reading-label", "ol-reading-value", "ol-reading-time", "data-ol-guide",
            "acceptMetric", "acceptClock", "const metric =", "const clock =",
            "const lead =", "const guide =", "分层阅读", "暖橘 / 青绿", "青绿 / 暖橘",
        )
        for name, text in (
            ("preferences.js", prefs_js),
            ("preferences.css", prefs_css),
            ("reading.css", reading_css),
            ("dist ol-preferences.js", dist_prefs),
            ("dist ol-workbench.css", dist_css),
        ):
            for token in banned:
                self.assertNotIn(token, text, f"{name} still contains {token!r}")

        for name, text in (("source", prefs_js), ("dist", dist_prefs)):
            self.assertIn("palette: ['正文配色', ['松烟赤铜', '书卷琥珀', '靛岚丹砂', '单色']]", text, name)
            self.assertIn("palette: '松烟赤铜'", text, name)
            self.assertIn("data-ol-heading", text, name)
            self.assertIn("data-ol-lead", text, name)
            self.assertIn("effectiveChildren", text, name)
            for token in ('[contenteditable="true"]', ".agent-tool-step", ".think-card", "pre", ".monaco-editor", ".xterm"):
                self.assertIn(token, text, name)

        # 实时预览使用标准 Markdown HTML 展示三色层次。
        for token in ("<h1>", "<h2>", "<mark>", "<li><strong>", "href=\"#\"", "<blockquote>", "<table>", "<code>", "<pre><code>", "ol-reading-preview-label"):
            self.assertIn(token, prefs_js)

        palettes = {
            "松烟赤铜": {
                "light": [
                    ("--ol-title", "#1F3A4D"), ("--ol-section", "#1F6E61"),
                    ("--ol-marker", "var(--ol-section)"), ("--ol-emphasis", "#A44A28"),
                    ("--ol-quote-bg", "#eef4f3"), ("--ol-table-head", "#edf2f5"),
                    ("--ol-snippet-bg", "#eff0f3"), ("--ol-mark-bg", "rgba(164, 74, 40, 0.10)"),
                    ("--ol-prose-link", "var(--ol-section)"),
                ],
                "dark": [
                    ("--ol-title", "#9BB8CE"), ("--ol-section", "#6EC0AE"),
                    ("--ol-marker", "var(--ol-section)"), ("--ol-emphasis", "#DF9E6F"),
                    ("--ol-quote-bg", "#15211f"), ("--ol-table-head", "#172027"),
                    ("--ol-snippet-bg", "#1d1e22"), ("--ol-mark-bg", "rgba(223, 158, 111, 0.14)"),
                ],
            },
            "书卷琥珀": {
                "light": [
                    ("--ol-title", "#3D2E22"), ("--ol-section", "#4B6945"),
                    ("--ol-marker", "var(--ol-section)"), ("--ol-emphasis", "#9B5318"),
                    ("--ol-quote-bg", "#f2f4ee"), ("--ol-table-head", "#f4f1ec"),
                    ("--ol-snippet-bg", "#f2f0ec"), ("--ol-mark-bg", "rgba(155, 83, 24, 0.10)"),
                    ("--ol-prose-link", "var(--ol-section)"),
                ],
                "dark": [
                    ("--ol-title", "#E5D8C5"), ("--ol-section", "#9AB38E"),
                    ("--ol-marker", "var(--ol-section)"), ("--ol-emphasis", "#E2A866"),
                    ("--ol-quote-bg", "#1a2018"), ("--ol-table-head", "#211e19"),
                    ("--ol-snippet-bg", "#1f1e1c"), ("--ol-mark-bg", "rgba(226, 168, 102, 0.14)"),
                ],
            },
            "靛岚丹砂": {
                "light": [
                    ("--ol-title", "#273A69"), ("--ol-section", "#604F8B"),
                    ("--ol-marker", "var(--ol-section)"), ("--ol-emphasis", "#A83D4C"),
                    ("--ol-quote-bg", "#f2f0f7"), ("--ol-table-head", "#eef0f7"),
                    ("--ol-snippet-bg", "#f1f0f5"), ("--ol-mark-bg", "rgba(168, 61, 76, 0.09)"),
                    ("--ol-prose-link", "var(--ol-section)"),
                ],
                "dark": [
                    ("--ol-title", "#9AB4E3"), ("--ol-section", "#B7A6DC"),
                    ("--ol-marker", "var(--ol-section)"), ("--ol-emphasis", "#E2929A"),
                    ("--ol-quote-bg", "#1d1a26"), ("--ol-table-head", "#181e2b"),
                    ("--ol-snippet-bg", "#1e1d24"), ("--ol-mark-bg", "rgba(226, 146, 154, 0.14)"),
                ],
            },
            "单色": {
                "light": [
                    ("--ol-title", "var(--ol-ink)"), ("--ol-section", "var(--ol-ink)"),
                    ("--ol-marker", "var(--ol-muted)"), ("--ol-emphasis", "var(--ol-ink)"),
                    ("--ol-quote-bg", "var(--ol-soft)"), ("--ol-quote-border", "var(--ol-line)"),
                    ("--ol-table-head", "var(--ol-soft)"), ("--ol-snippet-bg", "var(--ol-soft)"),
                    ("--ol-mark-bg", "var(--ol-selected)"), ("--ol-prose-link", "var(--ol-link)"),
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

        reading_flat = " ".join(reading_css.split())
        for expected in (
            "& > h1 { color: var(--ol-title); font-size: 1.3125em; font-weight: 650;",
            "& > h2 { color: var(--ol-title); font-size: 1.125em; font-weight: 650;",
            "& > p[data-ol-heading] > strong:first-child { color: var(--ol-title); font-size: 1.08em; font-weight: 650; }",
            "& > p[data-ol-lead] > strong:first-child,",
            "& > :is(ul, ol) li[data-ol-lead] > strong:first-child,",
            "& > :is(ul, ol) li[data-ol-lead] > p:first-child > strong:first-child { color: var(--ol-section); font-size: 1em; font-weight: 600; }",
            "background: var(--ol-mark-bg, var(--ol-warm-bg)); color: var(--ol-emphasis, var(--ol-ink));",
            "border-left: 3px solid var(--ol-quote-border, var(--ol-section));",
            "border-radius: 0 var(--ol-radius) var(--ol-radius) 0;",
            "color: var(--ol-prose-link, var(--ol-link));",
        ):
            self.assertIn(expected, reading_flat)
        mark_block = re.search(
            r"& > :is\(p, ul, ol\) :is\(mark:not\(\[class\]\), strong em, em strong\),.*?box-decoration-break: clone;\s*\}",
            reading_css, flags=re.S,
        )
        self.assertIsNotNone(mark_block, "mark rule missing in reading.css")
        self.assertNotIn("--ol-cool-bg", mark_block.group(0))
        self.assertNotIn("--ol-cool", mark_block.group(0))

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

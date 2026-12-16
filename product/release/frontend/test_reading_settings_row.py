#!/usr/bin/env python3
"""Release guards for the body-reading font size setting in System Settings.

Verifies on the real shipped dist bundles:
1. main-*.js wraps both appearance-tab render registrations so the
   `__olReadingSettingsRow` hook runs for the visible panel and for the settings
   search index built in a detached container.
2. The shipped ol-preferences.js removes the legacy restart-only uiFont row (both
   native-select simulations and the real mselect row), drops an emptied
   settings-group, and mounts searchable 正文字号 + 阅读设置 rows for the visible
   panel and the detached search index.
3. The editor font-size label is renamed to 编辑器字号 in Simplified Chinese while
   the appearance reading-size row stays 正文字号.
4. Non-game UI and default body text resolve through --ol-ui-system; Songti/Kaiti
   only override --ol-font, while game mode and the light custom-skin selector stay intact.
5. Four-color reading palettes (three multi-color + monochrome) shipped in source
   and dist, the single structured list-meta highlight registered as
   `ol-reading-meta`, and regex highlighting removed.
6. Idempotency + mutation guards against the pinned frontend baseline.
"""
from __future__ import annotations

import json
import os
import re
import shutil
import subprocess
import sys
import textwrap
import unittest
import zipfile
from pathlib import Path

HERE = Path(__file__).resolve().parent
ROOT = HERE.parents[2]
sys.path.insert(0, str(HERE))

import patch_reading_settings_row as prsr  # noqa: E402

DIST = Path(os.environ.get("OPENLUMIND_DIST") or (ROOT / "product" / "app" / "dist"))

EXPECTED_ICONS3D = (
    "battery", "bell", "book", "bulb", "calendar", "chart", "check", "clock",
    "cloud", "code", "compass", "danger", "database", "doc", "gear", "globe",
    "info", "lock", "microchip", "rain", "rocket", "search", "shield", "sparkle",
    "sun", "target", "thermometer", "trophy", "warning", "wrench",
)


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
    def test_legacy_ui_font_row_predicate_matches_only_the_removed_switch(self) -> None:
        """Extract the shipped predicate and prove it matches old uiFont rows without eating neighbors."""
        prefs = (HERE / "ui" / "preferences.js").read_text(encoding="utf-8")
        start = prefs.index("function isLegacyUiFontRow(")
        brace = prefs.index("{", start)
        depth = 0
        end = brace
        for index in range(brace, len(prefs)):
            if prefs[index] == "{":
                depth += 1
            elif prefs[index] == "}":
                depth -= 1
                if depth == 0:
                    end = index + 1
                    break
        function_source = prefs[start:end]
        script = textwrap.dedent(r"""
            const assert = require("node:assert/strict");
            const isLegacyUiFontRow = new Function(
              __FUNCTION_SOURCE__ + "; return isLegacyUiFontRow;"
            )();
            const row = ({ options = [], hint = "", mselect = false }) => ({
              querySelectorAll(selector) {
                return selector === "select option" ? options.map(value => ({ value })) : [];
              },
              querySelector(selector) {
                if (selector === ".settings-row__hint") return hint ? { textContent: hint } : null;
                if (selector === ".mselect .mselect__btn[aria-haspopup=\"listbox\"] .mselect__label") {
                  return mselect ? {} : null;
                }
                return null;
              },
            });
            assert.equal(isLegacyUiFontRow(row({ options: ["new", "classic"] })), true);
            assert.equal(isLegacyUiFontRow(row({ options: ["new", "other", "classic"] })), true);
            assert.equal(isLegacyUiFontRow(row({
              hint: "新字体：英文 Newsreader、中文 Noto Sans SC。切换后重启软件生效",
              mselect: true,
            })), true);
            assert.equal(isLegacyUiFontRow(row({ options: ["new"] })), false);
            assert.equal(isLegacyUiFontRow(row({ options: ["classic"] })), false);
            assert.equal(isLegacyUiFontRow(row({ hint: "布局、新外观与界面缩放" })), false);
            assert.equal(isLegacyUiFontRow(row({
              hint: "英文 Newsreader 与 Noto Sans SC",
              mselect: false,
            })), false);
            assert.equal(isLegacyUiFontRow(row({ hint: "英文 Newsreader", mselect: true })), false);
            console.log("PASS legacy uiFont row predicate");
        """).replace("__FUNCTION_SOURCE__", json.dumps(function_source))
        proc = subprocess.run(
            ["node", "-e", script],
            capture_output=True,
            text=True,
            encoding="utf-8",
        )
        self.assertEqual(proc.returncode, 0, f"node failed:\n{proc.stdout}\n{proc.stderr}")
        self.assertIn("PASS legacy uiFont row predicate", proc.stdout)
        self.assertIn("selectValues.includes('new') && selectValues.includes('classic')", function_source)
        self.assertIn("hint.includes('Newsreader') && hint.includes('Noto Sans SC')", function_source)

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
        # 可见外观页与离线搜索索引共用该钩子；旧重启字体行必须在幂等返回前被移除。
        self.assertIn("function isLegacyUiFontRow(row)", dist_prefs)
        self.assertIn("selectValues.includes('new') && selectValues.includes('classic')", dist_prefs)
        self.assertIn("hint.includes('Newsreader') && hint.includes('Noto Sans SC')", dist_prefs)
        self.assertIn('.mselect .mselect__btn[aria-haspopup="listbox"] .mselect__label', dist_prefs)
        self.assertIn("const group = row.closest('.settings-group');", dist_prefs)
        self.assertIn("if (group && !group.querySelector('.settings-row')) group.remove();", dist_prefs)
        legacy_cleanup = dist_prefs.index("if (!isLegacyUiFontRow(row)) continue;")
        idempotent_return = dist_prefs.index("if (container.querySelector('.ol-reading-group')) return;")
        self.assertLess(
            legacy_cleanup,
            idempotent_return,
            "legacy uiFont cleanup must run before the reading-group idempotency return",
        )
        self.assertIn("globalThis.__olReadingSettingsRow = readingSettingsRow;", dist_prefs)
        self.assertIn('data-search-label="正文字号"', dist_prefs)
        self.assertIn('data-search-label="阅读设置"', dist_prefs)
        self.assertIn("data-search-hint=\"阅读设置 正文阅读 正文字体", dist_prefs)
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
        """静态守卫：旧 uiFont 重启开关不再穿透，界面与默认正文锁到系统无衬线。"""
        ui = HERE / "ui"
        material = _strip_css_comments((ui / "material.css").read_text(encoding="utf-8"))
        self.assertIn("--ol-ui-system:", material)
        self.assertEqual(material.count("--ol-ui: var(--ol-ui-system);"), 1)
        self.assertEqual(material.count("--ol-font: var(--ol-ui);"), 1)
        self.assertIn('--font: var(--ol-ui-system);', material)
        self.assertIn(':root[data-game="on"]', material)
        self.assertIn('--ol-ui: var(--font, var(--ol-ui-system));', material)
        self.assertIn(':root:root:root:not([data-game="on"]) :is(.feature-panel, .rtg-picker__menu)', material)
        self.assertNotIn(":root .feature-panel", material)
        self.assertNotIn("data-ui-font", material)
        self.assertNotIn("Newsreader", material)

        for name in ("material.css", "preferences.css", "reading.css", "settings.css"):
            css = _strip_css_comments((ui / name).read_text(encoding="utf-8"))
            self.assertNotIn("data-ui-font", css, name)
            self.assertNotIn("Newsreader", css, name)

        settings = _strip_css_comments((ui / "settings.css").read_text(encoding="utf-8"))
        self.assertNotIn("--font: var(--ol-ui)", settings)

        preferences = _strip_css_comments((ui / "preferences.css").read_text(encoding="utf-8"))
        self.assertEqual(preferences.count("--ol-font:"), 2)
        self.assertIn(':root[data-ol-font="宋体"] { --ol-font:', preferences)
        self.assertIn(':root[data-ol-font="楷体"] { --ol-font:', preferences)
        self.assertNotIn("--ol-ui:", preferences)

        reading = _strip_css_comments((ui / "reading.css").read_text(encoding="utf-8"))
        self.assertIn(':root:root[data-skin="on"]:not([data-theme="dark"]):not([data-game="on"])', reading)
        self.assertNotIn('[data-skin="on"][data-theme="light"]', reading)

        theme = _strip_css_comments((HERE / "ol-theme.css").read_text(encoding="utf-8"))
        self.assertNotIn("var(--font", theme)

        dist_css = _strip_css_comments((DIST / "assets" / "ol-workbench.css").read_text(encoding="utf-8"))
        self.assertEqual(dist_css.count("--ol-ui: var(--ol-ui-system);"), 1)
        self.assertEqual(dist_css.count("--ol-font: var(--ol-ui);"), 1)
        self.assertNotIn("data-ui-font", dist_css)
        self.assertNotIn("Newsreader", dist_css)
        self.assertNotIn("--font: var(--ol-ui)", dist_css)
        self.assertIn(':root:root[data-skin="on"]:not([data-theme="dark"]):not([data-game="on"])', dist_css)

        html = (DIST / "index.html").read_text(encoding="utf-8")
        legacy_font = re.search(r'href="/assets/ui-font-[^"]+\.css"', html)
        self.assertIsNotNone(legacy_font, "baseline ui-font stylesheet link missing")
        self.assertLess(
            html.index(legacy_font.group(0)),
            html.index('href="/assets/ol-workbench.css"'),
            "font lock must load after the baseline ui-font stylesheet",
        )

    def test_review_guards_game_mode_font_skin_palette_accent(self) -> None:
        ui = HERE / "ui"
        for name in ("material.css", "controls.css", "reading.css", "workspace.css", "preferences.css"):
            text = (ui / name).read_text(encoding="utf-8")
            self.assertNotIn('data-ui-mode="game"', text, name)
        prefs_css = (ui / "preferences.css").read_text(encoding="utf-8")
        self.assertIn(':root[data-game="on"] .ol-reading-button { display: none; }', prefs_css)

        # 界面字体锁：material.css 只允许游戏模式回落基线字体，常规界面不再跟随 --font。
        material = (ui / "material.css").read_text(encoding="utf-8")
        self.assertNotIn("--font: var(--ol-ui)", material)
        self.assertIn(':root:not([data-game="on"])', material)
        self.assertIn('--font: var(--ol-ui-system);', material)
        self.assertIn(':root[data-game="on"]', material)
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


class InfoCardsSystemTests(unittest.TestCase):
    """Guards for the 8 body-reading cards, 30 3D icons and prompt contract."""

    @staticmethod
    def _flatten_css(text: str) -> str:
        return " ".join(_strip_css_comments(text).split())

    def _run_node(self, args: list[str]) -> str:
        node = shutil.which("node")
        self.assertIsNotNone(node, "node not found (needed for info-card contract tests)")
        proc = subprocess.run(
            [node, *args], capture_output=True, text=True, encoding="utf-8"
        )
        self.assertEqual(
            proc.returncode,
            0,
            f"node failed ({proc.returncode}):\nSTDOUT:\n{proc.stdout}\nSTDERR:\n{proc.stderr}",
        )
        return proc.stdout

    def test_dist_cards_script_styles_icons_and_index_order(self) -> None:
        """A cards source that never reaches dist is dead weight, not a shipped feature."""
        src_cards = HERE / "ui" / "cards.js"
        dist_cards = DIST / "assets" / "ol-cards.js"
        self.assertTrue(src_cards.is_file(), "missing release info-card renderer")
        self.assertTrue(dist_cards.is_file(), "dist is missing ol-cards.js")
        self.assertEqual(
            dist_cards.read_bytes(), src_cards.read_bytes(),
            "dist ol-cards.js differs from release/frontend/ui/cards.js",
        )
        self._run_node(["--check", str(dist_cards)])

        src_css = HERE / "ui" / "cards.css"
        workbench = DIST / "assets" / "ol-workbench.css"
        self.assertTrue(src_css.is_file(), "missing release info-card stylesheet")
        self.assertTrue(workbench.is_file(), "dist is missing ol-workbench.css")
        src_css_flat = self._flatten_css(src_css.read_text(encoding="utf-8"))
        dist_css_flat = self._flatten_css(workbench.read_text(encoding="utf-8"))
        key_rules = (
            ".ol-callout",
            ".ol-summary",
            ".ol-kpi__grid",
            ".ol-cards__grid",
            ".ol-spec__grid",
            ".ol-compare__grid",
            ".ol-steps__list",
            ".ol-check__list",
            "var(--ol-line)",
            "var(--ol-card)",
            "color-mix(in srgb, var(--ol-title)",
            "min-width: 0",
            "overflow-wrap: anywhere",
            '[data-skin="on"]',
        )
        for needle in key_rules:
            self.assertIn(needle, src_css_flat, f"cards.css missing key rule {needle!r}")
            self.assertIn(
                needle, dist_css_flat,
                f"dist ol-workbench.css missing cards.css key rule {needle!r}",
            )
        self.assertNotRegex(
            src_css_flat, r"#[0-9a-fA-F]{3,8}\b|rgba?\(",
            "cards.css must derive all colors from the shared palette variables",
        )
        self.assertRegex(
            src_css_flat, r"(?:@media[^{}]*max-width|@container)",
            "cards.css has no narrow-column responsive rule",
        )

        # 30 is the curated release set; a wildcard copy of the 15 GB source tree would
        # silently turn this guard green while bloating every packaged app.
        src_icons = HERE / "ui" / "icons3d"
        dist_icons = DIST / "assets" / "ol-icons3d"
        self.assertTrue(src_icons.is_dir(), "missing release/ui/icons3d")
        self.assertTrue(dist_icons.is_dir(), "dist is missing assets/ol-icons3d")
        self.assertEqual(
            tuple(sorted(p.stem for p in src_icons.glob("*.webp"))),
            EXPECTED_ICONS3D,
        )
        manifest = json.loads((src_icons / "manifest.json").read_text(encoding="utf-8"))
        self.assertEqual(tuple(sorted(manifest)), EXPECTED_ICONS3D)
        self.assertTrue(
            all(source.endswith(".png") for source in manifest.values()),
            "icons3d manifest must map every curated id to its source PNG",
        )
        self.assertEqual(
            tuple(sorted(p.stem for p in dist_icons.glob("*.webp"))),
            EXPECTED_ICONS3D,
            "dist must contain exactly the curated 30 info-card WebP icons",
        )
        for icon_id in EXPECTED_ICONS3D:
            source = src_icons / f"{icon_id}.webp"
            target = dist_icons / f"{icon_id}.webp"
            source_bytes = source.read_bytes()
            target_bytes = target.read_bytes()
            self.assertEqual(
                target_bytes, source_bytes,
                f"dist 3D icon differs from source: {icon_id}.webp",
            )
            self.assertGreaterEqual(len(target_bytes), 12, f"truncated WebP: {icon_id}.webp")
            self.assertEqual(target_bytes[:4], b"RIFF", f"bad RIFF header: {icon_id}.webp")
            self.assertEqual(target_bytes[8:12], b"WEBP", f"bad WEBP header: {icon_id}.webp")

        html = (DIST / "index.html").read_text(encoding="utf-8")
        ordered_scripts = (
            '<script defer src="/assets/ol-icons.js"></script>',
            '<script defer src="/assets/ol-preferences.js"></script>',
            '<script defer src="/assets/ol-cards.js"></script>',
        )
        for tag in ordered_scripts:
            self.assertEqual(html.count(tag), 1, f"index.html should load {tag} exactly once")
        positions = [html.index(tag) for tag in ordered_scripts]
        self.assertEqual(
            positions, sorted(positions),
            "index.html card scripts must load ol-icons → ol-preferences → ol-cards",
        )
        self.assertLess(
            positions[-1], html.index("</head>"),
            "deferred card scripts must be declared in the document head",
        )

    def test_cards_parser_positive_negative_tolerance_and_xss_safety(self) -> None:
        """Run the exact shipped parser in Node; a browser-only parser drifts untested."""
        cards_path = HERE / "ui" / "cards.js"
        script = textwrap.dedent(r"""
            const assert = require("node:assert/strict");
            const cards = require(process.argv[1]);
            const expectedIcons = JSON.parse(process.argv[2]);

            assert.deepEqual(
              cards.FENCE_TYPES.slice().sort(),
              ["cards", "check", "compare", "kpi", "spec", "steps", "summary"],
            );
            assert.deepEqual(cards.ICONS3D.slice().sort(), expectedIcons.slice().sort());
            assert.equal(cards.parseFenceType("language-ol-kpi"), "kpi");
            assert.equal(cards.parseFenceType("ol-summary"), "summary");
            assert.equal(cards.parseFenceType("ol-compare"), "compare");
            assert.equal(cards.parseFenceType("plain-text"), null);

            const summary = cards.parseFence(
              "summary",
              "title: 液压站复测\nmeta: 14:30\ndesc: **压力稳定**\ntags: 液压、复测,基准\nicon: gear",
            );
            assert.equal(summary.title, "液压站复测");
            assert.equal(summary.meta, "14:30");
            assert.equal(summary.desc, "**压力稳定**");
            assert.deepEqual(summary.tags, ["液压", "复测", "基准"]);
            assert.equal(summary.icon, "gear");

            const summaryFullwidth = cards.parseFence(
              "summary", "title：天气\ndesc：晴\ntags：出行、户外\nicon：sun",
            );
            assert.equal(summaryFullwidth.title, "天气");
            assert.deepEqual(summaryFullwidth.tags, ["出行", "户外"]);

            const kpi = cards.parseFence(
              "kpi", "出口压力｜31.6 MPa｜额定 35 MPa｜accent｜rocket",
            );
            assert.deepEqual(kpi, [{
              label: "出口压力",
              value: "31.6 MPa",
              note: "额定 35 MPa",
              accent: "accent",
              icon: "rocket",
            }]);

            const cardRows = cards.parseFence(
              "cards",
              "项目甲｜推荐,开源｜**稳定**｜v2｜https://example.com/a｜rocket",
            );
            assert.equal(cardRows[0].title, "项目甲");
            assert.deepEqual(cardRows[0].badges, ["推荐", "开源"]);
            assert.equal(cardRows[0].desc, "**稳定**");
            assert.equal(cardRows[0].meta, "v2");
            assert.equal(cardRows[0].url, "https://example.com/a");
            assert.equal(cardRows[0].icon, "rocket");

            const cardBlocks = cards.parseFence(
              "cards",
              "- title: 项目乙\n  badges: 推荐、开源\n  desc: 简介\n  meta: v1\n  url: https://example.com/b\n  icon: gear",
            );
            assert.equal(cardBlocks[0].title, "项目乙");
            assert.deepEqual(cardBlocks[0].badges, ["推荐", "开源"]);
            assert.equal(cardBlocks[0].meta, "v1");

            const spec = cards.parseFence(
              "spec",
              "title：柱塞泵\nbadge：一级\nicon：microchip\n行程｜100 mm\n压力：35 MPa",
            );
            assert.equal(spec.title, "柱塞泵");
            assert.equal(spec.badge, "一级");
            assert.equal(spec.icon, "microchip");
            assert.deepEqual(spec.rows, [
              { key: "行程", value: "100 mm" },
              { key: "压力", value: "35 MPa" },
            ]);

            const compare = cards.parseFence(
              "compare",
              "[方案甲 | 推荐]\n- 维护简单\n[方案乙]\n- 精度更高",
            );
            assert.equal(compare.columns.length, 2);
            assert.equal(compare.columns[0].recommended, true);
            assert.equal(compare.columns[1].recommended, false);

            const steps = cards.parseFence(
              "steps",
              "done｜现场确认｜D1｜状态正常\nactive｜校准｜D2\nwarn｜旁路｜D3\npending｜复测",
            );
            assert.deepEqual(steps.map((item) => item.status), ["done", "active", "warn", "pending"]);
            assert.equal(steps[0].meta, "D1");
            assert.equal(steps[0].desc, "状态正常");

            const check = cards.parseFence(
              "check",
              "pass｜密封｜无渗漏\nwarn｜温升｜接近阈值\nfail｜流量｜低于下限\nskip｜空载",
            );
            assert.deepEqual(check.map((item) => item.status), ["pass", "warn", "fail", "skip"]);
            assert.equal(check[1].note, "接近阈值");

            // 0 valid rows must degrade to null instead of rendering an empty shell.
            for (const type of cards.FENCE_TYPES) {
              assert.equal(cards.parseFence(type, ""), null, `${type}: empty input`);
              assert.equal(cards.parseFence(type, "这不是合法协议行"), null, `${type}: malformed input`);
            }
            assert.equal(cards.parseFence("summary", "foo: bar"), null);
            assert.equal(cards.parseFence("compare", "[唯一栏]\n- 要点"), null);
            assert.equal(cards.parseFence("steps", "unknown|标题"), null);
            assert.equal(cards.parseFence("check", "unknown|检查项"), null);
            assert.equal(cards.parseFence("bogus", "x"), null);

            for (const good of [
              "http://localhost:3000/path",
              "https://example.com/a?x=1#frag",
            ]) assert.equal(cards.safeHref(good), good);
            for (const bad of [
              "javascript:alert(1)",
              "JaVaScRiPt:alert(1)",
              "data:text/html,<script>alert(1)</script>",
              "file:///etc/passwd",
              "ftp://example.com/x",
              "//evil.example/x",
              "https://example.com/a b",
              " https://example.com/a\njavascript:alert(1)",
              "",
            ]) assert.equal(cards.safeHref(bad), null, `unsafe href allowed: ${bad}`);

            const tokens = cards.tokenizeInline(
              "<img src=x onerror=alert(1)> **粗体** `<svg onload=alert(1)>`",
            );
            assert.ok(tokens.every((token) =>
              Object.keys(token).sort().join(",") === "text,type"
              && ["text", "strong", "code"].includes(token.type)));
            assert.equal(tokens.find((token) => token.type === "strong").text, "粗体");
            assert.equal(tokens.find((token) => token.type === "code").text, "<svg onload=alert(1)>");
            assert.ok(tokens.some((token) => token.text.includes("<img src=x onerror=alert(1)>")));

            console.log("PASS cards parser");
        """)
        output = self._run_node(
            ["-e", script, str(cards_path), json.dumps(EXPECTED_ICONS3D)]
        )
        self.assertIn("PASS cards parser", output)

        source = cards_path.read_text(encoding="utf-8")
        self.assertNotIn(
            "innerHTML", source,
            "cards.js must build user/model content with DOM nodes, never innerHTML",
        )
        self.assertIn("createElement", source, "cards.js should use safe DOM construction")
        self.assertIn("textContent", source, "cards.js should write untrusted text via textContent")

    def test_answer_core_declares_structured_card_contract(self) -> None:
        """The renderer only fires when the shared answer prompt actually asks for it."""
        prompt = (ROOT / "product" / "server" / "prompts" / "answer_core.txt").read_text(
            encoding="utf-8"
        )
        # The appended contract is the final top-level bullet; keep it inside the stated
        # 350–500-char compact budget so the always-on prompt does not silently bloat.
        structured = re.split(r"\n(?=- )", prompt.rstrip())[-1].strip()
        self.assertGreaterEqual(len(structured), 350)
        self.assertLessEqual(len(structured), 500)
        self.assertRegex(structured, r"4(?:\+|行以上)")
        self.assertIn("**加粗**", structured)
        self.assertRegex(structured, r"简单问答.*不套卡")
        self.assertRegex(structured, r"1\s*[–-]\s*2\s*组")
        self.assertIn("8类", structured)

        for fence_type in (
            "ol-summary", "ol-kpi", "ol-cards", "ol-spec",
            "ol-compare", "ol-steps", "ol-check",
        ):
            self.assertIn(f"`{fence_type}`", structured, f"missing {fence_type} syntax")
        self.assertIn("> [!NOTE/TIP/WARNING/CAUTION", structured)
        self.assertIn("`- title:`", structured)

        icon_line = next(
            line for line in reversed(structured.splitlines()) if "3D图标" in line
        )
        listed_icons = re.findall(r"\b[a-z][a-z0-9_-]*\b", icon_line.split("3D图标", 1)[1])
        self.assertGreaterEqual(len(listed_icons), 5, "icon whitelist is too thin to be useful")
        self.assertTrue(
            set(listed_icons).issubset(EXPECTED_ICONS3D),
            f"prompt names icons outside the 30-icon whitelist: {sorted(set(listed_icons) - set(EXPECTED_ICONS3D))}",
        )
        for icon_id in ("bulb", "warning", "gear", "rocket", "shield"):
            self.assertIn(icon_id, listed_icons)


if __name__ == "__main__":
    suite = unittest.TestSuite()
    for case in (ReadingSettingsRowTests, InfoCardsSystemTests):
        suite.addTests(unittest.defaultTestLoader.loadTestsFromTestCase(case))
    result = unittest.TextTestRunner(verbosity=2).run(suite)
    passed = result.testsRun - len(result.failures) - len(result.errors)
    print(f"{passed}/{result.testsRun} passed")
    raise SystemExit(0 if result.wasSuccessful() else 1)

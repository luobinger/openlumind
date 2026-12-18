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
import threading
import unittest
import zipfile
from functools import partial
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer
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
            self.assertIn("palette: ['正文配色', ['松烟玫瑰', '千里青绿', '羊绒焦糖', '单色']]", text, name)
            self.assertIn("palette: '松烟玫瑰'", text, name)
            self.assertIn("data-ol-heading", text, name)
            self.assertIn("data-ol-lead", text, name)
            self.assertIn("effectiveChildren", text, name)
            # 唯一结构化第四色：ol-reading-meta，单色与游戏模式关闭。
            self.assertIn("ol-reading-meta", text, name)
            self.assertIn("CSS.highlights", text, name)
            self.assertIn("new Highlight", text, name)
            self.assertIn("StaticRange", text, name)
            self.assertIn("WeakMap", text, name)
            self.assertIn(r"/^\s*[:：]?\s*([（(][^（）()\n]{1,60}[）)])/", text, name)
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
            "松烟玫瑰": {
                "light": [
                    ("--ol-title", "#2B3B54"), ("--ol-section", "#4A607D"),
                    ("--ol-marker", "#6E829D"), ("--ol-emphasis", "#9E4B57"),
                    ("--ol-meta", "#786D68"), ("--ol-prose-link", "var(--ol-section)"),
                    ("--ol-quote-bg", "#F2F4F8"), ("--ol-quote-border", "#7B8FA8"),
                    ("--ol-table-head", "#EFF2F7"), ("--ol-snippet-bg", "#F1F2F5"),
                    ("--ol-mark-bg", "rgba(158, 75, 87, 0.085)"),
                ],
                "dark": [
                    ("--ol-title", "#AFC2DA"), ("--ol-section", "#8FA7C4"),
                    ("--ol-marker", "rgba(143, 167, 196, 0.72)"), ("--ol-emphasis", "#E8B9B2"),
                    ("--ol-meta", "#9E938E"), ("--ol-prose-link", "var(--ol-section)"),
                    ("--ol-quote-bg", "#191D24"), ("--ol-quote-border", "rgba(143, 167, 196, 0.45)"),
                    ("--ol-table-head", "#1B2028"), ("--ol-snippet-bg", "#1F2126"),
                    ("--ol-mark-bg", "rgba(232, 185, 178, 0.14)"),
                ],
            },
            "千里青绿": {
                "light": [
                    ("--ol-title", "#22405A"), ("--ol-section", "#386958"),
                    ("--ol-marker", "#548373"), ("--ol-emphasis", "#9B3D32"),
                    ("--ol-meta", "#5F7074"), ("--ol-prose-link", "var(--ol-section)"),
                    ("--ol-quote-bg", "#F2F6F5"), ("--ol-quote-border", "#6E9A8A"),
                    ("--ol-table-head", "#EEF3F6"), ("--ol-snippet-bg", "#F0F2F3"),
                    ("--ol-mark-bg", "rgba(155, 61, 50, 0.085)"),
                ],
                "dark": [
                    ("--ol-title", "#A7C8CE"), ("--ol-section", "#83B3A1"),
                    ("--ol-marker", "rgba(131, 179, 161, 0.72)"), ("--ol-emphasis", "#DCA092"),
                    ("--ol-meta", "#8A9CA0"), ("--ol-prose-link", "var(--ol-section)"),
                    ("--ol-quote-bg", "#17201E"), ("--ol-quote-border", "rgba(131, 179, 161, 0.45)"),
                    ("--ol-table-head", "#182126"), ("--ol-snippet-bg", "#1E2124"),
                    ("--ol-mark-bg", "rgba(220, 160, 146, 0.14)"),
                ],
            },
            "羊绒焦糖": {
                "light": [
                    ("--ol-title", "#4A3225"), ("--ol-section", "#7B5B46"),
                    ("--ol-marker", "#9A7D69"), ("--ol-emphasis", "#873647"),
                    ("--ol-meta", "#756A5E"), ("--ol-prose-link", "var(--ol-section)"),
                    ("--ol-quote-bg", "#F5F1EB"), ("--ol-quote-border", "#A88D79"),
                    ("--ol-table-head", "#F2EDE6"), ("--ol-snippet-bg", "#F3EFE9"),
                    ("--ol-mark-bg", "rgba(135, 54, 71, 0.085)"),
                ],
                "dark": [
                    ("--ol-title", "#E5D2AA"), ("--ol-section", "#C4A88B"),
                    ("--ol-marker", "rgba(196, 168, 139, 0.72)"), ("--ol-emphasis", "#DF9CA8"),
                    ("--ol-meta", "#9A9086"), ("--ol-prose-link", "var(--ol-section)"),
                    ("--ol-quote-bg", "#201D19"), ("--ol-quote-border", "rgba(196, 168, 139, 0.44)"),
                    ("--ol-table-head", "#221E1A"), ("--ol-snippet-bg", "#22201D"),
                    ("--ol-mark-bg", "rgba(223, 156, 168, 0.14)"),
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
        # 600–800-char compact budget (hard contract + markup mapping + one micro example)
        # so the always-on prompt does not silently bloat.
        structured = re.split(r"\n(?=- )", prompt.rstrip())[-1].strip()
        self.assertGreaterEqual(len(structured), 600)
        self.assertLessEqual(len(structured), 800)
        self.assertRegex(structured, r"4(?:\+|行以上)")
        self.assertIn("**加粗**", structured)
        self.assertRegex(structured, r"简单问答.*不套卡")
        self.assertRegex(structured, r"1\s*[–-]\s*2\s*组")
        self.assertIn("8类", structured)
        self.assertIn("小标题", structured)
        self.assertIn("列表", structured)
        self.assertRegex(structured, r"稍复杂回复或交付说明.*分层")
        self.assertIn("避免4+行无层次纯文本", structured)
        # Light models obey an explicit hierarchy contract, not a vague "format nicely".
        self.assertIn("结构化输出（硬契约）", structured)
        self.assertIn("口语简洁 ≠ 一整块无格式纯文本", structured)
        self.assertIn("**必须**用 Markdown 分层", structured)
        self.assertIn("`##` 小标题", structured)
        self.assertIn("纯文本墙", structured)
        self.assertIn("导视词", structured)
        for tone_name in ("标题蓝", "导视绿", "重点红", "棕金"):
            self.assertIn(tone_name, structured, f"missing four-color mapping {tone_name}")
        self.assertIn("格式示例", structured)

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


class ReadingVisualRegressionTests(unittest.TestCase):
    """Guards for 0.14.32 real-package reading colors, quote/callout pseudo bars and h3-h6 hierarchy."""

    @staticmethod
    def _flat_css(path: Path) -> str:
        return " ".join(_strip_css_comments(path.read_text(encoding="utf-8")).split())

    def test_source_and_dist_define_link_quote_heading_and_native_callout_overrides(self) -> None:
        reading_src = (HERE / "ui" / "reading.css").read_text(encoding="utf-8")
        reading_flat = " ".join(_strip_css_comments(reading_src).split())
        cards_flat = self._flat_css(HERE / "ui" / "cards.css")
        workbench_flat = self._flat_css(DIST / "assets" / "ol-workbench.css")

        for needle in (
            "& > h3 { color: var(--ol-title); font-size: 1.0625em; font-weight: 650;",
            "& > h4 { color: var(--ol-section); font-size: 1em; font-weight: 650;",
            "& > h5 { color: var(--ol-ink); font-size: .95em; font-weight: 650;",
            "& > h6 { color: var(--ol-muted); font-size: .9em; font-weight: 600; letter-spacing: .02em;",
            "& > blockquote:not(.ol-callout, .md-callout)::before { content: none; }",
            "a[href]:not([class]):not([role=\"button\"])",
            "a.url-card[href]:not([role=\"button\"])",
            "color: var(--ol-prose-link, var(--ol-link)) !important;",
            "text-decoration-color: currentColor !important;",
            "& .ol-callout a[href]:not([class]):not([role=\"button\"])",
        ):
            self.assertIn(needle, reading_flat, f"reading.css missing {needle!r}")
            self.assertIn(needle, workbench_flat, f"dist ol-workbench.css missing {needle!r}")

        for needle in (
            ":root:root:not([data-game=\"on\"]) :is(.chat, .ol-reading-preview) .msg.assistant .msg__body blockquote.md-callout.md-callout {",
            "border-left: 3px solid var(--ol-card-tone);",
            ":is(blockquote.md-callout, blockquote.ol-callout, .ol-callout)::before { content: none; }",
            ":is(.md-callout__title, .md-callout__head)::before { content: none; }",
            "blockquote.md-callout.md-callout--note",
            "blockquote.md-callout.md-callout--tip",
            "blockquote.md-callout.md-callout--warning",
            "blockquote.md-callout.md-callout--important",
            "blockquote.md-callout.md-callout--caution",
            "blockquote.md-callout) { --ol-local-card: color-mix(in srgb, var(--ol-card) 82%, transparent); }",
        ):
            self.assertIn(needle, cards_flat, f"cards.css missing {needle!r}")
            self.assertIn(needle, workbench_flat, f"dist ol-workbench.css missing {needle!r}")

        cards_js = (HERE / "ui" / "cards.js").read_text(encoding="utf-8")
        for token in (
            "md-callout--",
            "md-callout__title",
            "md-callout__head",
            "CALLOUT_DEFAULT_TITLES",
            "nativeCalloutKind",
            "processNativeCallout",
            "startsWith('md-callout--')",
            "blockquote.classList.add('ol-callout')",
        ):
            self.assertIn(token, cards_js, f"cards.js missing native callout handling {token!r}")
        self.assertNotIn("innerHTML", cards_js)

    def test_real_dist_styles_and_native_callout_in_headless_browser(self) -> None:
        try:
            from playwright.sync_api import sync_playwright
        except Exception as exc:  # pragma: no cover - depends on host Python
            self.skipTest(f"playwright unavailable: {exc}")

        index_path = DIST / "index.html"
        self.assertTrue(index_path.is_file(), "dist index.html missing; run prepare_dist.sh first")
        index_html = index_path.read_text(encoding="utf-8")
        stylesheets = []
        for tag in re.findall(r"<link\b[^>]*>", index_html):
            if 'rel="stylesheet"' not in tag:
                continue
            match = re.search(r'href="([^"]+)"', tag)
            if match:
                stylesheets.append(match.group(1))
        self.assertTrue(any("app-" in href for href in stylesheets), stylesheets)
        self.assertTrue(any("ui-font-" in href for href in stylesheets), stylesheets)
        self.assertIn("/assets/ol-theme.css", stylesheets)
        self.assertIn("/assets/ol-workbench.css", stylesheets)

        fixture = f"""<!doctype html>
<html lang="zh-CN" data-theme="light" data-ui-mode="desktop" data-ol-palette="松烟玫瑰">
<head><meta charset="utf-8">
{''.join(f'<link rel="stylesheet" href="{href}">' for href in stylesheets)}
<style>body{{margin:24px;background:#fff}}.chat-session-container{{max-width:760px}}#probe a{{transition:none!important}}</style>
</head><body><main class="chat"><div class="chat-session-container">
<div class="msg assistant"><div class="msg__body"><div class="agent-seg" id="probe">
<h1 id="h1">一级标题</h1><h2 id="h2">二级标题</h2><h3 id="h3">三级标题</h3>
<h4 id="h4">四级标题</h4><h5 id="h5">五级标题</h5><h6 id="h6">六级标题</h6>
<p id="para">正文 <a id="plain-link" href="https://example.com/a">普通链接</a> 与
<a id="url-card" class="url-card" href="https://example.com/b">卡片链接</a>。</p>
<blockquote id="quote"><p>普通引用块。</p></blockquote>
<blockquote id="native-note" class="md-callout md-callout--note"><div class="md-callout__title">读数边界</div><p>受 <strong>油温</strong> 和 <a id="callout-link" href="https://github.com/">泄漏</a> 影响。</p></blockquote>
<blockquote id="native-tip" class="md-callout md-callout--tip"><div class="md-callout__title">Tip</div><p>先稳定 10 分钟再采样。</p></blockquote>
<blockquote id="native-warning" class="md-callout md-callout--warning"><div class="md-callout__title"><strong>禁止带压拆卸</strong></div><p>先把系统泄压到 0 MPa。</p></blockquote>
<blockquote id="native-caution" class="md-callout md-callout--caution"><div class="md-callout__head">高压风险</div><p>复测时远离高压软管接头。</p></blockquote>
<blockquote id="native-important" class="md-callout md-callout--important"><div class="md-callout__head"><span class="md-callout__title">先保安全</span></div><p>安全阀与急停必须处于可用状态。</p></blockquote>
<div class="agent-tool-step"><blockquote id="raw-native" class="md-callout md-callout--tip"><div class="md-callout__title">Tip</div><p>未被脚本接管时的原生样式。</p></blockquote></div>
</div></div></div>
</div></main>
<script src="/assets/ol-icons.js"></script>
<script src="/assets/ol-preferences.js"></script>
<script src="/assets/ol-cards.js"></script>
</body></html>"""

        class ProbeHandler(SimpleHTTPRequestHandler):
            def do_GET(self) -> None:  # noqa: N802
                if self.path == "/__probe__":
                    data = fixture.encode("utf-8")
                    self.send_response(200)
                    self.send_header("Content-Type", "text/html; charset=utf-8")
                    self.send_header("Content-Length", str(len(data)))
                    self.end_headers()
                    self.wfile.write(data)
                    return
                super().do_GET()

            def log_message(self, format: str, *args: object) -> None:  # noqa: A002
                return

        server = ThreadingHTTPServer(("127.0.0.1", 0), partial(ProbeHandler, directory=str(DIST)))
        thread = threading.Thread(target=server.serve_forever, daemon=True)
        thread.start()
        try:
            with sync_playwright() as playwright:
                try:
                    browser = playwright.chromium.launch(channel="chrome", headless=True)
                except Exception as exc:  # pragma: no cover - depends on host Chrome
                    self.skipTest(f"headless Chrome unavailable: {exc}")
                try:
                    page = browser.new_page(viewport={"width": 1000, "height": 900})
                    page.goto(f"http://127.0.0.1:{server.server_address[1]}/__probe__", wait_until="networkidle")
                    page.wait_for_function(
                        "() => document.querySelectorAll('#probe blockquote.ol-callout').length === 5",
                        timeout=10000,
                    )
                    script = r"""
                    () => {
                      const root = document.documentElement;
                      const cs = (el) => getComputedStyle(el);
                      const probeColor = (expr) => {
                        const node = document.createElement('span');
                        node.style.cssText = 'position:absolute;visibility:hidden;color:' + expr;
                        document.body.appendChild(node);
                        const value = getComputedStyle(node).color;
                        node.remove();
                        return value;
                      };
                      const varColor = (name) => probeColor('var(' + name + ')');
                      const toneVar = {
                        note: '--ol-title', tip: '--ol-section', warning: '--ol-meta',
                        important: '--ol-meta', caution: '--ol-emphasis',
                      };
                      const callouts = () => Array.from(document.querySelectorAll('#probe blockquote.ol-callout')).map((el) => {
                        const title = el.querySelector('.ol-callout__title');
                        return {
                          id: el.id,
                          kind: el.dataset.kind || null,
                          olCallout: el.dataset.olCallout || null,
                          role: el.getAttribute('role'),
                          aria: el.getAttribute('aria-label') || '',
                          className: el.className,
                          title: title ? title.textContent.trim() : '',
                          titleStrong: Boolean(el.querySelector('.ol-callout__title strong')),
                          firstChild: el.firstElementChild?.className || '',
                          beforeContent: getComputedStyle(el, '::before').content,
                          borderLeftWidth: cs(el).borderLeftWidth,
                          borderLeftColor: cs(el).borderLeftColor,
                          titleColor: title ? cs(title).color : null,
                          expectedTone: toneVar[el.dataset.kind] ? varColor(toneVar[el.dataset.kind]) : null,
                          iconWidth: el.querySelector('.ol-callout__icon')?.getAttribute('width') || null,
                          iconTag: el.querySelector('.ol-callout__icon')?.localName || null,
                          leftoverHead: Boolean(el.querySelector('.md-callout__title, .md-callout__head')),
                          mdClass: Array.from(el.classList).some((name) => name.startsWith('md-callout')),
                          headCount: el.querySelectorAll('.ol-callout__head').length,
                        };
                      });
                      const scenarios = [];
                      for (const [mode, skin] of [['desktop', ''], ['ide', 'v2']]) {
                        if (mode === 'desktop') {
                          root.dataset.uiMode = 'desktop';
                          delete root.dataset.ideSkin;
                        } else {
                          root.dataset.uiMode = 'ide';
                          root.dataset.ideSkin = skin;
                        }
                        for (const palette of ['松烟玫瑰', '千里青绿', '羊绒焦糖', '单色']) {
                          for (const theme of ['light', 'dark']) {
                            root.dataset.olPalette = palette;
                            root.dataset.theme = theme;
                            const link = document.querySelector('#probe #plain-link');
                            const heading = (id) => document.querySelector('#probe #' + id);
                            const headingSpec = (id, varName) => {
                              const el = heading(id);
                              return {
                                color: cs(el).color,
                                size: parseFloat(cs(el).fontSize),
                                weight: Number(cs(el).fontWeight),
                                expected: varColor(varName),
                              };
                            };
                            scenarios.push({
                              mode, skin, palette, theme,
                              proseLink: varColor('--ol-prose-link'),
                              linkColor: cs(link).color,
                              urlCardColor: cs(document.querySelector('#probe #url-card')).color,
                              calloutLinkColor: cs(document.querySelector('#probe #callout-link')).color,
                              linkLine: cs(link).textDecorationLine,
                              linkThickness: parseFloat(cs(link).textDecorationThickness),
                              linkOffset: parseFloat(cs(link).textUnderlineOffset),
                              linkSize: parseFloat(cs(link).fontSize),
                              quoteBefore: getComputedStyle(document.querySelector('#probe #quote'), '::before').content,
                              headings: {
                                h3: headingSpec('h3', '--ol-title'),
                                h4: headingSpec('h4', '--ol-section'),
                                h5: headingSpec('h5', '--ol-ink'),
                                h6: headingSpec('h6', '--ol-muted'),
                              },
                              callouts: callouts(),
                            });
                          }
                        }
                      }
                      root.dataset.uiMode = 'desktop';
                      delete root.dataset.ideSkin;
                      root.dataset.olPalette = '松烟玫瑰';
                      root.dataset.theme = 'light';
                      const raw = document.querySelector('#probe #raw-native');
                      const rawTitle = raw.querySelector('.md-callout__title');
                      return {
                        scenarios,
                        converted: callouts(),
                        raw: {
                          className: raw.className,
                          beforeContent: getComputedStyle(raw, '::before').content,
                          titleBefore: rawTitle ? getComputedStyle(rawTitle, '::before').content : null,
                          titleColor: rawTitle ? cs(rawTitle).color : null,
                          borderLeftColor: cs(raw).borderLeftColor,
                          borderLeftWidth: cs(raw).borderLeftWidth,
                          expectedTone: varColor('--ol-section'),
                        },
                      };
                    }
                    """
                    data = page.evaluate(script)
                    page.hover("#probe #plain-link")
                    page.wait_for_timeout(120)
                    hover = page.evaluate(
                        """() => {
                          const link = document.querySelector('#probe #plain-link');
                          const probe = document.createElement('span');
                          probe.style.cssText = 'position:absolute;visibility:hidden;color:var(--ol-prose-link)';
                          document.body.appendChild(probe);
                          const expected = getComputedStyle(probe).color;
                          probe.remove();
                          return {
                            color: getComputedStyle(link).color,
                            thickness: parseFloat(getComputedStyle(link).textDecorationThickness),
                            expected,
                          };
                        }"""
                    )
                finally:
                    browser.close()
        finally:
            server.shutdown()
            server.server_close()
            thread.join(timeout=5)

        self.assertEqual(len(data["scenarios"]), 16)
        expected_ids = ["native-note", "native-tip", "native-warning", "native-caution", "native-important"]
        expected_kinds = ["note", "tip", "warning", "caution", "important"]
        expected_titles = ["读数边界", "提示", "禁止带压拆卸", "高压风险", "先保安全"]
        for scenario in data["scenarios"]:
            label = f"{scenario['mode']}/{scenario['palette']}/{scenario['theme']}"
            self.assertEqual(scenario["linkColor"], scenario["proseLink"], f"{label} link color")
            self.assertEqual(scenario["urlCardColor"], scenario["proseLink"], f"{label} url-card color")
            self.assertEqual(scenario["calloutLinkColor"], scenario["proseLink"], f"{label} callout link color")
            self.assertIn("underline", scenario["linkLine"], label)
            self.assertAlmostEqual(scenario["linkThickness"], 1.0, msg=label)
            self.assertAlmostEqual(scenario["linkOffset"] / scenario["linkSize"], 0.22, delta=0.02, msg=label)
            self.assertEqual(scenario["quoteBefore"], "none", f"{label} quote pseudo bar")

            headings = scenario["headings"]
            self.assertEqual(headings["h3"]["color"], headings["h3"]["expected"], f"{label} h3 color")
            self.assertEqual(headings["h4"]["color"], headings["h4"]["expected"], f"{label} h4 color")
            self.assertEqual(headings["h5"]["color"], headings["h5"]["expected"], f"{label} h5 color")
            self.assertEqual(headings["h6"]["color"], headings["h6"]["expected"], f"{label} h6 color")
            self.assertEqual(headings["h3"]["weight"], 650, label)
            self.assertEqual(headings["h4"]["weight"], 650, label)
            self.assertEqual(headings["h5"]["weight"], 650, label)
            self.assertEqual(headings["h6"]["weight"], 600, label)
            sizes = [headings[key]["size"] for key in ("h3", "h4", "h5", "h6")]
            self.assertTrue(sizes[0] > sizes[1] > sizes[2] > sizes[3], f"{label} heading sizes {sizes}")
            self.assertGreater(sizes[0], 16.0, f"{label} h3 must exceed body size")

            self.assertEqual([item["id"] for item in scenario["callouts"]], expected_ids, label)
            for item, kind, title in zip(scenario["callouts"], expected_kinds, expected_titles):
                self.assertEqual(item["kind"], kind, label)
                self.assertEqual(item["olCallout"], kind, label)
                self.assertEqual(item["role"], "note", label)
                self.assertEqual(item["title"], title, label)
                self.assertIn(kind.upper(), item["aria"], label)
                self.assertEqual(item["beforeContent"], "none", f"{label} {kind} pseudo bar")
                self.assertEqual(item["borderLeftWidth"], "3px", f"{label} {kind} border")
                self.assertEqual(item["borderLeftColor"], item["expectedTone"], f"{label} {kind} border color")
                self.assertEqual(item["titleColor"], item["expectedTone"], f"{label} {kind} title color")
                self.assertEqual(item["iconTag"], "svg", f"{label} {kind} icon")
                self.assertEqual(item["iconWidth"], "15", f"{label} {kind} icon size")
                self.assertIn("ol-callout__head", item["firstChild"], f"{label} {kind} header")
                self.assertFalse(item["leftoverHead"], f"{label} {kind} upstream head leftover")
                self.assertFalse(item["mdClass"], f"{label} {kind} upstream class leftover")
                self.assertEqual(item["headCount"], 1, f"{label} {kind} header count")

        converted = {item["id"]: item for item in data["converted"]}
        self.assertTrue(converted["native-warning"]["titleStrong"], "custom strong callout title must survive")
        self.assertEqual(converted["native-tip"]["title"], "提示")
        raw = data["raw"]
        self.assertIn("md-callout md-callout--tip", raw["className"], "ignored native callout should stay untouched by cards.js")
        self.assertIn("md-callout", raw["className"])
        self.assertEqual(raw["beforeContent"], "none", "raw native callout pseudo bar must be suppressed")
        self.assertEqual(raw["titleBefore"], "none", "raw native callout icon pseudo must be suppressed")
        self.assertEqual(raw["borderLeftWidth"], "3px")
        self.assertEqual(raw["borderLeftColor"], raw["expectedTone"])
        self.assertEqual(raw["titleColor"], raw["expectedTone"])
        self.assertEqual(hover["color"], hover["expected"], "hover must keep fourth-color link")
        self.assertAlmostEqual(hover["thickness"], 2.0, msg="hover underline thickness")

    def test_real_dist_streaming_tail_meta_and_nested_containers(self) -> None:
        if not (DIST / "index.html").is_file():
            self.skipTest("app/dist not materialized")
        try:
            from playwright.sync_api import sync_playwright
        except ImportError as exc:
            self.skipTest(f"playwright unavailable: {exc}")

        index_html = (DIST / "index.html").read_text(encoding="utf-8")
        stylesheets = []
        for tag in re.findall(r"<link\b[^>]*>", index_html):
            if 'rel="stylesheet"' not in tag:
                continue
            match = re.search(r'href="([^"]+)"', tag)
            if match:
                stylesheets.append(match.group(1))

        fixture = f"""<!doctype html>
<html lang="zh-CN" data-theme="light" data-ui-mode="desktop" data-desk-skin="v2" data-ol-palette="松烟玫瑰">
<head><meta charset="utf-8">
{''.join(f'<link rel="stylesheet" href="{href}">' for href in stylesheets)}
<style>body{{margin:24px;background:#fff}}.chat-session-container{{max-width:760px}}</style>
</head><body>
<script src="/assets/ol-icons.js"></script>
<script src="/assets/ol-preferences.js"></script>
<script src="/assets/ol-cards.js"></script>
</body></html>"""

        class ProbeHandler(SimpleHTTPRequestHandler):
            def do_GET(self) -> None:  # noqa: N802
                if self.path == "/__probe__":
                    data = fixture.encode("utf-8")
                    self.send_response(200)
                    self.send_header("Content-Type", "text/html; charset=utf-8")
                    self.send_header("Content-Length", str(len(data)))
                    self.end_headers()
                    self.wfile.write(data)
                    return
                super().do_GET()

            def log_message(self, format: str, *args: object) -> None:  # noqa: A002
                return

        handler = lambda *args, **kwargs: ProbeHandler(*args, directory=str(DIST), **kwargs)
        server = ThreadingHTTPServer(("127.0.0.1", 0), handler)
        port = server.server_address[1]
        thread = threading.Thread(target=server.serve_forever, daemon=True)
        thread.start()
        try:
            with sync_playwright() as pw:
                browser = pw.chromium.launch(channel="chrome", headless=True)
                try:
                    page = browser.new_page(viewport={"width": 1280, "height": 800})
                    page.goto(f"http://127.0.0.1:{port}/__probe__", wait_until="networkidle")
                    page.wait_for_function(
                        "() => Boolean(globalThis.OlCards && globalThis.CSS && CSS.highlights)",
                        timeout=15000,
                    )

                    result = page.evaluate(
                        """async () => {
                          const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
                          const root = document.documentElement;
                          const setMode = (mode, palette, theme) => {
                            if (mode === 'desktop') {
                              root.setAttribute('data-ui-mode', 'desktop');
                              root.setAttribute('data-desk-skin', 'v2');
                              root.removeAttribute('data-ide-skin');
                            } else {
                              root.setAttribute('data-ui-mode', 'ide');
                              root.setAttribute('data-ide-skin', 'v2');
                              root.removeAttribute('data-desk-skin');
                            }
                            root.setAttribute('data-theme', theme);
                            root.setAttribute('data-ol-palette', palette);
                            root.removeAttribute('data-game');
                            localStorage.setItem('openlumind.reading.v1', JSON.stringify({
                              font: '系统黑体', size: 16, width: 42, leading: 1.7, gap: 12, palette, code: '跟随界面'
                            }));
                            // Trigger preferences.js applyReadingStyle via storage or palette button if present
                            root.dataset.olPalette = palette;
                            const palBtn = document.querySelector(`[data-ol-palette-btn="${palette}"]`);
                            if (palBtn) palBtn.click();
                          };

                          const tokenColor = (varName) => {
                            const probe = document.createElement('span');
                            probe.style.cssText = `position:absolute;visibility:hidden;color:var(${varName})`;
                            document.body.appendChild(probe);
                            const c = getComputedStyle(probe).color;
                            probe.remove();
                            return c;
                          };

                          const host = document.createElement('div');
                          host.className = 'chat';
                          host.innerHTML = `
                            <div class="chat-session-container">
                              <div class="msg assistant">
                                <div class="msg__body">
                                  <div class="agent-card-group">
                                    <div class="agent-seg" id="seg-host">
                                      <div class="md-stream-tail" id="stream-tail">
                                        <h2 id="st-h2">流式小标题</h2>
                                        <p id="st-lead"><strong>导视词</strong>：（元信息）附带 <strong>重点词</strong> 说明</p>
                                        <ul>
                                          <li id="st-li"><strong>列表导视</strong>：（耗时 12ms）继续说明</li>
                                        </ul>
                                        <pre id="st-compare" class="language-ol-compare"><code>[方案 A | 推荐]
- 成本低</code></pre>
                                        <pre id="st-steps" class="language-ol-steps"><code>done | 第一步 | 准备环境</code></pre>
                                      </div>
                                    </div>
                                  </div>
                                  <p id="p-colon"><strong>推荐方案</strong>：（成本低）其余正文</p>
                                  <blockquote class="md-callout md-callout--note" id="nested-callout">
                                    <div class="md-callout__head"><span class="md-callout__title">说明</span></div>
                                    <p>主段落 <strong>加粗重点</strong> 与 <code>inline_code</code></p>
                                    <ul id="callout-ul">
                                      <li id="callout-li"><strong>条目导视</strong>：（低开销）列表项 <code>fn()</code></li>
                                    </ul>
                                  </blockquote>
                                  <details class="md-details" id="nested-details" open>
                                    <summary>展开详情</summary>
                                    <h3 id="det-h3">折叠标题</h3>
                                    <p id="det-p"><strong>折叠导视</strong>：（已校验）内部 <strong>重点</strong> 与 <code>cmd</code></p>
                                    <ul id="det-ul"><li id="det-li">折叠列表项</li></ul>
                                  </details>
                                  <pre id="retry-compare" class="language-ol-compare"><code>[方案 A | 推荐]
- 仅一栏，暂缺右栏</code></pre>
                                </div>
                              </div>
                            </div>`;
                          document.body.appendChild(host);
                          await sleep(40);

                          // 1. Mid-stream check: compare & steps inside .md-stream-tail must NOT be replaced
                          const midStreamCompareExists = Boolean(document.querySelector('#stream-tail pre#st-compare'));
                          const midStreamStepsExists = Boolean(document.querySelector('#stream-tail pre#st-steps'));
                          const midStreamCompareCards = document.querySelectorAll('#stream-tail .ol-card').length;

                          // 2. Retry check: update failed non-streaming ol-compare text -> must render
                          const retryPre = document.getElementById('retry-compare');
                          retryPre.textContent = '[方案 A | 推荐]\\n- 成本低\\n[方案 B]\\n- 性能高';
                          await sleep(40);
                          const retryRendered = Boolean(document.querySelector('#seg-host')?.parentElement?.parentElement?.querySelector('.ol-card--compare'));

                          // 3. Settle .md-stream-tail items out into #seg-host with complete content
                          const stCompare = document.getElementById('st-compare');
                          const stSteps = document.getElementById('st-steps');
                          stCompare.textContent = '[方案 A | 推荐]\\n- 成本低\\n[方案 B]\\n- 性能高';
                          stSteps.textContent = 'done | 第一步 | 准备环境\\nactive | 第二步 | 运行验证';
                          const segHost = document.getElementById('seg-host');
                          segHost.appendChild(stCompare);
                          segHost.appendChild(stSteps);
                          await sleep(40);
                          const settledCompareCount = segHost.querySelectorAll('.ol-card--compare').length;
                          const settledStepsCount = segHost.querySelectorAll('.ol-card--steps').length;

                          // 4. Verify meta highlight ranges (including p[data-ol-lead] and external colon)
                          const metaHighlight = CSS.highlights.get('ol-reading-meta');
                          const metaTexts = [];
                          if (metaHighlight) {
                            for (const r of metaHighlight) {
                              metaTexts.push(r.startContainer.data.slice(r.startOffset, r.endOffset));
                            }
                          }

                          // 5. Matrix check across 2 modes x 4 palettes x 2 themes
                          const modes = ['desktop', 'ide'];
                          const palettes = ['松烟玫瑰', '千里青绿', '羊绒焦糖', '单色'];
                          const themes = ['light', 'dark'];
                          const matrix = [];
                          for (const mode of modes) {
                            for (const palette of palettes) {
                              for (const theme of themes) {
                                setMode(mode, palette, theme);
                                await sleep(15);
                                const h2 = document.getElementById('st-h2');
                                const leadStrong = document.querySelector('#st-lead > strong');
                                const emphStrong = document.querySelector('#st-lead > strong:nth-of-type(2)');
                                const calloutLi = document.getElementById('callout-li');
                                const detH3 = document.getElementById('det-h3');
                                const detP = document.getElementById('det-p');
                                matrix.push({
                                  mode, palette, theme,
                                  h2Color: getComputedStyle(h2).color,
                                  expectedTitle: tokenColor('--ol-title'),
                                  leadColor: getComputedStyle(leadStrong).color,
                                  expectedSection: tokenColor('--ol-section'),
                                  emphColor: getComputedStyle(emphStrong).color,
                                  expectedEmphasis: tokenColor('--ol-emphasis'),
                                  calloutLiMarginLeft: parseFloat(getComputedStyle(document.getElementById('callout-ul')).paddingInlineStart),
                                  detH3Color: getComputedStyle(detH3).color,
                                  detPStrongColor: getComputedStyle(detP.querySelector('strong:nth-of-type(2)')).color,
                                  pColonLead: document.getElementById('p-colon').hasAttribute('data-ol-lead'),
                                  stLeadAttr: document.getElementById('st-lead').hasAttribute('data-ol-lead'),
                                });
                              }
                            }
                          }
                          host.remove();
                          return {
                            midStreamCompareExists,
                            midStreamStepsExists,
                            midStreamCompareCards,
                            retryRendered,
                            settledCompareCount,
                            settledStepsCount,
                            metaTexts,
                            matrix,
                          };
                        }"""
                    )
                finally:
                    browser.close()
        finally:
            server.shutdown()
            server.server_close()
            thread.join(timeout=5)

        self.assertTrue(result["midStreamCompareExists"], "ol-compare in .md-stream-tail must not be replaced mid-stream")
        self.assertTrue(result["midStreamStepsExists"], "ol-steps in .md-stream-tail must not be replaced mid-stream")
        self.assertEqual(result["midStreamCompareCards"], 0)
        self.assertTrue(result["retryRendered"], "ol-compare with updated text must retry and render")
        self.assertEqual(result["settledCompareCount"], 1, "settled ol-compare must render")
        self.assertEqual(result["settledStepsCount"], 1, "settled ol-steps must render")
        self.assertIn("（成本低）", result["metaTexts"], f"p[data-ol-lead] external colon meta missing: {result['metaTexts']}")
        self.assertIn("（元信息）", result["metaTexts"], f"stream-tail p[data-ol-lead] meta missing: {result['metaTexts']}")
        self.assertIn("（耗时 12ms）", result["metaTexts"], f"stream-tail li[data-ol-lead] meta missing: {result['metaTexts']}")
        for item in result["metaTexts"]:
            self.assertFalse(item.startswith("：") or item.startswith(":"), f"colon must not be highlighted: {item!r}")

        self.assertEqual(len(result["matrix"]), 16)
        for row in result["matrix"]:
            label = f"{row['mode']}/{row['palette']}/{row['theme']}"
            self.assertEqual(row["h2Color"], row["expectedTitle"], f"{label} stream h2 color")
            self.assertEqual(row["leadColor"], row["expectedSection"], f"{label} stream lead color")
            self.assertEqual(row["emphColor"], row["expectedEmphasis"], f"{label} stream emphasis color")
            self.assertEqual(row["detH3Color"], row["expectedTitle"], f"{label} details h3 color")
            self.assertEqual(row["detPStrongColor"], row["expectedEmphasis"], f"{label} details emphasis color")
            self.assertGreater(row["calloutLiMarginLeft"], 10.0, f"{label} callout ul padding")
            self.assertTrue(row["pColonLead"], f"{label} p[data-ol-lead]")
            self.assertTrue(row["stLeadAttr"], f"{label} stream p[data-ol-lead]")


if __name__ == "__main__":
    suite = unittest.TestSuite()
    for case in (ReadingSettingsRowTests, InfoCardsSystemTests, ReadingVisualRegressionTests):
        suite.addTests(unittest.defaultTestLoader.loadTestsFromTestCase(case))
    result = unittest.TextTestRunner(verbosity=2).run(suite)
    passed = result.testsRun - len(result.failures) - len(result.errors)
    print(f"{passed}/{result.testsRun} passed")
    raise SystemExit(0 if result.wasSuccessful() else 1)

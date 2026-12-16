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
4. UI font switching, light custom-skin selector, layered metric/clock boundaries.
5. Idempotency + mutation guards against the pinned frontend baseline.
"""
from __future__ import annotations

import json
import os
import re
import subprocess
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

    def test_highlight_rules_no_false_positives(self) -> None:
        """跑 preferences.js 里真实的 lead/clock/metric 规则，钉住全部正反例。"""
        src = (HERE / "ui" / "preferences.js").read_text(encoding="utf-8")
        start = src.index("  const guide =")
        end = src.index("  const pending = new Set();")
        rules = src[start:end]
        script = "(() => {" + rules + r"""
          const leadWord = s => (lead.exec(s) || [null, ''])[1] || '';
          const vals = s => [...s.matchAll(metric)].filter(m => acceptMetric(s, m)).map(m => m[0]);
          const times = s => [...s.matchAll(clock)].filter(m => acceptClock(s, m)).map(m => m[0]);
          const fails = [];
          const eq = (name, actual, expected) => {
            if (JSON.stringify(actual) !== JSON.stringify(expected)) {
              fails.push(`${name}: got ${JSON.stringify(actual)}, want ${JSON.stringify(expected)}`);
            }
          };
          for (const s of ['今天天气很不错，我们去公园散步。', '我刚刚检查了代码，发现里面有三个问题。', '打开 README 文件', '修改 CSS 后', '早上好，lumind。', '数据来源 wttr.in（WorldWeatherOnline）'])
            if (leadWord(s)) fails.push('lead:' + s);
          if (leadWord('刚查到的数据：潍坊') !== '刚查到的数据：') fails.push('lead-ok');
          eq('metric-compounds', vals('50元素数组、3件套工具、2026年报、2次元文化、1人均GDP、3A大作、5A景区、2W预算、1990s风格、2020s设计。'), []);
          eq('metric-old-compounds', vals('2026年度总结、3个人工智能模块、10倍率放大器、5次方运算、1条件触发、4页面。'), []);
          eq('metric-engineering', vals('刚查到的数据：压力 18 bar、电机 500 W、电压 24 V、电流 10 A、延迟 100 s、256 MiB。'), ['18 bar', '500 W', '24 V', '10 A', '100 s', '256 MiB']);
          eq('metric-weather', vals('30秒后自动重试，零下 4 度到 1 度之间，湿度 63%，风速 10 公里/小时，范围 0–4%，压力 12.5 MPa。'), ['30秒', '零下 4 度', '1 度', '63%', '10 公里/小时', '0–4%', '12.5 MPa']);
          eq('metric-units', vals('400V 母线、2.5 bar、3 kHz 采样、4 MiB 缓存、12 μm 颗粒、50 N·m'), ['400V', '2.5 bar', '3 kHz', '4 MiB', '12 μm', '50 N·m']);
          eq('clock-ratio', times('屏幕比例 16:10 或 1:20 缩放，画幅 21:09。'), []);
          eq('clock-ratio-list', times('比例保持16:10或1:20；可选比例 16:10，16:09，21:09，1:20；会议14:00开始。'), ['14:00']);
          eq('clock-ratio-enum', times('16:10 或 1:20'), []);
          eq('clock-step', times('步骤1：30秒后自动重试'), []);
          eq('clock-numbering', times('第1：20，图1：10'), []);
          eq('clock-chinese', times('上午8:30开会，下午14:00评审，18:30结束。'), ['8:30', '14:00', '18:30']);
          eq('clock-sun', times('日出7:09、日落16:49。'), ['7:09', '16:49']);
          eq('clock-space', times('在 08:15 更新'), ['08:15']);
          eq('clock-suffix', times('18:30结束'), ['18:30']);
          console.log(JSON.stringify(fails));
        })()"""
        proc = subprocess.run(["node", "-e", script], text=True, capture_output=True)
        self.assertEqual(proc.returncode, 0, proc.stderr)
        fails = json.loads(proc.stdout.strip())
        self.assertEqual(fails, [])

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

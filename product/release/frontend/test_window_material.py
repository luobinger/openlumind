#!/usr/bin/env python3
"""Release guards for the macOS native window material (UI Phase 2).

1. Host: only the macOS main window becomes transparent with the system Sidebar material,
   built from the "main" config; ``window_material_sync`` is registered; the material view
   tag matches the window-vibrancy version pinned in Cargo.lock; other platforms keep an
   opaque window (no ``transparent`` in tauri.conf.json).
2. Styles: every material rule is gated on the host receipt, the current mode's v2 layout
   skin, no wallpaper skin and no game mode; only frame surfaces turn transparent, content
   stays opaque; sidebar selection keeps a visible contrast step.
3. Script: ``window-material.js`` only marks the root on a positive receipt, follows the
   app theme, re-checks on focus and lets the last receipt win.
4. Dist + real browser: the shipped script is wired once; on the real dist with a host stub
   frames are see-through and content opaque in both IDE and Agent layouts, while a
   negative receipt, reduce-transparency, a host error and a plain browser stay opaque.
"""
from __future__ import annotations

import json
import os
import re
import subprocess
import sys
import threading
import unittest
from functools import partial
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path

HERE = Path(__file__).resolve().parent
ROOT = HERE.parents[2]
APP = ROOT / "product" / "app"
TAURI = APP / "src-tauri"
DIST = Path(os.environ.get("OPENLUMIND_DIST") or (APP / "dist"))
UI = HERE / "ui"
SCRIPT = UI / "window-material.js"

GATE = ':root:is([data-ui-mode="desktop"][data-desk-skin="v2"], :not([data-ui-mode="desktop"])[data-ide-skin="v2"])[data-ol-material="on"]:not([data-skin="on"]):not([data-game="on"])'


def _strip_css_comments(text: str) -> str:
    return re.sub(r"/\*.*?\*/", "", text, flags=re.S)


def _split_top(text: str) -> list[str]:
    """Split on commas outside (), [] — selectors here nest :is()/:not() with attribute brackets."""
    parts, depth, cur = [], 0, []
    for ch in text:
        if ch in "([":
            depth += 1
        elif ch in ")]":
            depth -= 1
        if ch == "," and depth == 0:
            parts.append("".join(cur).strip())
            cur = []
        else:
            cur.append(ch)
    if "".join(cur).strip():
        parts.append("".join(cur).strip())
    return parts


def _rules(css: str) -> list[tuple[list[str], str]]:
    """Innermost rules as ([selectors], body); @media wrappers are skipped naturally."""
    return [(_split_top(prelude), body) for prelude, body in re.findall(r"([^{}]+)\{([^{}]*)\}", _strip_css_comments(css))]


def _targets(selector: str) -> list[str]:
    """What a gated selector styles: drop the gate and extra root qualifiers, unwrap a trailing :is()."""
    rest = selector[len(GATE):]
    m = re.match(r"^((?::not\((?:[^()]|\([^()]*\))*\)|\[[^\]]*\])*)\s+(.*)$", rest)
    target = (m.group(2) if m else rest).strip()
    if target.startswith(":is(") and target.endswith(")"):
        return _split_top(target[4:-1])
    return [target] if target else []


def _png_alpha(png: bytes) -> float:
    """Mean alpha of an 8-bit RGBA PNG (Chrome screenshots), no imaging dependency."""
    import struct
    import zlib

    if png[:8] != b"\x89PNG\r\n\x1a\n":
        raise ValueError("not a PNG")
    pos, idat, width, height, depth, color = 8, b"", 0, 0, 0, 0
    while pos < len(png):
        length, kind = struct.unpack(">I4s", png[pos:pos + 8])
        data = png[pos + 8:pos + 8 + length]
        if kind == b"IHDR":
            width, height, depth, color = struct.unpack(">IIBB", data[:10])
        elif kind == b"IDAT":
            idat += data
        pos += 12 + length
    if color == 2:
        return 1.0
    if color != 6 or depth != 8:
        raise ValueError(f"unexpected PNG format color={color} depth={depth}")
    raw, stride = zlib.decompress(idat), width * 4
    prev, total, i = bytearray(stride), 0, 0
    for _ in range(height):
        kind, line = raw[i], bytearray(raw[i + 1:i + 1 + stride])
        i += 1 + stride
        for x in range(stride):
            a = line[x - 4] if x >= 4 else 0
            b = prev[x]
            c = prev[x - 4] if x >= 4 else 0
            if kind == 1:
                line[x] = (line[x] + a) & 255
            elif kind == 2:
                line[x] = (line[x] + b) & 255
            elif kind == 3:
                line[x] = (line[x] + ((a + b) >> 1)) & 255
            elif kind == 4:
                p = a + b - c
                pa, pb, pc = abs(p - a), abs(p - b), abs(p - c)
                line[x] = (line[x] + (a if pa <= pb and pa <= pc else b if pb <= pc else c)) & 255
        total += sum(line[3::4])
        prev = line
    return total / (width * height) / 255


def _oklab_l(hex_color: str) -> float:
    def lin(c: float) -> float:
        c /= 255
        return c / 12.92 if c <= 0.04045 else ((c + 0.055) / 1.055) ** 2.4

    r, g, b = (lin(int(hex_color[i:i + 2], 16)) for i in (1, 3, 5))
    l = 0.4122214708 * r + 0.5363325363 * g + 0.0514459929 * b
    m = 0.2119034982 * r + 0.6806995451 * g + 0.1073969566 * b
    s = 0.0883024619 * r + 0.2817188376 * g + 0.6299787005 * b
    return 0.2104542553 * l ** (1 / 3) + 0.7936177850 * m ** (1 / 3) - 0.0040720468 * s ** (1 / 3)


class WindowMaterialHostTests(unittest.TestCase):
    def test_main_window_wiring(self) -> None:
        lib = (TAURI / "src" / "lib.rs").read_text(encoding="utf-8")
        self.assertIn("\nmod window_material;\n", lib)
        handler = re.search(r"\.invoke_handler\(tauri::generate_handler!\[([\s\S]*?)\]\)", lib)
        self.assertIsNotNone(handler, "generate_handler! registry missing")
        self.assertIn("window_material::window_material_sync,", handler.group(1))
        setup = re.search(
            r'let main_builder = tauri::WebviewWindowBuilder::from_config\(app\.handle\(\), main_config\)\?;\n'
            r'(?:\s*//[^\n]*\n)*'
            r'\s*#\[cfg\(target_os = "macos"\)\]\n'
            r'\s*let main_builder = window_material::apply\(main_builder\);\n'
            r'\s*let _main = main_builder\.build\(\)\?;',
            lib,
        )
        self.assertIsNotNone(setup, "main window must get the material through a macOS-only apply() before build()")
        self.assertEqual(lib.count("window_material::apply("), 1, "only the main window may be made transparent")

    def test_material_module_contract(self) -> None:
        src = (TAURI / "src" / "window_material.rs").read_text(encoding="utf-8")
        apply = re.search(r'#\[cfg\(target_os = "macos"\)\]\npub fn apply<[\s\S]*?\n}\n', src)
        self.assertIsNotNone(apply, "apply() must be macOS-only")
        for token in (".transparent(true)", "Effect::Sidebar", "EffectState::FollowsWindowActiveState"):
            self.assertIn(token, apply.group(0))
        # 明暗只改材质视图自己的外观；改 NSWindow.appearance 会锁死网页的 prefers-color-scheme。
        self.assertEqual(src.count("setAppearance"), 1)
        self.assertIn("msg_send![view, setAppearance: appearance]", src)
        self.assertNotRegex(src, r"msg_send!\[(?:window|ns_window)[^\]]*setAppearance")
        self.assertIn("accessibilityDisplayShouldReduceTransparency", src)
        self.assertIn("isKindOfClass: effect_class", src)
        self.assertRegex(src, r'#\[cfg\(not\(target_os = "macos"\)\)\]\s*\{[^}]*"material": false')

    def test_view_tag_matches_pinned_window_vibrancy(self) -> None:
        lock = (APP / "Cargo.lock").read_text(encoding="utf-8")
        pinned = re.search(r'name = "window-vibrancy"\nversion = "([^"]+)"', lock)
        self.assertIsNotNone(pinned, "window-vibrancy is no longer locked; material lookup has no source of truth")
        ours = re.search(r"const MATERIAL_VIEW_TAG: isize = ([\d_]+);", (TAURI / "src" / "window_material.rs").read_text(encoding="utf-8"))
        self.assertIsNotNone(ours)
        cargo_home = Path(os.environ.get("CARGO_HOME", Path.home() / ".cargo"))
        sources = sorted(cargo_home.glob(f"registry/src/*/window-vibrancy-{pinned.group(1)}/src/macos/internal.rs"))
        if not sources:
            self.skipTest(f"window-vibrancy {pinned.group(1)} source not in the local cargo registry")
        theirs = re.search(r"NS_VIEW_TAG_BLUR_VIEW: NSInteger = (\d+);", sources[0].read_text(encoding="utf-8"))
        self.assertIsNotNone(theirs, "window-vibrancy changed how it tags the material view")
        self.assertEqual(int(ours.group(1).replace("_", "")), int(theirs.group(1)))

    def test_tauri_config_keeps_other_platforms_opaque(self) -> None:
        conf = json.loads((TAURI / "tauri.conf.json").read_text(encoding="utf-8"))
        self.assertIs(conf["app"].get("macOSPrivateApi"), True, "transparent WKWebView needs macOSPrivateApi")
        main = next(w for w in conf["app"]["windows"] if w["label"] == "main")
        self.assertNotIn("transparent", main, "transparency is applied in code on macOS only")
        self.assertNotIn("windowEffects", main)
        cargo = (TAURI / "Cargo.toml").read_text(encoding="utf-8")
        self.assertRegex(cargo, r'tauri = \{[^}]*"macos-private-api"')


class WindowMaterialStyleTests(unittest.TestCase):
    def test_material_rules_are_gated(self) -> None:
        workspace = (UI / "workspace.css").read_text(encoding="utf-8")
        gated = []
        for selectors, body in _rules(workspace):
            joined = " ".join(selectors)
            if "data-ol-material" not in joined and "--ol-glaze" not in body:
                continue
            gated.append((selectors, body))
            for sel in selectors:
                self.assertTrue(sel.startswith(GATE), f"material rule not fully gated: {sel}")
            self.assertNotIn("--ol-well:", body, "the file pane head must stay solid; do not blank --ol-well")
        self.assertGreaterEqual(len(gated), 5)
        for name in ("material.css", "reading.css", "controls.css", "preferences.css", "cards.css", "settings.css"):
            self.assertNotIn("data-ol-material", (UI / name).read_text(encoding="utf-8"), name)
            self.assertNotIn("--ol-glaze", (UI / name).read_text(encoding="utf-8"), name)

    def test_only_frames_turn_transparent(self) -> None:
        frames = {".titlebar", ".statusbar", ".layout .panel.explorer", ".panel.assistant > .desk-side"}
        seen = set()
        for selectors, body in _rules((UI / "workspace.css").read_text(encoding="utf-8")):
            if not any("data-ol-material" in s for s in selectors) or not re.search(r"(?<![-\w])background:\s*transparent", body):
                continue
            for sel in selectors:
                targets = _targets(sel)
                if targets in ([], ["body"]):
                    continue
                for target in targets:
                    for forbidden in ("editorwrap", "desk-pane-head", "terminal-panel", "::before", "feature-panel", ".chat"):
                        self.assertNotIn(forbidden, target, f"content surface must stay opaque: {sel}")
                seen.update(targets)
        self.assertEqual(seen, frames)

    def test_sidebar_selection_keeps_contrast(self) -> None:
        material = _strip_css_comments((UI / "material.css").read_text(encoding="utf-8"))
        light = re.search(r":root \{(.*?)\n\}", material, re.S).group(1)
        dark = re.search(r':root\[data-theme="dark"\], :root\.dark:not\(\[data-theme="light"\]\) \{(.*?)\n\}', material, re.S).group(1)
        for name, block in (("light", light), ("dark", dark)):
            rail = re.search(r"--ol-rail: (#[0-9a-f]{6});", block).group(1)
            selected = re.search(r"--ol-selected: (#[0-9a-f]{6});", block).group(1)
            delta = abs(_oklab_l(rail) - _oklab_l(selected))
            self.assertGreaterEqual(delta, 0.04, f"{name}: selected {selected} vs rail {rail} ΔL={delta:.3f}")


NODE_HARNESS = r"""
const fs = require('fs'); const vm = require('vm');
const src = fs.readFileSync(process.argv.at(-1), 'utf8');
const tick = () => new Promise((r) => setImmediate(r));
function boot({tauri = true, theme, classes = [], reply}) {
  const dataset = {}; if (theme) dataset.theme = theme;
  const classSet = new Set(classes);
  const root = {dataset, classList: {contains: (c) => classSet.has(c)}};
  const observers = []; const listeners = {}; const calls = [];
  const win = {addEventListener: (t, f) => (listeners[t] = listeners[t] || []).push(f)};
  if (tauri) win.__TAURI_INTERNALS__ = {invoke: (cmd, args) => { calls.push([cmd, args && args.theme]); return reply(calls.length, args); }};
  const ctx = {window: win, document: {documentElement: root}, Promise,
    MutationObserver: class { constructor(cb) { this.cb = cb; observers.push(this); } observe(target, opts) { this.opts = opts; } }};
  vm.createContext(ctx); vm.runInContext(src, ctx);
  return {root, calls, classSet, mutate: () => observers.forEach((o) => o.cb([])), focus: () => (listeners.focus || []).forEach((f) => f()), observers};
}
(async () => {
  const out = {};
  const ok = () => ({material: true, reduceTransparency: false});
  let s = boot({reply: ok}); await tick(); await tick();
  out.on = {flag: s.root.dataset.olMaterial || null, calls: s.calls, filter: s.observers[0] && s.observers[0].opts.attributeFilter};
  s = boot({reply: () => ({material: false, reduceTransparency: false})}); await tick(); await tick();
  out.off = s.root.dataset.olMaterial || null;
  s = boot({reply: () => ({material: true, reduceTransparency: true})}); await tick(); await tick();
  out.reduce = s.root.dataset.olMaterial || null;
  s = boot({reply: () => null}); await tick(); await tick();
  out.empty = s.root.dataset.olMaterial || null;
  s = boot({reply: () => Promise.reject(new Error('x'))}); await tick(); await tick();
  out.rejected = s.root.dataset.olMaterial || null;
  s = boot({reply: () => { throw new Error('sync'); }}); await tick(); await tick();
  out.thrown = s.root.dataset.olMaterial || null;
  s = boot({tauri: false, reply: ok}); await tick();
  out.browser = {flag: s.root.dataset.olMaterial || null, calls: s.calls.length};
  out.themes = [];
  for (const [theme, classes] of [['dark', []], [undefined, ['dark']], ['light', ['dark']], [undefined, []]]) {
    s = boot({theme, classes, reply: ok}); await tick();
    out.themes.push(s.calls[0][1]);
  }
  s = boot({reply: ok}); await tick(); await tick();
  s.root.dataset.theme = 'dark'; s.mutate(); await tick(); await tick();
  s.mutate(); await tick();
  s.focus(); await tick(); await tick();
  out.follow = {calls: s.calls.map((c) => c[1]), flag: s.root.dataset.olMaterial || null};
  // 先发后到：第一次回执晚到且为“在位”，第二次先到且为“不在位”，最终以第二次为准。
  let release;
  s = boot({reply: (n) => n === 1 ? new Promise((r) => { release = () => r(ok()); }) : ({material: false})});
  await tick(); s.focus(); await tick(); await tick(); release(); await tick(); await tick();
  out.lastWins = s.root.dataset.olMaterial || null;
  // 已在位后回执转为“不在位”（例如系统打开降低透明度）必须撤掉标记。
  let mode = 'ok';
  s = boot({reply: () => mode === 'ok' ? ok() : {material: true, reduceTransparency: true}}); await tick(); await tick();
  const before = s.root.dataset.olMaterial || null; mode = 'reduce'; s.focus(); await tick(); await tick();
  out.revoke = [before, s.root.dataset.olMaterial || null];
  console.log(JSON.stringify(out));
})().catch((e) => { console.error(e); process.exit(1); });
"""


class WindowMaterialScriptTests(unittest.TestCase):
    def test_script_behaviour(self) -> None:
        proc = subprocess.run(["node", "-e", NODE_HARNESS, str(SCRIPT)], capture_output=True, text=True, timeout=60)
        self.assertEqual(proc.returncode, 0, proc.stderr)
        out = json.loads(proc.stdout.strip().splitlines()[-1])
        self.assertEqual(out["on"]["flag"], "on")
        self.assertEqual(out["on"]["calls"], [["window_material_sync", "light"]])
        self.assertEqual(sorted(out["on"]["filter"]), ["class", "data-theme"])
        for key in ("off", "reduce", "empty", "rejected", "thrown"):
            self.assertIsNone(out[key], key)
        self.assertEqual(out["browser"], {"flag": None, "calls": 0})
        self.assertEqual(out["themes"], ["dark", "dark", "light", "light"])
        self.assertEqual(out["follow"], {"calls": ["light", "dark", "dark"], "flag": "on"})
        self.assertIsNone(out["lastWins"])
        self.assertEqual(out["revoke"], ["on", None])


class WindowMaterialDistTests(unittest.TestCase):
    def test_dist_wiring(self) -> None:
        shipped = DIST / "assets" / "ol-window-material.js"
        self.assertTrue(shipped.is_file(), "run prepare_dist.sh first")
        self.assertEqual(shipped.read_bytes(), SCRIPT.read_bytes())
        html = re.sub(r"<!--.*?-->", "", (DIST / "index.html").read_text(encoding="utf-8"), flags=re.S)
        tag = '<script defer src="/assets/ol-window-material.js"></script>'
        self.assertEqual(html.count(tag), 1)
        self.assertLess(html.index('<script defer src="/assets/ol-cards.js"></script>'), html.index(tag))
        self.assertLess(html.index(tag), html.index("</head>"))
        self.assertIn("data-ol-material", (DIST / "assets" / "ol-workbench.css").read_text(encoding="utf-8"))


HOST_STUB = r"""
(() => {
  const callbacks = new Map(); let id = 0;
  window.__olMaterialMode = 'ok'; window.__olMaterialCalls = [];
  window.__TAURI_INTERNALS__ = {
    metadata: {currentWindow: {label: 'main'}, currentWebview: {label: 'main'}},
    transformCallback(cb) { callbacks.set(++id, cb); return id; },
    unregisterCallback(key) { callbacks.delete(key); },
    convertFileSrc() { return 'about:blank'; },
    async invoke(cmd, args = {}) {
      if (cmd === 'window_material_sync') {
        window.__olMaterialCalls.push(args.theme);
        const mode = window.__olMaterialMode;
        if (mode === 'throw') throw new Error('stub failure');
        return {material: mode !== 'none', reduceTransparency: mode === 'reduce'};
      }
      if (cmd === 'plugin:event|listen') return ++id;
      if (cmd === 'plugin:store|get') return [null, false];
      if (cmd.endsWith('_list') || cmd.startsWith('list_')) return [];
      return null;
    },
  };
  window.__TAURI_EVENT_PLUGIN_INTERNALS__ = {unregisterListener() {}};
  // 材质只在 macOS 桌面壳里存在；桩把页面标成同一环境，不依赖运行测试的主机系统。
  addEventListener('DOMContentLoaded', () => document.body.classList.add('is-tauri', 'is-mac'), {once: true});
})();
"""

# 根元素/标题栏的背景透明度读 CSS；各区域真正出图的透明度读截图像素，
# 不靠元素几何去推断伪元素和叠层有没有盖住某个点。
ROOT_PROBE = r"""
() => {
  const alpha = (c) => {
    if (!c || c === 'transparent') return 0;
    const legacy = c.match(/^rgba?\(([^)]*)\)$/);
    if (legacy) { const p = legacy[1].split(/[\s,\/]+/).filter(Boolean); return p.length > 3 ? parseFloat(p[3]) : 1; }
    const modern = c.match(/\/\s*([\d.]+)\s*\)$/);
    return modern ? parseFloat(modern[1]) : 1;
  };
  const root = document.documentElement;
  const bar = document.querySelector('.titlebar');
  return {material: root.dataset.olMaterial || null,
          html: alpha(getComputedStyle(root).backgroundColor),
          body: alpha(getComputedStyle(document.body).backgroundColor),
          titlebar: bar ? alpha(getComputedStyle(bar).backgroundColor) : null};
}
"""

# 取自 1280x800 视口里没有文字的位置 (x, y, 宽, 高)：外框区域只有材质底色，内容区域是实底。
IDE_FRAMES = {"titlebar": (300, 6, 200, 30), "explorer": (20, 300, 200, 200), "statusbar": (300, 778, 400, 18)}
IDE_CONTENT = {"editor": (300, 120, 480, 500), "chat": (860, 120, 380, 260)}
DESK_FRAMES = {"sidebar": (20, 300, 240, 200)}
DESK_CONTENT = {"sheet": (320, 100, 900, 300)}
DESK_TITLE = {"titlebar": (320, 4, 600, 36)}


class WindowMaterialBrowserTests(unittest.TestCase):
    def test_real_dist_material_states(self) -> None:
        try:
            from playwright.sync_api import sync_playwright
        except Exception as exc:  # pragma: no cover - depends on host Python
            self.skipTest(f"playwright unavailable: {exc}")
        self.assertTrue((DIST / "index.html").is_file(), "dist index.html missing; run prepare_dist.sh first")
        sys.path.insert(0, str(ROOT / "product" / "recon" / "agent_runtime"))
        from layout import select_layout

        class Handler(SimpleHTTPRequestHandler):
            def do_GET(self) -> None:  # noqa: N802
                if self.path.startswith("/api/") or self.path.startswith("/health"):
                    body = b'{"error":"local_runtime_unauthorized"}'
                    self.send_response(401)
                    self.send_header("Content-Type", "application/json")
                    self.send_header("Content-Length", str(len(body)))
                    self.end_headers()
                    self.wfile.write(body)
                    return
                if self.path != "/" and not (DIST / self.path.split("?")[0].lstrip("/")).exists():
                    self.path = "/index.html"
                super().do_GET()

            def log_message(self, format: str, *args: object) -> None:  # noqa: A002
                return

        server = ThreadingHTTPServer(("127.0.0.1", 0), partial(Handler, directory=str(DIST)))
        threading.Thread(target=server.serve_forever, daemon=True).start()
        url = f"http://127.0.0.1:{server.server_address[1]}/"
        try:
            with sync_playwright() as playwright:
                try:
                    browser = playwright.chromium.launch(channel="chrome", headless=True)
                except Exception as exc:  # pragma: no cover - depends on host Chrome
                    self.skipTest(f"headless Chrome unavailable: {exc}")
                errors: list[str] = []
                try:
                    def open_page(stub: bool):
                        page = browser.new_page(viewport={"width": 1280, "height": 800}, locale="zh-CN", service_workers="block")
                        page.set_default_timeout(10000)
                        page.on("pageerror", lambda e: errors.append(str(e)[:200]))
                        # 隔离宿主机 :8787 实包网关与外网请求，避免实机运行 OpenLumind 时拖死 networkidle。
                        page.route(lambda req_url: not req_url.startswith(url), lambda route: route.abort())
                        page.route_web_socket("**/*", lambda ws: ws.close())
                        if stub:
                            page.add_init_script(script=HOST_STUB)
                        page.goto(url, wait_until="networkidle")
                        page.locator("#prompt").wait_for(state="visible")
                        return page

                    def alpha(page, box) -> float:
                        x, y, w, h = box
                        png = page.screenshot(clip={"x": x, "y": y, "width": w, "height": h},
                                              omit_background=True, animations="disabled")
                        return _png_alpha(png)

                    def see_through(page, regions, label) -> None:
                        for name, box in regions.items():
                            a = alpha(page, box)
                            self.assertTrue(0.5 <= a <= 0.78, f"{label}: {name} must let the material show (alpha {a:.3f})")

                    def opaque(page, regions, label) -> None:
                        for name, box in regions.items():
                            a = alpha(page, box)
                            self.assertGreaterEqual(a, 0.995, f"{label}: {name} must stay opaque (alpha {a:.3f})")

                    def material_off(page) -> None:
                        page.wait_for_function("() => !document.documentElement.dataset.olMaterial")

                    def material_on(page) -> None:
                        page.wait_for_function("() => document.documentElement.dataset.olMaterial === 'on'")

                    page = open_page(stub=True)
                    material_on(page)
                    # IDE 布局：明暗两套都由外框透出材质，编辑器与聊天保持实底。
                    for theme in ("light", "dark"):
                        page.evaluate("t => { document.documentElement.dataset.theme = t; }", theme)
                        page.wait_for_function("t => window.__olMaterialCalls.at(-1) === t", arg=theme)
                        page.wait_for_timeout(250)
                        root = page.evaluate(ROOT_PROBE)
                        self.assertEqual(root["material"], "on")
                        self.assertTrue(0.3 < root["html"] < 0.9, root)
                        self.assertEqual(root["body"], 0)
                        see_through(page, IDE_FRAMES, f"ide/{theme}")
                        opaque(page, IDE_CONTENT, f"ide/{theme}")
                    page.evaluate("() => { document.documentElement.dataset.theme = 'light'; }")
                    # 旧 IDE 布局皮肤不接管：回执仍是“在位”，页面也必须是实底。
                    page.evaluate("() => { document.documentElement.dataset.ideSkin = 'legacy'; }")
                    page.wait_for_timeout(250)
                    self.assertEqual(page.evaluate(ROOT_PROBE)["html"], 1, "legacy IDE skin keeps its own opaque page")
                    opaque(page, IDE_FRAMES, "ide/legacy")
                    page.evaluate("() => { document.documentElement.dataset.ideSkin = 'v2'; }")

                    select_layout(page, "agent")
                    page.wait_for_timeout(500)
                    root = page.evaluate(ROOT_PROBE)
                    self.assertEqual(root["material"], "on")
                    see_through(page, DESK_FRAMES, "agent")
                    opaque(page, DESK_CONTENT, "agent")
                    # 设置等整窗浮层打开时，铺满整宽的标题栏必须是实底，不能透出内容卡片的圆角。
                    page.locator(".desk-account__gear").click()
                    appearance = page.get_by_text("外观", exact=True).filter(visible=True)
                    appearance.wait_for(state="visible")
                    page.wait_for_timeout(300)
                    self.assertEqual(page.evaluate(ROOT_PROBE)["titlebar"], 1, "agent titlebar must be solid under the settings overlay")
                    opaque(page, DESK_TITLE, "agent/settings")
                    page.keyboard.press("Escape")
                    appearance.wait_for(state="hidden")
                    # 侧栏收起后整窗是内容卡片，标题栏沿用基线实底。
                    page.locator("#deskSideBtn").click()
                    page.wait_for_function("() => document.documentElement.dataset.deskSide === 'collapsed'")
                    page.wait_for_timeout(300)
                    opaque(page, {**DESK_TITLE, **DESK_CONTENT}, "agent/collapsed")
                    page.locator("#deskSideBtn").click()
                    page.wait_for_function("() => document.documentElement.dataset.deskSide === 'open'")
                    page.wait_for_timeout(300)
                    see_through(page, DESK_FRAMES, "agent/reopened")

                    # 宿主说材质不在位、系统要求降低透明度、宿主报错：整窗回到实底。
                    for mode in ("none", "reduce", "throw"):
                        page.evaluate("m => { window.__olMaterialMode = m; window.dispatchEvent(new Event('focus')); }", mode)
                        material_off(page)
                        page.wait_for_timeout(250)
                        self.assertEqual(page.evaluate(ROOT_PROBE)["html"], 1, f"{mode}: window must be opaque again")
                        opaque(page, {**DESK_FRAMES, **DESK_CONTENT}, f"agent/{mode}")
                    page.evaluate("() => { window.__olMaterialMode = 'ok'; window.dispatchEvent(new Event('focus')); }")
                    material_on(page)
                    # 壁纸皮肤与旧 Agent 布局皮肤各有底图，不叠材质。
                    page.evaluate("() => { document.documentElement.dataset.skin = 'on'; }")
                    page.wait_for_timeout(250)
                    self.assertEqual(page.evaluate(ROOT_PROBE)["html"], 1, "wallpaper skin keeps its own backdrop")
                    opaque(page, DESK_FRAMES, "agent/wallpaper-skin")
                    page.evaluate("() => { delete document.documentElement.dataset.skin; document.documentElement.dataset.deskSkin = 'legacy'; }")
                    page.wait_for_timeout(250)
                    self.assertEqual(page.evaluate(ROOT_PROBE)["html"], 1, "legacy desk skin keeps its own opaque page")
                    opaque(page, DESK_FRAMES, "agent/legacy")
                    page.close()

                    # 浏览器预览没有宿主：不发回执，整页实底。
                    plain = open_page(stub=False)
                    preview = plain.evaluate(ROOT_PROBE)
                    self.assertIsNone(preview["material"])
                    self.assertEqual(preview["html"], 1)
                    opaque(plain, {**IDE_FRAMES, **IDE_CONTENT}, "browser-preview")
                    self.assertEqual(errors, [])
                finally:
                    browser.close()
        finally:
            server.shutdown()


if __name__ == "__main__":
    suite = unittest.TestSuite()
    for case in (WindowMaterialHostTests, WindowMaterialStyleTests, WindowMaterialScriptTests,
                 WindowMaterialDistTests, WindowMaterialBrowserTests):
        suite.addTests(unittest.defaultTestLoader.loadTestsFromTestCase(case))
    result = unittest.TextTestRunner(verbosity=2).run(suite)
    passed = result.testsRun - len(result.failures) - len(result.errors) - len(result.skipped)
    for test, reason in result.skipped:
        print(f"SKIP {test.id()}: {reason}")
    print(f"{passed}/{result.testsRun - len(result.skipped)} passed")
    raise SystemExit(0 if result.wasSuccessful() else 1)

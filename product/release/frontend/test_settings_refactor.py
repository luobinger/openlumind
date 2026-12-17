#!/usr/bin/env python3
"""验证 Phase 2.3 设置页重构：源码接线、Node 分组折叠逻辑、IDE/Agent 双模式真实 dist 交互与搜索跳转自动展开。"""
from __future__ import annotations

import os
import subprocess
import sys
import threading
import unittest
from functools import partial
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path

HERE = Path(__file__).resolve().parent
UI = HERE / "ui"
ROOT = HERE.parent.parent.parent
DIST = Path(os.environ.get("OPENLUMIND_DIST", str(ROOT / "product" / "app" / "dist")))


class SettingsWiringTests(unittest.TestCase):
    def test_dist_contains_settings_css_and_js_once_in_order(self) -> None:
        self.assertTrue((UI / "settings.css").is_file())
        self.assertTrue((UI / "settings.js").is_file())
        src_css = (UI / "settings.css").read_text(encoding="utf-8")
        self.assertNotIn("data-ol-material", src_css)
        self.assertNotIn("--ol-glaze", src_css)

        dist_css = (DIST / "assets" / "ol-workbench.css").read_text(encoding="utf-8")
        for needle in (
            ".ol-settings-toolbar",
            ".ol-settings-jump",
            ".ol-group-meta",
            ".ol-group-chev",
            'data-ol-collapsed="1"',
            ".ol-settings-search-clear",
        ):
            self.assertIn(needle, dist_css, f"ol-workbench.css missing {needle!r}")

        dist_js = DIST / "assets" / "ol-settings.js"
        self.assertTrue(dist_js.is_file(), "dist/assets/ol-settings.js missing")
        self.assertEqual(dist_js.read_text(encoding="utf-8"), (UI / "settings.js").read_text(encoding="utf-8"))
        subprocess.run(["node", "--check", str(dist_js)], check=True)

        html = (DIST / "index.html").read_text(encoding="utf-8")
        side_tag = '<script defer src="/assets/ol-sidebar.js"></script>'
        set_tag = '<script defer src="/assets/ol-settings.js"></script>'
        self.assertEqual(html.count(set_tag), 1)
        self.assertLess(html.index(side_tag), html.index(set_tag))

    def test_node_collapse_jump_and_flash_expand_logic(self) -> None:
        script = r"""
const assert = require('node:assert/strict');
const mod = require(process.argv[1]);

assert.equal(mod.shouldDefaultCollapseGroup('正文阅读', 0), false);
assert.equal(mod.shouldDefaultCollapseGroup('界面模式', 1), false);
assert.equal(mod.shouldDefaultCollapseGroup('小戴', 2), true);
assert.equal(mod.shouldDefaultCollapseGroup('工作流', 2), true);
assert.equal(mod.shouldDefaultCollapseGroup('截图', 1), true);
assert.equal(mod.shouldDefaultCollapseGroup('自定义第四组', 3), true);

class MockNode {
  constructor(tag, doc) {
    this.tagName = tag.toUpperCase();
    this.ownerDocument = doc;
    this.children = [];
    this.childNodes = this.children;
    this.parentNode = null;
    this.attributes = {};
    this._className = '';
    this.listeners = {};
    this._text = '';
    this.hidden = false;
    this.classList = {
      contains: (c) => this._hasClass(c),
      add: (c) => { if (!this._hasClass(c)) this._className = (this._className + ' ' + c).trim(); },
      remove: (c) => { this._className = this._className.split(/\s+/).filter((x) => x && x !== c).join(' '); },
    };
  }
  _hasClass(c) { return this._className.split(/\s+/).filter(Boolean).includes(c); }
  set className(v) { this._className = String(v || ''); }
  get className() { return this._className; }
  set textContent(v) { this._text = String(v == null ? '' : v); if (this._text === '') this.children.length = 0; }
  get textContent() { return this._text + this.children.map((c) => c.textContent).join(''); }
  get lastElementChild() { return this.children[this.children.length - 1] || null; }
  setAttribute(k, v) { this.attributes[k] = String(v); }
  getAttribute(k) { return Object.prototype.hasOwnProperty.call(this.attributes, k) ? this.attributes[k] : null; }
  removeAttribute(k) { delete this.attributes[k]; }
  appendChild(child) {
    if (child.parentNode) {
      const idx = child.parentNode.children.indexOf(child);
      if (idx >= 0) child.parentNode.children.splice(idx, 1);
    }
    child.parentNode = this;
    this.children.push(child);
    return child;
  }
  insertBefore(child, ref) {
    if (!ref) return this.appendChild(child);
    const idx = this.children.indexOf(ref);
    if (idx < 0) return this.appendChild(child);
    child.parentNode = this;
    this.children.splice(idx, 0, child);
    return child;
  }
  remove() {
    if (!this.parentNode) return;
    const idx = this.parentNode.children.indexOf(this);
    if (idx >= 0) this.parentNode.children.splice(idx, 1);
    this.parentNode = null;
  }
  addEventListener(type, fn) { (this.listeners[type] ||= []).push(fn); }
  dispatchClick() { for (const fn of this.listeners.click || []) fn({ stopPropagation() {} }); }
  closest(sel) {
    let cur = this;
    while (cur) {
      if (cur._matchSel(sel)) return cur;
      cur = cur.parentNode;
    }
    return null;
  }
  _matchSel(sel) {
    if (/:/.test(sel)) return false;
    const parts = sel.split('[');
    const cls = parts[0].startsWith('.') ? parts[0].slice(1) : '';
    if (cls && !this._hasClass(cls)) return false;
    if (!cls && parts[0]) return false;
    for (let i = 1; i < parts.length; i++) {
      const inside = parts[i].replace(/\]$/, '');
      const eqIdx = inside.indexOf('=');
      if (eqIdx < 0) {
        if (this.getAttribute(inside) === null) return false;
      } else {
        const k = inside.slice(0, eqIdx);
        const v = inside.slice(eqIdx + 1).replace(/^"|"$/g, '');
        if (this.getAttribute(k) !== v) return false;
      }
    }
    return true;
  }
  querySelectorAll(sel) {
    const scopeOnly = sel.startsWith(':scope > ');
    const raw = scopeOnly ? sel.slice(9).trim() : sel.trim();
    const alts = raw.split(',').map((s) => s.trim().replace(/^:scope > /, ''));
    const pool = scopeOnly ? this.children.slice() : (() => {
      const acc = [];
      const walk = (n) => { for (const ch of n.children) { acc.push(ch); walk(ch); } };
      walk(this);
      return acc;
    })();
    return pool.filter((ch) => alts.some((a) => ch._matchSel(a)));
  }
  querySelector(sel) { return this.querySelectorAll(sel)[0] || null; }
}

const doc = {
  documentElement: new MockNode('html', null),
  createElement(t) { return new MockNode(t, doc); },
  createElementNS(_ns, t) { return new MockNode(t, doc); },
  querySelector(sel) { return sel === '.feature-panel' ? panel : null; },
};
doc.documentElement.ownerDocument = doc;
doc.documentElement.setAttribute('lang', 'zh-CN');

const panel = new MockNode('div', doc);
panel.className = 'feature-panel';
const body = new MockNode('div', doc);
body.className = 'feature-panel__body';
body.setAttribute('data-page', 'agent');
const head = new MockNode('div', doc);
head.className = 'tool-head';
body.appendChild(head);
panel.appendChild(body);

function addGroup(title, nRows) {
  const grp = new MockNode('div', doc);
  grp.className = 'settings-group';
  const t = new MockNode('div', doc);
  t.className = 'settings-group__title';
  t.textContent = title;
  grp.appendChild(t);
  for (let i = 0; i < nRows; i++) {
    const r = new MockNode('div', doc);
    r.className = 'settings-row';
    grp.appendChild(r);
  }
  body.appendChild(grp);
  return grp;
}

const g1 = addGroup('说话时', 1);
const g2 = addGroup('干活时', 4);
const g3 = addGroup('工作流', 3);

const mem = new Map();
const storage = { getItem: (k) => (mem.has(k) ? mem.get(k) : null), setItem: (k, v) => mem.set(k, String(v)) };

assert.equal(mod.syncSettingsUi(doc, storage), true);
assert.equal(g1.getAttribute('data-ol-collapsed'), '0');
assert.equal(g2.getAttribute('data-ol-collapsed'), '0');
assert.equal(g3.getAttribute('data-ol-collapsed'), '1');
assert.equal(g3.querySelector('.ol-group-meta').textContent, '3 项');

// 搜索命中 (.is-flash) 必须自动展开折叠的「工作流」并记住
const targetRow = g3.querySelector('.settings-row');
assert.equal(mod.expandContainingGroup(targetRow, doc, storage), true);
assert.equal(g3.getAttribute('data-ol-collapsed'), '0');
assert.equal(JSON.parse(mem.get(mod.STORAGE_GROUPS_KEY))['agent::工作流'], false);

// 切换游戏模式时必须移除自定义折叠结构，退出恢复
doc.documentElement.setAttribute('data-game', 'on');
assert.equal(mod.syncSettingsUi(doc, storage), true);
assert.equal(g3.getAttribute('data-ol-collapsed'), null);
assert.equal(body.querySelector(':scope > .ol-settings-toolbar'), null);
"""
        subprocess.run(["node", "-e", script, str(UI / "settings.js")], check=True)


class SettingsBrowserTests(unittest.TestCase):
    def test_settings_refactor_in_both_modes_and_search_expand(self) -> None:
        try:
            from playwright.sync_api import sync_playwright
        except Exception as exc:  # pragma: no cover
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
        shots_dir = os.environ.get("OL_SETTINGS_SHOTS_DIR", "")
        if shots_dir:
            Path(shots_dir).mkdir(parents=True, exist_ok=True)

        errors: list[str] = []
        try:
            with sync_playwright() as playwright:
                try:
                    browser = playwright.chromium.launch(channel="chrome", headless=True)
                except Exception as exc:  # pragma: no cover
                    self.skipTest(f"headless Chrome unavailable: {exc}")
                try:
                    page = browser.new_page(viewport={"width": 1280, "height": 800}, locale="zh-CN", service_workers="block")
                    page.set_default_timeout(10000)
                    page.on("pageerror", lambda e: errors.append(str(e)[:200]))
                    page.route(lambda req_url: not req_url.startswith(url), lambda route: route.abort())
                    page.route_web_socket("**/*", lambda ws: ws.close())
                    page.goto(url, wait_until="networkidle")
                    page.locator("#prompt").wait_for(state="visible")

                    # ── 1) IDE 模式打开设置并校验外观/隐私/智能体分组折叠、搜索自动展开 ──
                    page.locator(".titlebar .settings-wrap > button").first.click()
                    page.locator("#settingsDropdown .settings-dropdown__item", has_text="设置").first.click()
                    page.locator(".feature-panel:not([hidden])").wait_for(state="visible")
                    page.wait_for_timeout(150)

                    # 外观页：正文阅读默认展开、小戴默认折叠、toolbar 存在
                    page.locator(".feature-panel .feature-tab", has_text="外观").first.click()
                    page.wait_for_timeout(150)
                    app_state = page.evaluate(
                        """() => {
                          const body = document.querySelector('.feature-panel__body');
                          const groups = [...body.querySelectorAll(':scope > .settings-group[data-ol-collapsible="1"]')].map(g => ({
                            title: g.querySelector('.settings-group__title')?.getAttribute('data-ol-title'),
                            collapsed: g.getAttribute('data-ol-collapsed'),
                            meta: g.querySelector('.ol-group-meta')?.textContent || '',
                          }));
                          return {
                            hasToolbar: !!body.querySelector(':scope > .ol-settings-toolbar'),
                            jumpCount: body.querySelectorAll('.ol-settings-jump').length,
                            overflow: body.scrollWidth > body.clientWidth + 1,
                            groups,
                            readingVisible: !!body.querySelector('.ol-reading-open-row')?.offsetParent,
                          };
                        }"""
                    )
                    self.assertTrue(app_state["hasToolbar"], app_state)
                    self.assertGreaterEqual(app_state["jumpCount"], 4, app_state)
                    self.assertFalse(app_state["overflow"], app_state)
                    self.assertTrue(app_state["readingVisible"], app_state)
                    by_title = {g["title"]: g for g in app_state["groups"]}
                    self.assertEqual(by_title["正文阅读"]["collapsed"], "0")
                    self.assertEqual(by_title["小戴"]["collapsed"], "1")
                    if shots_dir:
                        page.screenshot(path=str(Path(shots_dir) / "ide-appearance.png"), animations="disabled")

                    # 点击「展开高级项」全部展开，再点击「收起高级项」折叠回来
                    page.locator(".ol-settings-toggle-all").click()
                    page.wait_for_timeout(100)
                    self.assertEqual(
                        page.evaluate(
                            "() => [...document.querySelectorAll('.feature-panel__body > .settings-group[data-ol-collapsible=\"1\"]')].every(g => g.getAttribute('data-ol-collapsed') === '0')"
                        ),
                        True,
                    )
                    page.locator(".ol-settings-toggle-all").click()
                    page.wait_for_timeout(100)
                    self.assertEqual(
                        page.evaluate(
                            "() => document.querySelector('.settings-group[data-ol-collapsible=\"1\"]:has([data-ol-title=\"小戴\"])').getAttribute('data-ol-collapsed')"
                        ),
                        "1",
                    )

                    # 搜索设置命中处于默认折叠组「工作流」里的项，点击命中后必须自动展开该组！
                    search_input = page.locator(".feature-panel .feature-search__input")
                    search_input.fill("动态工作流")
                    page.wait_for_timeout(150)
                    self.assertTrue(page.locator(".ol-settings-search-clear").is_visible())
                    hit = page.locator(".feature-panel .feature-search__hit").first
                    hit.wait_for(state="visible")
                    hit.click()
                    page.wait_for_timeout(200)
                    workflow_after_search = page.evaluate(
                        """() => {
                          const grp = [...document.querySelectorAll('.feature-panel__body > .settings-group')].find(
                            g => g.querySelector('.settings-group__title')?.getAttribute('data-ol-title') === '工作流'
                          );
                          return {
                            collapsed: grp?.getAttribute('data-ol-collapsed'),
                            visible: !!grp?.querySelector('.settings-row')?.offsetParent,
                          };
                        }"""
                    )
                    self.assertEqual(workflow_after_search["collapsed"], "0", workflow_after_search)
                    self.assertTrue(workflow_after_search["visible"], workflow_after_search)

                    # 点清空搜索恢复导航
                    page.locator(".ol-settings-search-clear").click()
                    page.wait_for_timeout(100)
                    self.assertEqual(search_input.input_value(), "")

                    # 隐私与安全页：原本 2101px 的 7 组长页因次级分组默认折叠，高度大幅下降且 0 溢出
                    page.locator(".feature-panel .feature-tab", has_text="隐私与安全").first.click()
                    page.wait_for_timeout(150)
                    privacy_metrics = page.evaluate(
                        """() => {
                          const body = document.querySelector('.feature-panel__body');
                          return {
                            scrollH: body.scrollHeight,
                            collapsedCount: body.querySelectorAll('.settings-group[data-ol-collapsed="1"]').length,
                            overflow: body.scrollWidth > body.clientWidth + 1,
                          };
                        }"""
                    )
                    self.assertGreaterEqual(privacy_metrics["collapsedCount"], 4, privacy_metrics)
                    self.assertLess(privacy_metrics["scrollH"], 1400, privacy_metrics)
                    self.assertFalse(privacy_metrics["overflow"], privacy_metrics)
                    if shots_dir:
                        page.screenshot(path=str(Path(shots_dir) / "ide-privacy.png"), animations="disabled")

                    # 左栏导航组「高级」支持折叠与展开
                    adv_hdr = page.locator(".feature-panel__tabs .feature-tab__group", has_text="高级").first
                    adv_hdr.click()
                    page.wait_for_timeout(80)
                    self.assertEqual(adv_hdr.get_attribute("data-ol-nav-collapsed"), "1")
                    adv_hdr.click()
                    page.wait_for_timeout(80)
                    self.assertEqual(adv_hdr.get_attribute("data-ol-nav-collapsed"), "0")

                    page.keyboard.press("Escape")
                    page.wait_for_timeout(150)

                    # ── 2) Agent 模式明暗双主题验证（外观 + 常规） ─────────────────
                    select_layout(page, "agent")
                    page.wait_for_timeout(450)
                    page.locator(".desk-account__gear").click()
                    page.locator(".feature-panel:not([hidden])").wait_for(state="visible")
                    page.wait_for_timeout(150)
                    for theme in ("light", "dark"):
                        page.evaluate("t => { document.documentElement.dataset.theme = t; }", theme)
                        page.wait_for_timeout(150)
                        agent_overflow = page.evaluate(
                            "() => document.querySelector('.feature-panel__body').scrollWidth > document.querySelector('.feature-panel__body').clientWidth + 1"
                        )
                        self.assertFalse(agent_overflow)
                        if shots_dir:
                            page.screenshot(path=str(Path(shots_dir) / f"agent-settings-{theme}.png"), animations="disabled")

                    # 窄视口 800x700 验证无横向溢出
                    page.set_viewport_size({"width": 800, "height": 700})
                    page.wait_for_timeout(150)
                    narrow_overflow = page.evaluate(
                        "() => document.querySelector('.feature-panel__body').scrollWidth > document.querySelector('.feature-panel__body').clientWidth + 1"
                    )
                    self.assertFalse(narrow_overflow)

                    self.assertEqual(errors, [], f"unexpected pageerror: {errors}")
                finally:
                    browser.close()
        finally:
            server.shutdown()
            server.server_close()


if __name__ == "__main__":
    suite = unittest.TestSuite()
    for case in (SettingsWiringTests, SettingsBrowserTests):
        suite.addTests(unittest.defaultTestLoader.loadTestsFromTestCase(case))
    result = unittest.TextTestRunner(verbosity=2).run(suite)
    passed = result.testsRun - len(result.failures) - len(result.errors) - len(result.skipped)
    for test, reason in result.skipped:
        print(f"SKIP {test.id()}: {reason}")
    print(f"{passed}/{result.testsRun - len(result.skipped)} passed")
    raise SystemExit(0 if result.wasSuccessful() else 1)

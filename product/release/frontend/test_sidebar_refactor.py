#!/usr/bin/env python3
"""验证 Phase 2.2 侧栏重构：源码接线、Node 时间分组逻辑、IDE/Agent 双模式真实 dist 渲染与交互。"""
from __future__ import annotations

import json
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


class SidebarWiringTests(unittest.TestCase):
    def test_dist_contains_sidebar_css_and_js_once_in_order(self) -> None:
        self.assertTrue((UI / "sidebar.css").is_file())
        self.assertTrue((UI / "sidebar.js").is_file())
        src_css = (UI / "sidebar.css").read_text(encoding="utf-8")
        # 材质与透明度规则只允许放在 workspace.css，避免破坏 WindowMaterialStyleTests 门禁。
        self.assertNotIn("data-ol-material", src_css)
        self.assertNotIn("--ol-glaze", src_css)

        dist_css = (DIST / "assets" / "ol-workbench.css").read_text(encoding="utf-8")
        for needle in (
            '.desk-side-btn[data-act="new"]',
            ".ol-time-group__head",
            "#sideTabs.seg .seg__btn.is-active",
            "#chatTabBar .chat-tab.is-active",
            ".explorer__bar",
        ):
            self.assertIn(needle, dist_css, f"ol-workbench.css missing {needle!r}")

        dist_js = DIST / "assets" / "ol-sidebar.js"
        self.assertTrue(dist_js.is_file(), "dist/assets/ol-sidebar.js missing")
        self.assertEqual(dist_js.read_text(encoding="utf-8"), (UI / "sidebar.js").read_text(encoding="utf-8"))
        subprocess.run(["node", "--check", str(dist_js)], check=True)

        html = (DIST / "index.html").read_text(encoding="utf-8")
        mat_tag = '<script defer src="/assets/ol-window-material.js"></script>'
        side_tag = '<script defer src="/assets/ol-sidebar.js"></script>'
        self.assertEqual(html.count(side_tag), 1)
        self.assertLess(html.index(mat_tag), html.index(side_tag))

    def test_node_time_grouping_and_collapse_logic(self) -> None:
        script = r"""
const assert = require('node:assert/strict');
const mod = require(process.argv[1]);

const cases = [
  ['', 'today'],
  ['now', 'today'],
  ['刚刚', 'today'],
  ['5m', 'today'],
  ['23h', 'today'],
  ['1d', 'yesterday'],
  ['昨天', 'yesterday'],
  ['2d', 'week'],
  ['6d', 'week'],
  ['7d', 'earlier'],
  ['2w', 'earlier'],
  ['3mo', 'earlier'],
  ['1y', 'earlier'],
];
for (const [input, expected] of cases) {
  assert.equal(mod.classifyAge(input), expected, `classifyAge(${JSON.stringify(input)})`);
}

// 轻量 mock DOM：验证分组、折叠持久化、幂等性、以及游戏模式旁路拆组。
class MockNode {
  constructor(tag, doc) {
    this.tagName = tag.toUpperCase();
    this.ownerDocument = doc;
    this.children = [];
    this.parentNode = null;
    this.attributes = {};
    this._className = '';
    this.listeners = {};
    this._text = '';
    this.classList = {
      contains: (c) => this._hasClass(c),
      add: (c) => {
        if (!this._hasClass(c)) this._className = (this._className + ' ' + c).trim();
      },
    };
  }
  _hasClass(c) { return this._className.split(/\s+/).filter(Boolean).includes(c); }
  set className(v) { this._className = String(v || ''); }
  get className() { return this._className; }
  set textContent(v) { this._text = String(v == null ? '' : v); if (this._text === '') this.children = []; }
  get textContent() { return this._text + this.children.map((c) => c.textContent).join(''); }
  setAttribute(k, v) { this.attributes[k] = String(v); }
  getAttribute(k) { return Object.prototype.hasOwnProperty.call(this.attributes, k) ? this.attributes[k] : null; }
  appendChild(child) {
    if (child._isFrag) {
      for (const item of child.children.slice()) this.appendChild(item);
      child.children = [];
      return child;
    }
    if (child.parentNode) {
      const idx = child.parentNode.children.indexOf(child);
      if (idx >= 0) child.parentNode.children.splice(idx, 1);
    }
    child.parentNode = this;
    this.children.push(child);
    return child;
  }
  addEventListener(type, fn) { (this.listeners[type] ||= []).push(fn); }
  dispatchClick() {
    for (const fn of this.listeners.click || []) fn({ stopPropagation() {} });
  }
  _matchSimple(sel) {
    if (sel.startsWith('.')) return this._hasClass(sel.slice(1));
    return false;
  }
  querySelectorAll(sel) {
    const scopeOnly = sel.startsWith(':scope > ');
    const target = scopeOnly ? sel.slice(9).trim() : sel.trim();
    const out = [];
    const pool = scopeOnly ? this.children : (() => {
      const acc = [];
      const walk = (n) => { for (const ch of n.children) { acc.push(ch); walk(ch); } };
      walk(this);
      return acc;
    })();
    for (const ch of pool) if (ch._matchSimple(target)) out.push(ch);
    return out;
  }
  querySelector(sel) { return this.querySelectorAll(sel)[0] || null; }
}

const doc = {
  documentElement: new MockNode('html', null),
  createElement(t) { return new MockNode(t, doc); },
  createElementNS(_ns, t) { return new MockNode(t, doc); },
  createDocumentFragment() {
    const f = new MockNode('#fragment', doc);
    f._isFrag = true;
    return f;
  },
  querySelectorAll(sel) {
    if (sel === '.panel.assistant > .desk-side .desk-chats') return [chats];
    return [];
  },
};
doc.documentElement.ownerDocument = doc;
doc.documentElement.setAttribute('data-ui-mode', 'desktop');
doc.documentElement.setAttribute('lang', 'zh-CN');

const chats = new MockNode('div', doc);
chats.className = 'desk-chats';

function makeSess(key, age) {
  const b = new MockNode('button', doc);
  b.className = 'desk-sess';
  b.setAttribute('data-key', key);
  const ageSpan = new MockNode('span', doc);
  ageSpan.className = 'desk-sess__age';
  ageSpan.textContent = age;
  b.appendChild(ageSpan);
  chats.appendChild(b);
}
makeSess('s1', 'now');
makeSess('s2', '12m');
makeSess('s3', '1d');
makeSess('s4', '3d');
makeSess('s5', '2w');

const mem = new Map();
const storage = {
  getItem: (k) => (mem.has(k) ? mem.get(k) : null),
  setItem: (k, v) => mem.set(k, String(v)),
};

assert.equal(mod.syncChatTimeGroups(doc, storage), true);
assert.equal(chats.children.length, 4);
assert.deepEqual(chats.children.map((g) => g.getAttribute('data-bucket')), ['today', 'yesterday', 'week', 'earlier']);
assert.equal(chats.children[0].querySelector('.ol-time-group__label').textContent, '今天');
assert.equal(chats.children[0].querySelector('.ol-time-group__count').textContent, '2');

// 第二次调用保持幂等，不做无效 DOM 重写
assert.equal(mod.syncChatTimeGroups(doc, storage), false);

// 折叠「本周」并写入持久化
chats.children[2].querySelector(':scope > .ol-time-group__head').dispatchClick();
assert.equal(chats.children[2].getAttribute('data-collapsed'), '1');
assert.deepEqual(JSON.parse(mem.get(mod.STORAGE_KEY)), ['week']);

// 切入游戏模式必须还原平铺列表，退出后按记忆保持折叠
doc.documentElement.setAttribute('data-game', 'on');
assert.equal(mod.syncChatTimeGroups(doc, storage), true);
assert.equal(chats.children.length, 5);
assert.ok(chats.children.every((n) => n.classList.contains('desk-sess')));

doc.documentElement.setAttribute('data-game', 'off');
assert.equal(mod.syncChatTimeGroups(doc, storage), true);
assert.equal(chats.children[2].getAttribute('data-collapsed'), '1');
"""
        subprocess.run(["node", "-e", script, str(UI / "sidebar.js")], check=True)


class SidebarBrowserTests(unittest.TestCase):
    def test_ide_and_agent_sidebars_in_headless_chrome(self) -> None:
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
        shots_dir = os.environ.get("OL_SIDEBAR_SHOTS_DIR", "")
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

                    # ── 1) IDE 编辑模式验证（light & dark） ─────────────────
                    for theme in ("light", "dark"):
                        page.evaluate("t => { document.documentElement.dataset.theme = t; }", theme)
                        page.wait_for_timeout(150)
                        ide_metrics = page.evaluate(
                            """() => {
                              const exp = document.querySelector('.layout .panel.explorer');
                              const head = exp.querySelector('.panel__head');
                              const seg = document.getElementById('sideTabs');
                              const segBtn = seg.querySelector('.seg__btn.is-active');
                              const chatTab = document.querySelector('#chatTabBar .chat-tab.is-active');
                              const bar = exp.querySelector('.explorer__bar');
                              const hcs = getComputedStyle(head);
                              const scs = getComputedStyle(seg);
                              const bcs = getComputedStyle(segBtn);
                              const ccs = chatTab ? getComputedStyle(chatTab) : null;
                              return {
                                expOverflow: exp.scrollWidth > exp.clientWidth + 1,
                                headHeight: head.getBoundingClientRect().height,
                                headOverflow: head.scrollHeight > head.clientHeight + 1,
                                segRadius: parseFloat(scs.borderTopLeftRadius),
                                segBg: scs.backgroundColor,
                                btnBottomBorder: parseFloat(bcs.borderBottomWidth),
                                btnRadius: parseFloat(bcs.borderTopLeftRadius),
                                btnShadow: bcs.boxShadow,
                                barHeight: bar.getBoundingClientRect().height,
                                chatBottomBorder: ccs ? parseFloat(ccs.borderBottomWidth) : 0,
                                chatRadius: ccs ? parseFloat(ccs.borderTopLeftRadius) : 0,
                                chatShadow: ccs ? ccs.boxShadow : '',
                                hcsBg: hcs.backgroundColor,
                              };
                            }"""
                        )
                        self.assertFalse(ide_metrics["expOverflow"], f"ide/{theme}: {ide_metrics}")
                        self.assertGreaterEqual(ide_metrics["headHeight"], 38, ide_metrics)
                        self.assertFalse(ide_metrics["headOverflow"], ide_metrics)
                        self.assertGreaterEqual(ide_metrics["segRadius"], 8, ide_metrics)
                        self.assertEqual(ide_metrics["btnBottomBorder"], 0, ide_metrics)
                        self.assertGreaterEqual(ide_metrics["btnRadius"], 5, ide_metrics)
                        self.assertNotIn("0px -2px", ide_metrics["btnShadow"], ide_metrics)
                        self.assertGreaterEqual(ide_metrics["barHeight"], 30, ide_metrics)
                        if ide_metrics["chatShadow"]:
                            self.assertNotIn("0px -2px", ide_metrics["chatShadow"], ide_metrics)
                        if shots_dir:
                            page.screenshot(path=str(Path(shots_dir) / f"ide-{theme}.png"), animations="disabled")

                    # Git tab 切换仍正常、无溢出
                    page.locator("#tabGit").click()
                    page.wait_for_timeout(120)
                    git_active = page.evaluate("() => document.getElementById('tabGit').classList.contains('is-active')")
                    self.assertTrue(git_active)
                    page.locator("#sideTabs .seg__btn").first.click()
                    page.wait_for_timeout(120)
                    first_active = page.evaluate("() => document.querySelector('#sideTabs .seg__btn').classList.contains('is-active')")
                    self.assertTrue(first_active)

                    # ── 2) Agent 智能体模式验证（light & dark + 时间分组） ─
                    page.evaluate("() => { document.documentElement.dataset.theme = 'light'; }")
                    select_layout(page, "agent")
                    page.wait_for_timeout(450)

                    for theme in ("light", "dark"):
                        page.evaluate("t => { document.documentElement.dataset.theme = t; }", theme)
                        page.wait_for_timeout(150)
                        agent_metrics = page.evaluate(
                            """() => {
                              const side = document.querySelector('.panel.assistant > .desk-side');
                              const head = side.querySelector('.desk-side-head');
                              const btnNew = side.querySelector('.desk-side-btn[data-act="new"]');
                              const btnHist = side.querySelector('.desk-side-btn[data-act="history"]');
                              const foot = side.querySelector('.desk-foot');
                              const gear = side.querySelector('.desk-account__gear');
                              const ncs = getComputedStyle(btnNew);
                              const hcs = getComputedStyle(btnHist);
                              const afterCs = getComputedStyle(head, '::after');
                              const sideRect = side.getBoundingClientRect();
                              const gearRect = gear.getBoundingClientRect();
                              return {
                                sideVisible: sideRect.width > 180 && sideRect.height > 400,
                                sideOverflow: side.scrollWidth > side.clientWidth + 1,
                                newHeight: btnNew.getBoundingClientRect().height,
                                histHeight: btnHist.getBoundingClientRect().height,
                                newRadius: parseFloat(ncs.borderTopLeftRadius),
                                newBg: ncs.backgroundColor,
                                histBg: hcs.backgroundColor,
                                headDividerH: parseFloat(afterCs.height),
                                footInBounds: foot && gearRect.right <= sideRect.right + 1 && gearRect.bottom <= sideRect.bottom + 1,
                              };
                            }"""
                        )
                        self.assertTrue(agent_metrics["sideVisible"], agent_metrics)
                        self.assertFalse(agent_metrics["sideOverflow"], agent_metrics)
                        self.assertGreater(agent_metrics["newHeight"], agent_metrics["histHeight"], agent_metrics)
                        self.assertGreaterEqual(agent_metrics["newRadius"], 8, agent_metrics)
                        self.assertNotEqual(agent_metrics["newBg"], agent_metrics["histBg"], agent_metrics)
                        self.assertEqual(agent_metrics["headDividerH"], 1, agent_metrics)
                        self.assertTrue(agent_metrics["footInBounds"], agent_metrics)
                        if shots_dir:
                            page.screenshot(path=str(Path(shots_dir) / f"agent-{theme}.png"), animations="disabled")

                    # 注入典型 .desk-chats 列表验证 MutationObserver 自动时间分组与点击冒泡、折叠持久化
                    page.evaluate(
                        """() => {
                          localStorage.removeItem('ol_sidebar_time_collapsed_v1');
                          const side = document.querySelector('.panel.assistant > .desk-side');
                          const folders = side.querySelector('.desk-folders');
                          side.setAttribute('data-group', 'chat');
                          folders.innerHTML = '';
                          const chats = document.createElement('div');
                          chats.className = 'desk-chats';
                          const rows = [
                            ['s1', '实时调试侧栏材质', 'now', true],
                            ['s2', '补全测试门禁与回归', '2h', false],
                            ['s3', '昨日代码评审意见整理', '1d', false],
                            ['s4', '本周桌面交互重构方案', '4d', false],
                            ['s5', '早期网关超时排查记录', '3w', false],
                          ];
                          for (const [key, title, age, active] of rows) {
                            const btn = document.createElement('button');
                            btn.type = 'button';
                            btn.className = 'desk-sess has-x' + (active ? ' is-active' : '');
                            btn.setAttribute('data-key', key);
                            btn.innerHTML = `<span class="desk-sess__dot"></span><span class="desk-sess__name">${title}</span><span class="desk-sess__age">${age}</span>`;
                            chats.appendChild(btn);
                          }
                          folders.appendChild(chats);
                          window.__olDelegatedPointerDown = 0;
                          window.__olHeadLeak = 0;
                          folders.addEventListener('pointerdown', (e) => {
                            if (e.target.closest('.desk-sess')) window.__olDelegatedPointerDown += 1;
                            if (e.target.closest('.ol-time-group__head')) window.__olHeadLeak += 1;
                          });
                          folders.addEventListener('click', (e) => {
                            if (e.target.closest('.ol-time-group__head')) window.__olHeadLeak += 1;
                          });
                        }"""
                    )
                    page.wait_for_function("() => document.querySelectorAll('.desk-chats > .ol-time-group').length === 4")

                    group_labels = page.evaluate(
                        "() => [...document.querySelectorAll('.desk-chats > .ol-time-group .ol-time-group__label')].map(el => el.textContent)"
                    )
                    self.assertEqual(group_labels, ["今天", "昨天", "本周", "更早"])

                    if shots_dir:
                        page.screenshot(path=str(Path(shots_dir) / "agent-chat-grouped.png"), animations="disabled")

                    # 点击某条会话仍正常冒泡到 .desk-folders（desktop-mode 使用 pointerdown 委托激活会话）
                    page.locator('.ol-time-group[data-bucket="today"] .desk-sess[data-key="s2"]').click()
                    self.assertEqual(page.evaluate("() => window.__olDelegatedPointerDown"), 1)

                    # 点击分组头可真实折叠，再次点击可展开，且不泄漏到 .desk-folders
                    page.locator('.ol-time-group[data-bucket="earlier"] .ol-time-group__head').click()
                    page.wait_for_timeout(80)
                    earlier_state = page.evaluate(
                        """() => {
                          const grp = document.querySelector('.ol-time-group[data-bucket="earlier"]');
                          const list = grp.querySelector('.ol-time-group__list');
                          return {
                            collapsed: grp.getAttribute('data-collapsed'),
                            expanded: grp.querySelector('.ol-time-group__head').getAttribute('aria-expanded'),
                            listHeight: list.getBoundingClientRect().height,
                            delegatedPointerDown: window.__olDelegatedPointerDown,
                            headLeak: window.__olHeadLeak,
                            stored: JSON.parse(localStorage.getItem('ol_sidebar_time_collapsed_v1') || '[]'),
                          };
                        }"""
                    )
                    self.assertEqual(earlier_state["collapsed"], "1")
                    self.assertEqual(earlier_state["expanded"], "false")
                    self.assertEqual(earlier_state["listHeight"], 0)
                    self.assertEqual(earlier_state["delegatedPointerDown"], 1)
                    self.assertEqual(earlier_state["headLeak"], 0)
                    self.assertEqual(earlier_state["stored"], ["earlier"])

                    page.locator('.ol-time-group[data-bucket="earlier"] .ol-time-group__head').click()
                    page.wait_for_timeout(80)
                    self.assertEqual(
                        page.evaluate("() => document.querySelector('.ol-time-group[data-bucket=\"earlier\"]').getAttribute('data-collapsed')"),
                        "0",
                    )

                    # 窄视口 820x700 不得横向溢出
                    page.set_viewport_size({"width": 820, "height": 700})
                    page.wait_for_timeout(150)
                    narrow_overflow = page.evaluate(
                        "() => document.querySelector('.panel.assistant > .desk-side').scrollWidth > document.querySelector('.panel.assistant > .desk-side').clientWidth + 1"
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
    for case in (SidebarWiringTests, SidebarBrowserTests):
        suite.addTests(unittest.defaultTestLoader.loadTestsFromTestCase(case))
    result = unittest.TextTestRunner(verbosity=2).run(suite)
    passed = result.testsRun - len(result.failures) - len(result.errors) - len(result.skipped)
    for test, reason in result.skipped:
        print(f"SKIP {test.id()}: {reason}")
    print(f"{passed}/{result.testsRun - len(result.skipped)} passed")
    raise SystemExit(0 if result.wasSuccessful() else 1)

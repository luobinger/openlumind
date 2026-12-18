// Dual-mode embedded browser & modifier external-open bridge tests:
// 1. Plain left-click on any http(s) link falls through to the built-in browser pane.
// 2. Cmd+Click / Ctrl+Click / middle-click opens any http(s) link in the system browser.
// 3. `.lp__mirror` geometry syncs to `embedded_browser_sync_bounds` with deduplication
//    and automatically hides when occluded by a modal/dialog or when unmounted.
import test from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { runInNewContext } from 'node:vm';

const name = 'ol_local_link_opener.js';
const dist = process.env.OPENLUMIND_DIST;
const localUrl = new URL(name, import.meta.url);
const archivedUrl = new URL(`../../../design/archive/legacy-frontend-patch/scripts/${name}`, import.meta.url);
const sourcePath = dist ? join(dist, 'assets', name) : (existsSync(localUrl) ? localUrl : archivedUrl);
const source = readFileSync(sourcePath, 'utf8');

function mount({ native = 'internals', mirror = null, modals = [], hitElement = null, visibilityState = 'visible' } = {}) {
  const listeners = { click: null, auxclick: null, visibilitychange: null };
  const calls = [];
  const state = { mirror, modals, hitElement, visibilityState };
  const window = {
    location: { href: 'https://tauri.localhost/' },
    addEventListener() {},
  };
  const invoke = (cmd, args) => {
    calls.push([cmd, args == null ? args : JSON.parse(JSON.stringify(args))]);
    return Promise.resolve();
  };
  if (native === 'internals') window.__TAURI_INTERNALS__ = { invoke };
  if (native === 'legacy') window.__TAURI_INVOKE__ = invoke;
  const document = {
    get visibilityState() { return state.visibilityState; },
    documentElement: {},
    addEventListener(type, listener, capture) {
      if (type === 'click' || type === 'auxclick') assert.equal(capture, true);
      listeners[type] = listener;
    },
    querySelector(sel) {
      if (sel === '.lp__mirror') return state.mirror;
      return null;
    },
    querySelectorAll(sel) {
      if (sel.includes('role="dialog"')) return state.modals;
      return [];
    },
    elementFromPoint() {
      return state.hitElement;
    },
  };
  runInNewContext(
    source,
    { document, window, URL, setTimeout, clearTimeout, setInterval: () => 0 },
    { filename: name },
  );
  assert.equal(typeof listeners.click, 'function');
  assert.equal(typeof listeners.auxclick, 'function');
  assert.equal(typeof window.__OL_EMBEDDED_BROWSER_SYNC__, 'function');

  function fire(type, href, options = {}) {
    const event = {
      type,
      button: type === 'auxclick' ? 1 : 0,
      metaKey: false,
      ctrlKey: false,
      shiftKey: false,
      altKey: false,
      defaultPrevented: false,
      prevented: false,
      stopped: false,
      target: { closest: () => ({ getAttribute: () => href }) },
      preventDefault() { this.prevented = true; },
      stopPropagation() { this.stopped = true; },
      ...options,
    };
    listeners[type](event);
    return [event.prevented, event.stopped];
  }

  return {
    calls,
    state,
    click: (href, options) => fire('click', href, options),
    auxclick: (href, options) => fire('auxclick', href, options),
    sync: () => window.__OL_EMBEDDED_BROWSER_SYNC__(),
  };
}

test('普通左键放行进内置浏览器；Cmd/Ctrl/中键将任意 http(s) 链接交系统默认浏览器打开', () => {
  const app = mount();
  // Plain left-click on both public & local links must NOT be intercepted so the built-in browser opens them
  for (const url of ['https://theaireceipts.com/leaderboard/', 'http://127.0.0.1:8123/', 'https://localhost:8443/a?q=1#b']) {
    assert.deepEqual(app.click(url), [false, false]);
  }
  assert.equal(app.calls.length, 0);

  // Cmd+Click, Ctrl+Click, and middle-click open any http(s) link externally
  assert.deepEqual(app.click('https://theaireceipts.com/leaderboard/', { metaKey: true }), [true, true]);
  assert.deepEqual(app.calls.at(-1), ['plugin:opener|open_url', { url: 'https://theaireceipts.com/leaderboard/' }]);

  assert.deepEqual(app.click('http://127.0.0.1:8123/', { ctrlKey: true }), [true, true]);
  assert.deepEqual(app.calls.at(-1), ['plugin:opener|open_url', { url: 'http://127.0.0.1:8123/' }]);

  assert.deepEqual(app.auxclick('https://example.com/docs', { button: 1 }), [true, true]);
  assert.deepEqual(app.calls.at(-1), ['plugin:opener|open_url', { url: 'https://example.com/docs' }]);

  // Dangerous/non-http schemes & extra modifiers must never invoke opener
  const before = app.calls.length;
  for (const url of ['javascript:alert(1)', 'file:///etc/passwd', 'openlumind://settings', '/relative/path', null]) {
    assert.deepEqual(app.click(url, { metaKey: true }), [false, false]);
  }
  assert.deepEqual(app.click('https://example.com/', { metaKey: true, shiftKey: true }), [false, false]);
  assert.deepEqual(app.click('https://example.com/', { metaKey: true, defaultPrevented: true }), [false, false]);
  assert.equal(app.calls.length, before);

  // Browser preview without Tauri invoke never intercepts; legacy invoke works
  assert.deepEqual(mount({ native: 'browser' }).click('https://example.com/', { metaKey: true }), [false, false]);
  const legacy = mount({ native: 'legacy' });
  assert.deepEqual(legacy.click('https://example.com/', { metaKey: true }), [true, true]);
  assert.deepEqual(legacy.calls.at(-1), ['plugin:opener|open_url', { url: 'https://example.com/' }]);
});

test('内置浏览器几何同步：挂载/缩放同步坐标、去重无冗余 IPC、弹窗遮挡与卸载自动隐藏', () => {
  const waitEl = { style: { display: '' } };
  let rect = { left: 610.4, top: 72.6, width: 580.2, height: 740.8 };
  const paneEl = { contains: (n) => n === mirrorEl || n === paneEl };
  const mirrorEl = {
    isConnected: true,
    contains: (n) => n === mirrorEl,
    closest: (s) => (s === '.lp' ? paneEl : null),
    querySelector: (s) => (s === '.lp__mirror-wait' ? waitEl : null),
    getBoundingClientRect: () => rect,
  };

  const app = mount({ mirror: mirrorEl, hitElement: mirrorEl });

  // 1. First sync mounts child webview at rounded bounds & hides mirror wait overlay
  app.sync();
  assert.equal(waitEl.style.display, 'none');
  assert.equal(app.calls.length, 1);
  assert.deepEqual(app.calls[0], [
    'embedded_browser_sync_bounds',
    { x: 610, y: 73, width: 580, height: 741, visible: true },
  ]);

  // 2. Identical bounds deduplicate (zero extra IPC)
  app.sync();
  assert.equal(app.calls.length, 1);

  // 3. Resizing split pane sends updated bounds
  rect = { left: 500, top: 73, width: 690, height: 741 };
  app.sync();
  assert.equal(app.calls.length, 2);
  assert.deepEqual(app.calls[1], [
    'embedded_browser_sync_bounds',
    { x: 500, y: 73, width: 690, height: 741, visible: true },
  ]);

  // 4. Modal dialog opening hides native child webview so it never floats over dialogs
  app.state.modals = [{ offsetWidth: 400, offsetHeight: 300 }];
  app.sync();
  assert.equal(app.calls.at(-1)[1].visible, false);

  // 5. Closing modal restores webview at exact bounds
  app.state.modals = [];
  app.sync();
  assert.deepEqual(app.calls.at(-1), [
    'embedded_browser_sync_bounds',
    { x: 500, y: 73, width: 690, height: 741, visible: true },
  ]);

  // 6. Floating menu outside `.lp` at center point occludes -> hides
  app.state.hitElement = { id: 'floating-menu' };
  app.sync();
  assert.equal(app.calls.at(-1)[1].visible, false);

  // 7. Restore then unmount `.lp__mirror` -> hides
  app.state.hitElement = mirrorEl;
  app.sync();
  assert.equal(app.calls.at(-1)[1].visible, true);
  app.state.mirror = null;
  app.sync();
  assert.equal(app.calls.at(-1)[1].visible, false);
});

if (dist) {
  test('正式发布页面在主模块前加载且只加载一次链接与内置浏览器桥接模块', () => {
    const html = readFileSync(join(dist, 'index.html'), 'utf8').replace(/<!--[\s\S]*?-->/g, '');
    const opener = `<script src="/assets/${name}"></script>`;
    const entry = html.search(/<script\b[^>]*\btype="module"[^>]*\bsrc="\/assets\/main-[^\"]+"/);
    assert.equal(html.split(opener).length - 1, 1, '缺少或重复链接模块的发布接线');
    assert.ok(entry >= 0 && html.indexOf(opener) < entry, '链接模块应先于正式界面入口');
  });
}

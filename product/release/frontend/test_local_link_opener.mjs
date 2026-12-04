// A conversation's local service link must reach the system opener before the
// renderer tries to open its browser panel. Verify the actual listener, not a marker.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { runInNewContext } from 'node:vm';

const name = 'ol_local_link_opener.js';
const dist = process.env.OPENLUMIND_DIST;
const source = readFileSync(dist ? join(dist, 'assets', name) : new URL(name, import.meta.url), 'utf8');

function mount(native = 'internals') {
  let handler;
  const calls = [];
  const window = { location: { href: 'https://tauri.localhost/' } };
  const invoke = (cmd, args) => { calls.push([cmd, args.url]); return Promise.resolve(); };
  if (native === 'internals') window.__TAURI_INTERNALS__ = { invoke };
  if (native === 'legacy') window.__TAURI_INVOKE__ = invoke;
  const document = {
    addEventListener(type, listener, capture) {
      assert.equal(type, 'click');
      assert.equal(capture, true);
      assert.equal(handler, undefined);
      handler = listener;
    },
  };
  runInNewContext(source, { document, window, URL }, { filename: name });
  assert.equal(typeof handler, 'function');
  return {
    calls,
    click(href, options = {}) {
      const event = {
        button: 0,
        prevented: false,
        stopped: false,
        target: { closest: () => ({ getAttribute: () => href }) },
        preventDefault() { this.prevented = true; },
        stopPropagation() { this.stopped = true; },
        ...options,
      };
      handler(event);
      return [event.prevented, event.stopped];
    },
  };
}

test('本机服务链接由系统浏览器打开，普通链接、组合键和网页预览保持原行为', () => {
  const app = mount();
  for (const url of ['http://127.0.0.1:8123/', 'https://localhost:8443/a?q=1#b', 'http://0.0.0.0:3000/', 'http://[::1]:3000/']) {
    assert.deepEqual(app.click(url), [true, true]);
    assert.deepEqual(app.calls.at(-1), ['plugin:opener|open_url', url]);
  }
  const count = app.calls.length;
  for (const url of ['https://example.com/', 'https://localhost.example.com/', 'openlumind://settings', 'http://[invalid', '/relative/path', '//127.0.0.1:8123/', null]) {
    assert.deepEqual(app.click(url), [false, false]);
  }
  for (const options of [{ button: 1 }, { metaKey: true }, { ctrlKey: true }, { defaultPrevented: true }]) {
    assert.deepEqual(app.click('http://127.0.0.1:8123/', options), [false, false]);
  }
  assert.equal(app.calls.length, count);
  assert.deepEqual(mount('browser').click('http://127.0.0.1:8123/'), [false, false]);
  assert.deepEqual(mount('legacy').click('http://127.0.0.1:8123/'), [true, true]);
});

if (dist) {
  test('正式发布页面在主模块前加载且只加载一次本机链接模块', () => {
    const html = readFileSync(join(dist, 'index.html'), 'utf8').replace(/<!--[\s\S]*?-->/g, '');
    const opener = `<script src="/assets/${name}"></script>`;
    const entry = html.search(/<script\b[^>]*\btype="module"[^>]*\bsrc="\/assets\/main-[^\"]+"/);
    assert.equal(html.split(opener).length - 1, 1, '缺少或重复链接模块的发布接线');
    assert.ok(entry >= 0 && html.indexOf(opener) < entry, '链接模块应先于正式界面入口');
  });
}

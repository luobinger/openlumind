import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { runInNewContext } from 'node:vm';

const name = 'ol_chat_media.js';
const dist = process.env.OPENLUMIND_DIST;
const code = readFileSync(dist ? join(dist, 'assets', name) : new URL(name, import.meta.url), 'utf8');
const original = 'data:image/png;base64,' + 'A'.repeat(400 * 1024);
const reduced = 'data:image/jpeg;base64,AAAA';

/** 驱动真实观察器回调与定时队列，只替换 DOM、绘制和编码边界。 */
function mount(history = []) {
  const timers = [];
  const draws = [];
  const body = { nodeType: 1, tagName: 'BODY', querySelectorAll: () => history };
  let mutations;
  runInNewContext(code, {
    window: {},
    document: {
      readyState: 'complete', body,
      createElement(tag) {
        assert.equal(tag, 'canvas');
        return {
          getContext: () => ({ fillRect() {}, drawImage(img, x, y, w, h) { draws.push([img, w, h]); } }),
          toDataURL: (type, quality) => { assert.equal(type, 'image/jpeg'); assert.equal(quality, 0.72); return reduced; },
        };
      },
    },
    MutationObserver: class {
      constructor(callback) { mutations = callback; }
      observe(node) { assert.equal(node, body); }
    },
    setTimeout: callback => timers.push(callback),
  }, { filename: name });
  return { draws, add: (...addedNodes) => mutations([{ addedNodes }]), flush: () => { while (timers.length) timers.shift()(); } };
}

/** 模拟解码前后同一个元素的属性；load 由用例决定时机。 */
function image(src, complete) {
  let onload;
  return {
    nodeType: 1, tagName: 'IMG', dataset: {}, src, complete,
    naturalWidth: complete ? 3200 : 0, naturalHeight: complete ? 2000 : 0,
    querySelectorAll: () => [],
    addEventListener(type, listener) { assert.equal(type, 'load'); onload = listener; },
    decode() { this.complete = true; this.naturalWidth = 3200; this.naturalHeight = 2000; onload?.(); },
  };
}

test('恢复的截图与直接插入、稍后解码的截图都按尺寸缩图', () => {
  const history = image(original, true);
  const late = image(original, false);
  const small = image('data:image/png;base64,AAAA', true);
  const remote = image('https://example.com/screenshot.png', true);
  const app = mount([history, small, remote]);
  app.add(late);
  app.flush();
  assert.equal(history.src, reduced);
  assert.equal(late.src, original);
  assert.equal(small.src, 'data:image/png;base64,AAAA');
  assert.equal(remote.src, 'https://example.com/screenshot.png');
  late.decode();
  app.flush();
  assert.equal(late.src, reduced);
  assert.deepEqual(app.draws, [[history, 1600, 1000], [late, 1600, 1000]]);
});

if (dist) {
  test('发布页面在启动脚本和主模块之前加载一次图片处理模块', () => {
    const html = readFileSync(join(dist, 'index.html'), 'utf8').replace(/<!--[\s\S]*?-->/g, '');
    const tag = `<script src="/assets/${name}"></script>`;
    const bootstrap = html.indexOf('<script src="/assets/ol_bootstrap.js"></script>');
    const entry = html.search(/<script\b[^>]*\btype="module"[^>]*\bsrc="\/assets\/main-[^"]+"/);
    assert.equal(html.split(tag).length - 1, 1, '缺少或重复接入会话图片模块');
    assert.ok(bootstrap > html.indexOf(tag) && entry > bootstrap, '图片处理模块应先于正式启动入口');
  });
}

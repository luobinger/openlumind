import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { runInNewContext } from 'node:vm';

const script = 'ol_chat_storage.js';
const dist = process.env.OPENLUMIND_DIST;
const code = readFileSync(dist ? join(dist, 'assets', script) : new URL(script, import.meta.url), 'utf8');
const openKey = 'michael-ide.chat-sessions';
const closedKey = `${openKey}.closed`;
const chat = {
  text: '正文仍可恢复',
  tools: [{ result: '工具原结果' }],
  images: ['data:image/png;base64,AAAA', 'data:image/png;base64,' + 'A'.repeat(62_000)],
};
const payload = JSON.stringify(chat);

/** 装载实际发布脚本；存储替身只控制原生写入何时抛错。 */
function load(fail = () => undefined) {
  const writes = [];
  class Storage {
    #values = new Map();
    setItem(key, value) {
      writes.push({ area: this, key, value });
      const error = fail(value);
      if (error) throw error;
      this.#values.set(key, value);
    }
    getItem(key) { return this.#values.get(key); }
  }
  const localStorage = new Storage();
  const sessionStorage = new Storage();
  runInNewContext(code, { window: { Storage, localStorage, sessionStorage } }, { filename: script });
  return { localStorage, sessionStorage, writes };
}

const quota = new DOMException('存储已满', 'QuotaExceededError');

test('有空间时原样写入；配额不足时只裁剪会话的超大图片', () => {
  const ordinary = load();
  ordinary.localStorage.setItem(openKey, payload);
  assert.equal(ordinary.localStorage.getItem(openKey), payload);
  assert.equal(ordinary.writes.length, 1);

  const { localStorage, writes } = load(value => value.length > 60_000 ? quota : undefined);
  for (const key of [openKey, closedKey]) {
    localStorage.setItem(key, payload);
    const saved = JSON.parse(localStorage.getItem(key));
    assert.equal(saved.text, chat.text);
    assert.deepEqual(saved.tools, chat.tools);
    assert.equal(saved.images[0], chat.images[0]);
    assert.match(decodeURIComponent(saved.images[1]), /^data:image\/svg\+xml;utf8,.*应急副本未保留/);
  }
  assert.deepEqual(writes.map(({ key }) => key), [openKey, openKey, closedKey, closedKey]);
});

test('其他存储键、会话存储和非配额错误不重试；重试失败仍抛原始配额错误', () => {
  const denied = new DOMException('无法访问', 'SecurityError');
  const { localStorage, sessionStorage, writes } = load(() => quota);
  assert.throws(() => localStorage.setItem('openlumind.user-setting', payload), error => error === quota);
  assert.throws(() => sessionStorage.setItem(openKey, payload), error => error === quota);
  assert.throws(() => localStorage.setItem(openKey, JSON.stringify({ text: '仅有文字' })), error => error === quota);
  assert.equal(writes.length, 3);
  assert.throws(() => localStorage.setItem(openKey, payload), error => error === quota);
  assert.equal(writes.length, 5);
  const inaccessible = load(() => denied);
  assert.throws(() => inaccessible.localStorage.setItem(openKey, payload), error => error === denied);
  assert.equal(inaccessible.writes.length, 1);
});

if (dist) {
  test('正式入口在启动脚本和主模块前加载一次会话存储守卫', () => {
    const html = readFileSync(join(dist, 'index.html'), 'utf8').replace(/<!--[\s\S]*?-->/g, '');
    const tag = `<script src="/assets/${script}"></script>`;
    const bootstrap = html.indexOf('<script src="/assets/ol_bootstrap.js"></script>');
    const entry = html.search(/<script\b[^>]*\btype="module"[^>]*\bsrc="\/assets\/main-[^"]+"/);
    assert.equal(html.split(tag).length - 1, 1, '缺少或重复接入会话存储模块');
    assert.ok(bootstrap > html.indexOf(tag) && entry > bootstrap, '会话存储模块必须先于正式启动入口');
  });
}

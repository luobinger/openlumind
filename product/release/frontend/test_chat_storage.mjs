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
    removeItem(key) { this.#values.delete(key); }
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

test('纯文本长对话触顶时优先释放已关闭会话镜像，保住全部活跃会话', () => {
  const maxTotal = 20_000;
  const storeMap = new Map();
  class QuotaStorage {
    setItem(key, value) {
      const nextTotal = [...storeMap.entries()]
        .filter(([k]) => k !== key)
        .reduce((n, [, v]) => n + v.length, 0) + value.length;
      if (nextTotal > maxTotal) throw quota;
      storeMap.set(key, value);
    }
    getItem(key) { return storeMap.get(key) ?? null; }
    removeItem(key) { storeMap.delete(key); }
  }
  const localStorage = new QuotaStorage();
  const sessionStorage = new QuotaStorage();
  runInNewContext(code, { window: { Storage: QuotaStorage, localStorage, sessionStorage } }, { filename: script });

  // 先预填一个大体积已关闭会话镜像（12 KB）
  localStorage.setItem(closedKey, JSON.stringify({
    closedSessions: [{ id: 'c1', memory: { text: 'x'.repeat(12_000) } }],
    savedAt: 1,
  }));
  // 再写 14 KB 活跃会话镜像：总和 26 KB > 20 KB，触发释出 closedKey 后应整份写入成功
  const openPayload = JSON.stringify({
    sessions: [
      { id: 's1', name: 'A', memory: { text: 'a'.repeat(7_000) }, updatedAt: 10 },
      { id: 's2', name: 'B', memory: { text: 'b'.repeat(7_000) }, updatedAt: 20 },
    ],
    activeIdx: 1,
    savedAt: 2,
  });
  localStorage.setItem(openKey, openPayload);
  assert.equal(localStorage.getItem(closedKey), null, '应先腾出已关闭会话应急镜像');
  const saved = JSON.parse(localStorage.getItem(openKey));
  assert.equal(saved.sessions.length, 2);
  assert.equal(saved.activeIdx, 1);
  assert.equal(saved.sessions[1].memory.text.length, 7_000, '活跃会话应完整保留');
});

test('无已关闭镜像或写已关闭镜像仍触顶时，先剥离派生大字段并保住当前活跃会话', () => {
  const maxTotal = 8_000;
  const storeMap = new Map();
  class QuotaStorage {
    setItem(key, value) {
      const nextTotal = [...storeMap.entries()]
        .filter(([k]) => k !== key)
        .reduce((n, [, v]) => n + v.length, 0) + value.length;
      if (nextTotal > maxTotal) throw quota;
      storeMap.set(key, value);
    }
    getItem(key) { return storeMap.get(key) ?? null; }
    removeItem(key) { storeMap.delete(key); }
  }
  const localStorage = new QuotaStorage();
  const sessionStorage = new QuotaStorage();
  runInNewContext(code, { window: { Storage: QuotaStorage, localStorage, sessionStorage } }, { filename: script });

  const openPayload = JSON.stringify({
    sessions: [
      { id: 's1', name: 'Old', memory: { big: 'm'.repeat(6_000) }, fileHistory: ['f'.repeat(2_000)], updatedAt: 10 },
      { id: 's2', name: 'Active', memory: { keep: 'ok' }, updatedAt: 20 },
    ],
    activeIdx: 1,
    savedAt: 3,
  });
  localStorage.setItem(openKey, openPayload);
  const savedOpen = JSON.parse(localStorage.getItem(openKey));
  assert.equal(savedOpen.activeIdx, 1);
  assert.equal(savedOpen.sessions[0].memory, undefined, '非活跃会话派生大字段应被剥离');
  assert.equal(savedOpen.sessions[1].memory.keep, 'ok', '当前活跃会话应保持完整');

  // 已关闭会话自身超配额时应剥离派生大字段或裁剪，而不是抛 QuotaExceededError
  const closedPayload = JSON.stringify({
    closedSessions: [
      { id: 'c1', name: 'Closed 1', memory: { big: 'z'.repeat(9_000) } },
      { id: 'c2', name: 'Closed 2', fileHistory: ['h'.repeat(5_000)] },
    ],
    savedAt: 4,
  });
  localStorage.setItem(closedKey, closedPayload);
  const savedClosed = JSON.parse(localStorage.getItem(closedKey));
  assert.equal(savedClosed.closedSessions.length, 2);
  assert.equal(savedClosed.closedSessions[0].memory, undefined);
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

import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { runInNewContext } from 'node:vm';

const dist = process.env.OPENLUMIND_DIST;
const code = readFileSync(dist ? join(dist, 'assets', 'ol_bootstrap.js') : new URL('ol_bootstrap.js', import.meta.url), 'utf8');

/** 装载真 bootstrap（managed 模式），fetch/runtime 替身只记录是否真发出去。 */
function load() {
  const sent = [];
  const store = new Map();
  const nativeFetch = async (input, init) => {
    sent.push({ input: String(input && input.url || input), init });
    return new Response('{}', { status: 200, headers: { 'Content-Type': 'application/json' } });
  };
  const rawInvoke = async (cmd, args) => { sent.push({ cmd, args }); return { status: 200, body: '{}' }; };
  const windowObj = {
    __OPENLUMIND_RUNTIME__: { managed: true, baseUrl: 'http://127.0.0.1:8787', token: 'runtime-secret-token' },
    __TAURI_INTERNALS__: { invoke: rawInvoke },
    fetch: nativeFetch,
    WebSocket: class { constructor() {} },
    alert: () => {},
    __OL_INSTALL_MODEL_STORE__: () => {},
    location: { href: 'http://127.0.0.1:8787/' },
  };
  const sandbox = {
    window: windowObj,
    localStorage: {
      getItem: (k) => store.get(k) ?? null,
      setItem: (k, v) => store.set(k, v),
      removeItem: (k) => store.delete(k),
    },
    URL, Request, Response, Headers, Promise, JSON, Object, Array, String, Number, Boolean, RegExp, Error, setInterval: () => 0, clearInterval: () => {},
    console,
  };
  windowObj.window = windowObj;
  runInNewContext(code, sandbox, { filename: 'ol_bootstrap.js' });
  return { windowObj, sent };
}

test('H6: 打码占位符不外发到非本地地址（fetch 与 http_request 两条出口）', async () => {
  const { windowObj, sent } = load();
  const baseline = sent.length;
  await assert.rejects(
    windowObj.fetch('https://api.example.com/v1/chat', { method: 'POST', body: JSON.stringify({ content: 'key=[REDACTED#1]' }) }),
    /打码占位符/,
    'fetch 非本地 body 含占位符必须拒绝',
  );
  assert.equal(sent.length, baseline, '被拒绝的 fetch 不许真发出去');
  const invoke = windowObj.__TAURI_INTERNALS__.invoke;
  await assert.rejects(
    invoke('http_request', { url: 'https://api.example.com/x', body: 'a=[REDACTED_PRIVATE_KEY#2]' }),
    /打码占位符/,
    'http_request 非本地 body 含占位符必须拒绝',
  );
  assert.equal(sent.length, baseline, '被拒绝的 http_request 不许真发出去');
});

test('H6: 本地请求与正常正文不受占位符闸门影响', async () => {
  const { windowObj, sent } = load();
  const baseline = sent.length;
  await windowObj.fetch('http://127.0.0.1:8787/api/chat', { method: 'POST', body: '{"content":"[REDACTED#1]"}' });
  await windowObj.fetch('https://api.example.com/v1/chat', { method: 'POST', body: '{"content":"正常正文无占位符"}' });
  assert.equal(sent.length - baseline, 2, '本地占位符与外部正常正文都应正常发出');
});

test('存档诊断: conversation_snapshot_save 失败记录脱敏诊断并继续抛出，成功后清零', async () => {
  const warned = [];
  const store = new Map();
  let shouldFail = true;
  const rawInvoke = async (cmd) => {
    if (cmd === 'conversation_snapshot_save' && shouldFail) {
      throw new Error('database is locked at /Users/alice/Library/Application Support/ai.openlumind/conversations.sqlite3 lc1:secretcipher Bearer tok_123');
    }
    return { revision: 1, unchanged: false, bytes: 120, deferred: false };
  };
  const windowObj = {
    __OPENLUMIND_RUNTIME__: { managed: true, baseUrl: 'http://127.0.0.1:8787', token: 'runtime-secret-token' },
    __TAURI_INTERNALS__: { invoke: rawInvoke },
    fetch: async () => new Response('{}', { status: 200 }),
    WebSocket: class { constructor() {} },
    alert: () => {},
    __OL_INSTALL_MODEL_STORE__: () => {},
    location: { href: 'http://127.0.0.1:8787/' },
  };
  const sandbox = {
    window: windowObj,
    localStorage: {
      getItem: (k) => store.get(k) ?? null,
      setItem: (k, v) => store.set(k, v),
      removeItem: (k) => store.delete(k),
    },
    URL, Request, Response, Headers, Promise, JSON, Object, Array, String, Number, Boolean, RegExp, Error, Date,
    setInterval: () => 0, clearInterval: () => {},
    console: { warn: (...args) => warned.push(args), log: () => {}, error: () => {} },
  };
  windowObj.window = windowObj;
  runInNewContext(code, sandbox, { filename: 'ol_bootstrap.js' });

  const invoke = windowObj.__TAURI_INTERNALS__.invoke;
  await assert.rejects(
    invoke('conversation_snapshot_save', {
      snapshot: { sessions: [{ id: 's1' }, { id: 's2' }], closedSessions: [{ id: 'c1' }] },
    }),
    /database is locked/,
    '原始 rejection 必须继续抛出给失败计数器'
  );
  const diag = windowObj.__OL_LAST_ARCHIVE_ERROR__;
  assert.ok(diag && diag.command === 'conversation_snapshot_save', '应记录失败诊断');
  assert.equal(diag.sessions, 2);
  assert.equal(diag.closedSessions, 1);
  assert.doesNotMatch(diag.message, /\/Users\/alice\//, '诊断消息不得泄露用户目录名');
  assert.doesNotMatch(diag.message, /secretcipher|tok_123/, '诊断消息不得泄露密文或 token');
  assert.equal(warned.length, 1);

  shouldFail = false;
  await invoke('conversation_snapshot_save', { snapshot: { sessions: [], closedSessions: [] } });
  assert.equal(windowObj.__OL_LAST_ARCHIVE_ERROR__, null, '保存成功后应清零最近失败诊断');
});

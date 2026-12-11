import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';
import { test } from 'node:test';

const source = fs.readFileSync(new URL('./extension/background.js', import.meta.url), 'utf8');
const manifest = JSON.parse(fs.readFileSync(new URL('./extension/manifest.json', import.meta.url), 'utf8'));
const tick = () => new Promise((resolve) => setImmediate(resolve));

function event() {
  const listeners = [];
  return { addListener: (listener) => listeners.push(listener), removeListener() {},
    emit: (...args) => Promise.all(listeners.map((listener) => listener(...args))) };
}

function harness(code = source) {
  const calls = [], messages = [], ports = [];
  const cookie = { name: 'session', value: 'mock-secret', domain: '.example.com', path: '/', secure: true, httpOnly: true, sameSite: 'lax', session: true };
  let readCookies = async () => [cookie];
  let bundle = manifest;
  let nextTab = 10;
  const tabs = new Map([7, 8, 9].map((id) => [id, { id, windowId: 1, groupId: 1, url: `https://example.com/${id}` }]));
  const chrome = {
    runtime: {
      getManifest: () => manifest,
      getURL: (path) => 'chrome-extension://mock/' + path,
      onUpdateAvailable: event(), onMessage: event(), onStartup: event(), onInstalled: event(),
      reload: () => calls.push('reload'),
      connectNative: () => {
        const port = { postMessage: (message) => messages.push(message), disconnect() {}, onMessage: event(), onDisconnect: event() };
        ports.push(port);
        return port;
      },
    },
    cookies: { getAll: async (args) => { calls.push(['cookies.getAll', args]); return readCookies(); } },
    debugger: {
      attach: async () => calls.push('attach'), detach: async () => calls.push('detach'),
      sendCommand: async (_target, method) => { calls.push('sendCommand'); return { method }; }, getTargets: async () => [],
      onEvent: event(), onDetach: event(),
    },
    tabs: {
      get: async (id) => { if (!tabs.has(id)) throw Error('missing tab'); return { ...tabs.get(id) }; },
      query: async () => [...tabs.values()],
      create: async (options) => { const tab = { id: nextTab++, groupId: 1, ...options }; tabs.set(tab.id, tab); calls.push('createTab'); return tab; },
      update: async (id, options) => { Object.assign(tabs.get(id), options); calls.push('updateTab'); return { ...tabs.get(id) }; },
      remove: async (id) => { tabs.delete(id); calls.push('removeTab'); },
      onCreated: event(), onUpdated: event(), onRemoved: event(),
    },
    tabGroups: { get: async () => ({ title: 'OpenLumind' }) },
    windows: { getLastFocused: async () => ({ id: 1 }), update: async () => {} },
    alarms: { create() {}, onAlarm: event() },
  };
  const context = vm.createContext({ chrome, navigator: {}, URL, console,
    fetch: async (url, options) => {
      assert.equal(url, 'chrome-extension://mock/manifest.json');
      assert.equal(options.redirect, 'error');
      assert.equal(options.cache, 'no-store');
      return { ok: true, json: async () => bundle };
    },
    setTimeout: () => 1, clearTimeout() {} });
  vm.runInContext(code, context);
  const send = (message) => ports.at(-1).onMessage.emit(message);
  const request = async (id, op, args = {}) => {
    await send({ t: 'req', id, op, args });
    const response = messages.findLast((message) => message.t === 'res' && message.id === id);
    return response ? JSON.parse(JSON.stringify(response)) : null;
  };
  const greet = () => send({ t: 'ide', up: true });
  return { chrome, calls, messages, ports, request, send, greet, tick,
    setCookies: (reader) => { readCookies = reader; }, cookie,
    setBundle: (candidate) => { bundle = candidate; } };
}

test('cookie tool reads directly without debugger or opening a tab; values require explicit opt-in', async () => {
  const app = harness();
  await app.greet();
  const response = await app.request(1, 'cookies.getAll', { url: 'https://example.com/login' });
  assert.equal(response.ok, true);
  assert.equal(response.result.valuesIncluded, false);
  assert.equal(response.result.cookies[0].httpOnly, true);
  assert.equal('value' in response.result.cookies[0], false);
  const raw = await app.request(2, 'cookies.getAll', { url: 'https://example.com/', includeValues: true });
  assert.equal(raw.result.cookies[0].value, app.cookie.value);
  assert.deepEqual(app.calls.map((call) => call[0]), ['cookies.getAll', 'cookies.getAll']);
});

test('cookie URL and parameter boundaries fail before reading cookies', async () => {
  const app = harness();
  for (const url of ['http://example.com', 'file:///tmp/a', 'https://user:pass@example.com', 'https://localhost', 'https://127.1', 'https://[::1]', 'https://example.com/?token=secret', 'https://example.com/#secret']) {
    assert.equal((await app.request(url, 'cookies.getAll', { url })).ok, false, url);
  }
  for (const args of [{ url: 'https://example.com', includeValues: 'true' }, { url: 'https://example.com', domain: 'other.com' }]) {
    assert.equal((await app.request(JSON.stringify(args), 'cookies.getAll', args)).ok, false);
  }
  assert.deepEqual(app.calls, []);
});

test('trusted monotonic updates reload only when idle; webpage messages cannot update', async () => {
  const app = harness();
  await app.greet();
  await app.chrome.runtime.onMessage.emit({ t: 'update', version: '99.0.0' }, { url: 'https://evil.example' }, () => {});
  await app.send({ t: 'update', version: '99.0.0' });
  for (const version of ['1.0.0', manifest.version, 'bad']) await app.chrome.runtime.onUpdateAvailable.emit({ version });
  assert.deepEqual(app.calls, []);
  await app.chrome.runtime.onUpdateAvailable.emit({ version: '1.2.0' });
  assert.deepEqual(app.calls, ['reload']);
  await app.chrome.runtime.onUpdateAvailable.emit({ version: '1.1.9' });
  assert.deepEqual(app.calls, ['reload']);
});

test('attached tabs block update until detach request AND response transfer finish', async () => {
  const app = harness();
  await app.greet();
  await app.request(0, 'scope.open', { on: 71 });
  await app.send({ t: 'ack', id: 0 });
  await app.request(1, 'dbg.attach', { tabId: 7, on: 71 });
  await app.send({ t: 'ack', id: 1 });
  await app.chrome.runtime.onUpdateAvailable.emit({ version: '1.2.0' });
  assert.equal(app.calls.includes('reload'), false);
  await app.request(2, 'dbg.detach', { tabId: 7, on: 71 });
  assert.equal(app.calls.includes('reload'), false);
  await app.send({ t: 'ack', id: 2 });
  assert.equal(app.calls.at(-1), 'reload');
});

test('in-flight cookie response blocks reload until host acknowledges transport', async () => {
  const app = harness();
  await app.greet();
  let finish;
  app.setCookies(() => new Promise((resolve) => { finish = resolve; }));
  const pending = app.request(1, 'cookies.getAll', { url: 'https://example.com' });
  await tick();
  await app.chrome.runtime.onUpdateAvailable.emit({ version: '1.2.0' });
  assert.equal(app.calls.includes('reload'), false);
  finish([app.cookie]);
  await pending;
  assert.equal(app.calls.includes('reload'), false);
  await app.send({ t: 'ack', id: 1 });
  assert.equal(app.calls.at(-1), 'reload');
});

test('disconnect discards stale responses and never replays side effects on reconnect', async () => {
  const app = harness();
  await app.greet();
  let finish;
  app.setCookies(() => new Promise((resolve) => { finish = resolve; }));
  const pending = app.request(1, 'cookies.getAll', { url: 'https://example.com' });
  await tick();
  await app.chrome.runtime.onUpdateAvailable.emit({ version: '1.2.0' });
  await app.ports[0].onDisconnect.emit();
  await app.chrome.alarms.onAlarm.emit({ name: 'openlumind-reconnect' });
  await app.greet();
  assert.equal(app.calls.includes('reload'), false);
  finish([app.cookie]);
  await pending;
  assert.equal(app.messages.some((message) => message.t === 'res' && message.id === 1), false);
  assert.equal(app.calls.filter((call) => Array.isArray(call) && call[0] === 'cookies.getAll').length, 1);
  assert.equal(app.calls.at(-1), 'reload');
});

test('regression guards go red when cookie opt-in or reload busy checks are removed', async () => {
  const rawAlways = harness(source.replace('if (args.includeValues === true) result.value', 'if (true) result.value'));
  const response = await rawAlways.request(1, 'cookies.getAll', { url: 'https://example.com' });
  assert.throws(() => assert.equal('value' in response.result.cookies[0], false));
  const reloadBusy = harness(source.replace(' || attached.size || inFlight || detaching || unacknowledged.size', ''));
  await reloadBusy.greet();
  await reloadBusy.request(0, 'scope.open', { on: 71 });
  await reloadBusy.request(1, 'dbg.attach', { tabId: 7, on: 71 });
  await reloadBusy.chrome.runtime.onUpdateAvailable.emit({ version: '1.2.0' });
  assert.throws(() => assert.equal(reloadBusy.calls.includes('reload'), false));
});

async function exclusiveTabsContract(code = source) {
  const app = harness(code);
  await app.greet();
  let sequence = 0;
  const request = (op, args) => app.request(++sequence, op, args);
  for (const on of [71, 81]) assert.equal((await request('scope.open', { on })).ok, true);
  assert.equal((await request('dbg.attach', { tabId: 7, on: 71 })).ok, true);
  assert.equal((await request('dbg.attach', { tabId: 8, on: 81 })).ok, true);
  for (const op of ['tabs.get', 'tabs.activate', 'tabs.navigate', 'tabs.close', 'tabs.adopt', 'dbg.attach', 'dbg.detach', 'dbg.send']) {
    const args = { tabId: 7, on: 81, url: 'https://example.com/next', method: 'Page.printToPDF' };
    assert.equal((await request(op, args)).ok, false, op);
    assert.equal((await request(op, { ...args, on: 1 })).ok, false, `${op} forged`);
  }
  assert.deepEqual((await request('tabs.list', { on: 71 })).result.tabs.map((tab) => tab.id), [7]);
  assert.deepEqual((await request('tabs.list', { on: 81 })).result.tabs.map((tab) => tab.id), [8]);
  for (const method of ['Page.printToPDF', 'Page.navigate']) {
    assert.equal((await request('dbg.send', { tabId: 7, on: 71, method })).ok, true);
  }
  for (const method of ['Target.getTargets', 'Target.attachToTarget', 'Target.sendMessageToTarget']) {
    assert.equal((await request('dbg.send', { tabId: 7, on: 71, method })).ok, false);
  }
  await app.chrome.tabs.onCreated.emit({ id: 9, openerTabId: 7, groupId: 1 });
  assert.equal((await request('tabs.get', { tabId: 9, on: 71 })).ok, true);
  assert.equal((await request('tabs.get', { tabId: 9, on: 81 })).ok, false);
  await request('scope.close', { on: 71 });
  assert.equal((await request('tabs.list', { on: 71 })).ok, false);
  assert.equal((await request('dbg.send', { tabId: 8, on: 81, method: 'Page.printToPDF' })).ok, true);
  return app;
}

test('extension owner gate isolates tab metadata, navigation, PDF and close; children inherit only their opener', async () => {
  await exclusiveTabsContract();
});

test('owner and attach guards kill cross-conversation mutations, then restored contract passes', async () => {
  // 分组相同曾允许别的对话直接接管、导航、导出和关闭页面。
  const mutants = [
    source.replace('if (owners.get(tabId) !== on)', 'if (false)'),
    source.replaceAll('if (owners.has(tabId) && owners.get(tabId) !== on)', 'if (false)'),
    source.replace(' || method.startsWith("Target.")', ''),
  ];
  for (const mutant of mutants) {
    assert.notEqual(mutant, source);
    await assert.rejects(exclusiveTabsContract(mutant), assert.AssertionError);
    await exclusiveTabsContract();
  }
});

test('simultaneous attach is exclusive and foreign debugger attachment is never treated as ours', async () => {
  const app = harness();
  await app.greet();
  await app.request(1, 'scope.open', { on: 71 });
  await app.request(2, 'scope.open', { on: 81 });
  const results = await Promise.all([71, 81].map((on) => app.request(on, 'dbg.attach', { tabId: 7, on })));
  assert.equal(results.filter((result) => result.ok).length, 1);
  app.chrome.debugger.attach = async () => { throw Error('already attached'); };
  assert.equal((await app.request(3, 'dbg.attach', { tabId: 8, on: 81 })).ok, false);
  assert.equal((await app.request(4, 'tabs.get', { tabId: 8, on: 81 })).ok, false);
});

test('packaged extension uses only the additional permission exercised by the cookie tool', () => {
  assert.ok(manifest.permissions.includes('cookies'));
  assert.ok(!manifest.permissions.includes('scripting'));
  assert.ok(!manifest.permissions.includes('storage'));
});

test('unpacked bundle checks only its own extension resource and rejects changed identity or downgrade', async () => {
  const app = harness();
  await app.greet();
  app.setBundle({ ...manifest, version: '1.0.0' });
  await app.chrome.alarms.onAlarm.emit({ name: 'openlumind-reconnect' });
  app.setBundle({ ...manifest, version: '1.2.0', key: 'foreign' });
  await app.chrome.alarms.onAlarm.emit({ name: 'openlumind-reconnect' });
  assert.deepEqual(app.calls, []);
  app.setBundle({ ...manifest, version: '1.2.0' });
  await app.chrome.alarms.onAlarm.emit({ name: 'openlumind-reconnect' });
  assert.deepEqual(app.calls, ['reload']);
});

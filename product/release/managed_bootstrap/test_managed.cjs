'use strict';
// Execute the shipped bootstrap at its browser boundaries; no internal exports.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const path = require('node:path');
const assets = path.join(process.env.OPENLUMIND_DIST || path.join(__dirname, '../../app/dist'), 'assets');
const source = fs.readFileSync(path.join(assets, 'ol_bootstrap.js'), 'utf8');
const modelSource = fs.readFileSync(path.join(assets, 'ol_model_store.js'), 'utf8');
const executable = source.replace(/\/\*[\s\S]*?\*\//g, '').replace(/^\s*\/\/.*$/gm, '');
const KEY = 'michael_custom_models_v1';
const LOCAL = 'http://127.0.0.1:8787';
const TOKEN = 'runtime-test-token';
const STORED_TOKEN = 'openlumind-managed-session';
const settle = async () => { for (let i = 0; i < 12; i++) await new Promise(setImmediate); };
function boot({ code = source, modelCode = modelSource, store = new Map(), registry = new Map(), managed = true } = {}) {
  const calls = [], ipc = [], intervals = [], writes = [], errors = [], alerts = [], listeners = {};
  const state = { failPost: false, failGet: false, failDelete: false, failNetwork: false };
  const callbacks = new Map();
  class Storage {
    getItem(k) { return store.get(k) ?? null; }
    setItem(k, v) { writes.push([k, String(v)]); store.set(k, String(v)); }
    removeItem(k) { store.delete(k); }
    key(i) { return [...store.keys()][i]; }
    get length() { return store.size; }
  }
  const response = (body, status = 200) => new Response(JSON.stringify(body), { status });
  const fetch = async (input, init = {}) => {
    const url = typeof input === 'string' ? input : input.url;
    calls.push({ url, init });
    if (state.failNetwork) throw new Error('offline');
    if (state.failPromptsOnce && url === LOCAL + '/api/ide-prompts') {
      state.failPromptsOnce = false; throw new Error('prompts transient');
    }
    if (url === LOCAL + '/api/custom-models') {
      if (init.method === 'POST') {
        if (state.failPost) return response({}, 503);
        const body = JSON.parse(init.body);
        // 与托管网关相同：新模型不能把网关自己当上游。这里只返回 fixture，不发网络请求。
        if (state.rejectSelf && (!body.upstreamBase || new URL(body.upstreamBase).origin === LOCAL)) {
          return response({ detail: '请填写真实云端模型地址，不能使用本机网关地址' }, 400);
        }
        const previous = registry.get(body.id) || {};
        const model = { ...previous, ...body, apiKey: STORED_TOKEN, baseUrl: LOCAL,
          hasUpstream: !!body.upstreamBase, hasUpstreamKey: !!body.upstreamKey || previous.hasUpstreamKey };
        delete model.upstreamKey;
        for (const k of ['reportedContext', 'context', 'price']) {
          if (model[k] === null) delete model[k];
        }
        registry.set(body.id, model);
        return response({ ok: true, model });
      }
      if (state.failGet) return response({}, 503);
      return response({ items: [...registry.values()] });
    }
    if (url.startsWith(LOCAL + '/api/custom-models/') && init.method === 'DELETE') {
      if (state.failDelete) return response({}, 503);
      registry.delete(decodeURIComponent(url.split('/').pop()));
      return response({ ok: true });
    }
    return response({ source: url, prompts: { p: 'x' } });
  };
  const win = { Storage, localStorage: new Storage(), URL, Headers, Request, Response,
    location: { href: 'tauri://localhost/' }, fetch, console,
    setInterval: f => intervals.push(f), setTimeout: () => 0,
    document: { title: 'OpenLumind', addEventListener() {} },
    CustomEvent: class { constructor(type, data) { this.type = type; this.detail = data.detail; } },
    addEventListener: (type, f) => { (listeners[type] ||= []).push(f); },
    alert: message => alerts.push(message),
    dispatchEvent: event => { errors.push(event); (listeners[event.type] || []).forEach(f => f(event)); },
    __TAURI_INTERNALS__: { transformCallback: callback => {
      const id = callbacks.size + 1; callbacks.set(id, callback); return id;
    }, invoke: async (cmd, args) => {
      ipc.push({ cmd, args });
      if (state.failNetwork) throw new Error('offline');
      return { status: 201, body: JSON.stringify({ source: args.url }) };
    } } };
  if (managed) win.__OPENLUMIND_RUNTIME__ = { managed: true, baseUrl: LOCAL, token: TOKEN };
  win.window = win;
  vm.createContext(win);
  vm.runInContext(modelCode, win, { filename: 'ol_model_store.js' });
  vm.runInContext(code, win, { filename: 'ol_bootstrap.js' });
  return { win, store, registry, calls, ipc, writes, state, errors, alerts, callbacks,
    tick: async () => { intervals.forEach(f => f()); await settle(); } };
}
async function transport(code = source) {
  // 正常响应现在也会填充缓存。单独从冷启动连续读三次，分别覆盖首次回退与复用。
  const cold = boot({code, store:new Map()});
  await settle();
  for (let i=0; i<3; ++i) {
    cold.state.failPromptsOnce = true;
    const response = await cold.win.fetch(LOCAL + '/api/ide-prompts');
    assert.equal((await response.json()).prompts.p, 'x');
  }
  const h = boot({ code, store: new Map([['michael_token', 'stale-persisted-token']]) }); await settle();
  assert.equal(h.store.get('michael_token'), STORED_TOKEN);
  assert.ok(!JSON.stringify([...h.store]).includes(TOKEN), 'runtime token must never be persisted to localStorage');
  assert.ok(!JSON.stringify(h.writes).includes(TOKEN), 'runtime token must never be written to localStorage');
  const mirror = JSON.parse(h.store.get('michael-ide.config-mirror') || '{}');
  assert.equal(mirror.apiKey, STORED_TOKEN);
  assert.equal(mirror.gatewayApiKey, STORED_TOKEN);
  const subscription = h.ipc.find(c => c.cmd === 'plugin:event|listen');
  assert.equal(subscription.args.event, 'openlumind-runtime-error');
  assert.equal(subscription.args.target.kind, 'Any');
  const callsBefore = h.calls.length;
  const notify = h.callbacks.get(subscription.args.handler);
  notify({ payload: '网关子进程退出' }); notify({ payload: '重复事件' });
  assert.equal(h.alerts.length, 1);
  assert.match(h.alerts[0], /网关子进程退出/);
  assert.match(h.alerts[0], /本轮请求不会自动重发/);
  assert.equal(h.calls.length, callsBefore);
  for (const suffix of ['/api/me', '/api/ide-prompts', '/api/search']) {
    await h.win.fetch('https://code.mrday.one' + suffix);
    const call = h.calls.at(-1);
    assert.equal(call.url, LOCAL + suffix);
    assert.equal(new Headers(call.init.headers).get('x-openlumind-token'), TOKEN);
    assert.equal(call.init.redirect, 'error');
    await h.win.__TAURI_INTERNALS__.invoke('http_request', { method: 'GET', url: LOCAL + suffix });
    assert.equal(h.ipc.at(-1).args.headers['x-openlumind-token'], TOKEN);
  }
  for (const host of ['https://search.example', 'https://code.mrday.one.evil.test', 'http://127.0.0.1:8788']) {
    const url = host + '/api/me';
    const headers = { 'x-openlumind-token': TOKEN, Authorization: 'Bearer ' + TOKEN };
    await h.win.fetch(url, { headers });
    const last = h.calls.at(-1);
    assert.equal(last.url, url);
    assert.equal(new Headers(last.init.headers).get('x-openlumind-token'), null);
    assert.equal(new Headers(last.init.headers).get('authorization'), null);
    await h.win.__TAURI_INTERNALS__.invoke('http_request', { url, headers });
    assert.equal(h.ipc.at(-1).args.url, url);
    assert.equal(h.ipc.at(-1).args.headers['x-openlumind-token'], undefined);
  }
  await h.win.fetch(new Request(LOCAL + '/api/test', { headers: { extra: 'retained' } }));
  assert.equal(new Headers(h.calls.at(-1).init.headers).get('extra'), 'retained');
  await h.win.__TAURI_INTERNALS__.invoke('http_request', { url: 'https://cn.mrday.one/api/search' });
  assert.equal(h.ipc.at(-1).args.url, LOCAL + '/api/search');
  for (let i = 0; i < 2; i++) {
    h.state.failPromptsOnce = true;
    assert.equal((await (await h.win.fetch(LOCAL + '/api/ide-prompts')).json()).prompts.p, 'x');
  }
  h.state.failNetwork = true;
  for (let i = 0; i < 2; i++) {
    assert.equal((await (await h.win.fetch(LOCAL + '/api/me')).json()).id, 'local-superadmin');
    const r = await h.win.__TAURI_INTERNALS__.invoke('http_request', { url: LOCAL + '/api/me' });
    assert.equal(JSON.parse(r.body).id, 'local-superadmin');
    const prompts = await h.win.__TAURI_INTERNALS__.invoke('http_request', { url: LOCAL + '/api/ide-prompts' });
    assert.equal(JSON.parse(prompts.body).prompts.p, 'x');
    await assert.rejects(h.win.fetch('https://search.example/api/me'), /offline/);
    await assert.rejects(h.win.__TAURI_INTERNALS__.invoke('http_request', { url: 'https://search.example/api/me' }), /offline/);
  }
}
/** 实际启动脚本在调用原生壳前应更新旧配置，且保留消息、工具和通道。 */
async function nativeChat(code = source) {
  const h = boot({ code }); await settle();
  const config = { baseUrl: 'https://code.mrday.one/v1', apiKey: 'previous-fixture', model: 'model-test', cancelId: 'physical-1' };
  const messages = [{ role: 'user', content: '测试流式传输' }];
  const tools = [];
  const onEvent = { channel: 1 };
  for (const cmd of ['ai_chat', 'ai_chat_with_tools', 'ai_complete']) {
    const before = h.ipc.length;
    await h.win.__TAURI_INTERNALS__.invoke(cmd, { config, messages, tools, onEvent });
    assert.equal(h.ipc.length, before + 1);
    const call = h.ipc.at(-1);
    assert.equal(call.cmd, cmd);
    assert.equal(call.args.config.baseUrl, LOCAL + '/v1');
    assert.equal(call.args.config.apiKey, TOKEN);
    assert.equal(call.args.config.cancelId, config.cancelId);
    assert.equal(call.args.messages, messages);
    assert.equal(call.args.tools, tools);
    assert.equal(call.args.onEvent, onEvent);
  }
  assert.equal(config.baseUrl, 'https://code.mrday.one/v1', '不改调用方保存的配置对象');
  const direct = { config: { ...config, baseUrl: 'https://models.example/v1' }, messages, onEvent };
  await h.win.__TAURI_INTERNALS__.invoke('ai_chat', direct);
  assert.equal(h.ipc.at(-1).args, direct);
  const before = h.ipc.length;
  await assert.rejects(h.win.__TAURI_INTERNALS__.invoke('ai_chat', { config: { ...direct.config, apiKey: TOKEN } }), /网关口令/);
  assert.equal(h.ipc.length, before, '本地口令不能交给外部模型');
  h.state.failNetwork = true;
  await assert.rejects(h.win.__TAURI_INTERNALS__.invoke('ai_chat_with_tools', { config, messages, tools, onEvent }), /offline/);
  assert.equal(h.ipc.length, before + 1, '可能已开始生成的请求不得自动重发');
}
const model = { id: 'custom:one', name: 'gpt-test', baseUrl: 'https://relay.example/v1', apiKey: 'cloud-secret' };
async function models(code = source) {
  const h = boot({ code }); await settle();
  h.state.failPost = true;
  h.win.localStorage.setItem(KEY, JSON.stringify([model])); await settle();
  assert.equal(h.store.get(KEY), '[]', 'a failed POST must not acknowledge the model');
  assert.ok(h.errors.length);
  assert.match(h.alerts[0], /尚未保存/);
  await h.tick(); assert.equal(h.alerts.length, 1, 'automatic retries must not repeat the alert');
  assert.ok(!JSON.stringify(h.writes).includes('cloud-secret'), 'cloud key reached persistent storage');
  h.state.failPost = false; await h.tick();
  let saved = JSON.parse(h.store.get(KEY))[0];
  assert.equal(saved.baseUrl, LOCAL); assert.equal(saved.apiKey, STORED_TOKEN);
  assert.ok(!JSON.stringify([...h.store]).includes(TOKEN), 'runtime token must not be persisted in custom model store');
  assert.equal(saved.upstreamBase, model.baseUrl);
  assert.equal(saved.hasUpstreamKey, true);
  const posts = () => h.calls.filter(c => c.init.method === 'POST');
  assert.equal(JSON.parse(posts().at(-1).init.body).upstreamKey, 'cloud-secret');
  const count = posts().length; await h.tick(); assert.equal(posts().length, count);
  // The official UI normalizer discards upstream metadata: edits still retain it.
  h.win.localStorage.setItem(KEY, JSON.stringify([{ id: saved.id, name: 'renamed', baseUrl: LOCAL, apiKey: TOKEN }]));
  await settle();
  const edit = JSON.parse(posts().at(-1).init.body);
  assert.equal(edit.upstreamKey, undefined); assert.equal(edit.upstreamBase, model.baseUrl);
  h.registry.set('custom:cli', { id: 'custom:cli', name: 'CLI', baseUrl: LOCAL, apiKey: TOKEN });
  // A deletion requested while the gateway is down must retry, not be marked seen.
  h.state.failDelete = true;
  h.win.localStorage.setItem(KEY, '[]'); await settle();
  assert.equal(JSON.parse(h.store.get(KEY)).length, 1);
  const restartedDelete = boot({ code, store: new Map(h.store), registry: new Map(h.registry) });
  await settle();
  assert.equal(restartedDelete.registry.has(model.id), false, 'failed deletion must survive restart');
  assert.equal(restartedDelete.registry.has('custom:cli'), true);
  h.state.failDelete = false; await h.tick();
  assert.equal(h.registry.has(model.id), false); assert.equal(h.registry.has('custom:cli'), true);
  // The durable ownership ledger also handles an offline deletion on next launch.
  const store = new Map([[KEY, '[]'], ['ol_managed_model_ids', JSON.stringify([model.id])]]);
  const registry = new Map([[model.id, saved], ['custom:cli', { id: 'custom:cli' }]]);
  boot({ code, store, registry }); await settle();
  assert.equal(registry.has(model.id), false); assert.equal(registry.has('custom:cli'), true);
  // Old runtime tokens must not replace the real upstream secret after restart.
  saved = { ...saved, apiKey: 'old-runtime-token' };
  const restart = boot({ code, store: new Map([[KEY, JSON.stringify([saved])], ['michael_token', saved.apiKey]]), registry: new Map([[saved.id, saved]]) });
  await settle();
  assert.equal(JSON.parse(restart.store.get(KEY))[0].apiKey, STORED_TOKEN);
  assert.ok(!restart.calls.some(c => c.init.body?.includes('old-runtime-token')));
  const migration = boot({ code, store: new Map([[KEY, JSON.stringify([model])]]) });
  await settle();
  assert.ok(!JSON.stringify([...migration.store]).includes('cloud-secret'));
  assert.equal(JSON.parse(migration.calls.find(c => c.init.method === 'POST').init.body).upstreamKey, 'cloud-secret');
  const before = h.store.get(KEY);
  h.state.failGet = true;
  h.win.localStorage.setItem(KEY, JSON.stringify([model])); await settle();
  assert.equal(h.store.get(KEY), before);
}
async function main() {
  await transport(); console.log('PASS fetch + IPC origin boundary, token, reusable me cache');
  await nativeChat(); console.log('PASS native chat keeps its channel and uses the local gateway');
  // 模型保存改由 test_bundle_store.py 提取真实 Av 验证；这里保留传输层边界。

  const legacy = boot({ managed: false }); await settle();
  assert.notEqual(legacy.store.get('michael_token'), TOKEN);
  console.log('PASS developer mode');
  // Mutate executable statements, not comments; each fault must trigger a behavior assertion.
  const mutations = [
    ["var baseUrl = rewrite(config.baseUrl);", 'var baseUrl = config.baseUrl;', nativeChat],
    ["if (isLocal && managed) h.set('x-openlumind-token', TOKEN);", '', transport],
    ["h.delete('x-openlumind-token');", '', transport],
    ['return Promise.resolve(meCache.clone());', 'return Promise.resolve(meCache);', transport],
    ['return promptCache.clone();', 'return promptCache;', transport],
    ["observeCatalog(promptCache.clone(), 'cache')", "observeCatalog(promptCache, 'cache')", transport],
    ["event: 'openlumind-runtime-error', target: { kind: 'Any' },", "event: 'wrong-event', target: { kind: 'Any' },", transport],
  ];
  for (const [before, after, check] of mutations) {
    assert.ok(executable.includes(before), 'mutation target missing: ' + before);
    await assert.rejects(() => check(source.replaceAll(before, after)), undefined, 'mutation survived: ' + before);
    console.log('KILLED', before);
  }
}
module.exports = { boot, settle, KEY, LOCAL, TOKEN, STORED_TOKEN, modelSource };
if (require.main === module) main().catch(e => { console.error(e); process.exitCode = 1; });

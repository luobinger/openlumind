'use strict';
// 运行原 bundle 的 Av + sH 构造 + qCn；磁盘 adapter 是外部持久层测试边界。
const assert = require('node:assert/strict');
const vm = require('node:vm');
const fs = require('node:fs');
const { boot, settle, KEY, LOCAL, TOKEN, source } = require('./test_managed.cjs');
const parts = JSON.parse(fs.readFileSync(0, 'utf8'));
const model = { id: 'custom:one', name: 'same-name', baseUrl: 'https://relay.example/v1', apiKey: 'fixture-cloud-key' };
async function scenario(code = source, init = parts.init, storeCode = parts.store) {
  const h = boot({ code });
  const diskValues = new Map(), diskWrites = [];
  const disk = { get: async k => diskValues.get(k), set: async (k,v) => { diskWrites.push(JSON.stringify(v)); diskValues.set(k, structuredClone(v)); }, save: async () => {} };
  const context = vm.createContext({ ...h.win, window: h.win, localStorage: h.win.localStorage, vAn: KEY,
    o1e: { cas: { at() { throw new Error('managed store reached raw CAS'); } } } });
  vm.runInContext(parts.decoder + ';var _0x5de526=_0x190a;' +
    'var _0xa87569=async function(cas){if(cas)throw Error("raw CAS");return _0x190a(0x3848);};' +
    storeCode + ';var sH;' + init + parts.config + ';globalThis.store=sH;globalThis.configure=qCn;', context);
  await context.store.restore(disk);
  h.state.failPost = true;
  await assert.rejects(() => context.store.save([model]), /尚未|未保存/);
  assert.equal(context.store.read().length, 0);
  assert.ok(!JSON.stringify(diskWrites).includes(model.apiKey));
  h.state.failPost = false;
  assert.notEqual(await context.store.save([model]), false);
  const item = context.store.read()[0];
  assert.equal(item.baseUrl, LOCAL);
  assert.equal(item.apiKey, TOKEN);
  assert.ok(!JSON.stringify([...h.store]).includes(model.apiKey));
  assert.ok(!JSON.stringify(diskWrites).includes(model.apiKey));
  const view = h.win.__OPENLUMIND_MODELS__.settings([item])[0];
  assert.equal(view.baseUrl, model.baseUrl);
  assert.match(view.apiKey, /已保存/);
  const posts = h.calls.filter(c=>c.init.method==='POST').length;
  await context.store.save([{...view, name:'renamed'}]);
  assert.equal(h.calls.filter(c=>c.init.method==='POST').length, posts + 1);
  const last = JSON.parse(h.calls.filter(c=>c.init.method==='POST').at(-1).init.body);
  assert.equal(last.upstreamKey, undefined, 'editing name overwrote saved key');
  const config = context.configure({model:model.id}, id=>context.store.read().find(m=>m.id===id));
  assert.equal(config.model, model.id);
  assert.equal(config.baseUrl, LOCAL);
  assert.equal(config.apiKey, TOKEN);
  h.state.failDelete = true;
  await assert.rejects(()=>context.store.save([]));
  assert.equal(context.store.read().length, 1);
  h.state.failDelete = false;
  await context.store.save([]);
  assert.equal(context.store.read().length, 0);
  assert.equal(h.registry.size, 0);
  // 旧明文仅在迁移成功后替换，失败时仍能从旧镜像恢复。
  const legacy = boot({ code, store:new Map([[KEY,JSON.stringify([model])]]) });
  legacy.state.failPost = true;
  const rawStore = { read:()=>[], settled:()=>true, restore:async()=>{}, save:async()=>true };
  const wrapped = legacy.win.__OPENLUMIND_MODELS__.wrap(rawStore,'models');
  await assert.rejects(()=>wrapped.restore(null));
  assert.ok(legacy.store.get(KEY).includes(model.apiKey));
  legacy.state.failPost = false;
  await wrapped.restore(null);
  assert.ok(!legacy.store.get(KEY).includes(model.apiKey));
}
(async()=>{
  await scenario(); console.log('PASS real Av disk/memory/localStorage acknowledgement, key masking, exact model ID, deletion and migration failure');
  const faults = [
    [source.replace('var clean = await run(items);\n              diskError', 'var clean = items;\n              diskError'), parts.init, parts.store, 'bypass registry'],
    [source.replace('if (!r.ok) throw new Error', 'if (false) throw new Error'), parts.init, parts.store, 'ignore HTTP failure'],
    [source, parts.init.replace(/if\(window\.__OPENLUMIND_MODELS__\)sH=window\.__OPENLUMIND_MODELS__\.wrap\(sH,_0x5de526\(0x7919\)\);/, ''), parts.store, 'unwire real store'],
  ];
  for(const [code,init,store,label] of faults){
    assert.ok(code!==source||init!==parts.init||store!==parts.store,'mutation target missing');
    await assert.rejects(()=>scenario(code,init,store),undefined,'mutation survived: '+label);
    console.log('KILLED '+label);
  }
})().catch(e=>{console.error(e);process.exitCode=1;});

'use strict';
// 运行原 bundle 的 bg + nH 构造 + Ljn；磁盘 adapter 是外部持久层测试边界。
const assert = require('node:assert/strict');
const vm = require('node:vm');
const fs = require('node:fs');
const { boot, KEY, LOCAL, TOKEN, STORED_TOKEN, modelSource } = require('./test_managed.cjs');
const parts = JSON.parse(fs.readFileSync(0, 'utf8'));
const model = { id: 'custom:one', name: 'same-name', baseUrl: 'https://relay.example/v1', apiKey: 'fixture-cloud-key' };
async function scenario(modelCode = modelSource, init = parts.init, storeCode = parts.store) {
  const { saveModelsAndRefresh } = await import(parts.dialog);
  let refreshes = 0;
  const h = boot({ modelCode });
  const diskValues = new Map(), diskWrites = [];
  const disk = { get: async k => diskValues.get(k), set: async (k,v) => { diskWrites.push(JSON.stringify(v)); diskValues.set(k, structuredClone(v)); }, save: async () => {} };
  const context = vm.createContext({ ...h.win, window: h.win, localStorage: h.win.localStorage, Uzn: KEY,
    __olSaveModelsAndRefresh: saveModelsAndRefresh,
    _0x3f0ab6: x => x,
    MZ: () => ({ syncHosts() { refreshes++; } }),
    BYe: { cas: { at() { throw new Error('managed store reached raw CAS'); } } } });
  vm.runInContext(parts.decoder + ';var _0x19bce0=_0x55b2;' +
    'var _0x5a87f0=async function(cas){if(cas)throw Error("raw CAS");return "old";};' +
    storeCode + ';var nH;' + init + parts.config + ';globalThis.store=nH;globalThis.configure=Ljn;', context);
  await context.store.restore(disk);
  // 真实设置页保存回调 → bg → 网关 → window.alert；仅抛出带原因的异常不算告诉了用户。
  const settings = vm.runInContext('var _0x445703=_0x55b2;' + parts.save_model + ';({' + parts.save_entry + '})', context);
  h.state.rejectSelf = true;
  await assert.rejects(() => settings.saveCustomModels([{...model, baseUrl: LOCAL + '/v1'}]), /400/);
  assert.match(h.alerts.at(-1) || '', /请填写真实云端模型地址，不能使用本机网关地址/, 'Settings alert lost gateway detail');
  assert.equal(context.store.read().length, 0);
  assert.equal(h.registry.size, 0);
  assert.equal(refreshes, 0, 'a rejected save refreshed the model menu');
  const save = context.store.save;
  context.store.save = async () => false;
  assert.equal(await settings.saveCustomModels([model]), false);
  assert.equal(refreshes, 0, 'a declined save refreshed the model menu');
  context.store.save = save;
  h.state.failPost = true;
  await assert.rejects(() => context.store.save([model]), /尚未|未保存/);
  assert.equal(context.store.read().length, 0);
  assert.ok(!JSON.stringify(diskWrites).includes(model.apiKey));
  h.state.failPost = false;
  assert.notEqual(await settings.saveCustomModels([model]), false);
  assert.equal(refreshes, 1, 'the confirmed save did not refresh the model menu');
  const item = context.store.read()[0];
  assert.equal(item.baseUrl, LOCAL);
  assert.equal(item.apiKey, STORED_TOKEN);
  assert.ok(!JSON.stringify([...h.store]).includes(model.apiKey));
  assert.ok(!JSON.stringify(diskWrites).includes(model.apiKey));
  assert.ok(!JSON.stringify([...h.store]).includes(TOKEN), 'runtime token must not reach localStorage');
  assert.ok(!JSON.stringify(diskWrites).includes(TOKEN), 'runtime token must not reach disk settings store');
  const view = h.win.__OPENLUMIND_MODELS__.settings([item])[0];
  assert.equal(view.baseUrl, model.baseUrl);
  assert.match(view.apiKey, /已保存/);
  // 真实主 bundle 的 cH() 会把 upstreamBase/hasUpstreamKey 剥掉再交给 settings()；
  // 必须仍能按 id 还原出真实上游地址与占位符，否则编辑弹窗会回显成 127.0.0.1:8787 且密钥变空。
  const stripped = { id: item.id, name: item.name, group: item.group, baseUrl: item.baseUrl, apiKey: item.apiKey, protocol: item.protocol };
  const strippedView = h.win.__OPENLUMIND_MODELS__.settings([stripped])[0];
  assert.equal(strippedView.baseUrl, model.baseUrl, 'cH() 剥离扩展字段后 settings() 丢失了真实 upstreamBase');
  assert.match(strippedView.apiKey, /已保存/, 'cH() 剥离扩展字段后 settings() 丢失了已保存密钥占位符');
  const posts = h.calls.filter(c=>c.init.method==='POST').length;
  await context.store.save([{...view, name:'renamed', context: 1000000, reportedContext: 1000000, price: { in: 3, out: 15, cacheRead: null, cacheWrite: null }}]);
  assert.equal(h.calls.filter(c=>c.init.method==='POST').length, posts + 1);
  const last = JSON.parse(h.calls.filter(c=>c.init.method==='POST').at(-1).init.body);
  assert.equal(last.upstreamKey, undefined, 'editing name overwrote saved key');
  assert.equal(last.context, 1000000, 'user context override was dropped before gateway sync');
  assert.equal(last.reportedContext, 1000000, 'reportedContext was dropped before gateway sync');
  assert.deepEqual(last.price, { in: 3, out: 15, cacheRead: null, cacheWrite: null }, 'user price was dropped before gateway sync');
  const savedItem = context.store.read()[0];
  assert.equal(savedItem.context, 1000000, 'safe() stripped context on readback');
  assert.deepEqual(savedItem.price, { in: 3, out: 15, cacheRead: null, cacheWrite: null }, 'safe() stripped price on readback');
  // 清空 context/reportedContext/price 时，必须显式发 null 清除网关旧值。
  const clearedView = { ...h.win.__OPENLUMIND_MODELS__.settings([savedItem])[0] };
  delete clearedView.context;
  delete clearedView.reportedContext;
  delete clearedView.price;
  await context.store.save([clearedView]);
  const clearPost = JSON.parse(h.calls.filter(c=>c.init.method==='POST').at(-1).init.body);
  assert.equal(clearPost.context, null, 'clearing context must send null to gateway');
  assert.equal(clearPost.reportedContext, null, 'clearing reportedContext must send null to gateway');
  assert.equal(clearPost.price, null, 'clearing price must send null to gateway');
  assert.equal(context.store.read()[0].context, undefined);
  assert.equal(context.store.read()[0].reportedContext, undefined);
  assert.equal(context.store.read()[0].price, undefined);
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
  const legacy = boot({ modelCode, store:new Map([[KEY,JSON.stringify([model])]]) });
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
  const detailSuffix = " + (detail ? '：' + detail : '')";
  assert.ok(modelSource.includes(detailSuffix), 'detail mutation target missing');
  await assert.rejects(() => scenario(modelSource.replace(detailSuffix, '')), /Settings alert lost gateway detail/);
  console.log('KILLED status-only Settings alert');
  const faults = [
    [modelSource.replace('var clean = await run(items);\n              diskError', 'var clean = items;\n              diskError'), parts.init, parts.store, 'bypass registry'],
    [modelSource.replace('if (r.ok) return r.json();', 'return r.json();'), parts.init, parts.store, 'ignore HTTP failure'],
    ['', parts.init, parts.store, 'omit model store from bootstrap'],
    [modelSource, parts.init.replace(/if\(window\.__OPENLUMIND_MODELS__\)nH=window\.__OPENLUMIND_MODELS__\.wrap\(nH,_0x19bce0\(0x8865\)\);/, ''), parts.store, 'unwire real store'],
  ];
  for(const [modelCode,init,store,label] of faults){
    assert.ok(modelCode!==modelSource||init!==parts.init||store!==parts.store,'mutation target missing');
    await assert.rejects(()=>scenario(modelCode,init,store),undefined,'mutation survived: '+label);
    console.log('KILLED '+label);
  }
})().catch(e=>{console.error(e);process.exitCode=1;});

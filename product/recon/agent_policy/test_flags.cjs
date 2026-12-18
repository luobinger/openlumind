// 执行发布 bootstrap 的实际网络边界，区分 HTTP 错误、拒绝、缓存和下一轮重读。
const vm = require('node:vm');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const url = 'http://127.0.0.1:8787/api/ide-prompts';
const source = fs.readFileSync(`${__dirname}/../../../design/archive/legacy-frontend-patch/scripts/ol_bootstrap.js`, 'utf8');
const answers = [null, {on:true}, null, false, 503, 'invalid'];
let calls = 0;
const window = { location:{href:url},
  __OPENLUMIND_RUNTIME__: {managed:true,baseUrl:new URL(url).origin,token:'fixture'},
  __OL_INSTALL_MODEL_STORE__() {}, alert() {},
  async fetch(input) {
    assert.equal(input, url);
    const value = answers[calls++];
    if (value === null) throw Error('offline');
    if (value === 503) return new Response('', {status:value});
    return Response.json({version:'v',prompts:{},tools:[],policyRevision:`p${calls}`,flags:{task_acceptance:value}});
  }
};
vm.runInNewContext(source, {window, setInterval(){}, Headers, Response, URL, Request, console,
  localStorage:{getItem(){},setItem(){},removeItem(){}}, location:{href:url}});
(async () => {
  await window.fetch(url);
  assert.equal(window.__OL_AGENT_POLICY__.source, 'fallback');
  assert.equal(window.__OL_AGENT_POLICY__.acceptanceOn, true);
  await window.fetch(url);
  assert.equal(window.__OL_AGENT_POLICY__.source, 'cache');
  assert.equal(calls, 3);
  const fresh = await window.__OL_REFRESH_POLICY__();
  assert.equal(fresh.acceptanceOn, false);
  assert.equal(fresh.policyRevision, 'p4');
  assert.equal((await window.fetch(url)).status, 503);
  assert.equal(window.__OL_AGENT_POLICY__.acceptanceOn, true);
  assert.equal(window.__OL_AGENT_POLICY__.source, 'http-error');
  assert.equal((await window.__OL_REFRESH_POLICY__()).source, 'builtin');
  console.log('PASS flags, fallback, cache, refresh, HTTP, invalid');
})().catch(e => { console.error(e); process.exitCode = 1; });

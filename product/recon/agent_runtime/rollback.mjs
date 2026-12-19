import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, writeFileSync, mkdtempSync, unlinkSync, rmdirSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
// 旧 app/dist 已退役（Phase 4-B2）：这两个源码脚本在归档区仍有回归价值，直接读归档源码，
// 不再依赖残留 dist；ol_context_wave3.js 内部的相对 agent 依赖显式指回仍在维护的 release/frontend/agent。
import { runWithHealing } from '../../../design/archive/legacy-frontend-patch/scripts/ol_model_dialog.js';
const agentBase = new URL('../../release/frontend/agent', import.meta.url).href + '/';
const contextHostSource = readFileSync(
  new URL('../../../design/archive/legacy-frontend-patch/scripts/ol_context_wave3.js', import.meta.url),
  'utf8',
).replaceAll("from './agent/", `from '${agentBase}`);
const { createContextHost } = await import(
  'data:text/javascript;base64,' + Buffer.from(contextHostSource).toString('base64')
);

// 失败数必须来自真实报告。简写的 “3 failed” 会漏掉 Node 正常输出的 cancelled 0。
for (const scenario of ['normal','user-save','cancel','conflict']) {
  test(`A07 ${scenario}`, async t => {
    const root = mkdtempSync(join(tmpdir(),'ol-rollback-'));
    const file = join(root,'value.mjs');
    const suite = join(root,'value.test.mjs');
    const other = join(root,'other.test.mjs');
    t.after(() => {
      for (const path of [suite, other, file]) {
        try { unlinkSync(path); } catch (error) { if (error.code !== 'ENOENT') throw error; }
      }
      rmdirSync(root);
    });
    writeFileSync(suite, `import {test} from 'node:test';import v from './value.mjs';
      for(let i=1;i<=3;i++)test(String(i),()=>{if(v>=i)throw Error('bad')});`);
    writeFileSync(other, `import {test} from 'node:test';test('unrelated',()=>{});`);
    writeFileSync(file,'export default 0');
    const session = {id:'a07',project:root};
    const run = {mode:'agent',session};
    const host = createContextHost({request:async()=>({ok:true}), setting:()=>true, refreshSettings:async()=>{},
      invoke:async()=>({}), memoryEnabled:()=>false, notify:()=>{}, toolName:c=>c.type, succeeded:(_,r)=>r.ok===true});
    let writes = 0;
    const read = p => readFileSync(p,'utf8');
    const io = {read, write:(path, expected, text)=>{
      assert.equal(path,file);
      if (scenario==='conflict') writeFileSync(file,'user');
      if (read(file)!==expected) return false;
      writeFileSync(file,text); writes++; return true;
    }};
    await host.run({session,root,config:{},typed:'修正计算'}, async()=>{
      host.bind(run);
      const step = (call, action) => host.tool({},call,root,run,()=>runWithHealing(call,root,run,action,io));
      const check = (name, failures) => step({type:'cmd',command:`node --test ${name}`},async()=>{
        const p = spawnSync(process.execPath,['--test',name],{cwd:root,encoding:'utf8',timeout:10000,
          env:{PATH:process.env.PATH,NO_COLOR:'1'}});
        assert.equal(p.status, failures ? 1 : 0);
        assert.match(p.stdout,new RegExp(`^[#ℹ] fail ${failures}$`,'m'));
        if (failures===3 && scenario==='cancel') host.cancel(session);
        return {ok:p.status===0,exitCode:p.status,content:p.stdout};
      });
      let result;
      for(let n=1;n<=3;n++) {
        const next = `export default ${n}`;
        await step({type:'edit',path:file,oldString:read(file),newString:next},async()=>{
          writeFileSync(file,next);
          if (n===3 && scenario==='user-save') writeFileSync(file,next+' // user');
          return {ok:true,mutated:true};
        });
        result = await check('value.test.mjs',n);
      }
      assert.equal(writes,scenario==='normal'?1:0);
      assert.equal(read(file),{normal:'export default 1','user-save':'export default 3 // user',cancel:'export default 3',conflict:'user'}[scenario]);
      if (scenario==='cancel') assert.equal((await host.beforeStop(run)).action,'cancel');
      if (scenario==='normal') {
        assert.equal(result.recheckRequired,true);
        await check('other.test.mjs',0);
        assert.equal(host.acceptance(run,{id:'1'},null).reason,'CHECK_STALE');
        await check('value.test.mjs',1);
        assert.equal(host.acceptance(run,{id:'1'},null).reason,'TEST_FAILED');
        await step({type:'write',path:file,content:'export default 0'},async()=>{
          writeFileSync(file,'export default 0');return {ok:true,mutated:true};
        });
        await check('value.test.mjs',0);
        assert.equal(host.acceptance(run,{id:'1'},null).mark,'verified');
        assert.equal((await host.beforeStop(run)).outcome,'success');
        assert.equal(writes,1);
      }
    });
  });
}

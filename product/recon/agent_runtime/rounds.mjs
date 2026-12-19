import {test} from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp, readFile, writeFile, rm} from 'node:fs/promises';
import {readFileSync, writeFileSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {spawnSync} from 'node:child_process';
import {runtimeFor} from '../../release/frontend/agent/runtime.js';
import {createJournal} from '../../release/frontend/agent/journal.js';

const command = 'node --test sum.test.mjs';
const initial = 'export default (a,b)=>a-b;';
const fixed = 'export default (a,b)=>a+b;';
const part = (index,id,name,args)=>({kind:'toolCall',index,id,name,arguments:JSON.stringify(args)});
const tools = (...calls)=>[...calls,{kind:'finishReason',reason:'tool_calls'},{kind:'done'}];
const stop = [{kind:'token',delta:'检查结果。'},{kind:'finishReason',reason:'stop'},{kind:'done'}];
const write = part(0,'w','write_file',{path:'sum.mjs',content:fixed});
const check = part(0,'v','bash',{command});

/** 工具适配器只接受本例三种操作。断言通过真实文件、进程及下一轮收到的消息核对。 */
async function fixture(t, extra = {}) {
  const root=await mkdtemp(join(tmpdir(),'ol-rounds-'));
  t.after(()=>rm(root,{recursive:true,force:true}));
  const file=join(root,'sum.mjs');
  await writeFile(file,initial);
  await writeFile(join(root,'sum.test.mjs'),"import sum from './sum.mjs';import assert from 'node:assert/strict';import test from 'node:test';test('sum',()=>assert.equal(sum(2,3),5));");
  const session={id:'rounds'},run={session,mode:'agent'}, actions=[],requests=[];
  const runtime=runtimeFor({session,root,prompt:`执行 \`${command}\`。`,origin:'interactive'},
    {live:()=>true,stop:async()=>({ok:true}),notify:()=>{},succeeded:(_,r)=>r.ok,...extra});
  runtime.bind(run);
  let release;
  const secondRead = new Promise(resolve=>{release=resolve;});
  const completed=[];
  async function perform(call) {
    actions.push(call.type);
    if(call.type==='bash') {
      assert.equal(call.command,command);
      const p=spawnSync(process.execPath,['--test','sum.test.mjs'],{cwd:root,encoding:'utf8',timeout:10000,env:{PATH:process.env.PATH}});
      assert.equal(p.status,0,p.stdout);
      return {ok:true,exitCode:p.status,combined:p.stdout,content:p.stdout};
    }
    assert.equal(call.path,'sum.mjs');
    if(call.type==='read_file') {
      const content=await readFile(file,'utf8');
      if(call.order===1) {
        let timer;
        const stalled=new Promise((_,reject)=>{timer=setTimeout(()=>reject(Error('第二次读取未获调度')),1500);});
        try { await Promise.race([secondRead,stalled]); } finally { clearTimeout(timer); }
      }
      completed.push(call.order);
      if(call.order===2) release();
      return {ok:true,content};
    }
    if(completed.includes(2)) assert.deepEqual(completed,[2,1]);
    assert.equal(call.type,'write_file');
    await writeFile(file,call.content);
    return {ok:true,mutated:true,content:'saved'};
  }
  const drive=(frames,authorize=async()=>true)=>runtime.drive(run,{
    maxRounds:8,authorize,perform,
    async model(messages){requests.push(structuredClone(messages));return frames.shift() ?? stop;}
  });
  return {drive,runtime,actions,requests,file,completed,run,perform,root};
}

test('写入后回执缺失或未完成，日记先保留未知，重建运行时不重复落盘',async t=>{
  for (const lost of [undefined,{completed:false},{ok:true,completed:false,mutated:true}]) {
    const {run,root,file,perform,actions}=await fixture(t);
    const records=[];
    let pending=false;
    const journal=createJournal(async (_, {request})=>{
      records.push(request);
      if(request.op==='sync_ledger') return {seq:request.expectedSeq,runId:'test',generation:1,pending};
      if(request.op==='receipt') pending=request.data.reason==='RESULT_UNKNOWN';
      return {seq:(request.expectedSeq||0)+1,runId:'test',generation:1,pending};
    });
    const start=async()=>{
      const runtime=runtimeFor({session:run.session,root,prompt:'修改',origin:'interactive'},
        {journal,live:()=>true,stop:async()=>({ok:true}),notify(){},succeeded:(_,r)=>r?.ok});
      runtime.bind(run);
      const result=await runtime.drive(run,{maxRounds:2,model:()=>tools(write),authorize:()=>true,
        perform:async call=>{await perform(call);return lost;}});
      await runtime.finish();
      return result;
    };
    assert.equal((await start()).reason,'RESULT_UNKNOWN');
    assert.deepEqual(records.filter(r=>r.op!=='sync_ledger').map(r=>r.op),['recover','begin','intent','receipt']);
    assert.equal(records.at(-1).data.reason,'RESULT_UNKNOWN');
    assert.equal(records.at(-1).data.ok,false);
    await assert.rejects(start(),/RESULT_UNKNOWN/);
    assert.equal(await readFile(file,'utf8'),fixed);
    assert.deepEqual(actions,['write_file']);
  }
});

test('停止后模型空流、请求拒绝或迭代中断均按取消收尾，未取消仍报错',async t=>{
  for (const cancel of [true,false]) for (const mode of ['empty','reject','stream']) {
    const {runtime,run,actions,perform}=await fixture(t);
    const attempt=runtime.drive(run,{maxRounds:1,authorize:()=>true,perform,model:async()=>{
      if(mode==='stream') return (async function*(){yield write;if(cancel)runtime.cancel();throw Error('aborted');})();
      if(cancel)runtime.cancel();
      if(mode==='reject') throw Error('aborted');
      return [];
    }});
    if(cancel) assert.equal((await attempt).reason,'CANCELLED');
    else await assert.rejects(attempt,mode==='empty'?/STREAM_INCOMPLETE/:/aborted/);
    assert.deepEqual(actions,[]);
  }
});

test('独立读写后运行真实 Node，回填顺序与文件一致',async t=>{
  const {drive,actions,requests,file}=await fixture(t);
  const result=await drive([tools(part(0,'r','read_file',{path:'sum.mjs'})),tools(write),tools(check),stop]);
  assert.equal(result.outcome,'success');
  assert.deepEqual(actions,['read_file','write_file','bash']);
  assert.equal(requests.length,4);
  const results=requests.at(-1).filter(m=>m.role==='tool');
  assert.deepEqual(results.map(r=>r.tool_call_id),['r','w','v']);
  assert.equal(results[0].content,initial);
  assert.equal(await readFile(file,'utf8'),fixed);
});

test('读请求逆序结束仍按调用次序回填，不与后面的写入重叠',async t=>{
  const {drive,actions,requests,completed}=await fixture(t);
  const batch=tools(part(0,'a','read_file',{path:'sum.mjs',order:1}),part(1,'b','read_file',{path:'sum.mjs',order:2}),{...write,index:2});
  await drive([batch,tools(check),stop]);
  assert.deepEqual(completed,[2,1]);
  assert.deepEqual(actions,['read_file','read_file','write_file','bash']);
  assert.deepEqual(requests[1].filter(m=>m.role==='tool').map(m=>m.tool_call_id),['a','b','w']);
});

test('第二次写入使先前 Node 结果过期',async t=>{
  const {drive,actions}=await fixture(t);
  const result=await drive([tools(write),tools(check),tools(part(0,'w2','write_file',{path:'sum.mjs',content:initial})),stop]);
  assert.equal(result.reason,'CHECK_STALE');
  assert.deepEqual(actions,['write_file','bash','write_file']);
});

test('拒绝和审批时取消均不执行，不再次请求模型',async t=>{
  for(const cancel of [false,true]) {
    const {drive,runtime,actions,requests}=await fixture(t);
    const result=await drive([tools(write)],async()=>{if(cancel)runtime.cancel();return cancel;});
    assert.equal(result.reason,cancel?'CANCELLED':'USER_DENIED');
    assert.deepEqual(actions,[]);assert.equal(requests.length,1);
  }
});

test('插话在下一轮并入一次，末轮插话再开一轮并保留上一段答复',async t=>{
  const queue=[];
  const published=[], ids=[], requests=[];
  const {run,root}=await fixture(t,{steering:()=>queue.splice(0),publish:(text)=>published.push(text)});
  run.config={requestId:'req_first'};
  const runtime=runtimeFor({session:run.session,root,prompt:'解释',origin:'interactive'},
    {live:()=>true,stop:async()=>({ok:true}),notify(){},succeeded:()=>true,
     steering:()=>queue.splice(0),publish:text=>published.push(text)});
  runtime.bind(run);
  let round=0;
  const result=await runtime.drive(run,{maxRounds:4,authorize:async()=>true,perform:async()=>assert.fail('no tools'),
    async model(messages,signal,config){
      requests.push(structuredClone(messages)); ids.push(config?.requestId); round++;
      if(round===1){ queue.push({content:'[MICHAEL_USER_STEERING]\n\n插话'}); return stop; }
      if(round===2){ queue.push({content:'[MICHAEL_USER_STEERING]\n\n再插一句'}); return stop; }
      return [{kind:'token',delta:'第三段'},{kind:'finishReason',reason:'stop'},{kind:'done'}];
    }});
  // 末轮答复后到达的插话必须补一轮，否则这一轮就是最后一次模型调用，消息被静默丢掉。
  assert.equal(round,3);
  assert.equal(result.text,'第三段');
  assert.deepEqual(published,['检查结果。','检查结果。']);
  assert.equal(requests[1].filter(m=>m.role==='user').map(m=>m.content).join('\n').split('插话').length-1,1);
  assert.equal(requests[2].filter(m=>m.role==='user').map(m=>m.content).join('\n').includes('再插一句'),true);
  // 同一轮的多轮模型请求必须各有编号，否则取消会打到已结束的请求上。
  assert.equal(new Set(ids).size,3);
  assert.equal(ids[0],'req_first');
  assert.equal(run.session._reqId,ids[2]);
});

test('残片、变号、重放和缺终止都不能触发写入',async t=>{
  for(const batch of [tools(write,{...write,index:1,id:'x',arguments:'{'}),tools(write,{...write,id:'x',name:'',arguments:''}),tools(write,{...write,index:1}),tools(write).slice(0,-1)]) {
    const {drive,actions,file}=await fixture(t);
    await assert.rejects(drive([batch]),/TOOL_CALL|STREAM/);
    assert.deepEqual(actions,[]);assert.equal(await readFile(file,'utf8'),initial);
  }
});

const npmPass = {ok:true,exitCode:0,combined:'ℹ tests 1\nℹ pass 1\nℹ fail 0',content:'ℹ tests 1\nℹ pass 1\nℹ fail 0'};
const npmCheck = part(0,'n','bash',{command:'npm test'});

test('场景1：首条消息要求运行 `npm test`，0次执行拒绝完成',async t=>{
  const {root}=await fixture(t);
  const session={id:'s1'},run={session,mode:'agent'}, calls=[];
  const runtime=runtimeFor({session,root,prompt:'修改说明并运行 `npm test`',origin:'interactive'},
    {live:()=>true,stop:async()=>({ok:true}),notify(){},succeeded:(_,r)=>r.ok});
  runtime.bind(run);
  const result=await runtime.drive(run,{maxRounds:4,authorize:async()=>true,
    perform:async call=>{calls.push(call);return npmPass;},
    model:async()=>stop});
  assert.equal(result.outcome,'incomplete');
  assert.equal(result.reason,'CHECK_MISSING');
  assert.equal(calls.length,0);
});

test('场景2：运行开始时插话要求运行 `npm test`，0次拒绝完成、执行通过后允许完成',async t=>{
  for (const runCheck of [false,true]) {
    const {root}=await fixture(t);
    const queue=[{content:'[MICHAEL_USER_STEERING]\n\n再运行 `npm test`'}];
    const session={id:`s2-${runCheck}`},run={session,mode:'agent'}, cmds=[];
    const runtime=runtimeFor({session,root,prompt:'修改 sum.mjs',origin:'interactive'},
      {live:()=>true,stop:async()=>({ok:true}),notify(){},succeeded:(_,r)=>r.ok,
       steering:()=>queue.splice(0)});
    runtime.bind(run);
    let round=0;
    const result=await runtime.drive(run,{maxRounds:5,authorize:async()=>true,
      perform:async call=>{cmds.push(call.command);return npmPass;},
      model:async()=>{
        round++;
        if (runCheck && round===1) return tools(npmCheck);
        return stop;
      }});
    assert.equal(run._goalRev,1);
    if (!runCheck) {
      assert.equal(result.outcome,'incomplete');
      assert.equal(result.reason,'CHECK_MISSING');
      assert.deepEqual(cmds,[]);
    } else {
      assert.equal(result.outcome,'success');
      assert.equal(result.reason,null);
      assert.deepEqual(cmds,['npm test']);
    }
  }
});

test('场景3：模型回复/工具执行过程中插话要求运行 `npm test`，0次拒绝完成、执行通过后允许完成',async t=>{
  for (const runCheck of [false,true]) {
    const {root}=await fixture(t);
    const queue=[];
    const session={id:`s3-${runCheck}`},run={session,mode:'agent'}, cmds=[];
    const runtime=runtimeFor({session,root,prompt:`修改 sum.mjs 并运行 \`${command}\``,origin:'interactive'},
      {live:()=>true,stop:async()=>({ok:true}),notify(){},succeeded:(_,r)=>r.ok,
       steering:()=>queue.splice(0)});
    runtime.bind(run);
    let round=0;
    const result=await runtime.drive(run,{maxRounds:6,authorize:async()=>true,
      perform:async call=>{
        cmds.push(call.command);
        if (call.command===command) {
          const p=spawnSync(process.execPath,['--test','sum.test.mjs'],{cwd:root,encoding:'utf8',timeout:10000,env:{PATH:process.env.PATH}});
          return {ok:p.status===0,exitCode:p.status,combined:p.stdout,content:p.stdout};
        }
        if (call.type==='write_file') { await writeFile(join(root,'sum.mjs'),fixed); return {ok:true,mutated:true,content:'saved'}; }
        return npmPass;
      },
      model:async()=>{
        round++;
        if (round===1) return tools(write);
        if (round===2) return tools(check);
        if (round===3) { queue.push({content:'[MICHAEL_USER_STEERING]\n\n请再运行 `npm test` 并确认通过'}); return stop; }
        if (runCheck && round===4) return tools(npmCheck);
        return stop;
      }});
    assert.equal(run._goalRev,1);
    if (!runCheck) {
      assert.equal(result.outcome,'incomplete');
      assert.equal(result.reason,'CHECK_MISSING');
      assert.equal(cmds.includes('npm test'),false);
    } else {
      assert.equal(result.outcome,'success');
      assert.equal(result.reason,null);
      assert.equal(cmds.includes('npm test'),true);
    }
  }
});

test('场景4：插话仅要求补充解释，0次额外测试允许正常完成',async t=>{
  const {root}=await fixture(t);
  const queue=[];
  const session={id:'s4'},run={session,mode:'agent'}, cmds=[];
  const runtime=runtimeFor({session,root,prompt:'解释 sum.mjs 的作用',origin:'interactive'},
    {live:()=>true,stop:async()=>({ok:true}),notify(){},succeeded:(_,r)=>r.ok,
     steering:()=>queue.splice(0)});
  runtime.bind(run);
  let round=0;
  const result=await runtime.drive(run,{maxRounds:4,authorize:async()=>true,
    perform:async call=>{cmds.push(call);return npmPass;},
    model:async()=>{
      round++;
      if (round===1) {
        queue.push({content:'[MICHAEL_USER_STEERING]\n\n补充说明：只解释一下实现原理，不需要运行测试'});
        queue.push({content:'后台通知：索引完成',notice:true});
        return stop;
      }
      return [{kind:'token',delta:'补充解释完成。'},{kind:'finishReason',reason:'stop'},{kind:'done'}];
    }});
  assert.equal(round,2);
  assert.equal(run._goalRev,0);
  assert.equal(result.outcome,'success');
  assert.equal(result.reason,null);
  assert.deepEqual(cmds,[]);
});

function createDiskJournal(dbPath) {
  const load = () => { try { return JSON.parse(readFileSync(dbPath,'utf8')); } catch { return {runs:{}}; } };
  const save = db => writeFileSync(dbPath, JSON.stringify(db));
  return owner => createJournal(async (_, {request={}}) => {
    const db = load();
    const key = `${request.root}\0${request.sessionId}`;
    const list = db.runs[key] ||= [];
    const latest = list.at(-1) || null;
    if (request.op === 'recover') {
      if (!latest) return {pending:false,goalRev:0,ledger:null};
      const step = latest.steps.find(s => s.state==='intent' || s.state==='unknown') || null;
      const pending = Boolean(step) || latest.state==='cancelling' || latest.state==='reconcile';
      return {pending,canAbandon:pending&&latest.owner!==owner,runId:latest.runId,generation:latest.generation,
        seq:latest.seq,changeRev:latest.changeRev,goalRev:latest.goalRev,state:latest.state,outcome:latest.outcome,
        reason:latest.reason,stepId:step?step.stepId:null,ledger:latest.ledger?structuredClone(latest.ledger):null};
    }
    if (request.op === 'begin') {
      if (latest && (latest.steps.some(s=>s.state==='intent'||s.state==='unknown') || latest.state==='reconcile')) throw new Error('RESULT_UNKNOWN');
      const generation = (latest?.generation||0)+1;
      const entry = {runId:`r${generation}`,generation,owner,seq:1,changeRev:0,goalRev:0,state:'running',outcome:null,reason:null,steps:[],ledger:null};
      list.push(entry); save(db);
      return {pending:false,runId:entry.runId,generation,seq:1,changeRev:0};
    }
    if (!latest || latest.runId!==request.runId || latest.generation!==request.generation) throw new Error('STALE_GENERATION');
    if (request.op === 'reconcile_step') {
      const {stepId,resolution,mutated,reason} = request.data||{};
      const step = latest.steps.find(s=>s.stepId===String(stepId)&&(s.state==='unknown'||s.state==='intent'));
      if (!step) throw new Error('STEP_NOT_FOUND');
      if (resolution!=='needs_user') {
        step.state='received';
        if (mutated===true) latest.changeRev+=1;
        if (!latest.steps.some(s=>s.state==='unknown'||s.state==='intent')) {
          latest.state='terminal'; latest.outcome='incomplete'; latest.reason=reason||'CHECK_STALE';
        }
      }
      save(db);
      return {pending:latest.state==='reconcile',runId:latest.runId,generation:latest.generation,seq:latest.seq,
        changeRev:latest.changeRev,goalRev:latest.goalRev,state:latest.state,ledger:latest.ledger?structuredClone(latest.ledger):null};
    }
    if (latest.owner!==owner) throw new Error('STALE_GENERATION');
    if (request.expectedSeq!==latest.seq) throw new Error('STALE_SEQUENCE');
    if (request.op === 'sync_ledger') {
      const d = request.data||{};
      latest.goalRev = Number.isSafeInteger(d.goalRev)?d.goalRev:latest.goalRev;
      latest.ledger = {taskId:d.taskId,goalRev:d.goalRev,baselineRev:d.baselineRev,workState:d.workState,
        verdict:d.verdict,reason:d.reason,checks:structuredClone(d.checks||[]),evidence:structuredClone(d.evidence||[])};
      save(db);
      return {pending:latest.state==='reconcile',runId:latest.runId,generation:latest.generation,seq:latest.seq,
        changeRev:latest.changeRev,goalRev:latest.goalRev,ledger:structuredClone(latest.ledger)};
    }
    latest.seq += 1;
    if (request.op==='intent') latest.steps.push({stepId:String(request.data.stepId),effect:request.data.effect,state:'intent'});
    else if (request.op==='receipt') {
      const step = latest.steps.find(s=>s.stepId===String(request.data.stepId)&&s.state==='intent');
      const unknown = request.data.attempted && (request.data.mutated==null || request.data.reason==='RESULT_UNKNOWN');
      const workspaceMutated = request.data.workspaceMutated===undefined ? request.data.mutated===true : request.data.workspaceMutated===true;
      if (workspaceMutated) latest.changeRev+=1;
      if (step) step.state=unknown?'unknown':'received';
      if (unknown) { latest.state='reconcile'; latest.reason='RESULT_UNKNOWN'; }
    } else if (request.op==='finish') {
      latest.state='terminal'; latest.outcome=request.data.outcome; latest.reason=request.data.reason??null;
    }
    save(db);
    return {pending:latest.state==='reconcile'||latest.steps.some(s=>s.state==='intent'||s.state==='unknown'),
      runId:latest.runId,generation:latest.generation,seq:latest.seq,changeRev:latest.changeRev,goalRev:latest.goalRev};
  });
}

test('dist A11/A12 重启恢复4场景：改后未验、插话追加、写后缺回执核查、已完成不误拦',async t=>{
  const root = await mkdtemp(join(tmpdir(),'ol-dist-recover-'));
  t.after(()=>rm(root,{recursive:true,force:true}));
  await writeFile(join(root,'sum.mjs'),initial);
  await writeFile(join(root,'sum.test.mjs'),"import sum from './sum.mjs';import assert from 'node:assert/strict';import test from 'node:test';test('sum',()=>assert.equal(sum(2,3),5));");
  const runCheck = () => {
    const p=spawnSync(process.execPath,['--test','sum.test.mjs'],{cwd:root,encoding:'utf8',timeout:10000,env:{PATH:process.env.PATH}});
    return {ok:p.status===0,exitCode:p.status,combined:p.stdout,content:p.stdout};
  };

  // 场景 1：改后未验 → 中断 → 重启恢复拒绝完成，补跑真实测试后放行
  {
    const db=createDiskJournal(join(root,'db1.json'));
    const s1={id:'d1'}, r1={session:s1,mode:'agent'};
    const rt1=runtimeFor({session:s1,root,prompt:'修改 sum.mjs',origin:'interactive'},
      {journal:db('o1'),live:()=>true,stop:async()=>({ok:true}),notify(){},succeeded:(_,r)=>r?.ok});
    rt1.bind(r1);
    const res1=await rt1.drive(r1,{maxRounds:1,authorize:async()=>true,
      perform:async call=>{await writeFile(join(root,call.path),call.content);return {ok:true,mutated:true};},
      model:async()=>tools(write)});
    assert.equal(res1.reason,'ROUND_LIMIT');
    await rt1.finish();

    const s2={id:'d1'}, r2={session:s2,mode:'agent'};
    const rt2=runtimeFor({session:s2,root,prompt:'直接结束',origin:'interactive'},
      {journal:db('o2'),live:()=>true,stop:async()=>({ok:true}),notify(){},succeeded:(_,r)=>r?.ok});
    rt2.bind(r2);
    const res2=await rt2.drive(r2,{maxRounds:4,authorize:async()=>true,perform:async()=>assert.fail('no tools'),model:async()=>stop});
    assert.equal(res2.outcome,'incomplete');
    assert.equal(res2.reason,'CHECK_MISSING');

    const s3={id:'d1'}, r3={session:s3,mode:'agent'};
    const rt3=runtimeFor({session:s3,root,prompt:'补跑验证',origin:'interactive'},
      {journal:db('o3'),live:()=>true,stop:async()=>({ok:true}),notify(){},succeeded:(_,r)=>r?.ok});
    rt3.bind(r3);
    let n=0;
    const res3=await rt3.drive(r3,{maxRounds:4,authorize:async()=>true,perform:async()=>runCheck(),model:async()=>(++n===1?tools(check):stop)});
    assert.equal(res3.outcome,'success');
    await rt3.finish();
  }

  // 场景 2：插话追加 `npm test` → 中断 → 重启恢复保留 goalRev 与 npm test 必检项
  {
    const db=createDiskJournal(join(root,'db2.json'));
    const q=[{content:'[MICHAEL_USER_STEERING]\n\n再运行 `npm test`'}];
    const s1={id:'d2'}, r1={session:s1,mode:'agent'};
    const rt1=runtimeFor({session:s1,root,prompt:'修改 sum.mjs',origin:'interactive'},
      {journal:db('o1'),live:()=>true,stop:async()=>({ok:true}),notify(){},succeeded:(_,r)=>r?.ok,steering:()=>q.splice(0)});
    rt1.bind(r1);
    const res1=await rt1.drive(r1,{maxRounds:1,authorize:async()=>true,perform:async()=>assert.fail('no tools'),model:async()=>stop});
    assert.equal(res1.reason,'ROUND_LIMIT');
    assert.equal(r1._goalRev,1);
    await rt1.finish();

    const s2={id:'d2'}, r2={session:s2,mode:'agent'};
    const rt2=runtimeFor({session:s2,root,prompt:'继续',origin:'interactive'},
      {journal:db('o2'),live:()=>true,stop:async()=>({ok:true}),notify(){},succeeded:(_,r)=>r?.ok});
    rt2.bind(r2);
    const res2=await rt2.drive(r2,{maxRounds:4,authorize:async()=>true,perform:async()=>assert.fail('no tools'),model:async()=>stop});
    assert.equal(r2._goalRev,1);
    assert.equal(res2.outcome,'incomplete');
    assert.equal(res2.reason,'CHECK_MISSING');

    const s3={id:'d2'}, r3={session:s3,mode:'agent'};
    const rt3=runtimeFor({session:s3,root,prompt:'执行 npm test',origin:'interactive'},
      {journal:db('o3'),live:()=>true,stop:async()=>({ok:true}),notify(){},succeeded:(_,r)=>r?.ok});
    rt3.bind(r3);
    let n=0;
    const res3=await rt3.drive(r3,{maxRounds:4,authorize:async()=>true,perform:async()=>npmPass,model:async()=>(++n===1?tools(npmCheck):stop)});
    assert.equal(res3.outcome,'success');
    await rt3.finish();
  }

  // 场景 3：写入后缺回执中断 → 重启不重放写工具（实际写入=1），reconcileStep('verified_applied') 后旧证据失效
  {
    const db=createDiskJournal(join(root,'db3.json'));
    let writes=0;
    const s1={id:'d3'}, r1={session:s1,mode:'agent'};
    const rt1=runtimeFor({session:s1,root,prompt:'先验基线再写入',origin:'interactive'},
      {journal:db('o1'),live:()=>true,stop:async()=>({ok:true}),notify(){},succeeded:(_,r)=>r?.ok});
    rt1.bind(r1);
    let n=0;
    const res1=await rt1.drive(r1,{maxRounds:4,authorize:async()=>true,
      perform:async call=>{
        if (call.type==='bash') return runCheck();
        writes++;
        await writeFile(join(root,call.path),initial);
        return {ok:true,completed:false};
      },
      model:async()=>(++n===1?tools(check):tools(part(0,'w_lost','write_file',{path:'sum.mjs',content:initial})))});
    assert.equal(res1.reason,'RESULT_UNKNOWN');
    assert.equal(writes,1);

    const s2={id:'d3'}, r2={session:s2,mode:'agent'};
    const rt2=runtimeFor({session:s2,root,prompt:'继续',origin:'interactive'},
      {journal:db('o2'),live:()=>true,stop:async()=>({ok:true}),notify(){},succeeded:(_,r)=>r?.ok});
    rt2.bind(r2);
    await assert.rejects(rt2.drive(r2,{maxRounds:2,authorize:async()=>true,
      perform:async()=>{writes++;return {ok:true,mutated:true};},model:async()=>tools(write)}),/RESULT_UNKNOWN/);
    assert.equal(writes,1);

    const rec=await rt2.reconcileStep({resolution:'verified_applied',mutated:true});
    assert.equal(rec.pending,false);
    assert.equal(rec.changeRev,1);
    assert.equal(rt2.verdict(r2).reason,'CHECK_STALE');
  }

  // 场景 4：已完成任务重开新对话不误拦
  {
    const db=createDiskJournal(join(root,'db4.json'));
    const s1={id:'d4'}, r1={session:s1,mode:'agent'};
    const rt1=runtimeFor({session:s1,root,prompt:`修改并运行 \`${command}\``,origin:'interactive'},
      {journal:db('o1'),live:()=>true,stop:async()=>({ok:true}),notify(){},succeeded:(_,r)=>r?.ok});
    rt1.bind(r1);
    let n=0;
    const res1=await rt1.drive(r1,{maxRounds:4,authorize:async()=>true,
      perform:async call=>{
        if (call.type==='bash') return runCheck();
        await writeFile(join(root,call.path),call.content);
        return {ok:true,mutated:true};
      },
      model:async()=>(++n===1?tools(write):n===2?tools(check):stop)});
    assert.equal(res1.outcome,'success');
    await rt1.finish();

    const s2={id:'d4'}, r2={session:s2,mode:'agent'};
    const rt2=runtimeFor({session:s2,root,prompt:'只解释实现',origin:'interactive'},
      {journal:db('o2'),live:()=>true,stop:async()=>({ok:true}),notify(){},succeeded:(_,r)=>r?.ok});
    rt2.bind(r2);
    const res2=await rt2.drive(r2,{maxRounds:2,authorize:async()=>true,perform:async()=>assert.fail('no tools'),model:async()=>stop});
    assert.equal(res2.outcome,'success');
    assert.equal(res2.reason,null);
  }
});

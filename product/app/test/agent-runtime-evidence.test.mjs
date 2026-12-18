import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, rmSync, readFileSync, writeFileSync, symlinkSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
const contextHostSource = readFileSync(
  new URL('../../../design/archive/legacy-frontend-patch/scripts/ol_context_wave3.js', import.meta.url),
  'utf8',
).replaceAll("from './agent/", `from '${new URL('../../release/frontend/agent/', import.meta.url).href}`);
const { createContextHost } = await import(`data:text/javascript;base64,${Buffer.from(contextHostSource).toString('base64')}`);
import { createLedger } from '../../release/frontend/agent/decision.js';
import { createJournal } from '../../release/frontend/agent/journal.js';
import { runtimeFor } from '../../release/frontend/agent/runtime.js';
import { inspectReceipt, requiredChecks, isWriting, isCommand, keepsEvidence, extractSteerText, goalUpdate, goalRequiresInteraction, callRequiresInteraction, workspaceMutationFor } from '../../release/frontend/agent/evidence.js';

/** 使用实际会话宿主，按工具返回顺序观察任务可见状态。 */
async function sessionCase(check, onStop = () => ({ok:true}), typed='修正 sum.mjs 并运行 `node --test sum.test.mjs`', overrides={}) {
  const session = {id:'case1',project:'/project',memory:[]};
  const run = {session,mode:'agent'};
  const host = createContextHost({request:async (_,e)=>e.event==='Stop'?onStop(e):{ok:true},
    setting:()=>undefined, memoryEnabled:()=>false, refreshSettings:async()=>{}, invoke:async()=>({}),
    toolName:c=>c.type, succeeded:(_,r)=>r.ok===true,notify:()=>{},...overrides});
  await host.run({session,root:session.project,config:{},typed},async()=>{
    host.bind(run);
    const step=(call,r)=>host.tool({},call,session.project,run,async()=>r);
    const edit=()=>step({type:'edit',path:'sum.mjs'},{ok:true,mutated:true});
    const verify=(r,command='node --test sum.test.mjs')=>step({type:'cmd',command},r);
    await check({host,run,session,step,edit,verify});
  });
}
const pass={ok:true,exitCode:0,content:'ℹ tests 1\nℹ pass 1\nℹ fail 0'};

// 修复再验：仅语法通过和另外一组绿灯，不能证明原来报错的行为已经恢复。
test('修复任务：原场景复验及回归缺一不可，重新写入后证据作废', async () => {
  await sessionCase(async ({host,run,edit,verify})=>{
    const close=()=>host.acceptance(run,{id:'repair'},{allow:true});
    await verify({ok:false,exitCode:1,content:'1 failed'});
    await edit();
    await verify({ok:true,exitCode:0},'node --check sum.mjs');
    assert.equal(close().allow,false);
    assert.match(close().feedback,/原场景/);
    await verify({...pass,content:'8 passed'},'node --test account.test.mjs');
    const stop=await host.beforeStop(run);
    assert.equal(stop.action,'continue');
    assert.match(stop.content,/原场景/);
    assert.doesNotMatch(stop.content,/语法检查/);
    await verify(pass);
    assert.match(close().feedback,/回归/);
    await verify({...pass,content:'2 passed'});
    assert.equal(close().allow,true);
    assert.equal((await host.beforeStop(run)).outcome,'success');
    await edit();
    assert.equal(close().reason,'CHECK_STALE');
    await verify(pass,'npm test');
    assert.equal(close().allow,false);
  },undefined,'请修复 sum 的负数计算报错');
});

// 插话后重开不能把修复降级为普通任务，也不能把无证据的自报当作有效回执。
test('修复任务：插话与账本恢复保留原场景，无法复验时明确未完成', async () => {
  await sessionCase(async ({host,run,edit,verify})=>{
    assert.equal(host.steer(run,[{text:'只排查，不要修复'}]).changed,false);
    assert.equal(host.steer(run,[{text:'现在修复这个 bug'}]).changed,true);
    await verify({ok:false,exitCode:1,content:'1 failed'});
    await edit();
    await verify({...pass,content:'12 passed'},'node --test other.test.mjs');
    const resumed=createLedger('继续','/project',{initialSnapshot:host.ledgerSnapshot(run)});
    assert.equal(resumed.verdict().verification,'unverified');
    resumed.record(resumed.start(),inspectReceipt({type:'cmd',command:'node --test sum.test.mjs'},{...pass,content:'2 passed'},'/project'),false);
    assert.equal(resumed.verdict().verification,'verified');
    assert.equal(createLedger('继续','/project',{initialSnapshot:resumed.snapshot()}).verdict().verification,'verified');
    for (let i=0;i<2;i++) assert.equal((await host.beforeStop(run)).action,'continue');
    const refusal=await host.beforeStop(run);
    assert.equal(refusal.outcome,'incomplete');
    assert.match(refusal.content,/阻塞/);
  },undefined,'请分析 sum 的问题');
});

// 变更目标后，旧失败或旧必检项即使在新修订重跑，也不能冒充新的故障场景。
for (const source of ['原失败', '定向命令']) {
  test(`修复目标切换：${source}不可跨目标复用，普通重验和恢复保留当前目标`, async () => {
    const cmdA='node --test sum.test.mjs', cmdB='node --test login.test.mjs';
    const green={...pass,content:'2 passed'};
    const red={ok:false,exitCode:1,content:'1 failed'};
    await sessionCase(async ({host,run,edit,verify})=>{
      if (source==='原失败') await verify(red,cmdA);
      await edit();
      await verify(green,cmdA);
      assert.equal(host.acceptance(run,{id:'A'},{allow:true}).allow,true);
      host.steer(run,[{text:'重新验证'}]);
      await verify(green,cmdA);
      assert.equal(host.acceptance(run,{id:'A'},{allow:true}).allow,true);
      host.steer(run,[{text:'改修 B 的登录失败'}]);
      await edit();
      await verify(green,cmdA);
      const restored=createLedger('继续','/project',{initialSnapshot:host.ledgerSnapshot(run)});
      assert.equal(host.acceptance(run,{id:'B'},{allow:true}).allow,false);
      assert.equal(restored.verdict().verification,'unverified');
      await verify(red,cmdB);
      await verify(green,cmdB);
      assert.equal(host.acceptance(run,{id:'B'},{allow:true}).allow,false,'修复写入前的重跑不能充当写入后的复验');
      await edit();
      await verify(green,cmdA);
      assert.equal(host.acceptance(run,{id:'B'},{allow:true}).allow,false);
      await verify(green,cmdB);
      assert.equal((await host.beforeStop(run)).outcome,'success');
    },undefined,source==='原失败'?'修复 A':'修复 A 并运行 `node --test sum.test.mjs`');
  });
}

// “不要修改界面”仅限制修复范围；按钮名称里的 Fix 没有修复含义。
for (const [typed,allowed] of [['修复登录失败，不要修改界面',false],['新增一个名为 Fix 的按钮',true]]) {
  test(`修复语义：${typed}`,()=>sessionCase(async ({host,run,edit,verify})=>{
    await edit();
    await verify({ok:true,exitCode:0},'node --check sum.mjs');
    assert.equal(host.acceptance(run,{id:'1'},{allow:true}).allow,allowed);
  },undefined,typed));
}

// 天气卡片：临时 HTML 在交付前已清理，普通命令的 exit 0 不能代替真实文件验证。
test('天气卡片：收尾按当前成品验收，重写、混改或必检项未通过不得沿用', async () => {
  const file={path:'图像/天气.png',sha256:'a'.repeat(64),bytes:7433928,width:2160,height:2880};
  const verified={status:'verified',files:[file]};
  let reply=verified;
  const calls=[];
  const invoke=async (name,args)=>{
    if(name!=='agent_artifact_probe') return {};
    calls.push(args.action);
    if(args.action==='begin') return {token:'baseline'};
    assert.equal(args.token,'baseline');
    return reply;
  };
  await sessionCase(async ({host,run,step})=>{
    await step({type:'write',path:'temp.html'},{ok:true,mutated:true});
    for(const command of ['render temp.html','export-image','rm temp.html','sips -g format 图像/天气.png','python3 -c "im.verify()"'])
      await step({type:'cmd',command},{ok:true,exitCode:0,changedFiles:/^(render|export|rm)/.test(command)?1:0});
    const stop=await host.beforeStop(run);
    assert.equal(stop.outcome,'success',stop.content);
    assert.deepEqual(calls,['begin','verify']);
    const snap=host.ledgerSnapshot(run);
    assert.equal(snap.changeRev,4);
    assert.equal(snap.evidence[0].facts.kind,'artifact');
    assert.equal(snap.evidence[0].facts.files[0].sha256,file.sha256);
    reply={status:'invalid',problem:file.path};
    assert.equal((await host.beforeStop(run)).reason,'ARTIFACT_MISMATCH');
    reply=verified;
    assert.equal((await host.beforeStop(run)).outcome,'success');
    await step({type:'edit',path:'app.js'},{ok:true,mutated:true});
    for(reply of [{status:'mixed'},{status:'empty'},{status:'verified',files:[]},{status:'unavailable'}]) {
      assert.ok((await host.beforeStop(run)).reason);
    }
  },undefined,'生成一张天气卡片',{invoke});
  assert.equal(calls.at(-1),'release');
  reply=verified;
  await sessionCase(async ({host,run,step,verify})=>{
    await step({type:'cmd',command:'render'},{ok:true,changedFiles:1});
    assert.equal((await host.beforeStop(run)).reason,'CHECK_MISSING');
    await verify({ok:false,exitCode:1},'npm test');
    assert.equal((await host.beforeStop(run)).reason,'TEST_FAILED');
    await verify(pass,'npm test');
    assert.equal((await host.beforeStop(run)).outcome,'success');
  },undefined,'生成一张天气卡片并运行 `npm test`',{invoke});
});

test('解释命令不要求运行',()=>{
  assert.equal(requiredChecks('只解释 `npm test` 命令，请勿执行','/work').size,0);
  return sessionCase(async ({host,run})=>{
    assert.equal((await host.beforeStop(run)).outcome,'success');
  },undefined,'只解释 `npm test` 命令，请勿执行');
});

test('Rust 主套件和文档套件合并统计，失败仍优先',()=>{
  const call={type:'cmd',command:'cargo test'};
  assert.equal(inspectReceipt(call,{ok:true,code:0,content:'test result: ok. 1 passed; 0 failed;\nDoc-tests\ntest result: ok. 0 passed; 0 failed;'},'/work').reason,null);
  assert.equal(inspectReceipt(call,{ok:true,code:0,content:'test result: FAILED. 1 passed; 1 failed;\nDoc-tests\ntest result: ok. 0 passed; 0 failed;'},'/work').reason,'TEST_FAILED');
  assert.equal(inspectReceipt(call,{ok:true,code:0,content:'test result: ok. 0 passed; 0 failed;\nDoc-tests\ntest result: ok. 0 passed; 0 failed;'},'/work').reason,'EMPTY_SUITE');
});

test('写入丢失回执后阻止再次执行，日记保留未知状态',async()=>{
  const records=[];
  let seq=0;
  const invoke=async (op,{request}={})=>{
    if(op==='rea_module_state' || op==='agent_artifact_probe') return {};
    records.push(request);
    if(request.op==='recover') return {seq:0,generation:1,runId:'x',pending:false};
    if(request.op==='begin') { seq=1; return {seq,generation:1,runId:'x',pending:false}; }
    if(request.op==='sync_ledger') return {seq,generation:1,runId:'x',pending:false,ledger:request.data};
    seq++;
    return {seq,generation:1,runId:'x',pending:false};
  };
  await sessionCase(async ({host,run,session,edit})=>{
    await assert.rejects(host.tool({}, {type:'edit',path:'sum.mjs'},session.project,run,async()=>{throw Error('lost');}),/lost/);
    await assert.rejects(edit(),/RESULT_UNKNOWN/);
  },undefined,'修改', {recordRuns:true,invoke});
  assert.deepEqual(records.filter(r=>r.op!=='sync_ledger').map(r=>r.op),['recover','begin','intent','receipt']);
  assert.equal(records.at(-1).data.reason,'RESULT_UNKNOWN');
  assert.equal(records.at(-1).data.verification,'unverified');
});
test('停止之后才到的写入回执只记一次，保留实际变化且不恢复执行',async()=>{
  const records=[], warnings=[], summaries=[];
  let seq=0;
  const invoke=async (_, {request}={})=>{
    if(!request) return {};
    records.push(request);
    if(request.op==='recover') return {seq:0,generation:1,runId:'x',pending:false};
    if(request.op==='begin') { seq=1; return {seq,generation:1,runId:'x',pending:false}; }
    if(request.op==='sync_ledger') return {seq,generation:1,runId:'x',pending:false,ledger:request.data};
    seq++;
    return {seq,generation:1,runId:'x',pending:false};
  };
  await sessionCase(async ({host,run,session,edit})=>{
    const late=await host.tool({}, {type:'edit',path:'sum.mjs'},session.project,run,async()=>{
      host.cancel(session);
      return {ok:true,mutated:true};
    });
    assert.equal(late.cancelled,true);
    assert.equal(late.failure.attempted,true);
    assert.equal(late.mutated,true);
    assert.equal(host.acceptance(run,{id:'7'},null).reason,'CANCELLED');
    assert.equal((await host.beforeStop(run)).action,'cancel');
    await assert.rejects(edit(),/已取消/);
  },undefined,'编辑 sum.mjs',{recordRuns:true,invoke,notify:m=>warnings.push(m),summary:r=>summaries.push(r)});
  assert.deepEqual(records.filter(r=>r.op!=='sync_ledger').map(r=>r.op),['recover','begin','intent','cancel','receipt']);
  assert.equal(records.at(-1).data.mutated,true);
  assert.deepEqual(summaries[0].files,['sum.mjs']);
  assert.deepEqual(warnings,[]);
});

test('外层 exit 0 不洗掉测试框架明确失败',()=>sessionCase(async ({edit,verify})=>{
  await edit();
  const result=await verify({ok:true,exitCode:0,content:'FAILED (failures=2)\n0/2 passed'});
  assert.equal(result.ok,false);
  assert.equal(result.failure.code,'TEST_FAILED');
}));

test('回退后必须在原目录重跑原检查，即使用户没写命令',()=>sessionCase(async ({host,run,verify,step})=>{
  const close=()=>host.acceptance(run,{id:'7'},null);
  await verify({ok:false,exitCode:1,mutated:true,rolledBack:true,recheckRequired:true,content:'ℹ fail 3'});
  await verify(pass,'node --test other.test.mjs');
  assert.equal(close().reason,'CHECK_STALE');
  await step({type:'cmd',cwd:'other',command:'node --test sum.test.mjs'},pass);
  assert.equal(close().reason,'CHECK_STALE');
  await verify(pass);
  assert.equal(close().mark,'verified');
},undefined,'修正加法'));

test('完成请求与当前目标绑定，不能用其他目录、旧检查或连续勾选冲销失败',()=>sessionCase(async ({host,run,edit,verify,step})=>{
  const close=()=>host.acceptance(run,{id:'7'},null);
  await edit();
  assert.equal(close().allow,false);
  await verify(pass,'node --test other.test.mjs');
  assert.equal(close().allow,false);
  await verify(pass);
  assert.equal(close().mark,'verified');
  await edit();
  for(let i=0;i<4;i++)assert.equal(close().reason,'CHECK_STALE');
  await verify({...pass,content:'0/2 passed'});
  await step({type:'cmd',cwd:'elsewhere',command:'node --test sum.test.mjs'},pass);
  assert.equal(close().reason,'TEST_FAILED');
  await verify(pass);
  assert.equal(close().allow,true);
  run._olDelegationReports=[{reportId:'a',mutated:true,changedFiles:['sum.mjs']}];
  assert.equal(close().reason,'CHECK_STALE');
  await verify(pass);
  assert.equal(close().allow,true);
}));

for (const cancel of [false,true]) test(`工具迟到时先等回执再写摘要，取消=${cancel}`,async()=>{
  const started=latch(), result=latch(), trace=[];
  let tool;
  const main=sessionCase(async({host,session,run})=>{
    tool=host.tool({}, {type:'edit',path:'sum.mjs'},session.project,run,async()=>{
      started.release(); return result.wait;
    });
    await started.wait;
    trace.push((await host.beforeStop(run)).action);
    if(cancel) host.cancel(session);
  },undefined,'修改文件',{
    request:async(_,e)=>{trace.push(e.event);return {ok:true};},
    notify:()=>trace.push('warning'),summary:r=>trace.push(r.files)
  });
  await started.wait;
  await new Promise(resolve=>setImmediate(resolve));
  const before=trace.slice();
  result.release({ok:true,mutated:true});
  await Promise.all([main,tool]);
  assert.deepEqual(before,['SessionStart','UserPromptSubmit','PreToolUse','wait_jobs']);
  assert.deepEqual(trace,[...before,...(cancel?[]:['PostToolUse','Stop']),['sum.mjs']]);
});

for (const state of ['denied','running','unread']) test(`清理时不绕过收尾决定：${state}`,async()=>{
  let calls=0;
  await sessionCase(async({host,run})=>{
    if(state==='denied') run._userDenied=true;
    else run._subAgentJobs=new Map([[1,{status:state==='running'?'running':'completed',consumed:false}]]);
    const decision=await host.beforeStop(run);
    assert.equal(decision.action,state==='denied'?'wait_user':'wait_jobs');
    assert.notEqual(decision.outcome,'success');
  },()=>{calls++;return {ok:true};},'仅说明');
  assert.equal(calls,0);
});

for (const cancel of [false,true]) test(`正式收尾等待全部前台回执且只执行一次，取消=${cancel}`,async()=>{
  const started=latch(), slow=latch(), posting=latch(), posted=latch();
  let writes=0, stops=0, posts=0, decision;
  await sessionCase(async({host,run,session,edit})=>{
    const first=host.tool({}, {type:'edit',path:'slow.mjs'},session.project,run,async()=>{
      writes++; started.release(); return slow.wait;
    });
    await started.wait;
    const fast=edit();
    const pending=host.settleStop(run).then(d=>{decision=d;});
    await fast;
    assert.equal(decision,undefined);
    slow.release({ok:true,mutated:true});
    await posting.wait;
    assert.equal(decision,undefined);
    assert.equal(stops,0);
    if (cancel) host.cancel(session);
    posted.release();
    await Promise.all([first,pending]);
    assert.equal(decision.action,cancel?'cancel':'continue');
    assert.equal(decision.reason,cancel?'CANCELLED':'CHECK_MISSING');
  },undefined,'修改两份文件',{
    request:async(_,e)=>{
      if(e.event==='PostToolUse' && ++posts===2){posting.release();await posted.wait;}
      if(e.event==='Stop') stops++;
      return {ok:true};
    }
  });
  assert.deepEqual([writes,posts,stops],[1,2,cancel?0:1]);
});

/** 控制回执时序，不依赖计时器竞速。 */
function latch() {
  let release;
  const wait = new Promise(resolve=>{release=resolve;});
  return {wait, release};
}

test('退出清理已经开始就不能再接受新的写入',async()=>{
  const start=latch(), reply=latch();
  let late, writes=0;
  const main=sessionCase(async({host,session,run})=>{
    late=()=>host.tool({}, {type:'edit',path:'late.js'},session.project,run,async()=>{
      writes++;return {ok:true,mutated:true};
    });
  },()=>{start.release();return reply.wait;},'结束');
  await start.wait;
  const result=late().then(()=>true,()=>false);
  reply.release({ok:true});
  await main;
  assert.equal(await result,false);
  assert.equal(writes,0);
});

test('技能开关读取期间不能提前结束',async()=>{
  const gate=latch();let ready=false,stops=0;
  await sessionCase(async({host,run,step})=>{
    ready=true;
    const pending=step({type:'skill',name:'docs'},{ok:true});
    const decision=await host.beforeStop(run);
    gate.release({enabled:true});await pending;
    assert.equal(decision.action,'wait_jobs');
    assert.equal(stops,0);
    assert.equal((await host.settleStop(run)).outcome,'success');
  },()=>{stops++;return {ok:true};},'阅读说明',{invoke:async()=>ready?gate.wait:{}});
  assert.equal(stops,1);
});

for (const event of ['SessionStart','UserPromptSubmit']) test(`${event} 迟到的旧上下文不得写进新一轮`,async()=>{
  const start=latch(),reply=latch(),session={id:'late',project:'/p',memory:[]};
  const host=createContextHost({setting:()=>undefined,memoryEnabled:()=>false,refreshSettings:async()=>{},invoke:async()=>({}),notify:()=>{},
    request:async(_,e)=>{if(e.event!==event)return {ok:true};start.release();return reply.wait;}});
  const messages=[];
  const old=host.run({session,root:'/p',typed:'旧轮',config:{},messages},()=>assert.fail('旧轮不应执行'));
  await start.wait;
  host.cancel(session);
  await host.prepare(session,'新轮',{},{});
  reply.release({ok:true,context:'旧轮迟到'});
  await assert.rejects(old,/已取消/);
  assert.deepEqual(session.memory,[]);
  assert.deepEqual(messages,[]);
});

for (const action of ['complete','stop']) test(`等待 Stop 时启动后续写入，旧结果不能放行 ${action}`,async()=>{
  const start=latch(),reply=latch();
  let calls=0;
  await sessionCase(async ({host,run,edit,verify})=>{
    await edit(); await verify(pass);
    const pending=action==='complete'?host.checkedAcceptance(run,{id:1},{allow:true}):host.beforeStop(run);
    await start.wait;
    const write=edit();
    reply.release({ok:true});
    const decision=await pending;
    await write;
    assert.equal(decision.reason,'JOB_PENDING');
    assert.equal(decision.allow===true || decision.outcome==='success',false);
    await verify(pass);
    assert.equal((await host.checkedAcceptance(run,{id:1},{allow:true})).allow,true);
    assert.equal((await host.beforeStop(run)).outcome,'success');
  },()=>{calls++;start.release();return reply.wait;});
  assert.equal(calls,2);
});

test('取消收尾中断本轮请求，不能复用晚到的通过结果',async()=>{
  const start=latch(),reply=latch(),warnings=[];
  let calls=0,signal;
  await sessionCase(async ({host,run,session,edit,verify})=>{
    await edit(); await verify(pass);
    const pending=host.checkedAcceptance(run,{id:1},{allow:true});
    await start.wait;
    host.cancel(session);
    reply.release({ok:true});
    assert.equal((await pending).reason,'CANCELLED');
    assert.equal(signal?.aborted,true);
    assert.equal((await host.beforeStop(run)).action,'cancel');
  },undefined,undefined,{notify:text=>warnings.push(text),request:async(_,event,headers,abort)=>{
    if(event.event!=='Stop')return {ok:true};
    calls++; signal=abort;start.release();return reply.wait;
  }});
  assert.equal(calls,1);assert.deepEqual(warnings,[]);
});

test('地图不可用只报告一次，任务判断和收尾复用同一次失败',async()=>{
  let calls=0;
  const warnings=[];
  await sessionCase(async ({host,run,edit,verify})=>{
    await edit();await verify(pass);
    assert.equal((await host.checkedAcceptance(run,{id:1},{allow:true})).reason,'CHECK_UNAVAILABLE');
    assert.equal((await host.beforeStop(run)).reason,'CHECK_UNAVAILABLE');
  },()=>{calls++;throw Error('offline');},undefined,{notify:text=>warnings.push(text)});
  assert.equal(calls,1);assert.equal(warnings.length,1);
});

test('收尾漏改仅补救两次，取消优先于重试',()=>sessionCase(async ({host,run,edit,verify,session})=>{
  await edit();await verify(pass);
  for (let i=0;i<2;i++) assert.equal((await host.beforeStop(run)).action,'continue');
  assert.equal((await host.beforeStop(run)).outcome,'incomplete');
  host.cancel(session);
  assert.equal((await host.beforeStop(run)).action,'cancel');
},()=>({ok:false,missing:['b.js'],diagnostics:[{code:'required_group_missing'}]})));

// 2026-12-13 复核：只剥 `cd` 前缀会把目录从证据键里丢掉。用户要求
// `cd product/app && npm test` 时，模型在 /tmp/fake 跑同名命令也能通过原检查；
// 反过来把 cwd 设到 product/app 直接跑，又对不上。
test('证据键保留 cd 目标目录，换目录同名命令不能冒充',()=>{
  const root='/work/app';
  const want=[...requiredChecks('在 `cd product/app && npm test` 通过前不要停',root)][0];
  const pass={ok:true,exitCode:0,completed:true,content:'ℹ tests 1\nℹ pass 1\nℹ fail 0'};
  const key=(command,cwd='.')=>inspectReceipt({type:'bash',command,cwd},pass,root).key;
  assert.equal(key('cd product/app && npm test'),want,'同一条 cd 写法要对上');
  assert.equal(key('npm test','product/app'),want,'cwd 设到同一目录也要对上');
  assert.notEqual(key('cd /tmp/fake && npm test'),want,'换目录不能冒充');
  assert.notEqual(key('cd "product\\app" && npm test'),want,'POSIX 上反斜杠是文件名字符，不是分隔符');
  assert.notEqual(key('npm test'),want,'根目录同名命令不能冒充');
});

// `npm test` 通过率是多少？——这是问句。旧后缀启发式见到“通过”就登记必检项，
// 整轮会被判未完成。
test('问句里的“通过”不登记必检项',()=>{
  assert.equal(requiredChecks('`npm test` 通过率是多少？','/work').size,0);
  assert.equal(requiredChecks('`npm test` 是否通过？','/work').size,0);
  assert.equal(requiredChecks('`npm test` 为什么没通过？','/work').size,0);
  assert.equal(requiredChecks('能跑一下 `npm test` 吗？','/work').size,1,'礼貌请求也是要求，不能漏');
  assert.equal(requiredChecks('跑一下 `npm test` 并通过','/work').size,1);
});

// 正式包 dist 的归一化名字与 src/main.js 已分叉：preview→devpreview、
// worktree 三件套→sessionworktree、带 asset_type 的下载→download_asset。
// 漏掉这些名字，这些工具执行前后不进日记。
test('正式包的工具类型名要进日记判定',()=>{
  assert.equal(isWriting({type:'sessionworktree',action:'sync'}),true);
  assert.equal(isWriting({type:'sessionworktree',action:'list'}),false);
  assert.equal(isWriting({type:'download_asset'}),true);
  assert.equal(isWriting({type:'mcp'}),true,'MCP 缺只读标记时按会写处理');
  assert.equal(isWriting({type:'mcp',mcpReadOnly:true}),false);
  assert.equal(isWriting({type:'gh',op:'pr_merge'}),true);
  assert.equal(isWriting({type:'gh',op:'pr_merge_auto'}),true,'正式包的合并 PR 是 pr_merge_auto');
  assert.equal(isWriting({type:'gh',op:'pr_reply'}),true,'回复评论是写操作');
  assert.equal(isWriting({type:'gh',op:'pr_review_comments'}),false,'看评论不是写操作');
  assert.equal(isWriting({type:'gh',op:'pr_view'}),false);
  assert.equal(isCommand({type:'devpreview'}),true);
});


// 2026-12-13 第三方复核：正式包只有文件类执行器的回执带 mutated。提交、推送、PR 操作、
// 退出工作树、存技能被记成写入后，“没说没改就是改了”的推定让刚通过的检查作废：
// 每次收尾多跑一轮，模型不重跑就判未完成。记日记与证据作废是两个判定。
test('只记日记的写入按副作用落点划分，不看算不算写入',()=>{
  const keeps=call=>isWriting(call)&&keepsEvidence(call);
  for (const call of [{type:'git',op:'commit'},{type:'git',op:'push'},{type:'gh',op:'pr_merge_auto'},
    {type:'gh',op:'pr_reply'},{type:'sessionworktree',action:'exit',mode:'keep'},{type:'saveskill',slug:'x'}])
    assert.equal(keeps(call),true,JSON.stringify(call));
  for (const call of [{type:'git',op:'pull'},{type:'git',op:'stash'},{type:'git',op:'clone'},{type:'git',op:'branch',branch:'x'},
    {type:'sessionworktree',action:'enter',name:'w'},{type:'sessionworktree',action:'sync'},
    {type:'sessionworktree',action:'exit',mode:'remove'},{type:'worktree',action:'add'},{type:'mcp'},{type:'edit'},{type:'write'}])
    assert.equal(keeps(call),false,JSON.stringify(call));
});

test('提交、推送、PR 操作、退出工作树、存技能只记日记，不作废已通过的检查',async()=>{
  const records=[];
  let seq=0;
  const invoke=async(op,{request}={})=>{
    if(op==='rea_module_state' || op==='agent_artifact_probe') return {};
    records.push(request);
    if(request.op==='recover') return {seq:0,generation:1,runId:'x',pending:false};
    if(request.op==='begin') { seq=1; return {seq,generation:1,runId:'x',pending:false}; }
    if(request.op==='sync_ledger') return {seq,generation:1,runId:'x',pending:false,ledger:request.data};
    seq++;
    return {seq,generation:1,runId:'x',pending:false};
  };
  for (const tail of [{type:'git',op:'commit',message:'x'},{type:'git',op:'push'},{type:'gh',op:'pr_merge_auto',number:1},
    {type:'gh',op:'pr_reply',number:1,body:'ok'},{type:'sessionworktree',action:'exit',mode:'keep'},{type:'saveskill',slug:'sum'}]) {
    const name=tail.type+' '+(tail.op||tail.action||'');
    records.length=0; seq=0;
    await sessionCase(async({host,run,edit,verify,step})=>{
      await edit(); await verify(pass);
      await step(tail,{ok:true}); // 正式包这些回执不带 mutated
      assert.equal((await host.beforeStop(run)).outcome,'success',name);
      assert.deepEqual(records.filter(r=>r.op!=='sync_ledger').map(r=>r.op),['recover','begin','intent','receipt','intent','receipt','intent','receipt'],name);
      const receipts=records.filter(r=>r.op==='receipt');
      const intents=records.filter(r=>r.op==='intent');
      assert.equal(intents.at(-1).data.effect,'write',name+' 仍按写入登记意图');
      assert.equal(receipts.at(-1).data.mutated,false,name+' 回执如实记未改动');
      assert.equal(receipts.at(-1).data.verification,'verified');
    },undefined,undefined,{recordRuns:true,invoke,manualPersistence:()=>true});
  }
});

test('拉取、合并基础分支、删除工作树和进入工作树仍让证据作废；回执明说改了文件也一样',()=>sessionCase(async({host,run,edit,verify,step})=>{
  for (const [call,result] of [
    [{type:'git',op:'pull'},{ok:true}],
    [{type:'git',op:'stash'},{ok:true}],
    [{type:'sessionworktree',action:'enter',name:'w'},{ok:true}],
    [{type:'sessionworktree',action:'sync'},{ok:true}],
    [{type:'sessionworktree',action:'exit',mode:'remove'},{ok:true}],
    // 提交钩子（如 lint-staged）改了文件、执行器如实回报时，仍要重验。
    [{type:'git',op:'commit',message:'x'},{ok:true,mutated:true}]
  ]) {
    await edit(); await verify(pass);
    await step(call,result);
    assert.equal((await host.beforeStop(run)).reason,'CHECK_STALE',JSON.stringify(call));
    await verify(pass);
  }
}));

test('只记日记不等于放宽保护：推送丢了回执仍暂停写入，等人工核对',async()=>{
  const records=[];
  let seq=0;
  const invoke=async(op,{request}={})=>{
    if(op==='rea_module_state' || op==='agent_artifact_probe') return {};
    records.push(request);
    if(request.op==='recover') return {seq:0,generation:1,runId:'x',pending:false};
    if(request.op==='begin') { seq=1; return {seq,generation:1,runId:'x',pending:false}; }
    if(request.op==='sync_ledger') return {seq,generation:1,runId:'x',pending:false,ledger:request.data};
    seq++;
    return {seq,generation:1,runId:'x',pending:false};
  };
  await sessionCase(async({host,run,session,edit,verify,step})=>{
    await edit(); await verify(pass);
    await step({type:'git',op:'commit',message:'x'},{ok:true});
    assert.equal((await host.beforeStop(run)).outcome,'success');
    await assert.rejects(host.tool({}, {type:'git',op:'push'},session.project,run,async()=>{throw Error('lost');}),/lost/);
    assert.equal((await host.beforeStop(run)).action,'reconcile');
  },undefined,undefined,{recordRuns:true,invoke});
  assert.deepEqual(records.filter(r=>r.op!=='sync_ledger').map(r=>r.op),['recover','begin','intent','receipt','intent','receipt','intent','receipt','intent','receipt']);
  assert.equal(records.at(-2).data.effect,'write');
  assert.equal(records.at(-1).data.reason,'RESULT_UNKNOWN');
});

test('插话文本解析区分用户追加要求与通知/纯解释',()=>{
  const wrapped={
    text:'【用户在你工作时发来一条新消息】再运行 `npm test`\n（这是他在本轮进行中发来的，不是新的一轮任务：**在继续手上这一轮的同时**处理它。要不要因此调整方向由你判断——他没有要求你放弃已经做到一半的工作。）',
    semanticText:'再运行 `npm test`'
  };
  assert.equal(extractSteerText(wrapped),'再运行 `npm test`');
  assert.equal(extractSteerText({notice:{kind:'job'},body:'请运行 `npm test`'}),'');
  const g1=goalUpdate([wrapped],'/work');
  assert.equal(g1.changed,true);
  assert.equal(g1.checks.has(JSON.stringify(['/work','npm test'])),true);
  const gPlain=goalUpdate([{text:'再运行 npm test'}],'/work');
  assert.equal(gPlain.changed,true);
  assert.equal(gPlain.checks.has(JSON.stringify(['/work','npm test'])),true);
  const gExplain=goalUpdate([{text:'补充说明：这里只做解释，不用跑 `npm test`'}],'/work');
  assert.equal(gExplain.changed,false);
  assert.equal(gExplain.checks.size,0);
});

test('宿主4场景：首条/开始插话/中途插话要求 `npm test` 与纯解释插话（含旧绿灯不放行）',async()=>{
  // 场景 1：首条消息要求运行 `npm test`，0 次执行拒绝完成
  await sessionCase(async({host,run})=>{
    assert.equal(host.acceptance(run,{id:'1'},{allow:true}).reason,'CHECK_MISSING');
    const stop=await host.beforeStop(run);
    assert.equal(stop.action,'continue');
    assert.equal(stop.reason,'CHECK_MISSING');
  },undefined,'修改说明并运行 `npm test`');

  // 场景 2：运行开始时插话要求运行 `npm test`（0 次拒绝；通过后允许）
  await sessionCase(async({host,run,session,step})=>{
    session._steerQueue=[{text:'再运行 `npm test`',semanticText:'再运行 `npm test`'}];
    assert.equal(host.acceptance(run,{id:'2'},{allow:true}).reason,'CHECK_MISSING');
    assert.equal((await host.beforeStop(run)).reason,'CHECK_MISSING');
    assert.equal(run._goalRev,1);
    await step({type:'cmd',command:'npm test'},pass);
    assert.equal(host.acceptance(run,{id:'2'},{allow:true}).allow,true);
    assert.equal((await host.beforeStop(run)).outcome,'success');
  },undefined,'修改 sum.mjs');

  // 场景 3：工具执行/回复过程中插话要求运行 `npm test`（即使之前跑过 npm test 也会因 goalRev 递增作废旧绿灯）
  await sessionCase(async({host,run,edit,verify,step})=>{
    await edit();
    await verify(pass);
    await step({type:'cmd',command:'npm test'},pass);
    assert.equal((await host.beforeStop(run)).outcome,'success');
    const steered=host.steer(run,[{text:'再运行 `npm test`',semanticText:'再运行 `npm test`'}]);
    assert.equal(steered.changed,true);
    assert.equal(steered.goalRev,1);
    assert.equal(host.acceptance(run,{id:'3'},{allow:true}).reason,'CHECK_STALE');
    assert.equal((await host.beforeStop(run)).reason,'CHECK_STALE');
    await step({type:'cmd',command:'npm test'},pass);
    assert.equal(host.acceptance(run,{id:'3'},{allow:true}).allow,true);
    assert.equal((await host.beforeStop(run)).outcome,'success');
  },undefined,'修正 sum.mjs 并运行 `node --test sum.test.mjs`');

  // 场景 4：插话仅要求补充解释（且含后台 notice），0 次额外测试允许完成、不作废既有证据
  await sessionCase(async({host,run,edit,verify})=>{
    await edit();
    await verify(pass);
    const steered=host.steer(run,[
      {text:'补充说明：只解释一下实现，不需要运行额外测试',semanticText:'补充说明：只解释一下实现，不需要运行额外测试'},
      {notice:{kind:'bg'},body:'运行 `npm test`'}
    ]);
    assert.equal(steered.changed,false);
    assert.equal(steered.goalRev,0);
    assert.equal(host.acceptance(run,{id:'4'},{allow:true}).allow,true);
    assert.equal((await host.beforeStop(run)).outcome,'success');
  },undefined,'修正 sum.mjs 并运行 `node --test sum.test.mjs`');
});

test('code-map-unavailable 降级继续对话时仍遵守运行期必检项与插话裁决',async()=>{
  const notices=[];
  const session={id:'degraded',project:'/project',memory:[]};
  const host=createContextHost({
    request:async()=>({ok:false,status:'code-map-unavailable',context:'',diagnostics:[{code:'node-missing'}]}),
    setting:()=>undefined,memoryEnabled:()=>false,refreshSettings:async()=>{},invoke:async()=>({}),
    toolName:c=>c.type,succeeded:(_,r)=>r.ok===true,notify:msg=>notices.push(msg)
  });
  await host.run({session,root:session.project,config:{},typed:'解释原理'},async()=>{
    const run={session,mode:'agent'};
    host.bind(run);
    assert.equal((await host.beforeStop(run)).outcome,'success');
    host.steer(run,[{text:'再运行 `npm test`',semanticText:'再运行 `npm test`'}]);
    assert.equal((await host.beforeStop(run)).reason,'CHECK_MISSING');
    await host.tool({}, {type:'cmd',command:'npm test'}, session.project, run, async()=>pass);
    assert.equal((await host.checkedAcceptance(run,{id:'1'},{allow:true})).allow,true);
    assert.equal((await host.beforeStop(run)).outcome,'success');
  });
  assert.equal(notices.length,1);
});

/** 模拟跨进程 SQLite 持久层：仅落盘标准字段，每次重启更换 owner 并校验 seq/代次。 */
function createSqliteLikeJournal(dbPath) {
  const readDb = () => {
    try { return JSON.parse(readFileSync(dbPath, 'utf8')); }
    catch { return { runs: {} }; }
  };
  const writeDb = db => writeFileSync(dbPath, JSON.stringify(db));
  return function connect(ownerId) {
    return async (cmd, payload = {}) => {
      if (cmd === 'rea_module_state') return { enabled: false };
      if (cmd !== 'agent_journal') return {};
      const req = payload.request || {};
      const db = readDb();
      const key = `${req.root}\0${req.sessionId}`;
      const list = db.runs[key] ||= [];
      const latest = list.at(-1) || null;
      if (req.op === 'recover') {
        if (!latest) return { pending: false, goalRev: 0, ledger: null };
        const pendingStep = latest.steps.find(s => s.state === 'intent' || s.state === 'unknown') || null;
        const pending = Boolean(pendingStep) || latest.state === 'cancelling' || latest.state === 'reconcile';
        return {
          pending,
          canAbandon: pending && latest.owner !== ownerId,
          runId: latest.runId,
          generation: latest.generation,
          seq: latest.seq,
          changeRev: latest.changeRev,
          goalRev: latest.goalRev,
          state: latest.state,
          outcome: latest.outcome,
          reason: latest.reason,
          stepId: pendingStep ? pendingStep.stepId : null,
          pendingSteps: pendingStep ? [{ stepId: pendingStep.stepId, effect: pendingStep.effect, state: pendingStep.state }] : [],
          ledger: latest.ledger ? structuredClone(latest.ledger) : null
        };
      }
      if (req.op === 'begin') {
        const pending = latest && (latest.steps.some(s => s.state === 'intent' || s.state === 'unknown') || latest.state === 'cancelling' || latest.state === 'reconcile');
        if (pending) throw new Error('RESULT_UNKNOWN');
        const generation = (latest?.generation || 0) + 1;
        const entry = {
          runId: `run_${generation}`,
          generation,
          owner: ownerId,
          seq: 1,
          changeRev: 0,
          goalRev: 0,
          state: 'running',
          outcome: null,
          reason: null,
          steps: [],
          ledger: null
        };
        list.push(entry);
        writeDb(db);
        return { pending: false, runId: entry.runId, generation: entry.generation, seq: entry.seq, changeRev: 0 };
      }
      if (!latest || latest.runId !== req.runId || latest.generation !== req.generation) throw new Error('STALE_GENERATION');
      if (req.op === 'reconcile_step') {
        const { stepId, resolution, mutated, reason } = req.data || {};
        const step = latest.steps.find(s => s.stepId === String(stepId) && (s.state === 'unknown' || s.state === 'intent'));
        if (!step) throw new Error('STEP_NOT_FOUND');
        if (resolution === 'needs_user') {
          latest.state = 'reconcile';
          latest.reason = reason || 'RESULT_UNKNOWN';
        } else {
          step.state = 'received';
          if (mutated === true) latest.changeRev += 1;
          const stillPending = latest.steps.some(s => s.state === 'unknown' || s.state === 'intent');
          if (!stillPending) {
            latest.state = 'terminal';
            latest.outcome = 'incomplete';
            latest.reason = reason || (mutated ? 'CHECK_STALE' : 'RECONCILED');
          }
        }
        writeDb(db);
        const pending = latest.steps.some(s => s.state === 'unknown' || s.state === 'intent') || latest.state === 'reconcile';
        return {
          pending,
          runId: latest.runId,
          generation: latest.generation,
          seq: latest.seq,
          changeRev: latest.changeRev,
          goalRev: latest.goalRev,
          state: latest.state,
          ledger: latest.ledger ? structuredClone(latest.ledger) : null
        };
      }
      if (latest.owner !== ownerId) throw new Error('STALE_GENERATION');
      if (req.expectedSeq !== latest.seq) throw new Error('STALE_SEQUENCE');
      if (req.op === 'sync_ledger') {
        const d = req.data || {};
        // 严格仅保留 SQLite 账本契约字段（不透传内存扩展字段），验证跨进程水合不依赖私有字段。
        latest.goalRev = Number.isSafeInteger(d.goalRev) ? d.goalRev : latest.goalRev;
        latest.ledger = {
          taskId: d.taskId,
          goalRev: d.goalRev,
          baselineRev: d.baselineRev,
          workState: d.workState,
          verdict: d.verdict,
          reason: d.reason,
          checks: structuredClone(d.checks || []),
          evidence: structuredClone(d.evidence || [])
        };
        writeDb(db);
        return {
          pending: latest.state === 'reconcile' || latest.state === 'cancelling',
          runId: latest.runId,
          generation: latest.generation,
          seq: latest.seq,
          changeRev: latest.changeRev,
          goalRev: latest.goalRev,
          ledger: structuredClone(latest.ledger)
        };
      }
      latest.seq += 1;
      if (req.op === 'intent') {
        latest.steps.push({ stepId: String(req.data.stepId), effect: req.data.effect, state: 'intent' });
      } else if (req.op === 'receipt') {
        const step = latest.steps.find(s => s.stepId === String(req.data.stepId) && s.state === 'intent');
        if (!step) throw new Error('STEP_NOT_FOUND');
        const unknown = req.data.attempted && (req.data.mutated == null || req.data.reason === 'RESULT_UNKNOWN');
        const workspaceMutated = req.data.workspaceMutated === undefined ? req.data.mutated === true : req.data.workspaceMutated === true;
        if (workspaceMutated) latest.changeRev += 1;
        step.state = unknown ? 'unknown' : 'received';
        if (unknown) { latest.state = 'reconcile'; latest.reason = 'RESULT_UNKNOWN'; }
      } else if (req.op === 'finish') {
        latest.state = 'terminal';
        latest.outcome = req.data.outcome;
        latest.reason = req.data.reason ?? null;
      } else if (req.op === 'cancel') {
        const stillPending = latest.steps.some(s => s.state === 'intent' || s.state === 'unknown');
        latest.state = stillPending ? 'cancelling' : 'cancelled';
        if (!stillPending) latest.outcome = 'cancelled';
      }
      writeDb(db);
      const pending = latest.steps.some(s => s.state === 'intent' || s.state === 'unknown') || latest.state === 'cancelling' || latest.state === 'reconcile';
      return { pending, runId: latest.runId, generation: latest.generation, seq: latest.seq, changeRev: latest.changeRev, goalRev: latest.goalRev };
    };
  };
}

test('decision ledger snapshot 与 hydrate 精确重建 rev、goalRev、requiredGoalRev 与过期语义',()=>{
  const ledger=createLedger('修改 sum.mjs 并运行 `node --test sum.test.mjs`','/work');
  ledger.changed();
  const t1=ledger.start();
  ledger.record(t1,{key:JSON.stringify(['/work','node --test sum.test.mjs']),kind:'test',reason:null},false);
  assert.equal(ledger.verdict().verification,'verified');
  const s1=ledger.snapshot();
  assert.equal(s1.rev,1);
  assert.equal(s1.goalRev,0);
  assert.equal(s1.checks.length,1);
  assert.equal(s1.evidence.length,1);

  // 插话追加必检项后，旧 goalRev 的成功不满足新 goalRev 要求
  ledger.steer([{text:'再运行 `npm test`',semanticText:'再运行 `npm test`'}]);
  const s2=ledger.snapshot();
  assert.equal(s2.goalRev,1);
  assert.equal(s2.verdict,'unverified');
  assert.equal(s2.reason,'CHECK_MISSING');

  // 水合到全新 ledger 实例（带更大 changeRev），原有 rev=1 的测试自动过期
  const restored=createLedger('继续','/work');
  restored.hydrate(JSON.parse(JSON.stringify(s2)),{changeRev:2});
  assert.equal(restored.rev(),2);
  assert.equal(restored.goalRev(),1);
  const v=restored.verdict();
  assert.equal(v.verification,'stale');
  assert.equal(v.reason,'CHECK_STALE');
  assert.equal(v.changeRev,2);
  assert.equal(v.goalRev,1);
});

test('journal syncLedger 保持 seq 不变、PROTOCOL_MISMATCH 安全降级、真实错误严格抛出',async()=>{
  const ops=[];
  let seq=1;
  const legacy=createJournal(async (_,{request})=>{
    ops.push(request.op);
    if (request.op==='begin') return {pending:false,runId:'r1',generation:1,seq:1};
    if (request.op==='sync_ledger') throw new Error('PROTOCOL_MISMATCH');
    seq++;
    return {pending:false,runId:'r1',generation:1,seq};
  });
  const h=await legacy.begin({sessionId:'s',root:'/work'});
  const degraded=await legacy.syncLedger(h,{taskId:'root',goalRev:0,baselineRev:0,workState:'pending',verdict:'not_required',reason:null,checks:[],evidence:[]});
  assert.equal(degraded.degraded,true);
  assert.equal(h.seq,1);
  await legacy.intent(h,{stepId:'1',type:'edit',targets:['a.js'],effect:'write'});
  assert.equal(h.seq,2);
  assert.deepEqual(ops,['begin','sync_ledger','intent']);

  for (const code of ['STORE_UNAVAILABLE','STALE_GENERATION','SESSION_NOT_SAVED']) {
    const strict=createJournal(async (_,{request})=>{
      if (request.op==='begin') return {pending:false,runId:'r1',generation:1,seq:1};
      if (request.op==='sync_ledger') throw new Error(code);
      return {pending:false,runId:'r1',generation:1,seq:1};
    });
    const h2=await strict.begin({sessionId:'s',root:'/work'});
    await assert.rejects(strict.syncLedger(h2,{taskId:'root'}),new RegExp(code));
  }
});

test('A11/A12 跨重启恢复4场景：改后未验、插话追加、缺回执核查、已完成不误拦',async t=>{
  const dir=mkdtempSync(join(tmpdir(),'ol-a11-evidence-'));
  t.after(()=>rmSync(dir,{recursive:true,force:true}));

  // 场景 1：改后未验 → 中断 → 重启恢复后拒绝直接完成，补跑测试后放行
  {
    const db=createSqliteLikeJournal(join(dir,'s1.json'));
    const session1={id:'s1',project:'/project',memory:[]};
    const host1=createContextHost({recordRuns:true,request:async()=>({ok:true}),setting:()=>undefined,memoryEnabled:()=>false,
      refreshSettings:async()=>{},invoke:db('owner-1'),toolName:c=>c.type,succeeded:(_,r)=>r.ok===true,notify:()=>{}});
    await host1.run({session:session1,root:'/project',config:{},typed:'修正 sum.mjs'},async()=>{
      const run1={session:session1,mode:'agent'};
      host1.bind(run1);
      await host1.tool({}, {type:'edit',path:'sum.mjs'},'/project',run1,async()=>({ok:true,mutated:true}));
    });
    const session2={id:'s1',project:'/project',memory:[]};
    const host2=createContextHost({recordRuns:true,request:async()=>({ok:true}),setting:()=>undefined,memoryEnabled:()=>false,
      refreshSettings:async()=>{},invoke:db('owner-2'),toolName:c=>c.type,succeeded:(_,r)=>r.ok===true,notify:()=>{}});
    await host2.run({session:session2,root:'/project',config:{},typed:'继续收尾'},async()=>{
      const run2={session:session2,mode:'agent'};
      host2.bind(run2);
      assert.equal(host2.acceptance(run2,{id:'t1'},{allow:true}).reason,'CHECK_MISSING');
      assert.equal((await host2.beforeStop(run2)).reason,'CHECK_MISSING');
      await host2.tool({}, {type:'cmd',command:'node --test sum.test.mjs'},'/project',run2,async()=>pass);
      assert.equal(host2.acceptance(run2,{id:'t1'},{allow:true}).allow,true);
      assert.equal((await host2.beforeStop(run2)).outcome,'success');
    });
  }

  // 场景 2：插话追加 `npm test` → 中断 → 重启恢复保留 goalRev 与 npm test 必检项
  {
    const db=createSqliteLikeJournal(join(dir,'s2.json'));
    const session1={id:'s2',project:'/project',memory:[]};
    const host1=createContextHost({recordRuns:true,request:async()=>({ok:true}),setting:()=>undefined,memoryEnabled:()=>false,
      refreshSettings:async()=>{},invoke:db('owner-1'),toolName:c=>c.type,succeeded:(_,r)=>r.ok===true,notify:()=>{}});
    await host1.run({session:session1,root:'/project',config:{},typed:'修改 sum.mjs'},async()=>{
      const run1={session:session1,mode:'agent'};
      host1.bind(run1);
      assert.equal(host1.steer(run1,[{text:'再运行 `npm test`',semanticText:'再运行 `npm test`'}]).goalRev,1);
    });
    const session2={id:'s2',project:'/project',memory:[]};
    const host2=createContextHost({recordRuns:true,request:async()=>({ok:true}),setting:()=>undefined,memoryEnabled:()=>false,
      refreshSettings:async()=>{},invoke:db('owner-2'),toolName:c=>c.type,succeeded:(_,r)=>r.ok===true,notify:()=>{}});
    await host2.run({session:session2,root:'/project',config:{},typed:'继续完成'},async()=>{
      const run2={session:session2,mode:'agent'};
      host2.bind(run2);
      assert.equal(run2._goalRev,1);
      assert.equal(host2.acceptance(run2,{id:'t2'},{allow:true}).reason,'CHECK_MISSING');
      assert.equal((await host2.beforeStop(run2)).reason,'CHECK_MISSING');
      await host2.tool({}, {type:'cmd',command:'npm test'},'/project',run2,async()=>pass);
      assert.equal(host2.acceptance(run2,{id:'t2'},{allow:true}).allow,true);
      assert.equal((await host2.beforeStop(run2)).outcome,'success');
    });
  }

  // 场景 3：写入后缺回执中断 → 重启恢复不重放写工具（写入=1），reconcileStep 收敛且旧证据失效
  {
    const db=createSqliteLikeJournal(join(dir,'s3.json'));
    let diskWrites=0;
    const session1={id:'s3',project:'/project',memory:[]};
    const host1=createContextHost({recordRuns:true,request:async()=>({ok:true}),setting:()=>undefined,memoryEnabled:()=>false,
      refreshSettings:async()=>{},invoke:db('owner-1'),toolName:c=>c.type,succeeded:(_,r)=>r.ok===true,notify:()=>{}});
    await host1.run({session:session1,root:'/project',config:{},typed:'修改并验证'},async()=>{
      const run1={session:session1,mode:'agent'};
      host1.bind(run1);
      await host1.tool({}, {type:'edit',path:'sum.mjs'},'/project',run1,async()=>({ok:true,mutated:true}));
      await host1.tool({}, {type:'cmd',command:'node --test sum.test.mjs'},'/project',run1,async()=>pass);
      assert.equal((await host1.beforeStop(run1)).outcome,'success');
      await host1.tool({}, {type:'write',path:'sum.mjs'},'/project',run1,async()=>{
        diskWrites++;
        return {ok:true,completed:false};
      });
    });
    assert.equal(diskWrites,1);

    const session2={id:'s3',project:'/project',memory:[]};
    const host2=createContextHost({recordRuns:true,request:async()=>({ok:true}),setting:()=>undefined,memoryEnabled:()=>false,
      refreshSettings:async()=>{},invoke:db('owner-2'),toolName:c=>c.type,succeeded:(_,r)=>r.ok===true,notify:()=>{}});
    await assert.rejects(host2.run({session:session2,root:'/project',config:{},typed:'继续'},async()=>{
      assert.fail('pending unknown step must block before executing tools or model');
    }),/RESULT_UNKNOWN/);
    assert.equal(diskWrites,1);
    assert.equal(host2.recover(session2).pending,true);
    const reconciled=await host2.reconcileStep(session2,{resolution:'verified_applied',mutated:true});
    assert.equal(reconciled.pending,false);
    assert.equal(reconciled.changeRev,2);
    assert.equal(host2.ledgerSnapshot(session2).verdict,'stale');
    assert.equal(host2.ledgerSnapshot(session2).reason,'CHECK_STALE');

    const session3={id:'s3',project:'/project',memory:[]};
    const host3=createContextHost({recordRuns:true,request:async()=>({ok:true}),setting:()=>undefined,memoryEnabled:()=>false,
      refreshSettings:async()=>{},invoke:db('owner-3'),toolName:c=>c.type,succeeded:(_,r)=>r.ok===true,notify:()=>{}});
    await host3.run({session:session3,root:'/project',config:{},typed:'核查后重跑'},async()=>{
      const run3={session:session3,mode:'agent'};
      host3.bind(run3);
      assert.equal((await host3.beforeStop(run3)).reason,'CHECK_STALE');
      await host3.tool({}, {type:'cmd',command:'node --test sum.test.mjs'},'/project',run3,async()=>pass);
      assert.equal((await host3.beforeStop(run3)).outcome,'success');
    });
    assert.equal(diskWrites,1);
  }

  // 场景 4：已完成任务重开新对话不误拦
  {
    const db=createSqliteLikeJournal(join(dir,'s4.json'));
    const session1={id:'s4',project:'/project',memory:[]};
    const host1=createContextHost({recordRuns:true,request:async()=>({ok:true}),setting:()=>undefined,memoryEnabled:()=>false,
      refreshSettings:async()=>{},invoke:db('owner-1'),toolName:c=>c.type,succeeded:(_,r)=>r.ok===true,notify:()=>{}});
    await host1.run({session:session1,root:'/project',config:{},typed:'修改 sum.mjs'},async()=>{
      const run1={session:session1,mode:'agent'};
      host1.bind(run1);
      await host1.tool({}, {type:'edit',path:'sum.mjs'},'/project',run1,async()=>({ok:true,mutated:true}));
      await host1.tool({}, {type:'cmd',command:'node --test sum.test.mjs'},'/project',run1,async()=>pass);
      assert.equal((await host1.beforeStop(run1)).outcome,'success');
    });
    const session2={id:'s4',project:'/project',memory:[]};
    const host2=createContextHost({recordRuns:true,request:async()=>({ok:true}),setting:()=>undefined,memoryEnabled:()=>false,
      refreshSettings:async()=>{},invoke:db('owner-2'),toolName:c=>c.type,succeeded:(_,r)=>r.ok===true,notify:()=>{}});
    await host2.run({session:session2,root:'/project',config:{},typed:'只解释原理，不改文件'},async()=>{
      const run2={session:session2,mode:'agent'};
      host2.bind(run2);
      assert.equal(host2.acceptance(run2,{id:'t4'},{allow:true}).allow,true);
      assert.equal((await host2.beforeStop(run2)).outcome,'success');
    });
  }
});

test('跨层契约：journal goalRev 线协议映射、reconcileStep expectedSeq 推进与 Rust 规范枚举水合', async () => {
  const seen = [];
  let seq = 1;
  let changeRev = 0;
  let storedLedger = null;
  let pendingStep = { stepId: 'h-step-1', effect: 'write', state: 'unknown', startRev: 0, endRev: null };
  let owner = 'p1';
  const invoke = async (_, { request }) => {
    seen.push(structuredClone(request));
    if (request.op === 'begin') {
      return { pending: false, runId: 'run-x', generation: 2, seq: 1, changeRev: 0, goalRev: 1 };
    }
    if (request.op === 'sync_ledger') {
      assert.ok(request.data.goalRev >= 1, 'wire goalRev must be >= 1 for Rust v3 CHECK');
      for (const c of request.data.checks || []) assert.ok(c.goalRev >= 1);
      for (const e of request.data.evidence || []) assert.ok(e.goalRev >= 1);
      storedLedger = {
        ...request.data,
        workState: request.data.workState === 'completed' ? 'done' : 'verifying',
        verdict: request.data.verdict === 'verified' ? 'pass' : request.data.verdict === 'unverified' ? 'unknown' : request.data.verdict
      };
      return { pending: false, runId: 'run-x', generation: 2, seq, changeRev, goalRev: request.data.goalRev, ledger: structuredClone(storedLedger) };
    }
    if (request.op === 'recover') {
      return {
        pending: Boolean(pendingStep),
        canAbandon: Boolean(pendingStep) && owner !== 'p2',
        runId: 'run-x',
        generation: 2,
        seq,
        changeRev,
        goalRev: storedLedger?.goalRev ?? 1,
        state: pendingStep ? 'reconcile' : 'running',
        outcome: null,
        reason: pendingStep ? 'RESULT_UNKNOWN' : 'RUN_ACTIVE',
        pendingSteps: pendingStep ? [pendingStep] : [],
        ledger: storedLedger ? structuredClone(storedLedger) : null
      };
    }
    if (request.op === 'reconcile_step') {
      assert.equal(request.expectedSeq, seq, 'reconcileStep must forward latest expectedSeq');
      seq += 1;
      if (request.data.resolution === 'verified_applied') {
        if (request.data.mutated) changeRev += 1;
        pendingStep = null;
      }
      return {
        pending: Boolean(pendingStep),
        runId: 'run-x',
        generation: 2,
        seq,
        changeRev,
        goalRev: storedLedger?.goalRev ?? 1,
        state: pendingStep ? 'reconcile' : 'running',
        pendingSteps: pendingStep ? [pendingStep] : [],
        ledger: storedLedger ? structuredClone(storedLedger) : null
      };
    }
    if (request.op === 'abandon') {
      assert.equal(request.expectedSeq, seq, 'abandon after needs_user must use updated seq');
      seq += 1;
      pendingStep = null;
      return { pending: false, runId: 'run-x', generation: 2, seq, changeRev, state: 'terminal', outcome: 'incomplete', reason: 'USER_ABANDONED' };
    }
    return { pending: false, runId: 'run-x', generation: 2, seq, changeRev };
  };

  const j1 = createJournal(invoke);
  const h = await j1.begin({ sessionId: 's-wire', root: '/work' });
  assert.equal(h.goalRev, 0);
  const ledger = createLedger('修改 sum.mjs 并运行 `npm test`', '/work');
  const syncRes = await j1.syncLedger(h, ledger.snapshot());
  assert.equal(syncRes.goalRev, 0);
  assert.equal(syncRes.ledger.goalRev, 0);
  assert.equal(syncRes.ledger.checks[0].goalRev, 0);

  // 跨进程恢复：needs_user 推进 seq 后，继续 verified_applied 与 abandon 均携带更新后的 expectedSeq
  const j2 = createJournal(invoke);
  const rec = await j2.recover({ sessionId: 's-wire', root: '/work' });
  assert.equal(rec.goalRev, 0);
  const afterNeeds = await j2.reconcileStep(rec, { resolution: 'needs_user' });
  assert.equal(afterNeeds.pending, true);
  assert.equal(afterNeeds.seq, 2);
  const abandoned = await j2.abandon({ sessionId: 's-wire', root: '/work' }, rec, { confirmed: true });
  assert.equal(abandoned.pending, false);
  assert.equal(abandoned.seq, 3);

  // decision.js hydrate 正确还原 Rust 规范化后的 unknown / pass / CHECK_MISSING（含 rev=0 跨代携带）
  const restorable = createLedger('继续', '/work');
  const vMissing = restorable.hydrate({
    taskId: 'root',
    goalRev: 0,
    baselineRev: 0,
    workState: 'verifying',
    verdict: 'unknown',
    reason: 'CHECK_MISSING',
    checks: [],
    evidence: []
  }, { changeRev: 0 });
  assert.equal(vMissing.verification, 'unverified');
  assert.equal(vMissing.reason, 'CHECK_MISSING');

  const artLedger = createLedger('继续', '/work');
  const vArt = artLedger.hydrate({
    taskId: 'root',
    goalRev: 0,
    baselineRev: 0,
    workState: 'verifying',
    verdict: 'unknown',
    reason: 'ARTIFACT_MISMATCH',
    checks: [],
    evidence: []
  }, { changeRev: 0 });
  assert.equal(vArt.verification, 'unverified');
  assert.equal(vArt.reason, 'ARTIFACT_MISMATCH');
});

test('盲区1：支持前导 ENV、venv 路径、包装运行器、静态检查与验证脚本，同时严守反向护栏', () => {
  const okTest = { ok: true, exitCode: 0, content: '3 passed' };
  const testCmds = [
    'FOO=1 BAR=2 npm test',
    'OPENLUMIND_CHAT_E2E=1 python3 -B product/recon/agent_runtime/test_runtime.py',
    'RUST_BACKTRACE=1 cargo test --locked --lib',
    'env CI="true" npx vitest run',
    '.venv/bin/python -m pytest',
    '/opt/homebrew/bin/python3 -m unittest',
    './node_modules/.bin/vitest',
    '.venv/bin/pytest -q',
    'C:\\Python311\\python.exe -m pytest',
    'npx vitest',
    'npx jest',
    'npx playwright test',
    'pnpm exec vitest',
    'yarn exec jest',
    'uv run pytest',
    'poetry run pytest',
    'bun test',
    'deno test',
    'swift test',
    'mvn test',
    'gradle test',
    './gradlew test',
    'dotnet test',
    'rspec',
    'php artisan test',
  ];
  for (const command of testCmds) {
    const res = inspectReceipt({ type: 'bash', command }, okTest, '/work');
    assert.equal(res?.kind, 'test', command);
    assert.equal(res?.reason, null, command);
  }

  // 多框架特定通过摘要
  assert.equal(inspectReceipt({ type: 'bash', command: 'bun test' }, { ok: true, code: 0, content: ' 4 pass\n 0 fail' }, '/work').reason, null);
  assert.equal(inspectReceipt({ type: 'bash', command: 'bun test' }, { ok: true, code: 0, content: ' 3 pass\n 1 fail' }, '/work').reason, 'TEST_FAILED');
  assert.equal(inspectReceipt({ type: 'bash', command: 'mvn test' }, { ok: true, code: 0, content: 'Tests run: 5, Failures: 0, Errors: 0' }, '/work').reason, null);
  assert.equal(inspectReceipt({ type: 'bash', command: 'mvn test' }, { ok: true, code: 0, content: 'Tests run: 0, Failures: 0, Errors: 0' }, '/work').reason, 'EMPTY_SUITE');
  assert.equal(inspectReceipt({ type: 'bash', command: 'dotnet test' }, { ok: true, code: 0, content: 'Passed! - Failed: 0, Passed: 5' }, '/work').reason, null);
  assert.equal(inspectReceipt({ type: 'bash', command: 'rspec' }, { ok: true, code: 0, content: '5 examples, 0 failures' }, '/work').reason, null);
  assert.equal(inspectReceipt({ type: 'bash', command: 'swift test' }, { ok: true, code: 0, content: 'Executed 5 tests, with 0 failures' }, '/work').reason, null);
  assert.equal(inspectReceipt({ type: 'bash', command: './gradlew test' }, { ok: true, code: 0, content: 'BUILD SUCCESSFUL in 2s' }, '/work').reason, null);
  assert.equal(inspectReceipt({ type: 'bash', command: './gradlew test' }, { ok: true, code: 0, content: '> Task :test NO-SOURCE\nBUILD SUCCESSFUL' }, '/work').reason, 'EMPTY_SUITE');

  // 项目验证脚本：必须输出可核验通过摘要，空/0 passed/失败严格拒绝
  for (const [cmd, content, expected] of [
    ['bash product/recon/run_offline.sh', '722/722\nALL GREEN', null],
    ['sh scripts/test_all.sh', '5/5 passed', null],
    ['python3 scripts/verify_slides.py', 'checks done\nOK', null],
    ['node scripts/verify.mjs', 'ℹ tests 2\nℹ pass 2\nℹ fail 0', null],
    ['node test/sum.test.mjs', '2 passed', null],
    ['bash product/recon/run_offline.sh', '', 'CHECK_UNAVAILABLE'],
    ['python3 scripts/verify_slides.py', 'ok', 'CHECK_UNAVAILABLE'],
    ['python3 scripts/verify_slides.py', '0 passed\nOK', 'EMPTY_SUITE'],
    ['node scripts/verify.mjs', '1/2 passed\nOK', 'TEST_FAILED'],
    ['sh scripts/test_all.sh', 'FAILED (1 failed)', 'TEST_FAILED'],
  ]) {
    const r = inspectReceipt({ type: 'bash', command: cmd }, { ok: true, exitCode: 0, content }, '/work');
    assert.equal(r?.kind, 'test', cmd);
    assert.equal(r?.reason, expected, `${cmd} :: ${content}`);
  }

  // 非法/伪装命令绝不采信
  for (const badCmd of [
    'echo "3 passed"',
    'ls -la',
    'python3 -c "print(\'3 passed\')"',
    'bash -c "echo ALL GREEN"',
    'node -e "console.log(\'3 passed\')"',
  ]) {
    assert.equal(inspectReceipt({ type: 'bash', command: badCmd }, okTest, '/work'), null, badCmd);
  }
  assert.equal(inspectReceipt({ type: 'bash', command: 'npx vitest | cat' }, okTest, '/work').reason, 'CHECK_UNAVAILABLE');
  assert.equal(inspectReceipt({ type: 'bash', command: 'FOO=1 npm test | cat' }, okTest, '/work').reason, 'CHECK_UNAVAILABLE');
  assert.equal(inspectReceipt({ type: 'bash', command: 'FOO=1 && npm test' }, okTest, '/work'), null);

  // 异目录不得冒充
  const want = [...requiredChecks('请运行 `cd product/app && npx vitest`', '/work')][0];
  assert.ok(want);
  assert.equal(inspectReceipt({ type: 'bash', command: 'npx vitest', cwd: 'product/app' }, okTest, '/work').key, want);
  assert.notEqual(inspectReceipt({ type: 'bash', command: 'cd /tmp/fake && npx vitest' }, okTest, '/work').key, want);
});

test('盲区2：静态类型/语法检查缺 artifactVerified 可采信，build 空输出继续拦截，显式 false 严格拒绝', () => {
  const staticCmds = [
    'npx tsc --noEmit',
    'tsc --noEmit',
    'cargo check',
    'cargo clippy',
    'mypy src/',
    'pyright',
    'ruff check .',
    'eslint src/',
    'flake8',
    'go vet ./...',
    'python3 -m py_compile app.py',
    'node --check app.js',
  ];
  for (const command of staticCmds) {
    assert.equal(inspectReceipt({ type: 'bash', command }, { ok: true, code: 0, content: '' }, '/work').reason, null, command);
    assert.equal(inspectReceipt({ type: 'bash', command }, { ok: true, code: 0, content: '', artifactVerified: false }, '/work').reason, 'CHECK_UNAVAILABLE', `${command} artifactVerified=false`);
    assert.equal(inspectReceipt({ type: 'bash', command }, { ok: true, code: 0, content: '', truncated: true }, '/work').reason, 'CHECK_UNAVAILABLE', `${command} truncated`);
  }
  assert.equal(inspectReceipt({ type: 'bash', command: 'tsc --noEmit' }, { ok: true, code: 0, content: 'src/a.ts(1,1): error TS2304: Cannot find name x' }, '/work').reason, 'BUILD_FAILED');
  assert.equal(inspectReceipt({ type: 'bash', command: 'cargo check' }, { ok: true, code: 0, content: 'error[E0308]: mismatched types' }, '/work').reason, 'BUILD_FAILED');

  // build 命令：裸 exit 0 空输出仍拦截；有真实编译摘要则放行；显式 artifactVerified=true 放行；false 拒绝
  assert.equal(inspectReceipt({ type: 'bash', command: 'npm run build' }, { ok: true, exitCode: 0, content: '' }, '/work').reason, 'CHECK_UNAVAILABLE');
  assert.equal(inspectReceipt({ type: 'bash', command: 'tsc' }, { ok: true, exitCode: 0, content: '' }, '/work').reason, 'CHECK_UNAVAILABLE');
  assert.equal(inspectReceipt({ type: 'bash', command: 'npm run build' }, { ok: true, exitCode: 0, content: '✓ 42 modules transformed.\ndist/index.html 1.2 kB\n✓ built in 320ms' }, '/work').reason, null);
  assert.equal(inspectReceipt({ type: 'bash', command: 'cargo build' }, { ok: true, code: 0, stderr: '   Compiling app v0.1.0\n    Finished `dev` profile target(s) in 1.20s' }, '/work').reason, null);
  assert.equal(inspectReceipt({ type: 'bash', command: 'npm run build' }, { ok: true, exitCode: 0, content: '', artifactVerified: true }, '/work').reason, null);
  assert.equal(inspectReceipt({ type: 'bash', command: 'npm run build' }, { ok: true, exitCode: 0, content: '✓ built in 320ms', artifactVerified: false }, '/work').reason, 'CHECK_UNAVAILABLE');
});

test('真实场景：devpreview(check/screenshot) 对 .slides.html 计入预览验收证据并受 CHECK_STALE 与必检命令约束', async () => {
  const url = 'http://127.0.0.1:62445/2026%E5%B9%B4%E5%BA%95%E5%B7%A5%E4%BD%9C%E6%B1%87%E6%8A%A5.slides.html';
  // 1) 只写 .slides.html 不跑 check -> 严格 CHECK_MISSING
  await sessionCase(async ({ host, run, step }) => {
    await step({ type: 'write', path: '2026年底工作汇报.slides.html', content: '<html></html>' }, { ok: true, mutated: true });
    const stop1 = await host.beforeStop(run);
    assert.equal(stop1.action, 'continue');
    assert.equal(stop1.reason, 'CHECK_MISSING');

    // logs / stop 不算页面验收
    await step({ type: 'devpreview', action: 'logs' }, { type: 'devpreview', action: 'logs', ok: true, content: 'ok' });
    assert.equal((await host.beforeStop(run)).reason, 'CHECK_MISSING');

    // preview(action="check") 成功 -> 记入 preview 证据并放行
    await step({ type: 'devpreview', action: 'check', url }, {
      type: 'devpreview', path: url, action: 'check', browserUrl: url, checkIssues: 0, content: '首屏没有控制台报错', ok: true
    });
    const snap = host.ledgerSnapshot(run);
    assert.equal(snap.checks.length, 1);
    assert.equal(snap.checks[0].kind, 'preview');
    assert.equal(snap.evidence.length, 1);
    assert.equal(snap.evidence[0].verdict, 'verified');
    assert.equal((await host.beforeStop(run)).outcome, 'success');

    // 页面再次改动 -> 旧 preview 检查失效（CHECK_STALE），重跑 check 后恢复 success
    await step({ type: 'edit', path: '2026年底工作汇报.slides.html' }, { ok: true, mutated: true });
    assert.equal((await host.beforeStop(run)).reason, 'CHECK_STALE');
    await step({ type: 'devpreview', action: 'check', url }, {
      type: 'devpreview', path: url, action: 'check', browserUrl: url, checkIssues: 0, content: '首屏没有控制台报错', ok: true
    });
    assert.equal((await host.beforeStop(run)).outcome, 'success');
  }, undefined, '生成 2026年底工作汇报.slides.html 并检查预览');

  // 2) devpreview 失败（stalePage / ok:false / 端口路径不匹配）必须判 ARTIFACT_MISMATCH
  assert.equal(inspectReceipt({ type: 'devpreview', action: 'check', url }, { ok: true, browserUrl: url, stalePage: true }, '/work').reason, 'ARTIFACT_MISMATCH');
  assert.equal(inspectReceipt({ type: 'devpreview', action: 'check', url }, { ok: false, path: url, content: '[失败] 无法打开' }, '/work').reason, 'ARTIFACT_MISMATCH');
  assert.equal(inspectReceipt({ type: 'devpreview', action: 'check', url }, { ok: true, browserUrl: 'http://127.0.0.1:9999/other.html' }, '/work', { url }).reason, 'ARTIFACT_MISMATCH');

  // 3) 用户显式要求 npm test 时，devpreview check 不能替代必检命令
  await sessionCase(async ({ host, run, step }) => {
    await step({ type: 'write', path: '2026年底工作汇报.slides.html', content: '<html></html>' }, { ok: true, mutated: true });
    await step({ type: 'devpreview', action: 'check', url }, {
      type: 'devpreview', path: url, action: 'check', browserUrl: url, checkIssues: 0, content: 'ok', ok: true
    });
    assert.equal((await host.beforeStop(run)).reason, 'CHECK_MISSING');
    await step({ type: 'cmd', command: 'npm test' }, pass);
    assert.equal((await host.beforeStop(run)).outcome, 'success');
  }, undefined, '生成 slides.html 并运行 `npm test`');
});

test('盲区3与盲区4：纯非执行文档/图片写入豁免默认测试，混写代码/未知目标/显式要求仍严拦截，且补救提示清晰', async () => {
  // 纯文档/素材写入在无必检命令时直接放行
  await sessionCase(async ({ host, run, step }) => {
    await step({ type: 'write', path: 'docs/SUMMARY.md', content: '# 周报' }, { ok: true, mutated: true });
    await step({ type: 'write', path: 'output/deck.pptx', content: 'bin' }, { ok: true, mutated: true });
    await step({ type: 'genimage', prompt: 'architecture diagram', name: 'arch' }, { ok: true, mutated: true });
    assert.equal((await host.beforeStop(run)).outcome, 'success');
  }, undefined, '撰写项目总结并生成配图');

  // 用户明确要求必检命令时，写文档也不能跳过
  await sessionCase(async ({ host, run, step }) => {
    await step({ type: 'write', path: 'docs/SUMMARY.md', content: '# 周报' }, { ok: true, mutated: true });
    assert.equal((await host.beforeStop(run)).reason, 'CHECK_MISSING');
  }, undefined, '撰写 SUMMARY.md 并运行 `npm test`');

  // 混写代码文件、配置文件或未知目标时，绝不放水
  for (const call of [
    { type: 'write', path: 'sum.mjs', content: 'export const x = 1;' },
    { type: 'write', path: 'package.json', content: '{}' },
    { type: 'write', path: '' },
  ]) {
    await sessionCase(async ({ host, run, step }) => {
      await step({ type: 'write', path: 'README.md', content: '# hi' }, { ok: true, mutated: true });
      await step(call, { ok: true, mutated: true });
      const retry1 = await host.beforeStop(run);
      assert.equal(retry1.action, 'continue');
      assert.equal(retry1.reason, 'CHECK_MISSING');
      assert.match(retry1.content, /preview\(action="check"\)|测试|类型\/语法检查/);
    }, undefined, '修改文件');
  }

  // 盲区4：执行了未识别命令后触发 beforeStop 自动补救时点明原因；耗尽上限时终态弹窗保持精简
  await sessionCase(async ({ host, run, edit, step }) => {
    await edit();
    await step({ type: 'bash', command: 'ls -la' }, { ok: true, exitCode: 0, content: 'sum.mjs' });
    const c1 = await host.beforeStop(run);
    assert.equal(c1.action, 'continue');
    assert.match(c1.content, /上次命令（ls -la）未构成有效验证证据/);
    const c2 = await host.beforeStop(run);
    assert.equal(c2.action, 'continue');
    const final = await host.beforeStop(run);
    assert.equal(final.action, 'finish');
    assert.equal(final.content, '[CHECK_MISSING] 缺少本次改动对应的验证。 已达到本次自动补救上限。');
  }, undefined, '修改 sum.mjs');
});

// A14/A15 双路径：旧循环（外部 execute + host.tool）与独立 roundDriver 必须对
// 同一条插话、同一次取消、同一份待核查运行给出相同裁决。此前独立路径有两个缝隙：
// 工具执行前的 syncQueuedSteers 与轮次取走各加一次 goalRev；应用内核查在 open()
// 在途时清掉 opening，drive() 会再开一份运行日记。
test('A14 双路径一致性：插话 goalRev 去重、取消防迟到覆写、核查收敛恢复写入', async t => {
  const dir = mkdtempSync(join(tmpdir(), 'ol-a14-parity-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const stop = text => [{ kind: 'token', delta: text || '完成' }, { kind: 'finishReason', reason: 'stop' }, { kind: 'done' }];
  const baseDeps = (owner, extra = {}) => ({
    request: async () => ({ ok: true }), setting: () => undefined, memoryEnabled: () => false,
    refreshSettings: async () => {}, invoke: owner ? owner : async () => ({}), toolName: c => c.type,
    succeeded: (_, r) => r.ok === true, notify: () => {}, ...extra
  });

  for (const independent of [false, true]) {
    const label = independent ? 'roundDriver' : 'legacy';

    // 1) 插话 goalRev：工具执行前的同步与轮次取走按同一条目去重。
    {
      const session = { id: `steer-${label}`, project: '/project', memory: [] };
      let queued = false, round = 0;
      const host = createContextHost(baseDeps(async () => ({}), {
        roundDriver: independent ? () => ({
          maxRounds: 6, authorize: () => true,
          perform: async () => {
            if (!queued) {
              queued = true;
              session._steerQueue = [{ text: '再运行 `npm test`', semanticText: '再运行 `npm test`' }];
            }
            return { ok: true, mutated: true };
          },
          model: async () => (++round === 1
            ? [
                { kind: 'toolCall', index: 0, id: 'a', name: 'edit', arguments: JSON.stringify({ path: 'a.js' }) },
                { kind: 'toolCall', index: 1, id: 'b', name: 'edit', arguments: JSON.stringify({ path: 'b.js' }) },
                { kind: 'finishReason', reason: 'tool_calls' }, { kind: 'done' }
              ]
            : stop('完成'))
        }) : undefined
      }));
      const options = { session, root: '/project', config: {}, typed: '修改 a.js 与 b.js', mode: 'agent' };
      if (independent) {
        await host.run(options, () => assert.fail('legacy selected'));
      } else {
        await host.run(options, async () => {
          const run = { session, mode: 'agent' };
          host.bind(run);
          session._steerQueue = [{ text: '再运行 `npm test`', semanticText: '再运行 `npm test`' }];
          await host.tool({}, { type: 'edit', path: 'a.js' }, '/project', run, async () => ({ ok: true, mutated: true }));
          host.steer(run, session._steerQueue.splice(0));
        });
      }
      assert.equal(host.ledgerSnapshot(session).goalRev, 1, `${label} 插话 goalRev 只能累计一次`);
    }

    // 2) 取消后到达的回执：终态仍是 cancelled，不因迟到成功而复写为完成。
    {
      const session = { id: `cancel-${label}`, project: '/project', memory: [] };
      const entered = Promise.withResolvers();
      const release = Promise.withResolvers();
      let round = 0;
      const host = createContextHost(baseDeps(async () => ({}), {
        roundDriver: independent ? () => ({
          maxRounds: 2, authorize: () => true,
          perform: async () => { entered.resolve(); return release.promise; },
          model: async () => (++round === 1
            ? [
                { kind: 'toolCall', index: 0, id: 'w', name: 'write', arguments: JSON.stringify({ path: 'a.js' }) },
                { kind: 'finishReason', reason: 'tool_calls' }, { kind: 'done' }
              ]
            : stop('完成'))
        }) : undefined
      }));
      const options = { session, root: '/project', config: {}, typed: '修改 a.js', mode: 'agent' };
      let legacyResult;
      const turn = independent
        ? host.run(options, () => assert.fail('legacy selected'))
        : host.run(options, async () => {
            const run = { session, mode: 'agent' };
            host.bind(run);
            legacyResult = await host.tool({}, { type: 'write', path: 'a.js' }, '/project', run, async () => {
              entered.resolve();
              return release.promise;
            });
            return host.beforeStop(run);
          });
      await entered.promise;
      host.cancel(session);
      release.resolve({ ok: true, mutated: true, changedFiles: 1 });
      const decision = await turn;
      assert.equal(decision.action, 'cancel', `${label} 取消终态`);
      assert.equal(decision.outcome, 'cancelled', `${label} 取消终态`);
      if (!independent) assert.equal(legacyResult?.cancelled, true, '旧循环返回取消结果');
    }

    // 3) 核查收敛：not_applied 不递增修订；收敛前新运行保持阻塞，收敛后恢复写入，旧步骤不重放。
    {
      const db = createSqliteLikeJournal(join(dir, `recon-${label}.json`));
      let writes = 0;
      const deps = owner => baseDeps(db(owner), { recordRuns: true });
      const s1 = { id: `recon-${label}`, project: '/project', memory: [] };
      let h1Round = 0;
      const h1Driver = independent ? () => ({
        maxRounds: 2, authorize: () => true,
        perform: async () => { writes++; return { ok: true, completed: false }; },
        model: async () => (++h1Round === 1 ? [
          { kind: 'toolCall', index: 0, id: 'w1', name: 'write', arguments: JSON.stringify({ path: 'a.js' }) },
          { kind: 'finishReason', reason: 'tool_calls' }, { kind: 'done' }
        ] : stop('完成'))
      }) : undefined;
      const h1 = createContextHost({ ...deps('o1'), roundDriver: h1Driver });
      const opts1 = { session: s1, root: '/project', config: {}, typed: '修改 a.js', mode: 'agent' };
      if (independent) {
        await h1.run(opts1, () => assert.fail('legacy'));
      } else {
        await h1.run(opts1, async () => {
          const run = { session: s1, mode: 'agent' };
          h1.bind(run);
          await h1.tool({}, { type: 'write', path: 'a.js' }, '/project', run, async () => {
            writes++;
            return { ok: true, completed: false };
          });
        });
      }
      assert.equal(writes, 1, `${label} 首次写入执行一次`);

      const s2 = { id: `recon-${label}`, project: '/project', memory: [] };
      const h2 = createContextHost(deps('o2'));
      await assert.rejects(h2.run({ session: s2, root: '/project', config: {}, typed: '继续', mode: 'agent' },
        async () => assert.fail('legacy must not run')), /RESULT_UNKNOWN/);
      assert.equal(writes, 1, `${label} 核查前不得新写入`);
      const reconciled = await h2.reconcileStep(s2, { resolution: 'not_applied' });
      assert.equal(reconciled.pending, false, `${label} 核查收敛`);

      const s3 = { id: `recon-${label}`, project: '/project', memory: [] };
      let s3Round = 0;
      const s3Driver = independent ? () => ({
        maxRounds: 2, authorize: () => true,
        perform: async () => { writes++; return { ok: true, mutated: true }; },
        model: async () => (++s3Round === 1 ? [
          { kind: 'toolCall', index: 0, id: 'w3', name: 'write', arguments: JSON.stringify({ path: 'a.js' }) },
          { kind: 'finishReason', reason: 'tool_calls' }, { kind: 'done' }
        ] : stop('完成'))
      }) : undefined;
      const h3 = createContextHost({ ...deps('o3'), roundDriver: s3Driver });
      const opts3 = { session: s3, root: '/project', config: {}, typed: '继续修改', mode: 'agent' };
      if (independent) {
        await h3.run(opts3, () => assert.fail('legacy'));
      } else {
        await h3.run(opts3, async () => {
          const run = { session: s3, mode: 'agent' };
          h3.bind(run);
          await h3.tool({}, { type: 'write', path: 'a.js' }, '/project', run, async () => {
            writes++;
            return { ok: true, mutated: true };
          });
        });
      }
      assert.equal(writes, 2, `${label} 收敛后只执行本轮写入，旧步骤不重放`);
    }
  }
});

// 实测 run_id 327cc49f：`bash product/recon/run_offline.sh` 连续 5 遍 ok:true / verdict pass，
// 但测试生成 __pycache__ 等副产物让执行器回报 mutated:true，record() 先递增 rev 再把通过的
// 证据记在旧 rev 上，verdict() 立刻把自己的绿灯判成 CHECK_STALE，自动重跑直到 RETRY_LIMIT。
test('验证命令自身带 mutated 副产物不作废证据，跨重启 changeRev 与证据修订一致', async t => {
  const dir=mkdtempSync(join(tmpdir(),'ol-self-mutated-'));
  t.after(()=>rmSync(dir,{recursive:true,force:true}));
  const dbPath=join(dir,'p1.json');
  const db1=createSqliteLikeJournal(dbPath)('owner-1');
  const requests=[];
  const invoke=async (command,payload={})=>{
    if(command==='agent_journal') requests.push(structuredClone(payload.request));
    return db1(command,payload);
  };
  const session={id:'self-mutated',project:'/project',memory:[]};
  const prompt='修正 sum.mjs 并运行 `bash product/recon/run_offline.sh`';
  const run={session,mode:'agent'};
  const runtime=runtimeFor({session,root:'/project',prompt,origin:'interactive'},{
    journal:createJournal(invoke),live:()=>true,stop:async()=>({ok:true}),notify:()=>{},succeeded:(_,r)=>r.ok===true
  });
  runtime.bind(run);
  await runtime.open();
  await runtime.execute(run,{type:'edit',path:'sum.mjs'},['sum.mjs'],async()=>({ok:true,mutated:true}));
  const verified=await runtime.execute(run,{type:'bash',command:'bash product/recon/run_offline.sh'},[],async()=>({
    ok:true,exitCode:0,content:'722/722\nALL GREEN',mutated:true,changedFiles:2
  }));
  assert.equal(verified.ok,true);
  assert.equal(verified.mutated,false,'通过的检查自身副产物不记作证据作废式变更');
  assert.equal(runtime.verdict(run).verification,'verified');
  assert.equal(runtime.verdict(run).reason,null);
  assert.equal(runtime.verdict(run).changeRev,1);
  const snap=runtime.snapshot();
  assert.equal(snap.rev,1);
  assert.equal(snap.evidence.length,1);
  assert.equal(snap.evidence[0].verdict,'verified');
  assert.equal(snap.evidence[0].changeRev,1);
  assert.equal(snap.checks[0].required,true);
  assert.equal(runtime.acceptance(run,{id:'1'},null).mark,'verified');
  assert.equal((await runtime.beforeStop(run)).outcome,'success');
  const receipts=requests.filter(r=>r.op==='receipt');
  assert.equal(receipts.length,2);
  const receipt=receipts.at(-1).data;
  assert.equal(receipt.ok,true);
  assert.equal(receipt.mutated,false,'Rust receipt.mutated 必须与账本同口径');
  assert.equal(receipt.verification,'verified');
  assert.equal(receipt.changeRev,1);
  const syncs=requests.filter(r=>r.op==='sync_ledger');
  const synced=syncs.at(-1).data;
  assert.equal(synced.rev,1);
  assert.equal(synced.changeRev,1);
  assert.equal(synced.evidence.at(-1).changeRev,1);
  const stored=Object.values(JSON.parse(readFileSync(dbPath,'utf8')).runs)[0].at(-1);
  assert.equal(stored.changeRev,1,'Rust change_rev 不得比证据 rev 多 1');
  assert.equal(stored.ledger.evidence[0].changeRev,1);

  // 模拟同步账本后进程中断（未 finish）：新宿主按持久化 changeRev 与证据水合后仍判已验证。
  const session2={id:'self-mutated',project:'/project',memory:[]};
  const host2=createContextHost({recordRuns:true,request:async()=>({ok:true}),setting:()=>undefined,memoryEnabled:()=>false,
    refreshSettings:async()=>{},invoke:createSqliteLikeJournal(dbPath)('owner-2'),toolName:c=>c.type,succeeded:(_,r)=>r.ok===true,notify:()=>{}});
  await host2.run({session:session2,root:'/project',config:{},typed:'继续收尾'},async()=>{
    const run2={session:session2,mode:'agent'};
    host2.bind(run2);
    const restored=host2.ledgerSnapshot(session2);
    assert.equal(restored.rev,1);
    assert.equal(restored.changeRev,1);
    assert.equal(restored.verdict,'verified');
    assert.equal(restored.reason,null);
    assert.equal(restored.evidence[0].changeRev,1);
    assert.equal(host2.acceptance(run2,{id:'2'},null).allow,true);
    assert.equal((await host2.beforeStop(run2)).outcome,'success');
  });
});

test('多条必检命令各自带 mutated 副产物时互不作废，全部通过后收敛为 verified',()=>sessionCase(async ({host,run,edit,step})=>{
  await edit();
  const first=await step({type:'cmd',command:'bash product/recon/run_offline.sh'},
    {ok:true,exitCode:0,content:'722/722\nALL GREEN',mutated:true,changedFiles:2});
  assert.equal(first.ok,true);
  let snap=host.ledgerSnapshot(run);
  assert.equal(snap.rev,1);
  assert.equal(snap.reason,'CHECK_MISSING');
  await step({type:'cmd',command:'node --test sum.test.mjs'},
    {...pass,mutated:true,changedFiles:1});
  snap=host.ledgerSnapshot(run);
  assert.equal(snap.rev,1);
  assert.equal(snap.verdict,'verified');
  assert.equal(snap.reason,null);
  assert.equal(snap.evidence.length,2);
  assert.equal(snap.evidence.every(ev=>ev.verdict==='verified'&&ev.changeRev===1),true);
  assert.equal(host.acceptance(run,{id:'2'},null).allow,true);
  assert.equal((await host.beforeStop(run)).outcome,'success');
  // 验证后的源码写入仍必须使旧证据过期。
  await edit();
  assert.equal(host.acceptance(run,{id:'2'},null).reason,'CHECK_STALE');
},undefined,'修正 sum.mjs 并运行 `bash product/recon/run_offline.sh` 和 `node --test sum.test.mjs`'));

test('验证命令运行期间并发写入推进修订仍必判 CHECK_STALE',()=>sessionCase(async ({host,run,session,edit})=>{
  await edit();
  const started=Promise.withResolvers(),release=Promise.withResolvers();
  const pending=host.tool({}, {type:'cmd',command:'bash product/recon/run_offline.sh'},session.project,run,async()=>{
    started.resolve();
    return release.promise;
  });
  await started.promise;
  await edit();
  release.resolve({ok:true,exitCode:0,content:'722/722\nALL GREEN',mutated:true,changedFiles:2});
  await pending;
  const snap=host.ledgerSnapshot(run);
  assert.equal(snap.rev,3,'并发写入后验证命令自身的 mutated 仍计入修订');
  assert.equal(snap.evidence.at(-1).changeRev,1);
  assert.equal(host.acceptance(run,{id:'3'},null).reason,'CHECK_STALE');
  const decision=await host.beforeStop(run);
  assert.equal(decision.reason,'CHECK_STALE');
  assert.notEqual(decision.outcome,'success');
},undefined,'修正 sum.mjs 并运行 `bash product/recon/run_offline.sh`'));

test('回退 recheckRequired 仍递增修订并判 CHECK_STALE',()=>sessionCase(async ({host,run,edit,verify})=>{
  await edit();
  await verify({...pass,mutated:true,changedFiles:1,recheckRequired:true});
  const snap=host.ledgerSnapshot(run);
  assert.equal(snap.rev,2);
  assert.equal(snap.evidence.at(-1).changeRev,1);
  assert.equal(snap.reason,'CHECK_STALE');
  assert.equal(host.acceptance(run,{id:'4'},null).reason,'CHECK_STALE');
  assert.equal((await host.beforeStop(run)).reason,'CHECK_STALE');
}));

test('验证失败或不可用且带 mutated 仍递增修订且不放行',()=>sessionCase(async ({host,run,edit,verify})=>{
  await edit();
  const failed=await verify({ok:false,exitCode:1,mutated:true,changedFiles:2,content:'ℹ tests 1\nℹ fail 1'});
  assert.equal(failed.ok,false);
  assert.equal(failed.failure?.code,'TEST_FAILED');
  const snap=host.ledgerSnapshot(run);
  assert.equal(snap.rev,2);
  assert.equal(snap.evidence.at(-1).verdict,'failed');
  assert.equal(snap.evidence.at(-1).changeRev,1);
  assert.notEqual(snap.verdict,'verified');
  assert.equal(host.acceptance(run,{id:'5'},null).allow,false);
  assert.notEqual((await host.beforeStop(run)).outcome,'success');
}));

// 真机 run 54da11e8：唯一写操作是 write_file 到 /var/folders/.../mrdayone-scratch/.../ocr.swift，
// 没有任何工作区文件被改，旧账本却把文件系统写入等同于工作区变更，推进 rev 并武装验证义务，
// 最终自动补救耗尽弹 CHECK_MISSING。外部写入仍要如实记账，但不得推进工作区证据修订。
test('外部 scratch 写入不推进工作区修订、不武装验证义务，但如实记录 mutated 与摘要', async () => {
  const records=[], summaries=[], warnings=[];
  let seq=0;
  const invoke=async (op,{request}={})=>{
    if(op==='rea_module_state' || op==='agent_artifact_probe') return {};
    records.push(request);
    if(request.op==='recover') return {seq:0,generation:1,runId:'x',pending:false};
    if(request.op==='begin') { seq=1; return {seq,generation:1,runId:'x',pending:false}; }
    if(request.op==='sync_ledger') return {seq,generation:1,runId:'x',pending:false,ledger:request.data};
    seq++;
    return {seq,generation:1,runId:'x',pending:false};
  };
  const scratch='/var/folders/ab/cd/T/mrdayone-scratch/mxnzlwt1450h/ocr.swift';
  await sessionCase(async ({host,run,step})=>{
    const receipt=await step({type:'write',path:scratch,content:'print("ocr")'},{ok:true,mutated:true,path:scratch});
    assert.equal(receipt.mutated,true,'实际写入仍如实返回 mutated');
    const snap=host.ledgerSnapshot(run);
    assert.equal(snap.rev,0,'外部写入不得推进工作区修订');
    assert.equal(snap.changeRev,0);
    assert.equal(snap.verdict,'not_required');
    assert.equal(snap.reason,null);
    assert.equal(host.acceptance(run,{id:'1'},{allow:true}).allow,true);
    const decision=await host.beforeStop(run);
    assert.equal(decision.action,'finish');
    assert.equal(decision.outcome,'success');
    assert.equal(decision.reason,null);
  },undefined,'写一个临时 OCR 脚本读取图片文字',{recordRuns:true,invoke,summary:r=>summaries.push(r),notify:m=>warnings.push(m)});
  const intent=records.find(r=>r.op==='intent');
  assert.equal(intent.data.effect,'write','外部写入仍记入运行日记意图');
  const receipt=records.filter(r=>r.op==='receipt').at(-1).data;
  assert.equal(receipt.mutated,true,'日记回执保留真实写入事实');
  assert.equal(receipt.workspaceMutated,false,'工作区变更标记必须为 false');
  assert.equal(receipt.verification,'not_required');
  assert.equal(receipt.changeRev,0);
  assert.deepEqual(summaries[0].files,[scratch],'外部写入进入运行摘要文件列表');
  assert.match(summaries[0].did.join('\n'),/write/);
  assert.deepEqual(warnings,[]);
});

test('外部写入不作废已验证证据，验证后的工作区写入仍 CHECK_STALE', ()=>sessionCase(async ({host,run,edit,verify,step})=>{
  await edit();
  await verify(pass);
  assert.equal(host.ledgerSnapshot(run).verdict,'verified');
  const scratch='/var/folders/ab/cd/T/mrdayone-scratch/mxnzlwt1450h/ocr.swift';
  const external=await step({type:'write',path:scratch,content:'print(1)'},{ok:true,mutated:true,path:scratch});
  assert.equal(external.mutated,true);
  assert.equal(host.ledgerSnapshot(run).verdict,'verified','外部写入不得使工作区证据过期');
  assert.equal((await host.beforeStop(run)).outcome,'success');
  await edit();
  assert.equal(host.acceptance(run,{id:'2'},null).reason,'CHECK_STALE');
  await verify(pass);
  assert.equal((await host.beforeStop(run)).outcome,'success');
},undefined,'修正 sum.mjs 并运行 `node --test sum.test.mjs`'));

test('工作区写入边界：相对/绝对/符号链接别名/移动删除/多根/命令/未知目标仍触发验证', async t => {
  const dir=mkdtempSync(join(tmpdir(),'ol-ws-boundary-'));
  const root=join(dir,'ws'), other=join(dir,'other');
  mkdirSync(join(root,'src'),{recursive:true});
  mkdirSync(join(other,'src'),{recursive:true});
  const alias=join(dir,'alias');
  symlinkSync(root,alias,'dir');
  t.after(()=>rmSync(dir,{recursive:true,force:true}));
  const external='/var/folders/ab/cd/T/mrdayone-scratch/run-boundary/out.js';
  const runCase=async (workspaceRoots,typed,check,overrides={})=>{
    const session={id:'boundary',project:root,memory:[],...(workspaceRoots?{workspaceRoots}:{})};
    const run={session,mode:'agent'};
    const host=createContextHost({request:async(_,e)=>e.event==='Stop'?{ok:true}:{ok:true},
      setting:()=>undefined,memoryEnabled:()=>false,refreshSettings:async()=>{},invoke:async()=>({}),
      toolName:c=>c.type,succeeded:(_,r)=>r.ok===true,notify:()=>{},...overrides});
    await host.run({session,root,config:{},typed},async()=>{
      host.bind(run);
      const step=(call,r)=>host.tool({},call,root,run,async()=>r);
      await check({host,run,step});
    });
  };
  for (const [label,call,result] of [
    ['相对路径',{type:'write',path:'src/relative.js',content:'x'},{ok:true,mutated:true}],
    ['工作区内绝对路径',{type:'write',path:join(root,'src/absolute.js'),content:'x'},{ok:true,mutated:true}],
    ['符号链接别名',{type:'write',path:join(alias,'src/link-alias.js'),content:'x'},{ok:true,mutated:true}],
    ['移动源在工作区',{type:'move',path:'src/from.js',to:external},{ok:true,mutated:true}],
    ['复制目标在工作区',{type:'copy',path:external,to:'src/to.js'},{ok:true,mutated:true}],
    ['删除工作区内文件',{type:'delete',path:'src/gone.js'},{ok:true,mutated:true}],
    ['命令写入',{type:'cmd',command:'touch src/from-cmd.js'},{ok:true,exitCode:0,mutated:true,content:'ok'}],
    ['未知目标',{type:'write',path:'',content:'x'},{ok:true,mutated:true}],
  ]) {
    await runCase(null,'修改文件',async ({host,run,step})=>{
      await step(call,result);
      assert.equal((await host.beforeStop(run)).reason,'CHECK_MISSING',label);
      assert.equal(host.ledgerSnapshot(run).verdict,'unverified',label);
    });
  }
  // 多工作区根：写入第二个根内仍必须触发验证。
  await runCase([root,other],'修改文件',async ({host,run,step})=>{
    await step({type:'write',path:join(other,'src/second-root.js'),content:'x'},{ok:true,mutated:true});
    assert.equal((await host.beforeStop(run)).reason,'CHECK_MISSING','多工作区根');
  });
  // 解析器无法证明目标在外部时按未知处理，绝不放水。
  await runCase(null,'写临时脚本',async ({host,run,step})=>{
    await step({type:'write',path:external,content:'x'},{ok:true,mutated:true});
    assert.equal((await host.beforeStop(run)).reason,'CHECK_MISSING','解析器返回未知');
  },{resolveWorkspaceTargets:async()=>null});
  // 全部目标都证明在外部时才放行（move 两端均在外部）。
  await runCase(null,'整理临时文件',async ({host,run,step})=>{
    await step({type:'move',path:external,to:'/var/folders/ab/cd/T/mrdayone-scratch/run-boundary/moved.js'},{ok:true,mutated:true});
    assert.equal((await host.beforeStop(run)).outcome,'success','纯外部 move 不应武装验证');
  });
});

test('工作区边界判定防字符串前缀绕过、相对路径逃逸与 ~ 未证明目标', async () => {
  const roots=['/project'];
  assert.equal(await workspaceMutationFor({type:'write',path:'/project-evil/a.js'},true,{roots}),false);
  assert.equal(await workspaceMutationFor({type:'write',path:'/project/src/a.js'},true,{roots}),true);
  assert.equal(await workspaceMutationFor({type:'write',path:'/project2/src/a.js'},true,{roots}),false);
  assert.equal(await workspaceMutationFor({type:'write',path:'../outside/a.js'},true,{roots}),true);
  assert.equal(await workspaceMutationFor({type:'write',path:'~/proj/a.js'},true,{roots}),true);
  assert.equal(await workspaceMutationFor({type:'write',path:'src/a.js'},false,{roots}),false);
});

test('a9ed46a3 复现：说明文、未完成状态、历史回顾与门槛引述不误提取必检项，正向请求保持准确', () => {
  const root = '/work';
  // 反向：说明文、未完成状态陈述、历史回顾、门槛/清单引述
  const ignoredPrompts = [
    '只解释 `npm test` 命令，请勿执行',
    '`npm test` 是否通过？',
    '建议门槛：Rust 单测（`cargo test --locked --lib`）、前端回归（`product/app` `npm test`）、完整 `run_offline.sh` 全绿',
    '建议门槛：Rust 单测（`cargo test --locked --lib`）、前端回归（`product/app` `npm test`）、完整 `run_offline.sh` 全绿、还没在 `9dadbfa` 树上补全确认',
    'Rust 单测（`cargo test --locked --lib`）、前端回归（`product/app` `npm test`）、完整 `run_offline.sh` 全绿、还没在 `9dadbfa` 树上补全确认',
    '还没在 `9dadbfa` 树上补全确认',
    '尚未运行 `npm test` 确认',
    '之前在 `dd1aa66` 上跑通了 `cargo test --locked --lib`、`npm test` 和 `run_offline.sh`',
    '用户消息里带了类似“建议门槛：Rust 单测（`cargo test --locked --lib`）、前端回归（`product/app` `npm test`）、完整 `run_offline.sh` 全绿”和“还没在 `9dadbfa` 树上补全确认”的说明文',
  ];
  for (const text of ignoredPrompts) {
    assert.equal(requiredChecks(text, root).size, 0, `不应提取：${text}`);
  }

  // 正向：已有回归与真实请求保持准确
  assert.equal(requiredChecks('能跑一下 `npm test` 吗？', root).size, 1);
  assert.equal(requiredChecks('跑一下 `npm test` 并通过', root).size, 1);
  assert.equal(requiredChecks('在 `cd product/app && npm test` 通过前不要停', root).size, 1);
  assert.equal(requiredChecks('修改说明并运行 `npm test`', root).size, 1);
  assert.equal(requiredChecks('请运行 `npm test`、`cargo test`', root).size, 2);
  assert.equal(requiredChecks('在 `npm test`、`cargo test` 通过前不要停', root).size, 2);

  // 混合文本：说明文与真实执行要求同在一段，只提取真实要求的命令
  const mixed = requiredChecks(
    '建议门槛：Rust 单测（`cargo test --locked --lib`）、前端回归（`product/app` `npm test`）、完整 `run_offline.sh` 全绿，还没在 `9dadbfa` 树上补全确认。请修复后运行 `npm test` 并通过。',
    root
  );
  assert.deepEqual([...mixed], [JSON.stringify([root, 'npm test'])]);
});

test('隐式根目录与显式 cd 目录区分：子目录跑通可满足隐式要求，根外与异目录冒充仍被严拒', async t => {
  const dir = mkdtempSync(join(tmpdir(), 'ol-dir-scope-'));
  const ws = join(dir, 'ws');
  const outside = join(dir, 'outside');
  mkdirSync(join(ws, 'product/app'), { recursive: true });
  mkdirSync(join(ws, 'product/app/src-tauri'), { recursive: true });
  mkdirSync(join(ws, 'other'), { recursive: true });
  mkdirSync(outside, { recursive: true });
  symlinkSync(outside, join(ws, 'escape-link'), 'dir');
  t.after(() => rmSync(dir, { recursive: true, force: true }));

  const cargoPass = { ok: true, exitCode: 0, content: 'test result: ok. 12 passed; 0 failed;' };

  // 1) 隐式根目录要求 npm test 与 cargo test --locked --lib，分别在子目录跑通即满足
  {
    const session = { id: 'implicit-subdir', project: ws, memory: [] };
    const run = { session, mode: 'agent' };
    const host = createContextHost({
      request: async () => ({ ok: true }),
      setting: () => undefined, memoryEnabled: () => false, refreshSettings: async () => {},
      invoke: async () => ({}), toolName: c => c.type, succeeded: (_, r) => r.ok === true, notify: () => {}
    });
    await host.run({ session, root: ws, config: {}, typed: '请修复并运行 `npm test`、`cargo test --locked --lib`' }, async () => {
      host.bind(run);
      // 根外目录 /tmp/fake 绝对不能冒充
      await host.tool({}, { type: 'bash', command: 'cd /tmp/fake && npm test' }, ws, run, async () => pass);
      assert.equal((await host.beforeStop(run)).reason, 'CHECK_MISSING', '根外目录不得满足隐式根目录检查');
      // 工作区内符号链接逃逸到外部目录同样不能冒充
      await host.tool({}, { type: 'bash', command: 'npm test', cwd: 'escape-link' }, ws, run, async () => pass);
      assert.equal((await host.beforeStop(run)).reason, 'CHECK_MISSING', '符号链接逃逸到工作区外不得满足');
      // 真实子目录 product/app 与 product/app/src-tauri 跑通满足
      await host.tool({}, { type: 'bash', command: 'npm test', cwd: 'product/app' }, ws, run, async () => pass);
      assert.equal((await host.beforeStop(run)).reason, 'CHECK_MISSING', '还缺 cargo test');
      await host.tool({}, { type: 'bash', command: 'cargo test --locked --lib', cwd: 'product/app/src-tauri' }, ws, run, async () => cargoPass);
      const decision = await host.beforeStop(run);
      assert.equal(decision.outcome, 'success');
      assert.equal(decision.reason, null);
    });
  }

  // 2) 前缀相似的根外目录（/work-evil vs /work）不得满足隐式根目录检查
  {
    const ledger = createLedger('请运行 `npm test`', '/work');
    const t1 = ledger.start();
    ledger.record(t1, inspectReceipt({ type: 'bash', command: 'npm test', cwd: '/work-evil' }, pass, '/work'), false);
    assert.equal(ledger.verdict().reason, 'CHECK_MISSING');
  }

  // 3) 显式 cd product/app && npm test 保持严格 [dir, command] 精确匹配，根目录和其他子目录均不能冒充
  {
    const ledger = createLedger('请运行 `cd product/app && npm test`', ws);
    ledger.record(ledger.start(), inspectReceipt({ type: 'bash', command: 'npm test' }, pass, ws), false);
    assert.equal(ledger.verdict().reason, 'CHECK_MISSING', '根目录不能冒充显式 product/app');
    ledger.record(ledger.start(), inspectReceipt({ type: 'bash', command: 'npm test', cwd: 'other' }, pass, ws), false);
    assert.equal(ledger.verdict().reason, 'CHECK_MISSING', '其他子目录不能冒充显式 product/app');
    ledger.record(ledger.start(), inspectReceipt({ type: 'bash', command: 'cd /tmp/fake && npm test' }, pass, ws), false);
    assert.equal(ledger.verdict().reason, 'CHECK_MISSING', '/tmp/fake 不能冒充显式 product/app');
    ledger.record(ledger.start(), inspectReceipt({ type: 'bash', command: 'npm test', cwd: 'product/app' }, pass, ws), false);
    assert.equal(ledger.verdict().verification, 'verified');
  }

  // 4) recheckRequired 锁定实际执行过的原目录，不能换目录冒充（即使原目录也是工作区根目录）
  {
    const ledger = createLedger('修正 sum.mjs 并运行 `npm test`', ws);
    const failedInApp = inspectReceipt({ type: 'bash', command: 'npm test', cwd: 'product/app' }, {
      ok: false, exitCode: 1, mutated: true, recheckRequired: true, content: 'ℹ fail 1'
    }, ws);
    ledger.record(ledger.start(), failedInApp, true, true);
    ledger.record(ledger.start(), inspectReceipt({ type: 'bash', command: 'npm test', cwd: 'other' }, pass, ws), false);
    assert.equal(ledger.verdict().reason, 'CHECK_STALE', 'recheckRequired 必须锁定原目录 product/app');
    ledger.record(ledger.start(), inspectReceipt({ type: 'bash', command: 'npm test', cwd: 'product/app' }, pass, ws), false);
    assert.equal(ledger.verdict().verification, 'verified');
  }

  // 5) snapshot -> hydrate 跨重启保持 explicitDir 语义
  {
    const ledger = createLedger('请运行 `npm test`', ws);
    ledger.changed();
    const restored = createLedger('继续', ws);
    restored.hydrate(JSON.parse(JSON.stringify(ledger.snapshot())));
    restored.record(restored.start(), inspectReceipt({ type: 'bash', command: 'npm test', cwd: 'product/app' }, pass, ws), false);
    assert.equal(restored.verdict().verification, 'verified');
  }
});

test('裸脚本名 run_offline.sh 与工作区内 bash/sh/zsh <相对路径>/run_offline.sh 匹配并拒绝越界冒充', async t => {
  const dir = mkdtempSync(join(tmpdir(), 'ol-bare-script-'));
  const ws = join(dir, 'ws');
  const outside = join(dir, 'outside');
  mkdirSync(join(ws, 'product/recon'), { recursive: true });
  mkdirSync(join(ws, 'other'), { recursive: true });
  mkdirSync(outside, { recursive: true });
  writeFileSync(join(ws, 'product/recon/run_offline.sh'), '#!/bin/sh\n');
  writeFileSync(join(ws, 'product/recon/other_script.sh'), '#!/bin/sh\n');
  writeFileSync(join(outside, 'run_offline.sh'), '#!/bin/sh\n');
  symlinkSync(join(outside, 'run_offline.sh'), join(ws, 'other/link_outside.sh'));
  symlinkSync(join(ws, 'product/recon/other_script.sh'), join(ws, 'other/run_offline.sh'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));

  const offlinePass = { ok: true, exitCode: 0, content: '980/980\nALL GREEN' };

  for (const okCmd of [
    'bash product/recon/run_offline.sh',
    'sh ./product/recon/run_offline.sh',
    'zsh product/recon/run_offline.sh',
  ]) {
    const ledger = createLedger('请运行 `run_offline.sh` 并通过', ws);
    ledger.record(ledger.start(), inspectReceipt({ type: 'bash', command: okCmd }, offlinePass, ws), false);
    assert.equal(ledger.verdict().verification, 'verified', okCmd);
  }

  for (const badCall of [
    { type: 'bash', command: `bash ${join(outside, 'run_offline.sh')}` },
    { type: 'bash', command: 'bash ../outside/run_offline.sh' },
    { type: 'bash', command: 'bash product/recon/run_offline.sh --list' },
    { type: 'bash', command: 'bash product/recon/other_script.sh' },
    { type: 'bash', command: 'bash other/link_outside.sh' },
    { type: 'bash', command: 'bash other/run_offline.sh' },
    { type: 'bash', command: 'bash product/recon/run_offline.sh && echo ok' },
  ]) {
    const ledger = createLedger('请运行 `run_offline.sh` 并通过', ws);
    ledger.record(ledger.start(), inspectReceipt(badCall, offlinePass, ws), false);
    assert.notEqual(ledger.verdict().verification, 'verified', `不应放行：${badCall.command}`);
  }

  // 若用户明确要求完整路径脚本，工作区内同名不同脚本不得冒充
  const explicitPathLedger = createLedger('请运行 `bash product/recon/run_offline.sh`', ws);
  explicitPathLedger.record(explicitPathLedger.start(), inspectReceipt({ type: 'bash', command: 'bash product/other/run_offline.sh' }, offlinePass, ws), false);
  assert.equal(explicitPathLedger.verdict().reason, 'CHECK_MISSING');

  // 若用户显式指定外部目录运行裸脚本，工作区内脚本不得冒充
  const externalDirLedger = createLedger(`请运行 \`cd ${outside} && run_offline.sh\``, ws);
  externalDirLedger.record(externalDirLedger.start(), inspectReceipt({ type: 'bash', command: 'bash product/recon/run_offline.sh' }, offlinePass, ws), false);
  assert.equal(externalDirLedger.verdict().reason, 'CHECK_MISSING');
});

test('runtime beforeStop 自动补救提示透出期望目录且不复报已通过的隐式子目录必检项', async () => {
  await sessionCase(async ({ host, run }) => {
    const decision = await host.beforeStop(run);
    assert.equal(decision.action, 'continue');
    assert.equal(decision.reason, 'CHECK_MISSING');
    assert.match(decision.content, /待通过必检项：cd \/project\/product\/app && npm test。/);
  }, undefined, '在 `cd product/app && npm test` 通过前不要停');

  await sessionCase(async ({ host, run, step }) => {
    await step({ type: 'bash', command: 'npm test', cwd: 'product/app' }, pass);
    const decision = await host.beforeStop(run);
    assert.equal(decision.action, 'continue');
    assert.equal(decision.reason, 'CHECK_MISSING');
    assert.match(decision.content, /待通过必检项：cargo test --locked --lib。/);
    assert.doesNotMatch(decision.content, /待通过必检项：[^。]*npm test/);
  }, undefined, '请运行 `npm test` 和 `cargo test --locked --lib`');
});

test('外部脚本与桌面操作按写入归类，只读查询不归类', () => {
  for (const action of ['script', 'type', 'click', 'key', 'open', 'focus', 'batch', 'perform', 'menu', 'login']) {
    assert.equal(isWriting({ type: 'app', action }), true, `app ${action} 修改外部状态`);
  }
  for (const action of ['apps', 'windows']) {
    assert.equal(isWriting({ type: 'app', action }), false, `app ${action} 是只读查询`);
  }
  assert.equal(isWriting({ type: 'system', op: 'run_applescript' }), true);
  assert.equal(isWriting({ type: 'system', op: 'open_app' }), true);
  assert.equal(isWriting({ type: 'system', op: 'apps' }), false);
  assert.equal(isWriting({ type: 'automation', method: 'keyboard.type' }), true);
  assert.equal(isWriting({ type: 'automation', method: 'screen.capture' }), false);
  assert.equal(isWriting({ type: 'uiclick', action: 'press' }), true);
});

test('termtask not_started 启动等待不锁死会话且不计完成/验证证据；shell_exited 与未完成仍判 RESULT_UNKNOWN', async () => {
  const records = [];
  let seq = 0;
  const invoke = async (op, { request } = {}) => {
    if (op === 'rea_module_state') return {};
    records.push(request);
    if (request.op === 'recover') return { seq: 0, generation: 1, runId: 'x', pending: false };
    if (request.op === 'begin') { seq = 1; return { seq, generation: 1, runId: 'x', pending: false }; }
    if (request.op === 'sync_ledger') return { seq, generation: 1, runId: 'x', pending: false, ledger: request.data };
    seq++;
    return { seq, generation: 1, runId: 'x', pending: false };
  };
  const notices = [];
  const session = { id: 'termtask-start', project: '/project', memory: [] };
  const run = { session, mode: 'agent' };
  const runtime = runtimeFor({ session, root: '/project', prompt: '运行 `npm test`', origin: 'interactive' }, {
    journal: createJournal(invoke), live: () => true, stop: async () => ({ ok: true }),
    notify: message => notices.push(message), succeeded: (_, result) => result?.ok === true
  });
  runtime.bind(run);
  await runtime.open();

  const starting = {
    type: 'termtask', path: 'npm test', command: 'npm test', cwd: '/project',
    running: false, completed: false, termtaskStarting: true, shellExited: false, ok: false,
    exitCode: null, stdout: '', stderr: '',
    content: '命令已写进 IDE 终端「npm test」，但等了 20 秒 shell 还没开始执行它（输出里没有这条命令的回显——终端还在启动）。这不是命令失败：别重发同一条命令，过一会儿用 terminal(action=read) 看它起没起来。'
  };
  const started = await runtime.execute(run, { type: 'termtask', command: 'npm test' }, [], async () => starting);
  assert.equal(started.ok, false, 'not_started 不得算执行成功/已完成');
  assert.equal(started.mutated, false);
  assert.equal(started.result.ok, false);
  assert.equal(started.result.termtaskStarting, true);
  assert.equal(started.result.completed, false);
  assert.deepEqual(notices, [], 'not_started 不得触发 RESULT_UNKNOWN 锁死');
  const pendingVerdict = runtime.verdict(run);
  assert.equal(pendingVerdict.verification, 'unverified', '启动等待不得成为有效验证证据');
  assert.equal(pendingVerdict.reason, 'CHECK_UNAVAILABLE', '不能错放成 CHECK_MISSING 或已验证');
  const startReceipt = records.filter(request => request.op === 'receipt').at(-1).data;
  assert.equal(startReceipt.mutated, false);
  assert.equal(startReceipt.reason, 'CHECK_UNAVAILABLE');
  assert.notEqual(startReceipt.reason, 'RESULT_UNKNOWN');

  // 没有进入阻塞态：只读与真实写入都仍可继续执行。
  const apps = await runtime.execute(run, { type: 'app', action: 'apps' }, [], async () => ({ ok: true, content: 'Finder' }));
  assert.equal(apps.ok, true);
  const edit = await runtime.execute(run, { type: 'edit', path: 'a.js' }, ['a.js'], async () => ({ ok: true, mutated: true }));
  assert.equal(edit.ok, true);
  assert.deepEqual(notices, []);

  // shell_exited 是真正的异常提前退出，仍应判 RESULT_UNKNOWN 并锁住后续写入/脚本。
  const shellExited = await runtime.execute(run, { type: 'termtask', command: 'echo x' }, [], async () => ({
    type: 'termtask', path: 'echo x', command: 'echo x', running: false, completed: true,
    termtaskStarting: false, shellExited: true, ok: false, content: '[ERROR] shell 已退出，命令未执行'
  }));
  assert.equal(shellExited.ok, false);
  assert.equal(shellExited.result.failure.code, 'RESULT_UNKNOWN');
  assert.deepEqual(notices, ['上次操作结果未确认，已暂停写入，请先检查实际变化。']);
  let scriptRuns = 0;
  await assert.rejects(
    runtime.execute(run, { type: 'app', app: 'Terminal', action: 'script', script: 'touch x' }, [], async () => { scriptRuns++; return { ok: true }; }),
    /RESULT_UNKNOWN/
  );
  assert.equal(scriptRuns, 0, '阻塞后 app(script) 必须在执行前被拦住');
  await assert.rejects(
    runtime.execute(run, { type: 'write', path: 'b.js', content: 'x' }, ['b.js'], async () => ({ ok: true, mutated: true })),
    /RESULT_UNKNOWN/
  );
  assert.deepEqual(notices, ['上次操作结果未确认，已暂停写入，请先检查实际变化。'], '重复阻塞不得重复告警');
});

test('drive 遇到 termtask not_started 不进入 reconcile，交回模型继续且收尾不判成功', async () => {
  const session = { id: 'drive-termtask', project: '/project', memory: [] };
  const run = { session, mode: 'agent' };
  const notices = [];
  const runtime = runtimeFor({ session, root: '/project', prompt: '启动本地服务', origin: 'interactive' }, {
    live: () => true, stop: async () => ({ ok: true }),
    notify: message => notices.push(message), succeeded: (_, result) => result?.ok === true
  });
  runtime.bind(run);
  const tool = (id, name, args) => ({ kind: 'toolCall', index: 0, id, name, arguments: JSON.stringify(args) });
  const doneCalls = [{ kind: 'finishReason', reason: 'tool_calls' }, { kind: 'done' }];
  const starting = {
    type: 'termtask', path: 'node server.js', command: 'node server.js', running: false, completed: false,
    termtaskStarting: true, shellExited: false, ok: false, content: '终端还在启动，过一会儿用 terminal(action=read) 看它起没起来。'
  };
  let rounds = 0;
  const decision = await runtime.drive(run, {
    maxRounds: 3, authorize: () => true,
    perform: async () => starting,
    model: async () => {
      rounds += 1;
      if (rounds === 1) return [tool('t-start', 'termtask', { command: 'node server.js' }), ...doneCalls];
      return [{ kind: 'token', delta: '先看终端回显' }, { kind: 'finishReason', reason: 'stop' }, { kind: 'done' }];
    }
  });
  assert.equal(rounds, 2, 'not_started 必须把等待说明交回模型继续下一轮，而不是终止为 RESULT_UNKNOWN');
  assert.equal(decision.action, 'finish');
  assert.equal(decision.outcome, 'incomplete', '启动等待不能算任务完成');
  assert.equal(decision.reason, 'CHECK_UNAVAILABLE', '非检查类启动等待也不得冒充通过或错报 CHECK_MISSING');
  assert.equal(notices.some(message => message.includes('上次操作结果未确认')), false);
});

test('插话目标变更：具体功能/交互补充推进 goalRev，提问/解释/否定与空泛主观评价不误杀', () => {
  for (const text of [
    '加上可拖动滑块',
    '把筛选和图表联动起来',
    '补充动画效果，并让滑块可拖拽',
    '改成 JSON 导出',
    '把按钮改成红色',
    '把动画改成 300ms',
    '支持键盘快捷键',
    '能加上筛选吗？',
    'add a draggable slider',
    '直接改筛选',
    '不要改动画只要筛选',
    '不需要重跑但加上筛选',
    '现在给页面加上筛选联动要求能拖动',
    '让滑块可以拖动',
    '不要改动画，只改筛选',
  ]) {
    const update = goalUpdate([{ text, semanticText: text }], '/work');
    assert.equal(update.changed, true, text);
    assert.equal(update.reverify, true, text);
  }
  for (const text of ['加上可拖动滑块', '筛选和图表联动', '加上动画效果']) {
    assert.equal(goalUpdate([{ text }], '/work').interaction, true, text);
  }
  assert.equal(goalUpdate([{ text: '改成 JSON 导出' }], '/work').interaction, false);
  for (const text of [
    '为什么滑块拖不动？',
    '这个动画是怎么实现的？',
    '解释一下这个筛选逻辑',
    '补充说明：这里只做解释，不用跑 `npm test`',
    '不用重跑测试',
    '不要重跑',
    '别动这个动画',
    '不用管筛选了',
    '先不要改动画',
    '好看一点',
    '更优雅',
    '优化一下',
    '把按钮改得更好看一点',
    '已经加上动画了',
    '帮我解释一下这个筛选联动',
    '能解释一下筛选联动吗？',
    'Is there a way to add a slider?',
    'Why does the slider not move?',
    '',
  ]) {
    const update = goalUpdate([{ text, semanticText: text }], '/work');
    assert.equal(update.changed, false, JSON.stringify(text));
    assert.equal(update.reverify, false, JSON.stringify(text));
    assert.equal(update.interaction, false, JSON.stringify(text));
  }
  assert.equal(goalUpdate([{ notice: { kind: 'job' }, body: '加上可拖动滑块' }], '/work').changed, false);
  assert.equal(goalRequiresInteraction('做一个可拖动滑块页面'), true);
  assert.equal(goalRequiresInteraction('解释一下为什么滑块拖不动'), false);
  assert.equal(goalRequiresInteraction('做一份带动画的汇报幻灯片'), false, '标准演示稿动画不强制浏览器交互');
  assert.equal(goalRequiresInteraction('做一份点击显示的汇报幻灯片'), false, '演示稿原生点击递进不强制独立交互页');
  assert.equal(goalRequiresInteraction('做一份可点击可拖动的交互演示稿'), true);
  assert.equal(goalRequiresInteraction('Is the slider draggable?'), false, '英文纯问句不要求交互验收');
  assert.equal(goalRequiresInteraction('滑块拖动'), false, '无动作的名词短语不强行升级为交互任务');
  assert.equal(goalRequiresInteraction('做一个可拖动滑块页面的方案'), false, '只要方案时不强制浏览器交互验收');
  assert.equal(goalUpdate([{ text: '加上动画效果' }], '/work', { slidesContext: true }).interaction, false);
  assert.equal(goalUpdate([{ text: '加上可拖动滑块' }], '/work', { slidesContext: true }).interaction, true);
});

test('预览证据分级：静态截图/健康检查不等于交互断言，失败回执不能被外层 ok:true 洗白', () => {
  const url = 'http://127.0.0.1:62445/index.html';
  const screenshot = inspectReceipt({ type: 'browser', action: 'screenshot', url },
    { ok: true, browserUrl: url, content: '截图' }, '/work');
  assert.equal(screenshot.kind, 'preview');
  assert.equal(screenshot.strength, 'static');
  assert.equal(screenshot.reason, null);

  const health = inspectReceipt({ type: 'browser', action: 'check', url },
    { ok: true, browserUrl: url, browserResult: '{"healthy":true}', content: 'ok' }, '/work');
  assert.equal(health.strength, 'health');
  assert.equal(inspectReceipt({ type: 'browser', action: 'check', url },
    { ok: true, browserUrl: url, browserResult: '{"healthy":false}', content: 'bad' }, '/work').reason, 'ARTIFACT_MISMATCH');

  const assertionCall = { type: 'browser', action: 'assert', url, selector: '#out', text: '75' };
  const assertion = inspectReceipt(assertionCall,
    { ok: true, browserUrl: url, browserResult: '{"exists":true,"visible":true}', content: 'ok' }, '/work');
  assert.equal(assertion.strength, 'assert');
  assert.equal(assertion.interaction, true);
  assert.equal(inspectReceipt(assertionCall,
    { ok: true, browserUrl: url, browserResult: '{"exists":false,"visible":false}', content: 'bad' }, '/work').reason, 'ARTIFACT_MISMATCH');
  assert.equal(inspectReceipt(assertionCall,
    { ok: true, browserUrl: url, browserResult: { exists: false, visible: false } }, '/work').reason, 'ARTIFACT_MISMATCH');

  assert.equal(inspectReceipt({ type: 'browser', action: 'batch', url, steps: [
    { op: 'slide', target: 'slider', percent: 75 },
    { op: 'assert', target: '#out', expectText: '75' },
  ] }, { ok: true, browserUrl: url, browserResult: '{"ok":true}', content: 'ok' }, '/work').strength, 'assert');
  assert.equal(inspectReceipt({ type: 'browser', action: 'batch', url, steps: [
    { op: 'click', target: 'Delete', expectAbsent: true, expectSelector: '#dialog' },
  ] }, { ok: true, browserUrl: url, browserResult: '{"ok":true,"exists":false}', content: 'ok' }, '/work').reason, null);
  assert.equal(inspectReceipt({ type: 'browser', action: 'batch', url, steps: [{ op: 'click', target: 'Save' }] },
    { ok: true, browserUrl: url, content: 'ok' }, '/work'), null);
  assert.equal(callRequiresInteraction({ type: 'write', path: 'index.html', content: '<script>addEventListener("click", fn)</script>' }), true);
  assert.equal(callRequiresInteraction({ type: 'edit', path: 'src/App.tsx', newString: 'const [on, setOn] = useState(false)' }), true);
  assert.equal(callRequiresInteraction({ type: 'write', path: 'deck.slides.html', content: '<script>x()</script>' }), false);
});

test('交互任务：静态截图不能放行，真实断言后通过；中途功能插话使旧证据 CHECK_STALE 并可重验恢复', async () => {
  const url = 'http://127.0.0.1:62445/index.html';
  await sessionCase(async ({ host, run, step }) => {
    await step({ type: 'write', path: 'index.html', content: '<html><body><input type="range"><div id="out">0</div></body></html>' }, { ok: true, mutated: true });
    await step({ type: 'browser', action: 'screenshot', url },
      { type: 'browser', path: 'screenshot', browserUrl: url, ok: true, content: '截图' });
    let snap = host.ledgerSnapshot(run);
    assert.equal(snap.verdict, 'unverified');
    assert.equal(snap.reason, 'CHECK_MISSING');
    assert.equal(snap.interactionRequired, true);
    const blocked = await host.beforeStop(run);
    assert.equal(blocked.action, 'continue');
    assert.equal(blocked.reason, 'CHECK_MISSING');
    assert.match(blocked.content, /仅截图或 check 不够/);

    const assertCall = { type: 'browser', action: 'assert', url, selector: '#out', text: '75' };
    const assertResult = {
      type: 'browser', path: 'assert', action: 'assert', browserUrl: url, ok: true,
      browserResult: '{"exists":true,"visible":true}', content: '{"exists":true,"visible":true}',
    };
    await step(assertCall, assertResult);
    snap = host.ledgerSnapshot(run);
    assert.equal(snap.verdict, 'verified');
    assert.equal((await host.beforeStop(run)).outcome, 'success');

    const steered = host.steer(run, [{ text: '再加上可拖动滑块和筛选联动', semanticText: '再加上可拖动滑块和筛选联动' }]);
    assert.equal(steered.changed, true);
    assert.equal(steered.goalRev, 1);
    snap = host.ledgerSnapshot(run);
    assert.equal(snap.verdict, 'stale');
    assert.equal(snap.reason, 'CHECK_STALE');
    assert.equal((await host.beforeStop(run)).reason, 'CHECK_STALE');

    await step(assertCall, assertResult);
    snap = host.ledgerSnapshot(run);
    assert.equal(snap.verdict, 'verified');
    assert.equal(snap.goalRev, 1);
    assert.equal((await host.beforeStop(run)).outcome, 'success');
  }, undefined, '做一个可拖动滑块页面并检查交互');
});

test('交互目标随账本快照持久化：即使日记丢掉顶层扩展字段，水合后仍要求交互证据', () => {
  const url = 'http://127.0.0.1:62445/index.html';
  const ledger = createLedger('做一个可拖动滑块页面', '/work');
  ledger.changed();
  ledger.record(ledger.start(), inspectReceipt({ type: 'browser', action: 'screenshot', url },
    { ok: true, browserUrl: url, content: '截图' }, '/work'), false);
  const snap = ledger.snapshot();
  assert.equal(snap.interactionRequired, true);
  assert.equal(snap.verdict, 'unverified');
  assert.equal(snap.reason, 'CHECK_MISSING');
  const stripped = JSON.parse(JSON.stringify(snap));
  delete stripped.interactionRequired;
  const restored = createLedger('继续', '/work');
  restored.hydrate(stripped);
  assert.equal(restored.verdict().reason, 'CHECK_MISSING');
  assert.equal(restored.verdict().interactionRequired, true);
});

test('非交互任务边界不回退：静态页面截图仍按既有预览证据放行', () =>
  sessionCase(async ({ host, run, step }) => {
    const url = 'http://127.0.0.1:62445/index.html';
    await step({ type: 'write', path: 'index.html', content: '<html><body>static</body></html>' }, { ok: true, mutated: true });
    await step({ type: 'browser', action: 'screenshot', url },
      { type: 'browser', path: 'screenshot', browserUrl: url, ok: true, content: '截图' });
    assert.equal(host.ledgerSnapshot(run).verdict, 'verified');
    assert.equal((await host.beforeStop(run)).outcome, 'success');
  }, undefined, '生成静态页面'));

test('交互任务不接受 build/typecheck 顶替：测试命令或真实断言才能满足交互验收', async () => {
  await sessionCase(async ({ host, run, step }) => {
    await step({ type: 'write', path: 'slider.html', content: '<input type="range"><div id="out">0</div>' }, { ok: true, mutated: true });
    await step({ type: 'bash', command: 'npm run build' },
      { ok: true, exitCode: 0, content: '✓ built in 120ms', artifactVerified: true });
    assert.equal(host.ledgerSnapshot(run).reason, 'CHECK_MISSING');
    await step({ type: 'bash', command: 'npm test' }, pass);
    assert.equal(host.ledgerSnapshot(run).verdict, 'verified');
    assert.equal((await host.beforeStop(run)).outcome, 'success');
  }, undefined, '做一个可拖动滑块页面');
});

test('非代码图文交付：bash mkdir + 生图 + 写多份 .md + probeArtifact 返回 verified → settleStop 成功且无 CHECK_MISSING', async () => {
  const verifiedFiles = [
    { path: '雪溪夜归.png', sha256: '1'.repeat(64), bytes: 120040, width: 1024, height: 1024 },
    { path: 'poem.md', sha256: '2'.repeat(64), bytes: 256 },
    { path: 'handoff.md', sha256: '3'.repeat(64), bytes: 512 },
    { path: 'README.md', sha256: '4'.repeat(64), bytes: 384 },
  ];
  const calls = [];
  const invoke = async (name, args) => {
    if (name !== 'agent_artifact_probe') return {};
    calls.push(args.action);
    if (args.action === 'begin') return { token: 'poem-baseline' };
    assert.equal(args.token, 'poem-baseline');
    return { status: 'verified', files: verifiedFiles };
  };
  await sessionCase(async ({ host, run, step }) => {
    await step({ type: 'bash', command: 'mkdir -p output && lumind-image --out 雪溪夜归.png' }, { ok: true, exitCode: 0, changedFiles: 1, mutated: true });
    await step({ type: 'write_file', path: 'poem.md', content: '# 雪溪夜归\n' }, { ok: true, mutated: true });
    await step({ type: 'edit_file', path: 'handoff.md', content: '## 交接\n' }, { ok: true, mutated: true });
    await step({ type: 'write_file', path: 'README.md', content: '说明\n' }, { ok: true, mutated: true });
    const stop = await host.settleStop(run);
    assert.equal(stop.outcome, 'success', stop.content);
    assert.notEqual(stop.reason, 'CHECK_MISSING');
    assert.deepEqual(calls, ['begin', 'verify']);
    const snap = host.ledgerSnapshot(run);
    assert.equal(snap.verdict, 'verified');
    assert.equal(snap.evidence[0].facts.kind, 'artifact');
    assert.equal(snap.evidence[0].facts.files.length, 4);
  }, undefined, '写一首七言绝句并配插图', { invoke });
  assert.equal(calls.at(-1), 'release');
});

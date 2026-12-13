import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createContextHost } from '../../release/frontend/ol_context_wave3.js';
import { inspectReceipt, requiredChecks } from '../../release/frontend/agent/evidence.js';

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
  const invoke=async (op,{request}={})=>{
    if(op==='rea_module_state') return {};
    records.push(request);
    return {seq:records.length,generation:1,runId:'x',pending:false};
  };
  await sessionCase(async ({host,run,session,edit})=>{
    await assert.rejects(host.tool({}, {type:'edit',path:'sum.mjs'},session.project,run,async()=>{throw Error('lost');}),/lost/);
    await assert.rejects(edit(),/RESULT_UNKNOWN/);
  },undefined,'修改', {recordRuns:true,invoke});
  assert.deepEqual(records.map(r=>r.op),['recover','begin','intent','receipt']);
  assert.equal(records.at(-1).data.reason,'RESULT_UNKNOWN');
  assert.equal(records.at(-1).data.verification,'unverified');
});
test('停止之后才到的写入回执只记一次，保留实际变化且不恢复执行',async()=>{
  const records=[], warnings=[], summaries=[];
  const invoke=async (_, {request}={})=>{
    if(!request) return {};
    records.push(request);
    return {seq:records.length,generation:1,runId:'x',pending:false};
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
  assert.deepEqual(records.map(r=>r.op),['recover','begin','intent','cancel','receipt']);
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


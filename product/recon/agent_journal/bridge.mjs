import {test} from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {runInNewContext} from 'node:vm';
import {createJournal} from '../../release/frontend/agent/journal.js';

// 真正执行发布脚本。仅提供 Tauri 2 入口，防止包装器递归和 UI 静默断线。
test('旧作业不启动，授权后把领取票交给执行器', async () => {
  const calls=[], timers=[];
  let button, click, enabled=false, approved=false;
  const scope={sessionId:'s',root:'/project'};
  const window={__OL_CURRENT_SCOPE__:()=>scope,confirm:()=>approved,prompt:()=> 'report',alert:assert.fail,
    __TAURI_INTERNALS__:{async invoke(name,args){
      calls.push([name,args]);
      if (name==='ol8_agent_status') return {state:enabled?'asleep':'paused'};
      if (name==='ol8_agent_set_job') {enabled=true; return {ok:true};}
      if (name==='ol8_agent_tick') return {woke:enabled,ticket:'t'};
      return {};
    }}};
  const document={body:{},getElementById:()=>button,createElement:()=>({addEventListener:(name,f)=>click=f}),
    querySelector:name=>name==='.settings-dropdown'?{appendChild:el=>button=el}:null};
  runInNewContext(readFileSync(new URL('../../release/frontend/ol_agentbar.js',import.meta.url),'utf8'),{
    document,window,localStorage:{getItem:key=>key==='ol_agent_job'?'legacy':null},setInterval:fn=>timers.push(fn)
  });
  const tick=async()=>{timers[0]();await new Promise(resolve=>setImmediate(resolve));};
  await tick();
  const event={stopPropagation(){},isTrusted:true};
  await click(event);
  assert.equal(enabled,false);
  approved=true;await click(event);await tick();
  assert.deepEqual(JSON.parse(JSON.stringify(calls.filter(([cmd])=>cmd==='ol8_agent_set_job'))),[['ol8_agent_set_job',{job:'report',enabled:true,...scope}]]);
  assert.equal(calls.at(-1)[0],'ol8_agent_run_turn');
  assert.equal(calls.at(-1)[1].ticket,'t');
});

// 重复意图不能给执行器第二次许可。核销必须绑定用户刚看到的快照及原会话。
test('重复意图和跨会话确认被拒绝',async()=>{
  const scope={sessionId:'s',root:'/project'};
  const handle={runId:'r',generation:1,seq:1,pending:false};
  let seen=false;
  const journal=createJournal(async (cmd,{request})=>{
    assert.equal(cmd,'agent_journal');
    if (request.op==='begin') return {...handle};
    if (request.op==='intent') {
      const duplicate=seen;seen=true;
      return {pending:false,seq:2,duplicate};
    }
    if (request.op==='recover') return {...handle,seq:2,pending:true,canAbandon:true};
    assert.equal(request.op,'abandon');assert.equal(request.expectedSeq,2);
    return {pending:false,seq:3};
  });
  const h=await journal.begin(scope);
  const intent={stepId:'s1',effect:'write'};
  await journal.intent(h,intent);
  await assert.rejects(journal.intent(h,intent),/STEP_ALREADY_RECORDED/);
  const snap=await journal.recover(scope);
  await assert.rejects(journal.abandon({...scope,sessionId:'another'},snap,{confirmed:true}));
  await assert.rejects(journal.abandon(scope,snap,{confirmed:false}));
  assert.equal((await journal.abandon(scope,snap,{confirmed:true})).pending,false);
  await assert.rejects(journal.abandon(scope,snap,{confirmed:true}));
});

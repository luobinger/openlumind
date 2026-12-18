import {test} from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {runInNewContext} from 'node:vm';
import {createJournal} from '../../release/frontend/agent/journal.js';

// 真正执行发布脚本。仅提供 Tauri 2 入口，防止包装器递归和 UI 静默断线。
test('旧作业不启动，授权后把领取票交给执行器', async () => {
  const calls=[], timers=[];
  let button, enabled=false;
  const scope={sessionId:'s',root:'/project'};
  const window={__OL_CURRENT_SCOPE__:()=>scope,confirm:assert.fail,prompt:assert.fail,alert:assert.fail,
    __TAURI_INTERNALS__:{async invoke(name,args){
      calls.push([name,args]);
      if (name==='ol8_agent_status') return {state:enabled?'asleep':'paused'};
      if (name==='ol8_agent_set_job') {enabled=true; return {ok:true};}
      if (name==='ol8_agent_tick') return {woke:enabled,ticket:'t'};
      return {};
    }}};
  const makeNode=(tag='')=>{
    const attrs=new Map(), listeners=new Map(), children=[];
    const node={tagName:String(tag).toUpperCase(),children,parentNode:null,disabled:false,checked:false,value:'',
      get firstChild(){return children[0]||null;},
      appendChild(c){c.parentNode=node;children.push(c);return c;},
      removeChild(c){const i=children.indexOf(c);if(i>=0)children.splice(i,1);c.parentNode=null;return c;},
      remove(){if(node.parentNode)node.parentNode.removeChild(node);},
      setAttribute(k,v){attrs.set(k,String(v));if(k==='id')node.id=String(v);},
      getAttribute(k){return k==='id'&&node.id?node.id:(attrs.has(k)?attrs.get(k):null);},
      addEventListener(n,f){if(!listeners.has(n))listeners.set(n,[]);listeners.get(n).push(f);},
      dispatchEvent(ev){return Promise.all((listeners.get(ev.type)||[]).map(f=>f({stopPropagation(){},preventDefault(){},target:node,isTrusted:true,...ev}))).then(r=>r.at(-1));},
      find(pred){if(pred(node))return node;for(const c of children){const m=c.find(pred);if(m)return m;}return null;}};
    return node;
  };
  const head=makeNode('head'), body=makeNode('body'), menu=makeNode('div');
  menu.appendChild=(el)=>{button=el;return makeNode('div');};
  const document={head,body,createElement:t=>makeNode(t),createTextNode:t=>({find:()=>null,text:String(t)}),
    getElementById:id=>(id==='olBackgroundReport'?button:(body.find(n=>n.id===id)||head.find(n=>n.id===id))),
    querySelector:name=>name==='.settings-dropdown'?menu:null};
  runInNewContext(readFileSync(new URL('../../../design/archive/legacy-frontend-patch/scripts/ol_agentbar.js',import.meta.url),'utf8'),{
    document,window,localStorage:{getItem:key=>key==='ol_agent_job'?'legacy':null},setInterval:fn=>timers.push(fn),
    Date,Number,String,Object,Array,Error,RegExp,Promise
  });
  const tick=async()=>{timers[0]();await new Promise(resolve=>setImmediate(resolve));};
  await tick();
  const event={stopPropagation(){},isTrusted:true};
  await button.dispatchEvent({type:'click',...event});
  const modal=document.getElementById('olBgReportBackdrop');
  const jobInput=modal.find(n=>n.getAttribute('data-ol-bgreport-job')==='1');
  const consent=modal.find(n=>n.getAttribute('data-ol-bgreport-consent')==='1');
  const submit=modal.find(n=>n.getAttribute('data-ol-bgreport-enable')==='1');
  jobInput.value='report';
  await jobInput.dispatchEvent({type:'input'});
  assert.equal(submit.disabled,true);
  await submit.dispatchEvent({type:'click',...event});
  assert.equal(enabled,false);
  consent.checked=true;
  await consent.dispatchEvent({type:'change'});
  assert.equal(submit.disabled,false);
  await submit.dispatchEvent({type:'click',...event});
  await tick();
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

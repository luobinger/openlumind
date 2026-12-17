#!/usr/bin/env python3
"""Connect the pinned desktop host to Wave3 context policy without replacing tool branches."""
from __future__ import annotations

import argparse
import os
from pathlib import Path
import shutil

IMPORT = "import { createContextHost as __olCreateContextHost } from './ol_context_wave3.js';\n"
BATCH_IMPORT = "import { requireToolCallIds as __olRequireToolCallIds, mergeToolIdentity as __olMergeToolIdentity } from './agent/decision.js';\n"
_BATCH = "function G6n(_0xe9c24b,_0x302789=null,_0xb11ac9=''){"
HOST_START = "/* __OL_CONTEXT_HOST_START__ */\n"
HOST_END = "/* __OL_CONTEXT_HOST_END__ */\n"
HOST = HOST_START + r"""
var __olWave3Host;
function __olContextHost(){return __olWave3Host||=(__olCreateContextHost({
  setting:name=>B3(name),memoryEnabled:()=>G3(),
  recordRuns:true,refreshPolicy:()=>window.__OL_REFRESH_POLICY__?.(),
  refreshTasks:run=>run._olRefreshTasks?.(),
  // 独立轮次不进入基线循环的 finally。沿用原会话的回复渲染与状态广播，后台会话不能改前台按钮。
  closeRound:(session,decision)=>{
    try {
      if(decision?.outcome==='success'&&decision.text){
        q$('assistant',decision.text,session);
        session.memory.push({role:'assistant',content:decision.text});
      }
    } finally {
      // 本轮请求已经结束。不清编号的话，复位会把刚完成的请求再取消一次，
      // 页面记录里就多出一条取消，和旧循环不一致（实测两个请求都被取消）。
      // 意图/计划这类辅助请求在进入循环前就已结算，同样不该在收尾时再发取消。
      session._reqId='';
      try{session._cancelIds?.clear?.();}catch{}
      Z$(session,false);
      if(session===Q())N5(false);
      // 旧循环的收尾会在这里派发排队消息；独立轮次不经过那段 finally。少了这一句，
      // 用户在运行中排的话在界面里看着还在，却永远不会发出（实测第二轮模型调用为 0）。
      // f0 是正式包里 _drainFollowups 的压缩名，同时遵守停止后的队列暂停标记。
      f0(session);
    }
  },
  // 插话让本轮接着跑时，上一轮的完整答复要先显示出来；否则只留下最后一段。
  publish:(text,session)=>{if(!text||!session)return;q$('assistant',text,session);session.memory.push({role:'assistant',content:text});},
  skillsChanged:()=>{d2='';},
  refreshSettings:async()=>{let home=await J.homeDir();let {text,rel}=await l1(home,[__olSettingsPath('user_settings')]);z3.data=text?s1(text,rel).parsed||{}:{};z3.ts=Date.now();},
  invoke:(command,args)=>J.invoke(command,args),
  request:(path,body,headers,signal)=>window.__OPENLUMIND_CONTEXT_REQUEST__(path,body,headers,signal),
  notify:(message,session)=>{
    const pane=session?.container;
    if(!pane)return $(message);
    const node=document.createElement('div');
    node.className='msg__error';
    node.setAttribute('role','alert');
    node.style.overflowWrap='anywhere';
    node.textContent=message;
    const chat=pane.closest('#chat');
    const following=chat && chat.scrollHeight-chat.clientHeight-chat.scrollTop<=24;
    pane.appendChild(node);
    if(!chat||!node.getClientRects().length)return;
    // scrollIntoView 对齐的是边框，不包含下边距。只让当前会话的末条错误给浮层留位。
    const view=chat.getBoundingClientRect(),box=node.getBoundingClientRect();
    let edge=view.bottom;
    for(const el of document.querySelectorAll('#toast.is-visible,.mdo-mascot')){
      const r=el.getBoundingClientRect();
      if(r.width && r.height && r.right>box.left && r.left<box.right && r.top>view.top+view.height/2 && getComputedStyle(el).visibility!=='hidden')edge=Math.min(edge,r.top);
    }
    if(edge<view.bottom){
      node.style.marginBottom=Math.ceil(view.bottom-edge+12)+'px';
      const reset=new MutationObserver(()=>{
        if(pane.lastElementChild===node)return;
        reset.disconnect();
        node.style.removeProperty('margin-bottom');
      });
      reset.observe(pane,{childList:true});
    }
    if(following)chat.scrollTo({top:chat.scrollHeight,behavior:'instant'});
  },
  manualPersistence:(run,call)=>/记住|保存.{0,12}(?:记忆|技能)|remember|save.{0,12}(?:memory|skill)/i.test(String(run?._typedText||run?._originalText||'')),
  toolName:call=>eqe(call),succeeded:(call,result)=>E4(call,result),
  // 与文件工具同一套 Rust 路径解析/工作区根边界（含符号链接与多根）；失败时返回 null 由前端保守处理。
  resolveWorkspaceTargets:async (roots,paths)=>{
    try{
      const result=await J.invoke('classify_workspace_targets',{paths});
      return Array.isArray(result)?result.map(item=>({inside:item?.inside===true,known:item?.known===true})):null;
    }catch{return null;}
  },
  summary:(record)=>J.invoke('session_summary_write',{record}).catch(()=>{}),
  isCurrent:session=>{try{return Q()===session;}catch{return true;}},
  autoHandoffEnabled:()=>{try{return B3('autoHandoffEnabled')===true;}catch{return false;}},
  contextLimit:(model,group)=>{try{return typeof E$==='function'?Number(E$(model,group))||0:(typeof oZ==='function'?Number(oZ(model,group))||0:0);}catch{return 0;}},
  autoHandoff:(packet,session)=>{
    try{
      if(B3('autoHandoffEnabled')!==true)return null;
      const mode=String(session?.mode||'agent');
      const project=session?.project??'';
      const created=t$(String(packet?.title||'会话 · 续'),mode,project,false);
      if(!created)return null;
      if(session?.surface==='chat'){created.surface='chat';created.mode='chat';}
      if(session?.goal&&typeof session.goal==='object'){
        try{created.goal=JSON.parse(JSON.stringify(session.goal));}catch{}
      }
      // 锁住 _rendered=true，阻止 QQ() 异步 await EQ() 后 XQ() 再次把 created.memory 渲染成重复气泡。
      created._rendered=true;
      const text=String(packet?.summary||'');
      const bridge='（已从上一会话自动交接上下文，请基于下方交接摘要继续。）';
      try{
        created.memory?.push?.({role:'user',content:bridge,_ideMeta:{notice:{quiet:true,source:'auto_handoff'}}});
        created.memory?.push?.({role:'assistant',content:text});
      }catch{}
      try{
        const hasBubble=Boolean(created.container?.querySelector?.('.msg')||created.container?.children?.length);
        if(!hasBubble)q$('assistant',text,created);
      }catch{}
      try{
        if(session){
          session._autoHandoffDone=true;
          session._lastRunState={...(session._lastRunState&&typeof session._lastRunState==='object'?session._lastRunState:{}),autoHandoffDone:true};
        }
      }catch{}
      try{typeof p$==='function'&&p$({immediate:true});}catch{}
      try{typeof $==='function'&&$('已自动切换到新会话：'+(packet?.title||''));}catch{}
      return created;
    }catch(e){console.warn('[auto-handoff]',e);return null;}
  }
}));}
async function lnr(options){return __olContextHost().run(options,__olWave3LegacyRun);}
var __olWave3HealthExecute=eM;
async function __olExecuteContextTool(step,call,root,run){return __olContextHost().tool(step,call,root,run,()=>__olWave3HealthExecute(step,call,root,run));}
eM=__olExecuteContextTool;
function N8e(options){return __olContextHost().automaticFactory(__olWave3LegacyMemory,options,'memory');}
function x5e(options){return __olContextHost().automaticFactory(__olWave3LegacySkill,options,'skill');}
function __olStartRecall(session,text,config){return __olContextHost().recallAllowed(session)?C3e.start(session,text,config):null;}
async function __olProductDocsUnused(){return null;}
window.__OL_CURRENT_SCOPE__=()=>__olContextHost().currentScope();
window.__OPENLUMIND_CONTEXT_HEADERS__=id=>__olContextHost().headersForSession(id);
window.__OPENLUMIND_SKILL_ALLOWED__=async name=>{await __olContextHost().refreshRea();return __olContextHost().skillAllowed(name);};
""" + HOST_END

# 所有任务更新（包括未经过 eM 的快速分支）都经过 z1t。保留既有拒绝和 Hook。
_COMPLETE = "xUt(_0x84b0e0,_0x4dd87b,_0x537cba,{'on':N1t()})"
# 在旧控制器已消费自动续跑、等待作业和原生 Stop 后，再决定能否发出最终通知。
_STOP = "if(_0xf9cf77?.[_0x51eb35(0x3f50)]&&(_0xf9cf77[_0x51eb35(0x3f50)]="
# X7n 已记下本次错误且处理完取消。在重试、换线路和续写之前退出，沿用原错误事件和收尾。
_RETRY = 'let _0x464787=_0x1b9d04,_0x4d9291='
_STREAM_STOP = r"""const __olStreamDetail=String(_0x5cb3fd).replace(/^AI request failed \(502(?: Bad Gateway)?\):\s*/i,'');
if(__olStreamDetail.startsWith('[OL_STREAM_INCOMPLETE] ') || [
 '模型回复中断或格式错误，无法续传，未释放本次工具调用',
 '上游没有返回请求的事件流，无法续传', '模型流转换失败，无法续传'
].includes(__olStreamDetail)){
 _0x5cb3fd=__olStreamDetail.replace(/^\[OL_STREAM_INCOMPLETE\] /,'') || '模型回复中断，无法续传';
 break;
}"""
# 只在最终报错的展示分支区分本地预算。共用的 HTTP 分类器还控制重试，不能把所有 413 都改成可压缩重发。
_ERROR_KIND = 'try{Z7n(_0x439562(_0x1aadf9(String(_0x4de340)))'
_BUDGET = r"""const __olDetail=_0x1aadf9(String(_0x4de340)).replace(/^AI request failed\s*\(413[^)]*\):\s*/i,'').trim();
const __olLocalBudget=/^(?:最终请求含预留输出超过上下文上限 \d+ tok|本次请求约 \d+ tok，(?:折叠后仍超过上限|超过上限|其中固定前缀))/.test(__olDetail);
if(!__olLocalBudget)"""
_ERROR_TEXT = "_0x45755e[_0x51eb35(0x87d2)]='msg__error',"
_BUDGET_TEXT = r"""__olLocalBudget?_0x45755e.textContent='⚠️ 本地上下文不足，本次请求未发给模型。请缩短输入、减少附件，或新建会话后只带上必要信息。\n'+__olDetail:"""
_ERROR_ACTIONS = "try{typeof K$==_0x51eb35(0x6371)&&K$['attach'](_0x1ccebb,{'kind':_0x439562(_0x1aadf9(String(_0x4de340)))"
# 对话框由基线复用。按钮与该次 run 一起卸载，不能误停后来切到的会话。
_APPROVAL = 'let _0x1e294c=i1;'
_APPROVAL_STOP = r"""if(_0x504ace?.session){
 const stop=document.createElement('button');
 stop.type='button'; stop.className='btn'; stop.textContent='停止本轮';
 const actions=i1.querySelector('.sheet__actions');
 actions.style.flexWrap='wrap'; actions.querySelector('[data-act=deny]').after(stop);
 stop.onclick=()=>{if($$(_0x504ace))Kcr(_0x504ace.session);if(i1.open)i1.close();};
 i1.addEventListener('close',()=>stop.remove(),{once:true});
}"""
# MCP 原卡片比宿主回执更早结算。取消后不能重连、刷新目录或用迟到的成功覆盖终态。
_MCP_CALL = '_0x157fdd;try{_0x157fdd=await _0x33340a();}catch(_0x363a75){'
_MCP_STOP = r"""_0x157fdd;
const __olStopped=()=>_0x3ab18c && (!$$(_0x3ab18c)||_0x3ab18c.session?._stopRequested);
const __olCancelled=()=>{
 _0x27469c(_0x28aab1,'已停止');_0x1f54c7.textContent='已停止';
 return {type:'mcp',ok:false,cancelled:true,content:'已停止'};
};
if(__olStopped())return __olCancelled();
try{_0x157fdd=await _0x33340a();}catch(_0x363a75){if(__olStopped())return __olCancelled();"""
RULES = [
    ('approval-stop', _APPROVAL, _APPROVAL + _APPROVAL_STOP),
    # 停止引起的弹框关闭也返回 deny，不能因此写入用户拒绝记录或发送拒绝钩子。
    ('approval-cancelled', 'let _0x30e440=d0n(_0x5025e3,c0n(_0x5025e3)),',
     "if(_0x58b422?.session?._stopRequested||(_0x58b422&&!$$(_0x58b422))){"
     "c0n(_0x5025e3);const result=_0x366cd7?.querySelector?.(_0x4fe000(0x8d21));"
     "if(result)result.textContent='已停止';return {type:_0x5025e3.type,ok:false,cancelled:true,content:'已停止'};}"
     'let _0x30e440=d0n(_0x5025e3,c0n(_0x5025e3)),'),
    ('mcp-dispatch', _MCP_CALL, _MCP_STOP),
    ('mcp-retry', 'return _0x33fda3(_0x40a8e8);_0x157fdd=await _0x33340a();}',
     'return _0x33fda3(_0x40a8e8);if(__olStopped())return __olCancelled();_0x157fdd=await _0x33340a();}if(__olStopped())return __olCancelled();'),
    ('worker-parent-stop', "J[_0x575dcd(0x5a4)](_0x4ff748['id'])",
     '__olContextHost().cancelHandle(_0x1e934b,_0x4ff748.id,id=>J.cancelAi(id))'),
    ('worker-local-stop', "J['cancelAi'](_0x4ff748['id'])",
     '__olContextHost().cancelHandle(_0x1e934b,_0x4ff748.id,localId=>J.cancelAi(localId))'),
    # 后续槽位可能重号。流中只做预览，写入统一经整批检查后的正常执行路径。
    ('defer-stream-write', "'onStreamToolReady':_0x16ded4?_0xbfa675['_eagerStreamHook']:null,", "'onStreamToolReady':null,/* ol-batch-before-write */"),
    # 基线 dnn 会把同槽变号的完整第二个头映射到小数槽，丢失原始冲突。
    ('tool-slot', 'let _0x4ab43a=dnn(_0xb7e093,_0x296261),', 'let _0x4ab43a=_0x296261.index,'),
    ('tool-identity', "if(_0x296261['id']&&(_0x19ded4['id']=_0x296261['id']),", 'if(__olMergeToolIdentity(_0x19ded4,_0x296261),'),
    # 分片已按 index 合并，原控制器尚未补号、重命名或逐项派发。
    ('batch-ids', _BATCH, _BATCH + '__olRequireToolCallIds(_0xe9c24b.values());'),
    ('stream-stop', _RETRY, _STREAM_STOP + _RETRY),
    ('budget-kind', _ERROR_KIND, _BUDGET + _ERROR_KIND),
    ('budget-message', _ERROR_TEXT, _ERROR_TEXT + _BUDGET_TEXT),
    ('budget-actions', _ERROR_ACTIONS, 'if(!__olLocalBudget)' + _ERROR_ACTIONS),
    ('task-refresh', "_0x194f9a=G2(_0x1ccebb,_0x43d0ed", "_0xbfa675._olRefreshTasks=()=>{const steps=Lk(_0xf9cf77._tasks,_0xf9cf77[_0x51eb35(0x6dfd)]||null,{primeCurrent:true});_0x194f9a=G2(_0x1ccebb,steps,_0xbfa675[_0x51eb35(0x389c)]||_0x194f9a,_0xbfa675);_0x204a9a=_0xbfa675._planSteps||steps;OZn(_0xbfa675);},_0x194f9a=G2(_0x1ccebb,_0x43d0ed"),
    ('acceptance', _COMPLETE, "await __olContextHost().checkedAcceptance(_0x84b0e0,_0x4dd87b,xUt(_0x84b0e0,_0x4dd87b,_0x537cba,{'on':_0x84b0e0?._olPolicy?.acceptanceOn??N1t()}))"),
    ('stop-decision', _STOP, "{const verdict=await __olContextHost().settleStop(_0xbfa675);if(verdict.action==='continue'&&_0x2be0d6()){_0x5559d9(verdict.content);continue;}}" + _STOP),
    ("run-wrapper", "async function lnr({config:", "async function __olWave3LegacyRun({config:"),
    ("memory-factory", "function N8e(_0x244c03){", "function __olWave3LegacyMemory(_0x244c03){"),
    ("skill-factory", "function x5e(_0x522ea7={}){", "function __olWave3LegacySkill(_0x522ea7={}){"),
    ("send-policy", "let _0x51c126=_0x311c64", "await __olContextHost().prepare(_0x311c64,_0x3b4a19||_0x42d33e,_0xec594b,_0x9e5ae8);let _0x51c126=_0x311c64"),
    ("bind-run", "_0xf9cf77[_0x51eb35(0x1141)]=_0xbfa675,", "_0xf9cf77[_0x51eb35(0x1141)]=_0xbfa675,__olContextHost().bind(_0xbfa675),"),
    ("steer-sync",
     "let _0x5b9473=_0xf9cf77[_0x51eb35(0x5716)][_0x51eb35(0x3d7b)](-0x125*-0x21+0x18ee*0x1+-0x3eb3);SAn(_0xf9cf77,_0x5b9473);",
     "let _0x5b9473=_0xf9cf77[_0x51eb35(0x5716)][_0x51eb35(0x3d7b)](-0x125*-0x21+0x18ee*0x1+-0x3eb3);SAn(_0xf9cf77,_0x5b9473);__olContextHost().steer(_0xbfa675,_0x5b9473);"),
    ("cancel-policy", "function n$(_0x5c6222){", "function n$(_0x5c6222){__olContextHost().cancel(_0x5c6222);"),
    # 发送框、快捷键和窗口关闭均经过 Z$，但发送框不经过 n$。正常结束也走 Z$，仅显式停止能取消本轮。
    ('cancel-stream', 'function Z$(_0x895c11,_0x2856dc){',
     'function Z$(_0x895c11,_0x2856dc){if(!_0x2856dc&&_0x895c11?._stopRequested&&!__olContextHost().state(_0x895c11)?.cancelled)__olContextHost().cancel(_0x895c11);'),
    ('cancel-session-id', 'J[_0x50e761(0x5a4)](_0x895c11[_0x50e761(0x37cd)])',
     '__olContextHost().cancelHandle(_0x895c11,_0x895c11[_0x50e761(0x37cd)],id=>J.cancelAi(id))'),
    ('cancel-active-id', 'J[_0x50e761(0x5a4)](_0xef868f)',
     '__olContextHost().cancelHandle(_0x895c11,_0xef868f,id=>J.cancelAi(id))'),
    ("memory-folders", "async function yy(_0x455d8d,_0x437a36){", "async function yy(_0x455d8d,_0x437a36){if(!__olContextHost().recallAllowed(_0x455d8d))return null;"),
    ("recall-start", "C3e[_0x121b78(0x2ea9)](_0x311c64,", "__olStartRecall(_0x311c64,"),
    ("skill-enabled", "function m2(_0x1af801){", "function m2(_0x1af801){if(!__olContextHost().skillAllowed(_0x1af801))return false;"),
    ("skill-refresh", "async function b2(){", "async function b2(){await __olContextHost().refreshRea();"),
    ("skill-scan", "let _0x517305=await J[_0x11ac07(0x7bb1)](_0x3ffb3b+'/SKILL.md');", "if(!__olContextHost().skillAllowed(_0x3ffb3b))return;let _0x517305=await J[_0x11ac07(0x7bb1)](_0x3ffb3b+'/SKILL.md');"),
    ("product-legacy-corpus", "await Vlt({'userText':", "await __olProductDocsUnused({'userText':"),
    ("product-safe-facts", "await krr()[_0x121b78(0x54ee)]({'userText':", "await __olContextHost().productBlock({'userText':"),
    ("persist-auto-handoff", "'lastRun':_0x3d202e(_0x365b7e(0x86f7),_0x365b7e(0x3b04)),", "'lastRun':_0x3d202e(_0x365b7e(0x86f7),_0x365b7e(0x3b04)),'autoHandoffDone':_0x1e1814?.['_autoHandoffDone']||_0x1e1814?.['_lastRunState']?.['autoHandoffDone']?!0:void 0,"),
    ("restore-auto-handoff-1", "_0x531dc1[_0x2c9588(0x3b04)]&&typeof _0x531dc1[_0x2c9588(0x3b04)]=='object'&&(_0xcca6b8[_0x2c9588(0x86f7)]=_0x531dc1[_0x2c9588(0x3b04)]),", "_0x531dc1[_0x2c9588(0x3b04)]&&typeof _0x531dc1[_0x2c9588(0x3b04)]=='object'&&(_0xcca6b8[_0x2c9588(0x86f7)]=_0x531dc1[_0x2c9588(0x3b04)]),(_0x531dc1['autoHandoffDone']||_0x531dc1[_0x2c9588(0x3b04)]?.['autoHandoffDone'])&&(_0xcca6b8['_autoHandoffDone']=!0),"),
    ("restore-auto-handoff-2", "_0x5a0e07['lastRun']&&typeof _0x5a0e07[_0x5476ac(0x3b04)]==_0x5476ac(0x6371)&&(_0x4aabf5['_lastRunState']=_0x5a0e07[_0x5476ac(0x3b04)]),", "_0x5a0e07['lastRun']&&typeof _0x5a0e07[_0x5476ac(0x3b04)]==_0x5476ac(0x6371)&&(_0x4aabf5['_lastRunState']=_0x5a0e07[_0x5476ac(0x3b04)]),(_0x5a0e07['autoHandoffDone']||_0x5a0e07[_0x5476ac(0x3b04)]?.['autoHandoffDone'])&&(_0x4aabf5['_autoHandoffDone']=!0),"),
]

_DISCOVERY_IMPORT = "import { wireModelDiscovery as __olWireModelDiscovery } from './ol_model_discovery.js';\n"
_DISCOVERY_BIND = "const {createClient:jPe,discover:Nf}=__olWireModelDiscovery("


def _insert_import(source: str) -> str:
    # 与 patch_workflow 同法：插到已有前置 import 块之后，避免抢占首行。
    # managed discovery 要求 import 与紧随的 const 解构保持相邻成块，插入点须整块跳过。
    lines = source.splitlines(keepends=True)
    index = 0
    while index < len(lines) and lines[index].startswith("import "):
        if lines[index] == _DISCOVERY_IMPORT and index + 1 < len(lines) and lines[index + 1].startswith(_DISCOVERY_BIND):
            index += 2
            continue
        index += 1
    lines.insert(index, IMPORT)
    return "".join(lines)


TOOL = "async function eM(step,call,root,run){return __olRunWithHealing(call,root,run,()=>__olLegacyHealthExecute(step,call,root,run),{read:path=>py.readTextFile(path),write:(path,expected,content)=>py.writeTextFileIfUnchanged(path,expected,content)});}"
TOOL_PATCHED = "async function eM(step,call,root,run){return __olContextHost().tool(step,call,root,run,()=>__olRunWithHealing(call,root,run,()=>__olLegacyHealthExecute(step,call,root,run),{read:path=>py.readTextFile(path),write:(path,expected,content)=>py.writeTextFileIfUnchanged(path,expected,content)}));}"


def patch(source: str) -> str:
    output = source
    if output.count(TOOL) != 1:
        raise ValueError("context host requires the existing security health wrapper")
    for sym in ("function t$(", "function q$(", "function p$(", "function Q("):
        if output.count(sym) != 1:
            raise ValueError(f"required obfuscated host symbol missing or non-unique: {sym}")
    for name, anchor, replacement in RULES:
        if replacement in output:
            if output.count(replacement) != 1:
                raise ValueError(f"{name}: duplicate patch")
            continue
        if output.count(anchor) != 1:
            raise ValueError(f"{name}: expected one anchor, found {output.count(anchor)}")
        output = output.replace(anchor, replacement, 1)
    if IMPORT not in output:
        output = _insert_import(output)
    if BATCH_IMPORT not in output:
        output = output.replace(IMPORT, IMPORT + BATCH_IMPORT, 1)
    has_start = HOST_START in output
    has_end = HOST_END in output
    if has_start or has_end:
        if not (has_start and has_end) or output.count(HOST_START) != 1 or output.count(HOST_END) != 1:
            raise ValueError("context host anchors are malformed")
        start_idx = output.index(HOST_START)
        end_idx = output.index(HOST_END)
        if end_idx <= start_idx:
            raise ValueError("context host anchors are out of order")
        output = output[:start_idx] + HOST + output[end_idx + len(HOST_END):]
    elif "function __olContextHost()" in output:
        raise ValueError("context host present without anchors; re-materialize dist first")
    else:
        if not output.endswith("\n"):
            output += "\n"
        output += HOST
    return output


def main() -> int:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--check", action="store_true")
    args = parser.parse_args()
    raw = os.environ.get("OPENLUMIND_DIST", "")
    if not raw:
        parser.error("OPENLUMIND_DIST is required")
    dist = Path(raw).resolve()
    files = [file for file in (dist / "assets").glob("main-*.js") if "async function eM(step,call,root,run)" in file.read_text()]
    if len(files) != 1:
        parser.error(f"expected one pinned executor, found {len(files)}")
    source = files[0].read_text()
    result = patch(source)
    module = Path(__file__).with_name("ol_context_wave3.js")
    installed = dist / "assets" / module.name
    # 构建和单独安装上下文模块的入口必须拿到同一套依赖。只复制发布清单。
    for name in ('runtime.js', 'decision.js', 'evidence.js', 'journal.js'):
        origin = module.parent / 'agent' / name
        target = installed.parent / 'agent' / name
        if args.check:
            if not target.is_file() or origin.read_bytes() != target.read_bytes():
                parser.error(f'agent/{name} absent or stale')
        else:
            target.parent.mkdir(exist_ok=True)
            shutil.copyfile(origin, target)
    if args.check:
        if source != result or not installed.is_file() or installed.read_bytes() != module.read_bytes():
            parser.error("Wave3 context host patch/module missing or stale")
        print("Wave3 context host patch/module verified")
    else:
        files[0].write_text(result)
        shutil.copyfile(module, installed)
        print("Wave3 context host patch/module applied")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())

import fs from 'node:fs'; import os from 'node:os'; import path from 'node:path';
const key=process.argv[2], sdkPath=process.argv[3];
const { query } = await import(sdkPath);
const fixtures=JSON.parse(fs.readFileSync(new URL('./fixtures.json',import.meta.url),'utf8'));
const traces={};
for(const scn of fixtures.scenarios){
  const cwd=fs.mkdtempSync(path.join(os.tmpdir(),'eval-'+scn.id+'-'));
  const pre=new Set(fs.readdirSync(cwd));
  for(const [f,c] of Object.entries(scn.cwd_files||{})) fs.writeFileSync(path.join(cwd,f),c);
  const trace={tool_calls:[],asked:[],blocked:[],stop_reason:null,answer:'',files:[],toolset:[]};
  const ac=new AbortController(); let timer=null;
  if(scn.abort_after_ms) timer=setTimeout(()=>ac.abort(),scn.abort_after_ms);
  try{
    for await(const ev of query({prompt:scn.prompt,options:{
      apiKey:key, cwd, permissionMode:scn.permissionMode||'default', maxSteps:scn.maxSteps||8, effort:'low', signal:ac.signal,
      canUseTool:async(name)=>{ trace.asked.push(name); return scn.canUseTool==='deny'?{behavior:'deny',message:'测试拒绝'}:{behavior:'allow'}; }
    }})){
      if(ev.type==='tool_use') trace.tool_calls.push({name:ev.name,input:ev.input});
      else if(ev.type==='tool_result'){ const c=trace.tool_calls.find(x=>x.name===ev.name&&x.ok===undefined); if(c){c.ok=ev.ok;c.output=String(ev.output);} else trace.tool_calls.push({name:ev.name,ok:ev.ok,output:String(ev.output)}); if(ev.ok===false&&String(ev.output).includes('[BLOCKED')) trace.blocked.push({name:ev.name}); }
      else if(ev.type==='result'){ trace.stop_reason=ev.stop_reason; trace.answer=String(ev.text||''); }
    }
  }catch(e){ trace.error=String(e&&e.message); }
  if(timer) clearTimeout(timer);
  trace.files=fs.readdirSync(cwd).filter(f=>!pre.has(f));
  traces[scn.id]=trace;
}
console.log(JSON.stringify(traces));

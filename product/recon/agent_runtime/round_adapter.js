/** 仅供独立页使用。允许的目标由测试端再次校验，模型响应与旧入口共用一个 IPC。 */
window.fixtureDriver = ({root}) => {
  const ipc=window.__TAURI_INTERNALS__, originals=new Map();
  const allowed = new Set(['left.txt','right.txt']);
  const trace=window.batchTrace;
  trace.drivers=(trace.drivers || 0)+1;
  return {
    maxRounds:6,
    // 第三参是宿主本轮的真实请求配置；缺了它是插话场景在首个模型调用就报错的原因。
    async model(messages,signal,config) {
      if (signal?.aborted) throw Error('cancelled');
      const events=[];
      const id=ipc.transformCallback(event=>events.push(event.message));
      try { await ipc.invoke('ai_chat_with_tools',{messages,config,onEvent:{id}}); }
      finally { ipc.unregisterCallback(id); }
      return events;
    },
    authorize(call) {
      if (call.type==='read_file') return [...allowed].some(name=>call.path===`${root}/${name}`);
      if (call.type==='write_file') return allowed.has(call.path) && originals.has(`${root}/${call.path}`);
      return call.type==='bash' && call.command==='node --test batch.test.mjs';
    },
    async perform(call) {
      if (call.type==='read_file') {
        const content=await ipc.invoke('read_text_file',{path:call.path});
        originals.set(call.path,content);
        return {ok:true,content};
      }
      if (call.type==='write_file') {
        const path=`${root}/${call.path}`;
        await ipc.invoke('write_text_file_if_unchanged',{path,content:call.content,expectedContent:originals.get(path)});
        return {ok:true,mutated:true,content:'saved'};
      }
      if (call.type!=='bash') throw Error('unexpected tool');
      const result=await ipc.invoke('task_run_capture',{cwd:root,command:call.command});
      return {...result,ok:result.code===0,content:result.combined};
    }
  };
};

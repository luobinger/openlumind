// A16 仅替代桌面边界。完整消息和工具定义留在隔离页面，诊断只传受控字段。
(() => {
  const callbacks = new Map();
  let id = 0;
  window.__TAURI_INTERNALS__ = {
    metadata: {currentWindow:{label:'main'}, currentWebview:{label:'main'}},
    transformCallback(cb) { callbacks.set(++id, cb); return id; },
    unregisterCallback(key) { callbacks.delete(key); },
    convertFileSrc() { return 'about:blank'; },
    async invoke(cmd, args={}) {
      if (cmd === 'plugin:event|listen') return ++id;
      if (cmd === 'ai_chat_with_tools') {
        // 额外的上下文可能跟在回执后面，不能把最后一条消息当作回执。
        const last = args.messages.findLast(m => m.role === 'tool');
        const text = String(last?.content || '');
        const receipt = {
          id: last?.tool_call_id,
          updated: /Updated task #1\b/.test(text),
          read: text.match(/a[-+]b/)?.[0],
          code: text.match(/CHECK_MISSING|CHECK_STALE|TEST_FAILED/)?.[0],
          card: document.body.innerText.match(/(\d)\/1 完成/)?.[1],
        };
        const reply = await fixtureIPC(cmd, {receipt});
        // Rust 可能在命令失败前已经发出事件。先逐条交给页面，再传递同一调用的错误。
        const events = Array.isArray(reply) ? reply : reply.events;
        const send = callbacks.get(args.onEvent.id);
        events.forEach((message,index) => send({message,index}));
        if (reply.error) throw reply.error;
        return;
      }
      if (cmd === 'plugin:store|get') return [null, false];
      if (cmd.endsWith('_list') || cmd.startsWith('list_')) return [];
      if (['plugin:dialog|open','home_dir','read_dir','path_mtimes','read_text_file',
           'write_text_file_if_unchanged','task_run_capture','agent_journal'].includes(cmd)) {
        return fixtureIPC(cmd, args);
      }
      return null;
    }
  };
  window.__TAURI_EVENT_PLUGIN_INTERNALS__ = {unregisterListener() {}};
})();

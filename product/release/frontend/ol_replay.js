/* Old conversations predate rendered snapshots: reconstruct from their real events. */
(function (root) {
  'use strict';
  const calls = m => Array.isArray(m?.tool_calls) ? m.tool_calls : [];
  const hidden = m => m?.role === 'system' || m?._ideMeta?.notice?.quiet === true ||
    ['harness_note', 'post_compact_files'].includes(m?._ideMeta?.kind);
  // 可见通知也占独立位置；跨过它合并，会把通知前的回复挪到通知后。
  const realUser = m => m?.role === 'user' && !hidden(m);
  // 这些元数据的交互由主渲染器/JVn 绑定，不能合并后移到另一条消息上。
  const protectedMessage = m => m?.role === 'assistant' && !!(m._ideMeta?.imported ||
    m._ideMeta?.heldSteps?.length || m._ideMeta?.planOffer);
  const finished = m => m?.role === 'assistant' && !calls(m).length;
  const boundary = m => realUser(m) || finished(m) || protectedMessage(m);
  const text = value => typeof value === 'string' ? value : value == null ? '' : JSON.stringify(value, null, 2);

  /** from/to/load 使用 transcript 的半开区间；existing 的对象和条目不被覆盖。 */
  async function recover({from, to, page, existing, total, load, render}) {
    const map = new Map(existing || []);
    if (!(to > from)) return map;
    let start = from, end = to, events = page.slice();
    // 页首可能是上一页开始的一次工具响应，页尾也可能停在工具结果上。
    while (start > 0) {
      const a = Math.max(0, start - 128);
      const previous = await load(a, start);
      if (!previous || previous.length === 0) break;
      events = previous.concat(events);
      start = start - previous.length;
      if (previous.some(boundary)) break;
    }
    while (end < total && !realUser(events[events.length - 1]) && !finished(events[events.length - 1])) {
      const b = Math.min(total, end + 128);
      const next = await load(end, b);
      if (!next || next.length === 0) break;
      events = events.concat(next);
      end = end + next.length;
      if (next.some(m => realUser(m) || finished(m))) break;
    }
    let group = [];
    const flush = () => {
      if (group.some(entry => entry.message.role === 'assistant')) emit(group, map, from, to, render);
      group = [];
    };
    events.forEach((message, offset) => {
      const seq = start + offset;
      if (map.has(seq) || realUser(message)) { flush(); return; }
      if (hidden(message)) {
        if (seq >= from && seq < to) map.set(seq, {skip: true});
        return;
      }
      if (protectedMessage(message) || (message.role === 'assistant' &&
          group.some(entry => protectedMessage(entry.message)))) flush();
      if (message.role === 'assistant' || message.role === 'tool') group.push({message, seq});
      if (finished(message)) flush();
    });
    flush();
    return map;
  }
  /** 保留末条 assistant 的操作栏与监听器，前面的正文只移动 DOM，不重画 Markdown。 */
  function emit(entries, map, from, to, render) {
    const assistants = entries.filter(entry => entry.message.role === 'assistant');
    const anchor = assistants[assistants.length - 1].seq;
    const first = entries[0].seq;
    const last = entries[entries.length - 1].seq;
    if (anchor < from || anchor >= to) {
      for (const {seq} of entries) if (seq >= from && seq < to) map.set(seq, {skip: true});
      return;
    }
    const doc = root.document;
    const bodyParts = doc.createElement('div');
    const toolNodes = new Map();
    let node;
    for (const {message, seq} of entries) {
      if (message.role === 'assistant') {
        const host = doc.createElement('div');
        const rendered = render(message, seq, host);
        const body = rendered?.querySelector('.msg__body');
        if (!body) return; // 渲染器合同不匹配时留给原有逐条路径，不能吞消息。
        for (const child of Array.from(body.childNodes)) bodyParts.appendChild(child);
        node = rendered;
        for (const call of calls(message)) {
          const detail = doc.createElement('details');
          detail.setAttribute('class', 'ol-replay-tool');
          const summary = doc.createElement('summary');
          summary.textContent = text(call.function?.name || call.name || '工具');
          const args = doc.createElement('pre');
          args.textContent = text(call.function?.arguments ?? call.arguments);
          detail.appendChild(summary);
          detail.appendChild(args);
          bodyParts.appendChild(detail);
          if (call.id) toolNodes.set(call.id, detail);
        }
      } else {
        const output = doc.createElement('pre');
        output.textContent = text(message.content);
        const detail = toolNodes.get(message.tool_call_id);
        // 找不到对应调用的原始结果也保留，不把它伪造成成功的工具卡。
        (detail || bodyParts).appendChild(output);
      }
    }
    const body = node.querySelector('.msg__body');
    for (const child of Array.from(body.childNodes)) body.removeChild(child);
    for (const child of Array.from(bodyParts.childNodes)) body.appendChild(child);
    for (const {seq} of entries) if (seq >= from && seq < to) map.set(seq, {skip: true});
    map.set(anchor, {node, first, last});
  }
  root.__OL_REPLAY__ = {recover};
})(typeof window === 'undefined' ? globalThis : window);

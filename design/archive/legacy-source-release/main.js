import { Channel, invoke, isTauri } from '@tauri-apps/api/core';
import './workspace.css';

/**
 * 源码候选窗口：只走桌面壳的会话命令和 AI 命令，不读固定前端快照。
 *
 * 消息全部按文本渲染（模型、工具和用户输入都可能带 HTML）。会话先读最后一页，
 * 「加载更早的消息」再按页补，避免一个长会话把整段工具历史塞进 WebView。
 */
const pageSize = 80;
const modelKey = 'openlumind.source.model';
// 搜索由客户端自己出公网：这两个工具的定义与 shell 里 web_search / web_fetch 命令的参数一一对应，
// 不经过网关，也不收成只连模型地址。schema 抄自产品自己的 prompts/tools.json。
const tools = [
  {
    type: 'function',
    function: {
      name: 'web_search',
      description: '联网搜索，返回标题、真实链接和摘要。需要事实、近况或出处时先用它。',
      parameters: { type: 'object', properties: { query: { type: 'string' } }, required: ['query'] },
    },
  },
  {
    type: 'function',
    function: {
      name: 'web_fetch',
      description: '读取一个网页的正文。搜索结果里的链接要先用它读过再下结论。',
      parameters: { type: 'object', properties: { url: { type: 'string' } }, required: ['url'] },
    },
  },
];
const maxToolRounds = 6;
const list = document.querySelector('#sessions');
const listStatus = document.querySelector('#sessions-status');
const status = document.querySelector('#conversation-status');
const title = document.querySelector('#conversation-title');
const messages = document.querySelector('#messages');
const scroll = document.querySelector('#conversation');
const older = document.querySelector('#older');
const retry = document.querySelector('#retry');
const sidebar = document.querySelector('#sidebar');
const toggle = document.querySelector('#sidebar-toggle');
const modelLabel = document.querySelector('#model-label');
const settings = document.querySelector('#settings');
const settingsToggle = document.querySelector('#settings-toggle');
const settingsCancel = document.querySelector('#settings-cancel');
const baseUrlInput = document.querySelector('#base-url');
const apiKeyInput = document.querySelector('#api-key');
const modelInput = document.querySelector('#model-name');
const protocolSelect = document.querySelector('#protocol');
const composerForm = document.querySelector('#composer-form');
const composer = document.querySelector('#composer');
const send = document.querySelector('#send');
const stop = document.querySelector('#stop');
const newSession = document.querySelector('#new-session');

let selected = null;
let revision = 0;
let first = 0;
let session = null;
let thread = [];
let nextSequence = 0;
let sending = false;
let requestId = null;
let cancelRequested = false;

/** 消息由用户、模型或工具提供，一律以文本展示，不能当成 HTML 注入。 */
function messageNode(message, streaming = false) {
  const labels = { user: '你', assistant: 'OpenLumind', tool: '工具结果' };
  if (!Object.hasOwn(labels, message?.role)) return null;
  const content = typeof message.content === 'string' ? message.content
    : Array.isArray(message.content) ? message.content.flatMap(part => {
      if (typeof part?.text === 'string') return [part.text];
      if (part?.type === 'image_url') return ['[图片]'];
      return [];
    }).join('\n') : '';
  const calls = Array.isArray(message.tool_calls) ? message.tool_calls : [];
  // 流式回复的第一帧之前内容是空的；这里必须先建出气泡，否则增量无处可写。
  if (!content && !calls.length && !streaming) return null;
  const node = document.createElement('li');
  const label = document.createElement('span');
  const body = document.createElement('p');
  node.className = 'message';
  node.dataset.role = message.role;
  label.textContent = labels[message.role];
  body.textContent = content || calls.map(call => call?.function?.name).filter(Boolean).join('、');
  node.append(label, body);
  return node;
}

function saveModel(model) {
  try { localStorage.setItem(modelKey, JSON.stringify(model)); } catch { /* 存储被禁用时仍可本次使用 */ }
  modelLabel.textContent = model?.model ? `模型：${model.model}` : '';
}

function readModel() {
  try {
    const model = JSON.parse(localStorage.getItem(modelKey) || 'null');
    return model && typeof model.baseUrl === 'string' && model.baseUrl.trim() &&
      typeof model.model === 'string' && model.model.trim() ? model : null;
  } catch {
    return null;
  }
}

function showSettings(show) {
  settings.hidden = !show;
  settingsToggle.setAttribute('aria-expanded', String(show));
  if (show) {
    const model = readModel();
    baseUrlInput.value = model?.baseUrl ?? '';
    apiKeyInput.value = model?.apiKey ?? '';
    modelInput.value = model?.model ?? '';
    protocolSelect.value = model?.protocol ?? 'openai';
    baseUrlInput.focus();
  }
}

function setStatus(text, visible = true) {
  status.textContent = text;
  status.hidden = !visible;
}

/** 会话清单由桌面壳给；独立浏览器里不伪造会话，也不去读安装版数据。 */
function addRow(entry) {
  const item = document.createElement('li');
  const button = document.createElement('button');
  button.type = 'button';
  button.dataset.session = entry.sessionId ?? entry.id;
  button.textContent = entry.name || '未命名会话';
  button.addEventListener('click', () => openSession(entry));
  item.append(button);
  list.prepend(item);
  return button;
}

function nameSession(text) {
  if (session.name && session.name !== '新对话') return;
  session.name = text.slice(0, 40);
  title.textContent = session.name;
  if (!selected) addRow({ id: session.id, sessionId: session.id, name: session.name });
}

function beginSession() {
  selected = null;
  session = { id: crypto.randomUUID(), name: '新对话', createdAt: Date.now(), memory: { recent: [] } };
  thread = [];
  nextSequence = 0;
  first = 0;
  messages.replaceChildren();
  older.hidden = true;
  title.textContent = '新对话';
  setStatus('输入消息开始新对话。');
  for (const button of list.querySelectorAll('button')) button.removeAttribute('aria-current');
}

/** 一条转录记录落库；失败只提示，不打断已经拿到的回复。 */
async function persist(message) {
  if (!session) return;
  try {
    await invoke('conversation_transcript_append', {
      session, message, sequence: nextSequence,
    });
    nextSequence += 1;
  } catch (error) {
    setStatus(`消息已显示，但未能保存到本机：${String(error)}`);
  }
}

/** 长会话先读最后一页，避免选中一行就把整段工具历史送入 WebView。 */
async function openSession(row) {
  if (sending) return;
  const request = ++revision;
  selected = row;
  for (const button of list.querySelectorAll('button')) {
    if (button.dataset.session === (row.sessionId ?? row.id)) button.setAttribute('aria-current', 'true');
    else button.removeAttribute('aria-current');
  }
  title.textContent = row.name || '未命名会话';
  messages.replaceChildren();
  thread = [];
  nextSequence = 0;
  setStatus('正在读取消息…');
  older.hidden = true;
  try {
    const loaded = await invoke('conversation_session_load', { sessionId: row.sessionId ?? row.id });
    if (request !== revision) return;
    if (!loaded) throw new Error('会话已不存在，请重新读取会话列表。');
    session = loaded;
    const memory = loaded.memory;
    const length = memory?.transcriptCheckpoint ?? 0;
    const window = length ? await invoke('conversation_transcript_window', {
      sessionId: row.sessionId ?? row.id, start: Math.max(0, length - pageSize), limit: pageSize,
    }) : { start: 0, messages: memory?.recent ?? [] };
    if (request !== revision) return;
    first = window.start;
    thread = window.messages.slice();
    nextSequence = length;
    messages.append(...window.messages.map(messageNode).filter(Boolean));
    setStatus(messages.childElementCount ? '' : '这段会话没有可显示的消息。', !messages.childElementCount);
    older.hidden = first === 0;
    scroll.scrollTop = scroll.scrollHeight;
  } catch (error) {
    if (request !== revision) return;
    setStatus(`读取会话失败：${String(error)}`);
  }
}

/** 插入更早的消息后保持当前阅读位置，切换会话时丢弃过时结果。 */
async function loadOlder() {
  if (!selected || first === 0 || older.disabled || sending) return;
  const request = revision;
  const start = Math.max(0, first - pageSize);
  older.disabled = true;
  try {
    const window = await invoke('conversation_transcript_window', {
      sessionId: selected.sessionId ?? selected.id, start, limit: first - start,
    });
    if (request !== revision) return;
    const bottom = scroll.scrollHeight - scroll.scrollTop;
    thread = window.messages.concat(thread);
    messages.prepend(...window.messages.map(messageNode).filter(Boolean));
    first = window.start;
    older.hidden = first === 0;
    setStatus('', messages.childElementCount > 0);
    scroll.scrollTop = scroll.scrollHeight - bottom;
  } catch (error) {
    setStatus(`读取更早的消息失败：${String(error)}`);
  } finally {
    if (request === revision) older.disabled = false;
  }
}

/** 索引只来自桌面壳；独立浏览器不伪造会话或读取安装版用户数据。 */
async function loadSessions() {
  if (!isTauri()) {
    listStatus.textContent = '请在 OpenLumind 桌面窗口中打开，以读取本机保存的会话。';
    return;
  }
  retry.hidden = true;
  listStatus.textContent = '正在读取会话…';
  try {
    const rows = await invoke('conversation_sessions_index');
    list.replaceChildren();
    for (const row of rows) addRow(row);
    listStatus.hidden = rows.length > 0;
    listStatus.textContent = '这里还没有已保存的会话。';
    const row = rows.find(entry => (entry.sessionId ?? entry.id) === session?.id) ?? rows[0];
    if (row) await openSession(row);
    else beginSession();
  } catch (error) {
    listStatus.hidden = false;
    listStatus.textContent = `读取会话列表失败：${String(error)}`;
    retry.hidden = false;
  }
}

function updateControls() {
  send.disabled = sending;
  stop.hidden = !sending;
  composer.disabled = false;
}

/** 执行一个工具调用。参数由模型给出，只交给 shell 的对应命令，不在这里解释成 HTML。 */
async function runTool(call) {
  const name = call?.function?.name;
  let args = {};
  try { args = JSON.parse(call?.function?.arguments || '{}') || {}; } catch { /* 坏参数让命令自己报错 */ }
  if (name === 'web_search') return invoke('web_search', { query: String(args.query ?? '') });
  if (name === 'web_fetch') return invoke('web_fetch', { url: String(args.url ?? '') });
  return Promise.reject(new Error(`不支持的工具：${name}`));
}

async function sendMessage() {
  const text = composer.value.trim();
  if (!text || sending) return;
  const model = readModel();
  if (!model) {
    setStatus('先填写模型设置，再发送消息。');
    showSettings(true);
    return;
  }
  if (!session) beginSession();
  nameSession(text);
  setStatus('', false);
  const user = { role: 'user', content: text };
  thread.push(user);
  messages.append(messageNode(user));
  composer.value = '';
  composer.style.height = '';
  await persist(user);

  // 一个可见气泡承载所有正文增量；每一轮的工具调用和结果另起一行、各自落库。
  const node = messageNode({ role: 'assistant', content: '' }, true);
  const body = node.querySelector('p');
  node.dataset.streaming = 'true';
  messages.append(node);
  scroll.scrollTop = scroll.scrollHeight;

  sending = true;
  requestId = crypto.randomUUID();
  cancelRequested = false;
  updateControls();
  let failure = null;
  let stopped = false;
  let shownText = '';
  const config = {
    baseUrl: model.baseUrl, apiKey: model.apiKey || '', model: model.model,
    protocol: model.protocol || 'openai', cancelId: requestId,
  };

  // 一轮回复可能拆成多轮：模型要工具 → 客户端执行 → 结果回灌 → 模型继续。
  // thread 是发给模型并落库的完整序列：user / assistant(带 tool_calls) / tool。
  for (let round = 0; round < maxToolRounds; round += 1) {
    if (cancelRequested) {
      stopped = true;
      setStatus('已停止生成。');
      break;
    }
    const pending = new Map();
    let roundText = '';
    const channel = new Channel();
    channel.onmessage = event => {
      if (event.kind === 'token') {
        roundText += event.delta;
        shownText += event.delta;
        body.textContent = shownText;
        if (scroll.scrollHeight - scroll.scrollTop - scroll.clientHeight < 120) scroll.scrollTop = scroll.scrollHeight;
      } else if (event.kind === 'toolCall') {
        const prior = pending.get(event.index) || { id: '', name: '', arguments: '' };
        pending.set(event.index, {
          id: event.id || prior.id,
          name: event.name || prior.name,
          arguments: prior.arguments + (event.arguments || ''),
        });
      } else if (event.kind === 'error') {
        failure = event.message;
      }
    };
    const outgoing = thread.slice();
    let roundFailed = null;
    try {
      await invoke('ai_chat_with_tools', { config, messages: outgoing, tools, onEvent: channel });
    } catch (error) {
      const message = String(error);
      if (/CANCELLED|cancel/i.test(message)) {
        stopped = true;
        setStatus('已停止生成。');
      } else {
        roundFailed = message;
      }
    }
    if (stopped || roundFailed || failure) {
      if (roundFailed) failure = roundFailed;
      if (roundText) {
        const partial = { role: 'assistant', content: roundText };
        thread.push(partial);
        await persist(partial);
      }
      break;
    }

    const calls = [...pending.entries()].sort((a, b) => a[0] - b[0]).map(([, call]) => ({
      id: call.id || crypto.randomUUID(),
      type: 'function',
      function: { name: call.name, arguments: call.arguments },
    }));
    const assistant = { role: 'assistant', content: roundText };
    if (calls.length) assistant.tool_calls = calls;
    thread.push(assistant);
    await persist(assistant);
    if (!calls.length) break; // 模型没有再要工具，正文已收齐

    for (const call of calls) {
      let result;
      try {
        const value = await runTool(call);
        result = typeof value === 'string' ? value : JSON.stringify(value);
      } catch (error) {
        result = `工具执行失败：${String(error)}`;
      }
      const toolMessage = { role: 'tool', tool_call_id: call.id, name: call.function.name, content: result };
      thread.push(toolMessage);
      const row = messageNode(toolMessage);
      if (row) messages.append(row);
      scroll.scrollTop = scroll.scrollHeight;
      await persist(toolMessage);
    }
    // 最终答复要排在工具结果之后：把正文气泡移到末尾，下一轮正文写进它。
    // 不这么做，正文会留在工具结果上方，被长搜索结果挤出可视区，看着像没回答。
    messages.append(node);
    scroll.scrollTop = scroll.scrollHeight;
  }

  const finished = requestId;
  requestId = null;
  sending = false;
  delete node.dataset.streaming;
  updateControls();
  if (failure) {
    body.textContent = shownText || '';
    node.append(errorLine(failure));
    setStatus('这一轮没有完成，可以重试。');
  }
}

function errorLine(text) {
  const line = document.createElement('p');
  line.className = 'error';
  line.textContent = text;
  return line;
}

older.addEventListener('click', loadOlder);
retry.addEventListener('click', loadSessions);
toggle.addEventListener('click', () => {
  sidebar.hidden = !sidebar.hidden;
  toggle.setAttribute('aria-expanded', String(!sidebar.hidden));
});
settingsToggle.addEventListener('click', () => showSettings(settings.hidden));
settingsCancel.addEventListener('click', () => showSettings(false));
settings.addEventListener('submit', event => {
  event.preventDefault();
  const model = {
    baseUrl: baseUrlInput.value.trim().replace(/\/+$/, ''),
    apiKey: apiKeyInput.value.trim(),
    model: modelInput.value.trim(),
    protocol: protocolSelect.value,
  };
  if (!model.baseUrl || !model.model) return;
  saveModel(model);
  showSettings(false);
  setStatus('模型设置已保存。');
});
newSession.addEventListener('click', () => { if (!sending) beginSession(); });
composerForm.addEventListener('submit', event => { event.preventDefault(); void sendMessage(); });
composer.addEventListener('keydown', event => {
  if (event.key === 'Enter' && !event.shiftKey && !event.isComposing) {
    event.preventDefault();
    void sendMessage();
  }
});
composer.addEventListener('input', () => {
  composer.style.height = 'auto';
  composer.style.height = `${Math.min(composer.scrollHeight, 180)}px`;
});
stop.addEventListener('click', () => {
  if (!requestId) return;
  cancelRequested = true;
  setStatus('已停止生成。');
  void invoke('cancel_ai', { requestId });
});

saveModel(readModel() || {});
updateControls();
void loadSessions();

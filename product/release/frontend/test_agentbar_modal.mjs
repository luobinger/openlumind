import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { runInNewContext } from 'node:vm';

const dist = process.env.OPENLUMIND_DIST;
const agentbarPath = dist
  ? join(dist, 'assets', 'ol_agentbar.js')
  : new URL('ol_agentbar.js', import.meta.url);
const agentbarCode = readFileSync(agentbarPath, 'utf8');

function matchesSelector(node, sel) {
  if (!node || node.nodeType !== 1) return false;
  if (sel.startsWith('#')) return node.id === sel.slice(1);
  if (sel.startsWith('.')) {
    return String(node.className || '').split(/\s+/).includes(sel.slice(1));
  }
  const attrMatch = sel.match(/^\[([a-zA-Z0-9_-]+)(?:="([^"]*)")?\]$/);
  if (attrMatch) {
    const val = node.getAttribute(attrMatch[1]);
    return attrMatch[2] !== undefined ? val === attrMatch[2] : val !== null;
  }
  return node.tagName.toLowerCase() === sel.toLowerCase();
}

function createMiniDom() {
  const docListeners = new Map();

  class MiniNode {
    constructor(nodeType, tagName = '') {
      this.nodeType = nodeType;
      this.tagName = tagName.toUpperCase();
      this.children = [];
      this.parentNode = null;
      this.attrs = new Map();
      this.listeners = new Map();
      this.dataset = {};
      this.id = '';
      this.className = '';
      this.type = '';
      this.value = '';
      this.placeholder = '';
      this.rows = 0;
      this.disabled = false;
      this.checked = false;
      this.hidden = false;
      this.tabIndex = 0;
      this.title = '';
      this._text = '';
    }
    get firstChild() {
      return this.children[0] || null;
    }
    get textContent() {
      if (this.nodeType === 3) return this._text;
      if (this.children.length === 0) return this._text;
      return this.children.map((c) => c.textContent).join('');
    }
    set textContent(val) {
      this.children = [];
      this._text = String(val == null ? '' : val);
    }
    appendChild(child) {
      if (child.parentNode) child.parentNode.removeChild(child);
      child.parentNode = this;
      this.children.push(child);
      return child;
    }
    removeChild(child) {
      const idx = this.children.indexOf(child);
      if (idx >= 0) {
        this.children.splice(idx, 1);
        child.parentNode = null;
      }
      return child;
    }
    remove() {
      if (this.parentNode) this.parentNode.removeChild(this);
    }
    setAttribute(k, v) {
      this.attrs.set(k, String(v));
      if (k === 'id') this.id = String(v);
      if (k === 'class') this.className = String(v);
    }
    getAttribute(k) {
      if (k === 'id' && this.id) return this.id;
      return this.attrs.has(k) ? this.attrs.get(k) : null;
    }
    removeAttribute(k) {
      this.attrs.delete(k);
    }
    addEventListener(name, fn) {
      if (!this.listeners.has(name)) this.listeners.set(name, []);
      this.listeners.get(name).push(fn);
    }
    removeEventListener(name, fn) {
      const list = this.listeners.get(name);
      if (!list) return;
      const idx = list.indexOf(fn);
      if (idx >= 0) list.splice(idx, 1);
    }
    dispatchEvent(ev) {
      const event = {
        stopPropagation() {},
        preventDefault() {},
        target: this,
        isTrusted: true,
        ...ev,
      };
      const list = (this.listeners.get(event.type) || []).slice();
      let last;
      for (const fn of list) last = fn(event);
      return last;
    }
    click(ev = {}) {
      if (this.disabled) return;
      return this.dispatchEvent({ type: 'click', isTrusted: true, ...ev });
    }
    focus() {
      doc.activeElement = this;
    }
    getClientRects() {
      return [{}];
    }
    querySelector(sel) {
      return this.querySelectorAll(sel)[0] || null;
    }
    querySelectorAll(sel) {
      const out = [];
      const walk = (n) => {
        for (const c of n.children) {
          if (matchesSelector(c, sel)) out.push(c);
          walk(c);
        }
      };
      walk(this);
      return out;
    }
  }

  const root = new MiniNode(1, 'html');
  const head = new MiniNode(1, 'head');
  const body = new MiniNode(1, 'body');
  const dropdown = new MiniNode(1, 'div');
  dropdown.className = 'settings-dropdown';
  const nameEl = new MiniNode(1, 'div');
  nameEl.className = 'settings-dropdown__name';
  const hintEl = new MiniNode(1, 'div');
  hintEl.className = 'settings-dropdown__hint';
  dropdown.appendChild(nameEl);
  dropdown.appendChild(hintEl);
  body.appendChild(dropdown);
  root.appendChild(head);
  root.appendChild(body);

  const doc = {
    hidden: false,
    activeElement: null,
    head,
    body,
    hasFocus: () => true,
    createElement: (tag) => new MiniNode(1, tag),
    createTextNode: (text) => {
      const n = new MiniNode(3);
      n._text = String(text);
      return n;
    },
    getElementById: (id) => root.querySelector('#' + id),
    querySelector: (sel) => root.querySelector(sel),
    querySelectorAll: (sel) => root.querySelectorAll(sel),
    addEventListener: (name, fn) => {
      if (!docListeners.has(name)) docListeners.set(name, []);
      docListeners.get(name).push(fn);
    },
    removeEventListener: (name, fn) => {
      const list = docListeners.get(name);
      if (!list) return;
      const idx = list.indexOf(fn);
      if (idx >= 0) list.splice(idx, 1);
    },
    dispatchEvent: (ev) => {
      const list = (docListeners.get(ev.type) || []).slice();
      for (const fn of list) fn({ preventDefault() {}, stopPropagation() {}, ...ev });
    },
    listenerCount: (name) => (docListeners.get(name) || []).length,
  };

  return { doc, body, head, dropdown };
}

function setupHarness(options = {}) {
  const { doc, body, head, dropdown } = createMiniDom();
  const timers = [];
  const calls = [];
  let currentScope = options.scope !== undefined
    ? options.scope
    : { sessionId: 'sess-1', root: '/tmp/workspace/demo' };

  let statusState = options.initialStatus || {
    state: 'paused',
    wake_at: null,
    no_progress_streak: 0,
    reason: null,
    errors: 0,
    generation: 0,
    enabled: false,
  };

  const windowObj = {
    __OL_CURRENT_SCOPE__: () => currentScope,
    prompt: () => { throw new Error('window.prompt must not be called'); },
    confirm: () => { throw new Error('window.confirm must not be called'); },
    alert: () => { throw new Error('window.alert must not be called'); },
    __TAURI_INTERNALS__: {
      async invoke(cmd, args) {
        calls.push([cmd, args]);
        if (options.onInvoke) return options.onInvoke(cmd, args, () => statusState, (s) => { statusState = s; });
        if (cmd === 'ol8_agent_status') return { ...statusState };
        if (cmd === 'ol8_report') {
          if (options.reportError) throw new Error(options.reportError);
          return options.reportResponse || {
            ...statusState,
            events: 0,
            progressed: 0,
            no_evidence_count: 0,
            error_count: 0,
            recent_progress: [],
          };
        }
        if (cmd === 'ol8_agent_set_job') {
          statusState = {
            state: 'asleep',
            wake_at: Math.floor(Date.now() / 1000) + 60,
            no_progress_streak: 0,
            reason: null,
            errors: 0,
            generation: 1,
            enabled: true,
          };
          return { ok: true, state: 'asleep', wake_at: statusState.wake_at };
        }
        if (cmd === 'ol8_agent_set_state') {
          statusState = {
            state: 'paused',
            wake_at: null,
            no_progress_streak: 0,
            reason: 'USER_PAUSED',
            errors: 0,
            generation: 1,
            enabled: false,
          };
          return { ...statusState };
        }
        if (cmd === 'ol8_agent_tick') return options.tickResponse || { woke: false };
        if (cmd === 'ol8_agent_run_turn') return options.turnResponse || { ok: true, answer: '进展: 完成巡检' };
        return {};
      },
    },
  };

  runInNewContext(agentbarCode, {
    document: doc,
    window: windowObj,
    localStorage: { getItem: () => 'agent' },
    setInterval: (fn) => timers.push(fn),
    Date,
    Number,
    String,
    Object,
    Array,
    Error,
    RegExp,
    Promise,
  });

  const tick = async () => {
    timers[0]();
    await new Promise((r) => setImmediate(r));
  };

  const flush = async () => {
    await new Promise((r) => setImmediate(r));
    await new Promise((r) => setImmediate(r));
  };

  return {
    doc,
    body,
    head,
    dropdown,
    calls,
    tick,
    flush,
    setScope: (s) => { currentScope = s; },
    getButton: () => doc.getElementById('olBackgroundReport'),
    getBackdrop: () => doc.getElementById('olBgReportBackdrop'),
  };
}

test('源码与运行时绝不调用 window.prompt / window.confirm / window.alert 且无常驻状态栏', () => {
  const stripped = agentbarCode
    .replace(/\/\*[\s\S]*?\*\//g, '')
    .replace(/\/\/[^\n]*/g, '');
  assert.doesNotMatch(stripped, /window\.(prompt|confirm|alert)\b/);
  assert.doesNotMatch(stripped, /\b(prompt|confirm|alert)\s*\(/);
  assert.ok(!stripped.includes('ol-agentbar'));
  assert.ok(!stripped.includes('ol-agentbar-btn'));
});

test('未打开项目会话时在弹窗内提示并禁用启用按钮，不弹 window.alert', async () => {
  const h = setupHarness({ scope: null });
  await h.tick();
  const btn = h.getButton();
  assert.ok(btn, '应挂载后台报告按钮');
  await btn.click();
  await h.flush();

  const backdrop = h.getBackdrop();
  assert.ok(backdrop, '应挂载应用内弹窗');
  assert.ok(backdrop.querySelector('[data-ol-bgreport-no-scope]'), '应展示缺会话内联提示');
  assert.match(backdrop.textContent, /请先在项目中发起一次会话/);

  const textarea = backdrop.querySelector('[data-ol-bgreport-job]');
  const consent = backdrop.querySelector('[data-ol-bgreport-consent]');
  const enableBtn = backdrop.querySelector('[data-ol-bgreport-enable]');
  assert.equal(enableBtn.disabled, true);

  textarea.value = '巡检仓库状态';
  textarea.dispatchEvent({ type: 'input', target: textarea });
  consent.checked = true;
  consent.dispatchEvent({ type: 'change', target: consent });

  assert.equal(enableBtn.disabled, true, '缺活跃会话时即使勾选也不允许启用');
  await enableBtn.click();
  assert.equal(h.calls.filter(([c]) => c === 'ol8_agent_set_job').length, 0);
});

test('必须输入非空任务并勾选计费授权才可提交 ol8_agent_set_job，且更新只读说明文案', async () => {
  const h = setupHarness({
    initialStatus: { state: 'paused', reason: 'USER_PAUSED', wake_at: null, errors: 0, no_progress_streak: 0 },
    reportResponse: {
      state: 'paused',
      job: '既往汇总任务',
      events: 1,
      progressed: 1,
      no_evidence_count: 0,
      error_count: 0,
      recent_progress: [],
    },
  });
  await h.tick();
  await h.getButton().click();
  await h.flush();

  const backdrop = h.getBackdrop();
  assert.match(backdrop.textContent, /只读感知项目动态并定期汇总，不会修改文件或执行写操作/);
  assert.match(backdrop.textContent, /首次将在 1 分钟后执行，重开应用后仍生效/);
  assert.match(backdrop.textContent, /用户已暂停/);

  const textarea = backdrop.querySelector('[data-ol-bgreport-job]');
  const consent = backdrop.querySelector('[data-ol-bgreport-consent]');
  const enableBtn = backdrop.querySelector('[data-ol-bgreport-enable]');

  assert.equal(textarea.value, '既往汇总任务', '应回显既有任务要求');
  assert.equal(consent.checked, false, '计费授权默认必须未勾选');
  assert.equal(enableBtn.disabled, true, '未勾选计费授权必须禁用启用按钮');

  // 即使强制触发 click，未勾选也不能发起 IPC
  await enableBtn.dispatchEvent({ type: 'click', isTrusted: true });
  assert.equal(h.calls.filter(([c]) => c === 'ol8_agent_set_job').length, 0);

  // 清空任务内容并勾选 -> 仍禁用
  textarea.value = '   ';
  textarea.dispatchEvent({ type: 'input', target: textarea });
  consent.checked = true;
  consent.dispatchEvent({ type: 'change', target: consent });
  assert.equal(enableBtn.disabled, true, '任务内容为空时必须禁用启用按钮');

  // 填写有效任务并保持勾选 -> 启用并提交
  textarea.value = '汇总 git 改动与测试结果';
  textarea.dispatchEvent({ type: 'input', target: textarea });
  assert.equal(enableBtn.disabled, false);

  await enableBtn.click();
  await h.flush();

  const setJobCalls = h.calls.filter(([c]) => c === 'ol8_agent_set_job');
  assert.equal(setJobCalls.length, 1);
  assert.deepEqual(JSON.parse(JSON.stringify(setJobCalls[0][1])), {
    job: '汇总 git 改动与测试结果',
    enabled: true,
    sessionId: 'sess-1',
    root: '/tmp/workspace/demo',
  });
  assert.ok(backdrop.querySelector('[data-ol-bgreport-pause-trigger]'), '启用成功后应刷新为已启用态视图');
});

test('打开弹窗后若会话或工作区变化，拦截提交并展示内联错误', async () => {
  const h = setupHarness();
  await h.tick();
  await h.getButton().click();
  await h.flush();

  const backdrop = h.getBackdrop();
  const textarea = backdrop.querySelector('[data-ol-bgreport-job]');
  const consent = backdrop.querySelector('[data-ol-bgreport-consent]');
  const enableBtn = backdrop.querySelector('[data-ol-bgreport-enable]');

  textarea.value = '检查构建';
  textarea.dispatchEvent({ type: 'input', target: textarea });
  consent.checked = true;
  consent.dispatchEvent({ type: 'change', target: consent });

  // 切换会话
  h.setScope({ sessionId: 'sess-2', root: '/tmp/workspace/demo' });
  await enableBtn.click();
  await h.flush();

  assert.equal(h.calls.filter(([c]) => c === 'ol8_agent_set_job').length, 0);
  const alertEl = backdrop.querySelector('[data-ol-bgreport-alert]');
  assert.ok(alertEl);
  assert.match(alertEl.textContent, /会话已变化，请关闭后重新确认/);
});

test('已启用态展示真实进展与状态，并通过弹窗内二次确认暂停后续报告', async () => {
  const h = setupHarness({
    initialStatus: {
      state: 'asleep',
      wake_at: 1765700000,
      no_progress_streak: 0,
      reason: null,
      errors: 0,
      enabled: true,
    },
    tickResponse: { woke: true, ticket: 'tk-9' },
    turnResponse: { ok: true, answer: '本轮已完成日志核查' },
    reportResponse: {
      state: 'asleep',
      job: '定时汇总进度',
      events: 2,
      progressed: 1,
      no_evidence_count: 1,
      error_count: 0,
      schedule_stats: { wakes_in_window: 2 },
      recent_progress: [
        {
          id: 'p1',
          kind: 'progress',
          accepted: true,
          claimed: '检测到 2 个模块测试通过',
          evidence: 'npm test 10/10 passed',
          at: 1765699000,
        },
      ],
    },
  });

  // 先跑一次 tick 产出 lastReport
  await h.tick();
  await h.flush();

  await h.getButton().click();
  await h.flush();

  const backdrop = h.getBackdrop();
  assert.match(backdrop.textContent, /待唤醒/);
  assert.match(backdrop.textContent, /本轮已完成日志核查/);
  assert.match(backdrop.textContent, /检测到 2 个模块测试通过/);
  assert.match(backdrop.textContent, /npm test 10\/10 passed/);

  // 触发暂停第一步：仅展开内联确认，不立即调用 IPC
  const pauseTrigger = backdrop.querySelector('[data-ol-bgreport-pause-trigger]');
  assert.ok(pauseTrigger);
  await pauseTrigger.click();
  assert.equal(h.calls.filter(([c]) => c === 'ol8_agent_set_state').length, 0);
  assert.match(backdrop.textContent, /已发出的请求可能仍会计费/);

  // 取消暂停 -> 收起确认框
  await backdrop.querySelector('[data-ol-bgreport-pause-cancel]').click();
  assert.equal(backdrop.querySelector('[data-ol-bgreport-pause-confirm]'), null);
  assert.equal(h.calls.filter(([c]) => c === 'ol8_agent_set_state').length, 0);

  // 再次点暂停并确认 -> 调用 ol8_agent_set_state({ state: 'paused' }) 并立即切换为已暂停态
  await backdrop.querySelector('[data-ol-bgreport-pause-trigger]').click();
  await backdrop.querySelector('[data-ol-bgreport-pause-submit]').click();
  await h.flush();

  const pauseCalls = h.calls.filter(([c]) => c === 'ol8_agent_set_state');
  assert.equal(pauseCalls.length, 1);
  assert.deepEqual(JSON.parse(JSON.stringify(pauseCalls[0][1])), { state: 'paused' });
  assert.match(backdrop.querySelector('[data-ol-bgreport-status-pill]').textContent, /已暂停/);
  assert.ok(backdrop.querySelector('[data-ol-bgreport-job]'), '暂停后应立即显示编辑/重新启用表单');
});

test('等待用户状态与 XSS 文本均通过纯文本安全渲染', async () => {
  const h = setupHarness({
    initialStatus: {
      state: 'waiting_user',
      reason: '<img src=x onerror=alert(1)>',
      wake_at: null,
      no_progress_streak: 2,
      errors: 1,
    },
    reportResponse: {
      state: 'waiting_user',
      events: 1,
      progressed: 0,
      no_evidence_count: 1,
      error_count: 0,
      recent_progress: [
        {
          id: 'p-xss',
          kind: 'no_evidence',
          accepted: false,
          claimed: '<script>window.alert(1)</script>',
          reason: 'EVIDENCE_REQUIRED',
          at: 1765699500,
        },
      ],
    },
  });
  await h.tick();
  await h.getButton().click();
  await h.flush();

  const backdrop = h.getBackdrop();
  assert.match(backdrop.querySelector('[data-ol-bgreport-status-pill]').textContent, /等待用户/);
  assert.equal(backdrop.querySelectorAll('script').length, 0, '绝不能把进展文本注入为 script 标签');
  assert.equal(backdrop.querySelectorAll('img').length, 0, '绝不能把原因文本注入为 img 标签');
  assert.match(backdrop.textContent, /<script>window\.alert\(1\)<\/script>/);
  assert.match(backdrop.textContent, /连续无证据 2 次 · 连续错误 1 次/);
});

test('支持 Esc、遮罩点击、关闭按钮关闭并恢复触发按钮，同时防止重复打开与非信任点击', async () => {
  const h = setupHarness();
  await h.tick();
  const btn = h.getButton();

  // 非信任点击不得打开弹窗
  await btn.click({ isTrusted: false });
  assert.equal(h.getBackdrop(), null);

  // 正常打开后按钮置灰且不可重复创建第二个弹窗
  await btn.click();
  await h.flush();
  assert.equal(btn.disabled, true);
  assert.equal(h.body.querySelectorAll('[data-ol-bgreport-modal]').length, 1);
  assert.ok(h.doc.getElementById('olBgReportModalStyles'), '打开时应懒注入样式');

  // 点击对话框内部不关闭
  const dialog = h.getBackdrop().querySelector('.ol-bgreport-modal');
  dialog.click();
  assert.ok(h.getBackdrop());

  // Esc 关闭并恢复按钮可用与清理监听器
  h.doc.dispatchEvent({ type: 'keydown', key: 'Escape' });
  assert.equal(h.getBackdrop(), null);
  assert.equal(btn.disabled, false);
  assert.equal(h.doc.listenerCount('keydown'), 0);

  // 遮罩点击关闭
  await btn.click();
  await h.flush();
  assert.equal(btn.disabled, true);
  h.getBackdrop().click();
  assert.equal(h.getBackdrop(), null);
  assert.equal(btn.disabled, false);

  // 右上角关闭按钮关闭
  await btn.click();
  await h.flush();
  h.getBackdrop().querySelector('[data-ol-bgreport-close]').click();
  assert.equal(h.getBackdrop(), null);
  assert.equal(btn.disabled, false);
});

test('ol8_report 报错时优雅降级不阻断弹窗', async () => {
  const h = setupHarness({
    reportError: 'REPORT_TEMPORARILY_UNAVAILABLE',
    initialStatus: { state: 'paused', reason: null, wake_at: null },
  });
  await h.tick();
  await h.getButton().click();
  await h.flush();

  const backdrop = h.getBackdrop();
  assert.ok(backdrop);
  assert.equal(backdrop.querySelector('[data-ol-bgreport-alert]'), null, 'ol8_report 降级不应阻断显示错误告警');
  assert.match(backdrop.textContent, /暂无最近报告或进展记录/);
  assert.ok(backdrop.querySelector('[data-ol-bgreport-job]'), '仍可正常填写并启用后台报告');
});

test('IPC 错误在弹窗内联脱敏显示，支持重试且不泄漏本地用户名路径', async () => {
  let failStatus = true;
  const h = setupHarness({
    onInvoke: async (cmd) => {
      if (cmd === 'ol8_agent_status') {
        if (failStatus) throw new Error('failed reading /Users/alice/private/db.sqlite');
        return { state: 'paused', wake_at: null, reason: null };
      }
      return {};
    },
  });
  await h.tick();
  await h.getButton().click();
  await h.flush();

  const backdrop = h.getBackdrop();
  const alertEl = backdrop.querySelector('[data-ol-bgreport-alert]');
  assert.ok(alertEl);
  assert.ok(!alertEl.textContent.includes('/Users/alice'), '错误文本必须脱敏用户名目录');
  assert.ok(alertEl.textContent.includes('~'));

  failStatus = false;
  await backdrop.querySelector('[data-ol-bgreport-retry]').click();
  await h.flush();
  assert.ok(backdrop.querySelector('[data-ol-bgreport-job]'), '重试成功后应恢复表单');
});

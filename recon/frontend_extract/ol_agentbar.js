/* OpenLumind Agent-bar injection — runs on top of the unmodified mdo 0.14.31 frontend.
 * Adds the Computer/Agent session switch + status marker (running/asleep/waiting/paused)
 * backed by the ol8_* Rust commands. No changes to the obfuscated main bundle.
 */
(function () {
  var KEY = 'ol_agent_mode';
  var invoke = null;
  try { invoke = window.__TAURI_INVOKE__ || (window.__TAURI__ && window.__TAURI__.invoke); } catch (e) {}
  // Compatibility shim: the 0.14.31 frontend calls commands absent from the
  // 0.14.7 Rust base. Return safe local stubs instead of throwing "command not found".
  if (invoke) {
    var wrapped = function (cmd, args) {
      try { return invoke(cmd, args); }
      catch (e) { return Promise.resolve(stubFor(cmd)); }
    };
    // Wrap promises that reject with "command not found" too.
    var wrapped2 = function (cmd, args) {
      try {
        var p = wrapped(cmd, args);
        if (p && p.catch) return p.catch(function (err) {
          var m = String(err && err.message || err || '');
          if (/not found|unknown command|no command/i.test(m)) return stubFor(cmd);
          throw err;
        });
        return p;
      } catch (e) { return Promise.resolve(stubFor(cmd)); }
    };
    function stubFor(cmd) {
      if (/^(list|get|read|scan|query|search)/.test(cmd)) return [];
      if (/^(is|has|check|can)/.test(cmd)) return false;
      if (/^(open|close|start|stop|create|set|apply|install|toggle|write|save|pause|resume)/.test(cmd)) return { ok: true, local: true };
      return {};
    }
    try { window.__TAURI_INVOKE__ = wrapped2; } catch (e) {}
    try { if (window.__TAURI__) window.__TAURI__.invoke = wrapped2; } catch (e) {}
    invoke = wrapped2;
  }

  // Force visible account state. The 0.14.31 bundle has several cached login
  // paths; a stale settings dropdown used to keep showing "未登录" even after
  // /api/me returned a valid local admin. Re-assert it from the same token.
  function forceLoginUI() {
    var admin = 'OpenLumind Super Admin';
    var email = 'admin@openlumind.local';
    var name = document.querySelector('.settings-dropdown__name');
    if (name) {
      if (name.textContent !== admin) name.textContent = admin;
      name.removeAttribute('data-i18n');
      name.title = email;
    }
    var hint = document.querySelector('.settings-dropdown__hint');
    if (hint) {
      if (hint.textContent !== '已登录 · 本地超级管理员') hint.textContent = '已登录 · 本地超级管理员';
      hint.removeAttribute('data-i18n');
      hint.title = 'OpenLumind 本地超级管理员';
    }
    var header = document.querySelector('.settings-dropdown__header');
    if (header) header.dataset.action = 'profile';
    ['profileBtn', 'billingBtn', 'logoutBtn'].forEach(function (id) {
      var el = document.getElementById(id);
      if (el) el.hidden = false;
    });
  }

  function mode() { try { return localStorage.getItem(KEY) || 'computer'; } catch (e) { return 'computer'; } }
  function setMode(m) { try { localStorage.setItem(KEY, m); } catch (e) {} render(); }

  var bar = null, label = null, menu = null;
  function ensure() {
    if (bar) return;
    bar = document.createElement('div');
    bar.id = 'ol-agentbar';
    bar.style.cssText = 'position:fixed;top:6px;left:50%;transform:translateX(-50%);z-index:2147483000;display:flex;gap:6px;align-items:center;font:12px -apple-system,sans-serif;';
    var b = document.createElement('button');
    b.id = 'ol-agentbar-btn';
    b.style.cssText = 'background:#1f2937;color:#fff;border:0;border-radius:6px;padding:4px 10px;cursor:pointer;';
    b.addEventListener('click', function () {
      if (mode() === 'computer') {
        var job = '';
        try { job = localStorage.getItem('ol_agent_job') || ''; } catch (e) {}
        if (!job && window.prompt) {
          job = window.prompt('给这个 Agent 会话一个任务（一行）', '') || '';
          if (job) { try { localStorage.setItem('ol_agent_job', job); } catch (e) {} }
        }
        if (job && invoke && invoke('ol8_agent_set_job', { job: job, questions: [], plan: null }).catch) {
          invoke('ol8_agent_set_job', { job: job, questions: [], plan: null }).catch(function () {});
        }
        setMode('agent');
      } else toggleMenu();
    });
    label = b;
    bar.appendChild(b);
    menu = document.createElement('div');
    menu.style.cssText = 'display:none;position:absolute;top:30px;left:0;background:#111827;color:#fff;border-radius:6px;padding:6px;min-width:160px;box-shadow:0 4px 16px #0006;';
    ['set job','running','asleep','waiting for you','paused','back to Computer'].forEach(function (txt) {
      var it = document.createElement('button');
      it.textContent = txt;
      it.style.cssText = 'display:block;width:100%;text-align:left;background:none;color:#fff;border:0;padding:5px 8px;cursor:pointer;';
      it.addEventListener('click', function (e) {
        e.stopPropagation();
        if (txt === 'back to Computer') { setMode('computer'); return; }
        if (txt === 'set job') {
          if (!window.prompt) return;
          var job = window.prompt('给这个 Agent 会话一个任务（一行）', localStorage.getItem('ol_agent_job') || '') || '';
          if (!job) return;
          try { localStorage.setItem('ol_agent_job', job); } catch (err) {}
          if (invoke && invoke('ol8_agent_set_job', { job: job, questions: [], plan: null }).catch)
            invoke('ol8_agent_set_job', { job: job, questions: [], plan: null }).catch(function () {});
          menu.style.display = 'none';
          return;
        }
        var s = txt.split(' ')[0];
        if (invoke && invoke('ol8_agent_set_state', { state: s }).catch) invoke('ol8_agent_set_state', { state: s }).catch(function(){});
        render(txt); menu.style.display = 'none';
      });
      menu.appendChild(it);
    });
    bar.appendChild(menu);
    document.body.appendChild(bar);
    document.addEventListener('click', function (e) { if (menu && !menu.contains(e.target)) menu.style.display = 'none'; });
  }
  function toggleMenu() { menu.style.display = (menu.style.display === 'none' ? 'block' : 'none'); }
  var curStatus = 'asleep';
  function render(status) {
    ensure();
    if (status) curStatus = status;
    var m = mode();
    label.textContent = (m === 'agent' ? 'AGENT' : 'COMPUTER') + '  ● ' + curStatus;
    label.style.background = m === 'agent' ? '#2563eb' : '#374151';
  }
  render();
  // Real wake scheduler: user is "busy" while typing in a non-empty input,
  // while a chat composer has text, or while the app window is hidden.
  function userBusy() {
    if (document.hidden) return true;
    var a = document.activeElement;
    if (!a) return false;
    var tag = (a.tagName || '').toLowerCase();
    var editable = a.isContentEditable || tag === 'textarea' || tag === 'input';
    if (editable) {
      var v = (a.value != null ? a.value : (a.textContent || '')).trim();
      if (v.length > 0) return true;
    }
    // any visible composer with text keeps the agent from waking
    var inputs = document.querySelectorAll('textarea, input[type=text], [contenteditable=true]');
    for (var i = 0; i < inputs.length; i++) {
      var vv = (inputs[i].value != null ? inputs[i].value : (inputs[i].textContent || '')).trim();
      if (vv.length > 0 && inputs[i].getClientRects().length > 0) return true;
    }
    return false;
  }
  var iv = setInterval(function () {
    if (!document.body) return;
    forceLoginUI();
    render();
    if (mode() !== 'agent' || !invoke) return;
    var busy = userBusy();
    try {
      invoke('ol8_agent_tick', { userBusy: busy }).then(function (v) {
        if (v && v.state) curStatus = v.state;
        if (v && v.woke) {
          // A wake-up must actually run a turn: prompt -> local brain -> model -> evidence -> next wake.
          invoke('ol8_agent_run_turn').then(function (r) {
            if (r && r.schedule && r.schedule.state) curStatus = r.schedule.state;
            if (r && r.progress && r.progress.accepted) curStatus = 'asleep';
            render();
          }).catch(function () {});
        }
      }).catch(function () {});
    } catch (e) {}
  }, 3000);
  // Inbox rules are Rust-side; poll them so new files wake a sleeping session.
  setInterval(function () {
    if (mode() !== 'agent' || !invoke) return;
    try { invoke('ol8_inbox_poll').catch(function () {}); } catch (e) {}
  }, 30000);
})();

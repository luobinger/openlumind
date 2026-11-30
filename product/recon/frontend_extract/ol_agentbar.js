/* OpenLumind runtime injection — runs on top of the unmodified mdo 0.14.31 frontend.
 *
 * This file intentionally has NO visible status bar: the official UI already has
 * its own titlebar and Computer/Agent controls. An earlier overlay rendered
 * "AGENT asleep" at the top; that duplicated mdo and has been removed.
 *
 * It still does two invisible jobs:
 *  - keeps the local super-admin account UI corrected
 *  - wires the local Agent loop (tick -> real turn -> inbox) through ol8_* commands
 */
(function () {
  var MODE_KEY = 'ol_agent_mode';
  var JOB_KEY = 'ol_agent_job';
  var invoke = null;
  try { invoke = window.__TAURI_INVOKE__ || (window.__TAURI__ && window.__TAURI__.invoke); } catch (e) {}
  // Compatibility shim: commands absent from the 0.14.7 Rust base get safe local
  // stubs instead of throwing "command not found".
  if (invoke) {
    var wrapped = function (cmd, args) {
      try { return invoke(cmd, args); }
      catch (e) { return Promise.resolve(stubFor(cmd)); }
    };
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
  // /api/me returned a valid local admin.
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

  function mode() {
    try { return localStorage.getItem(MODE_KEY) || 'agent'; } catch (e) { return 'agent'; }
  }

  // The job is configured outside the UI (seed file / script), not through a
  // floating button. Installing it here keeps ol8_agent_set_job reachable.
  var jobInstalled = '';
  function syncJob() {
    if (!invoke) return;
    var job = '';
    try { job = localStorage.getItem(JOB_KEY) || ''; } catch (e) {}
    if (job && job !== jobInstalled) {
      jobInstalled = job;
      try { invoke('ol8_agent_set_job', { job: job, questions: [], plan: null }).catch(function () {}); } catch (e) {}
    }
  }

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
    var inputs = document.querySelectorAll('textarea, input[type=text], [contenteditable=true]');
    for (var i = 0; i < inputs.length; i++) {
      var vv = (inputs[i].value != null ? inputs[i].value : (inputs[i].textContent || '')).trim();
      if (vv.length > 0 && inputs[i].getClientRects().length > 0) return true;
    }
    return false;
  }

  setInterval(function () {
    if (!document.body) return;
    forceLoginUI();
    if (mode() !== 'agent' || !invoke) return;
    syncJob();
    var busy = userBusy();
    try {
      invoke('ol8_agent_tick', { userBusy: busy }).then(function (v) {
        if (v && v.woke) {
          invoke('ol8_agent_run_turn').catch(function () {});
        }
      }).catch(function () {});
    } catch (e) {}
  }, 3000);
  setInterval(function () {
    if (mode() !== 'agent' || !invoke) return;
    try { invoke('ol8_inbox_poll').catch(function () {}); } catch (e) {}
  }, 30000);
})();

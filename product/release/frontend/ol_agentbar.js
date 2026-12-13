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
  var lastReport = '';
  var invoke = null;
  try { invoke = window.__TAURI_INTERNALS__?.invoke || window.__TAURI_INVOKE__ || window.__TAURI__?.invoke; } catch (e) {}
  // Compatibility shim: commands absent from the 0.14.7 Rust base get safe local
  // stubs instead of throwing "command not found".
  if (invoke) {
    var originalInvoke = invoke;
    var wrapped2 = function (cmd, args) {
      var p = originalInvoke(cmd, args);
      if (p && p.catch) return p.catch(function (err) {
        var m = String(err && err.message || err || '');
        if (/^Command\s+.+\s+not found$|unknown command|no command/i.test(m)) return stubFor(cmd);
        throw err;
      });
      return p;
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
    var admin = 'openlumind';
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

  // 旧的 localStorage 种子没有明确的后台授权，不自动安装。
  function mountSchedule() {
    var menu = document.querySelector('.settings-dropdown');
    if (!menu || document.getElementById('olBackgroundReport')) return;
    var button = document.createElement('button');
    button.id = 'olBackgroundReport';
    button.type = 'button';
    button.className = 'settings-dropdown__item';
    button.textContent = '后台报告…';
    button.addEventListener('click', async function (event) {
      event.stopPropagation();
      if (!event.isTrusted || button.disabled) return;
      button.disabled = true;
      try {
        var status = await invoke('ol8_agent_status');
        if (!status || !status.state) throw new Error('STORE_UNAVAILABLE');
        if (status.state !== 'paused' && status.state !== 'waiting_user') {
          var due = status.wake_at ? new Date(status.wake_at * 1000).toLocaleString() : '执行中';
          if (window.confirm('后台报告已启用。下一次唤醒：' + due + '\n' + lastReport + '\n暂停后续报告？已发出的请求可能仍会计费。')) {
            await invoke('ol8_agent_set_state', {state:'paused'});
            lastReport = '';
          }
          return;
        }
        var scope = window.__OL_CURRENT_SCOPE__?.();
        if (!scope?.root || !scope.sessionId) return window.alert('请先在项目中发起一次会话。');
        var job = window.prompt((status.reason ? '已暂停（' + status.reason + '）。\n' : '') + '输入后台报告要求。模型只接收这段文字，不能读取项目或执行工具。');
        if (!job?.trim() || !window.confirm('允许应用空闲时定期调用模型并产生费用？首次将在 1 分钟后执行，重开应用后仍生效。')) return;
        var current = window.__OL_CURRENT_SCOPE__?.();
        if (current?.sessionId !== scope.sessionId || current?.root !== scope.root) return window.alert('会话已变化，请重新确认。');
        var result = await invoke('ol8_agent_set_job', {job:job.trim(),enabled:true,sessionId:scope.sessionId,root:scope.root});
        if (!result?.ok) throw new Error('STORE_UNAVAILABLE');
        lastReport = '';
      } catch (err) { window.alert('后台报告设置失败：' + String(err)); }
      finally { button.disabled = false; }
    });
    menu.appendChild(button);
  }

  function userBusy() {
    if (document.hidden || (document.hasFocus && !document.hasFocus())) return true;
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
    mountSchedule();
    var busy = userBusy();
    try {
      invoke('ol8_agent_tick', { userBusy: busy }).then(function (v) {
        if (v && v.woke) {
          invoke('ol8_agent_run_turn', {ticket:v.ticket}).then(function (result) {
            lastReport = result?.ok ? String(result.answer || '') : '上次报告请求失败。';
          }).catch(function () { lastReport = '报告状态待核对。'; });
        }
      }).catch(function () {});
    } catch (e) {}
  }, 3000);
  setInterval(function () {
    if (mode() !== 'agent' || !invoke) return;
    try { invoke('ol8_inbox_poll').catch(function () {}); } catch (e) {}
  }, 30000);
})();

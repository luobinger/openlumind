/* OpenLumind runtime injection — runs on top of the unmodified mdo 0.14.31 frontend.
 *
 * This file intentionally has NO visible status bar: the official UI already has
 * its own titlebar and Computer/Agent controls. An earlier overlay rendered
 * status text at the top; that duplicated mdo and has been removed.
 *
 * It still does two invisible jobs:
 *  - keeps the local super-admin account UI corrected
 *  - wires the local Agent loop (tick -> real turn -> inbox) and the in-app
 *    background report modal through ol8_* commands
 */
(function () {
  var MODE_KEY = 'ol_agent_mode';
  var STYLE_ID = 'olBgReportModalStyles';
  var BACKDROP_ID = 'olBgReportBackdrop';
  var TITLE_ID = 'olBgReportTitle';
  var JOB_INPUT_ID = 'olBgReportJobInput';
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

  function sanitizeText(raw, maxChars) {
    var msg = raw && typeof raw === 'object' && 'message' in raw ? raw.message : raw;
    var text = String(msg == null ? '' : msg)
      .replace(/\/Users\/[^/\s:'"]+/g, '~')
      .replace(/\/home\/[^/\s:'"]+/g, '~')
      .replace(/[A-Za-z]:\\Users\\[^\\\s:'"]+/g, '~')
      .replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/g, ' ')
      .trim();
    var limit = maxChars || 240;
    if (text.length > limit) text = text.slice(0, limit - 1) + '…';
    return text;
  }

  function readCurrentScope() {
    try {
      var s = window.__OL_CURRENT_SCOPE__?.();
      if (!s || typeof s !== 'object') return null;
      return {
        root: typeof s.root === 'string' ? s.root : '',
        sessionId: typeof s.sessionId === 'string' ? s.sessionId : ''
      };
    } catch (e) {
      return null;
    }
  }

  function hasActiveScope(scope) {
    return !!(scope && scope.root && scope.sessionId);
  }

  function formatTimestamp(sec) {
    var n = Number(sec);
    if (!sec || !Number.isFinite(n) || n <= 0) return '—';
    try {
      return new Date(n * 1000).toLocaleString();
    } catch (e) {
      return String(sec);
    }
  }

  function stateMeta(state) {
    if (state === 'running' || state === 'claimed') return { label: '运行中', tone: 'ok' };
    if (state === 'asleep') return { label: '待唤醒', tone: 'warn' };
    if (state === 'waiting_user') return { label: '等待用户', tone: 'err' };
    if (state === 'paused') return { label: '已暂停', tone: 'muted' };
    return { label: sanitizeText(state || '未知', 32) || '未知', tone: 'muted' };
  }

  function isActiveScheduleState(state) {
    return !!state && state !== 'paused' && state !== 'waiting_user';
  }

  function reasonText(reason) {
    var code = sanitizeText(reason, 160);
    if (!code) return '';
    var map = {
      USER_PAUSED: '用户已暂停 (USER_PAUSED)',
      RESULT_UNKNOWN: '上次执行结果待核实，需重新确认 (RESULT_UNKNOWN)',
      SCOPE_REQUIRED: '工作区或会话作用域异常 (SCOPE_REQUIRED)',
      EVIDENCE_REQUIRED: '上轮未产生可核验证据，已触发退避 (EVIDENCE_REQUIRED)',
      UPSTREAM_ERROR: '模型请求失败，等待重试或核查 (UPSTREAM_ERROR)',
      GATEWAY_UNREACHABLE: '本地网关不可达 (GATEWAY_UNREACHABLE)',
      STORE_UNAVAILABLE: '后台状态存储不可用 (STORE_UNAVAILABLE)',
      JOB_PENDING: '当前轮次仍在执行中 (JOB_PENDING)',
      SESSION_NOT_SAVED: '当前会话尚未保存 (SESSION_NOT_SAVED)'
    };
    return map[code] || code;
  }

  function progressKindMeta(item) {
    if (item && (item.accepted || item.kind === 'progress')) return { label: '有效进展', tone: 'ok' };
    if (item && item.kind === 'handover') return { label: '交接记录', tone: 'ok' };
    if (item && item.kind === 'error') return { label: '执行失败', tone: 'err' };
    if (item && item.kind === 'no_evidence') return { label: '无证据', tone: 'warn' };
    return { label: sanitizeText(item && item.kind || '记录', 24) || '记录', tone: 'muted' };
  }

  function el(tag, opts, children) {
    var node = document.createElement(tag);
    if (opts) {
      if (opts.id) node.id = opts.id;
      if (opts.className) node.className = opts.className;
      if (opts.type) node.type = opts.type;
      if (opts.text != null) node.textContent = String(opts.text);
      if (opts.value != null) node.value = String(opts.value);
      if (opts.placeholder != null) node.placeholder = String(opts.placeholder);
      if (opts.rows != null) node.rows = opts.rows;
      if (opts.disabled != null) node.disabled = !!opts.disabled;
      if (opts.checked != null) node.checked = !!opts.checked;
      if (opts.tabIndex != null) node.tabIndex = opts.tabIndex;
      if (opts.htmlFor && node.setAttribute) node.setAttribute('for', opts.htmlFor);
      if (opts.attrs && node.setAttribute) {
        Object.keys(opts.attrs).forEach(function (k) {
          if (opts.attrs[k] != null) node.setAttribute(k, String(opts.attrs[k]));
        });
      }
      if (opts.on && node.addEventListener) {
        Object.keys(opts.on).forEach(function (evName) {
          node.addEventListener(evName, opts.on[evName]);
        });
      }
    }
    if (Array.isArray(children)) {
      children.forEach(function (child) {
        if (child == null || child === false) return;
        if (typeof child === 'string' || typeof child === 'number') {
          node.appendChild(document.createTextNode(String(child)));
        } else {
          node.appendChild(child);
        }
      });
    }
    return node;
  }

  function clearNode(node) {
    if (!node) return;
    while (node.firstChild) node.removeChild(node.firstChild);
  }

  function ensureModalStyles() {
    if (document.getElementById(STYLE_ID)) return;
    var host = document.head || document.body;
    if (!host || !host.appendChild) return;
    var css = [
      ':root{--ol-bgr-surface:var(--popover-surface,var(--panel-solid,#ffffff));--ol-bgr-card:var(--panel-2,#f5f5f7);--ol-bgr-input:var(--editor-bg,#ffffff);--ol-bgr-text:var(--text,#1c1c1e);--ol-bgr-dim:var(--text-dim,#6e6e73);--ol-bgr-line:var(--line-strong,var(--line,rgba(0,0,0,0.12)));--ol-bgr-accent:var(--accent-solid,var(--accent,#bc5a37));--ol-bgr-accent-on:var(--accent-on,#ffffff);}',
      ':root[data-theme="dark"]{--ol-bgr-surface:var(--popover-surface,var(--panel-solid,#1f1f23));--ol-bgr-card:var(--panel-2,#18181b);--ol-bgr-input:var(--editor-bg,#101011);--ol-bgr-text:var(--text,#e4e4e7);--ol-bgr-dim:var(--text-dim,#a1a1aa);--ol-bgr-line:var(--line-strong,var(--line,rgba(255,255,255,0.14)));--ol-bgr-accent:var(--accent-solid,var(--accent,#c4643f));--ol-bgr-accent-on:var(--accent-on,#1c110c);}',
      '.ol-bgreport-modal-backdrop{position:fixed;inset:0;z-index:10020;background:var(--scrim,rgba(0,0,0,0.52));backdrop-filter:blur(4px);-webkit-backdrop-filter:blur(4px);display:flex;align-items:center;justify-content:center;padding:16px;box-sizing:border-box;-webkit-app-region:no-drag;}',
      '.ol-bgreport-modal{width:min(560px,calc(100vw - 32px));max-height:min(86vh,720px);display:flex;flex-direction:column;background:var(--ol-bgr-surface);color:var(--ol-bgr-text);border:1px solid var(--ol-bgr-line);border-radius:14px;box-shadow:var(--shadow,0 18px 48px rgba(0,0,0,0.28));font-family:var(--font,-apple-system,BlinkMacSystemFont,"SF Pro Text","PingFang SC",sans-serif);font-size:13px;line-height:1.5;overflow:hidden;outline:none;}',
      '.ol-bgreport-modal__head{display:flex;align-items:center;justify-content:space-between;gap:12px;padding:15px 18px;border-bottom:1px solid var(--ol-bgr-line);flex:none;}',
      '.ol-bgreport-modal__title-wrap{display:flex;align-items:center;gap:8px;min-width:0;flex-wrap:wrap;}',
      '.ol-bgreport-modal__title{margin:0;font-size:15px;font-weight:600;color:var(--ol-heading,var(--ol-bgr-text));}',
      '.ol-bgreport-modal__close{width:28px;height:28px;border-radius:7px;border:1px solid transparent;background:transparent;color:var(--ol-bgr-dim);font-size:18px;line-height:1;cursor:pointer;display:inline-flex;align-items:center;justify-content:center;flex:none;}',
      '.ol-bgreport-modal__close:hover{background:var(--hover,rgba(128,128,128,0.12));color:var(--ol-bgr-text);}',
      '.ol-bgreport-modal__body{padding:16px 18px;overflow-y:auto;display:flex;flex-direction:column;gap:12px;flex:1 1 auto;min-height:0;}',
      '.ol-bgreport-modal__lead{margin:0;padding:10px 12px;border-radius:9px;background:var(--accent-soft,rgba(217,119,87,0.12));border:1px solid color-mix(in srgb,var(--accent,#d97757) 26%,transparent);font-size:12px;line-height:1.55;color:var(--ol-bgr-text);}',
      '.ol-bgreport-modal__alert{padding:9px 12px;border-radius:8px;font-size:12px;line-height:1.45;word-break:break-word;}',
      '.ol-bgreport-modal__alert--err{background:rgba(229,72,77,0.13);border:1px solid rgba(229,72,77,0.34);color:var(--run-err,#e5484d);}',
      '.ol-bgreport-modal__alert--ok{background:rgba(63,185,80,0.13);border:1px solid rgba(63,185,80,0.34);color:var(--run-ok,#2e9e44);}',
      '.ol-bgreport-modal__alert--warn{background:rgba(224,160,0,0.13);border:1px solid rgba(224,160,0,0.34);color:var(--run-warn,#c48400);}',
      '.ol-bgreport-modal__pill{display:inline-flex;align-items:center;padding:2px 9px;border-radius:999px;font-size:11px;font-weight:500;border:1px solid transparent;white-space:nowrap;}',
      '.ol-bgreport-modal__pill--ok{background:rgba(63,185,80,0.15);border-color:rgba(63,185,80,0.35);color:var(--run-ok,#2e9e44);}',
      '.ol-bgreport-modal__pill--warn{background:rgba(224,160,0,0.15);border-color:rgba(224,160,0,0.35);color:var(--run-warn,#c48400);}',
      '.ol-bgreport-modal__pill--err{background:rgba(229,72,77,0.15);border-color:rgba(229,72,77,0.35);color:var(--run-err,#e5484d);}',
      '.ol-bgreport-modal__pill--muted{background:rgba(128,128,128,0.14);border-color:rgba(128,128,128,0.25);color:var(--ol-bgr-dim);}',
      '.ol-bgreport-modal__card{background:var(--ol-bgr-card);border:1px solid var(--ol-bgr-line);border-radius:10px;padding:11px 13px;display:flex;flex-direction:column;gap:6px;}',
      '.ol-bgreport-modal__row{display:flex;align-items:baseline;gap:10px;font-size:12px;}',
      '.ol-bgreport-modal__k{min-width:86px;flex:none;color:var(--ol-bgr-dim);}',
      '.ol-bgreport-modal__v{min-width:0;flex:1;word-break:break-all;color:var(--ol-bgr-text);}',
      '.ol-bgreport-modal__mono{font-family:var(--mono,ui-monospace,SFMono-Regular,Menlo,monospace);font-size:11.5px;}',
      '.ol-bgreport-modal__section{display:flex;flex-direction:column;gap:6px;}',
      '.ol-bgreport-modal__sec-title{margin:0;font-size:12px;font-weight:600;color:var(--ol-bgr-dim);}',
      '.ol-bgreport-modal__progress-list{max-height:176px;overflow-y:auto;background:var(--ol-bgr-card);border:1px solid var(--ol-bgr-line);border-radius:10px;padding:8px 10px;display:flex;flex-direction:column;gap:8px;}',
      '.ol-bgreport-modal__progress-item{padding-bottom:8px;border-bottom:1px dashed var(--ol-bgr-line);display:flex;flex-direction:column;gap:3px;font-size:12px;}',
      '.ol-bgreport-modal__progress-item:last-child{padding-bottom:0;border-bottom:0;}',
      '.ol-bgreport-modal__progress-meta{display:flex;align-items:center;justify-content:space-between;gap:8px;}',
      '.ol-bgreport-modal__progress-time{font-size:11px;color:var(--ol-bgr-dim);}',
      '.ol-bgreport-modal__progress-text{margin:0;white-space:pre-wrap;word-break:break-word;}',
      '.ol-bgreport-modal__progress-sub{margin:0;font-size:11.5px;color:var(--ol-bgr-dim);white-space:pre-wrap;word-break:break-word;}',
      '.ol-bgreport-modal__empty{font-size:12px;color:var(--ol-bgr-dim);padding:4px 2px;}',
      '.ol-bgreport-modal__label{display:block;font-size:12px;font-weight:600;margin-bottom:4px;color:var(--ol-bgr-text);}',
      '.ol-bgreport-modal__textarea{width:100%;box-sizing:border-box;resize:vertical;min-height:84px;max-height:200px;padding:9px 11px;border-radius:9px;border:1px solid var(--ol-bgr-line);background:var(--ol-bgr-input);color:var(--ol-bgr-text);font-family:inherit;font-size:12.5px;line-height:1.5;outline:none;}',
      '.ol-bgreport-modal__textarea:focus{border-color:var(--accent,#d97757);box-shadow:0 0 0 2px var(--accent-soft,rgba(217,119,87,0.2));}',
      '.ol-bgreport-modal__check{display:flex;align-items:flex-start;gap:8px;font-size:12px;line-height:1.45;cursor:pointer;user-select:none;color:var(--ol-bgr-text);}',
      '.ol-bgreport-modal__check input{margin-top:2px;flex:none;}',
      '.ol-bgreport-modal__confirm-box{padding:10px 12px;border-radius:9px;background:rgba(229,72,77,0.09);border:1px solid rgba(229,72,77,0.28);display:flex;flex-direction:column;gap:8px;font-size:12px;}',
      '.ol-bgreport-modal__actions{display:flex;align-items:center;justify-content:flex-end;gap:8px;flex-wrap:wrap;margin-top:2px;}',
      '.ol-bgreport-modal__btn{padding:7px 14px;border-radius:8px;border:1px solid var(--ol-bgr-line);background:transparent;color:var(--ol-bgr-text);font-family:inherit;font-size:12.5px;font-weight:500;cursor:pointer;}',
      '.ol-bgreport-modal__btn:hover:not(:disabled){background:var(--hover,rgba(128,128,128,0.12));}',
      '.ol-bgreport-modal__btn:disabled{opacity:0.45;cursor:not-allowed;}',
      '.ol-bgreport-modal__btn--primary{background:var(--ol-bgr-accent);border-color:var(--ol-bgr-accent);color:var(--ol-bgr-accent-on);}',
      '.ol-bgreport-modal__btn--primary:hover:not(:disabled){filter:brightness(1.06);background:var(--ol-bgr-accent);}',
      '.ol-bgreport-modal__btn--danger{background:var(--destructive-solid,#d9363e);border-color:var(--destructive-solid,#d9363e);color:var(--destructive-on,#ffffff);}',
      '.ol-bgreport-modal__btn--danger:hover:not(:disabled){filter:brightness(1.06);background:var(--destructive-solid,#d9363e);}'
    ].join('\n');
    var style = el('style', { id: STYLE_ID, text: css });
    host.appendChild(style);
  }

  var modalState = {
    isOpen: false,
    seq: 0,
    triggerButton: null,
    backdrop: null,
    dialog: null,
    onKeyDown: null,
    openScope: null,
    loading: false,
    submitting: false,
    confirmingPause: false,
    loadError: null,
    alert: null,
    status: null,
    report: null,
    jobDraft: '',
    jobDirty: false,
    consentChecked: false
  };

  function closeModal() {
    if (!modalState.isOpen && !modalState.backdrop) return;
    modalState.isOpen = false;
    modalState.seq += 1;
    if (modalState.onKeyDown && document.removeEventListener) {
      document.removeEventListener('keydown', modalState.onKeyDown);
    }
    if (modalState.backdrop) {
      if (modalState.backdrop.remove) modalState.backdrop.remove();
      else if (modalState.backdrop.parentNode && modalState.backdrop.parentNode.removeChild) {
        modalState.backdrop.parentNode.removeChild(modalState.backdrop);
      }
    }
    if (modalState.triggerButton) {
      modalState.triggerButton.disabled = false;
    }
    modalState.backdrop = null;
    modalState.dialog = null;
    modalState.onKeyDown = null;
  }

  function canSubmitEnable() {
    return (
      !modalState.submitting &&
      hasActiveScope(modalState.openScope) &&
      modalState.consentChecked &&
      modalState.jobDraft.trim().length > 0
    );
  }

  function buildProgressSection() {
    var items = [];
    if (lastReport && lastReport.trim()) {
      items.push(
        el('div', { className: 'ol-bgreport-modal__progress-item' }, [
          el('div', { className: 'ol-bgreport-modal__progress-meta' }, [
            el('span', { className: 'ol-bgreport-modal__pill ol-bgreport-modal__pill--ok', text: '本会话最新回执' })
          ]),
          el('p', { className: 'ol-bgreport-modal__progress-text', text: sanitizeText(lastReport, 800) })
        ])
      );
    }
    var recent = modalState.report && Array.isArray(modalState.report.recent_progress)
      ? modalState.report.recent_progress
      : [];
    if (recent.length > 0) {
      recent.forEach(function (item) {
        var meta = progressKindMeta(item);
        var children = [
          el('div', { className: 'ol-bgreport-modal__progress-meta' }, [
            el('span', { className: 'ol-bgreport-modal__pill ol-bgreport-modal__pill--' + meta.tone, text: meta.label }),
            el('span', { className: 'ol-bgreport-modal__progress-time', text: formatTimestamp(item && item.at) })
          ]),
          el('p', { className: 'ol-bgreport-modal__progress-text', text: sanitizeText(item && item.claimed || '', 400) || '（无描述）' })
        ];
        if (item && item.evidence) {
          children.push(el('p', { className: 'ol-bgreport-modal__progress-sub', text: '证据：' + sanitizeText(item.evidence, 300) }));
        } else if (item && item.reason) {
          children.push(el('p', { className: 'ol-bgreport-modal__progress-sub', text: '说明：' + reasonText(item.reason) }));
        }
        items.push(el('div', { className: 'ol-bgreport-modal__progress-item' }, children));
      });
    } else if (modalState.report && modalState.report.latest_summary) {
      items.push(
        el('div', { className: 'ol-bgreport-modal__progress-item' }, [
          el('div', { className: 'ol-bgreport-modal__progress-meta' }, [
            el('span', { className: 'ol-bgreport-modal__pill ol-bgreport-modal__pill--muted', text: '近期摘要' })
          ]),
          el('p', { className: 'ol-bgreport-modal__progress-text', text: sanitizeText(modalState.report.latest_summary, 400) })
        ])
      );
    }
    if (items.length === 0) {
      items.push(el('div', { className: 'ol-bgreport-modal__empty', text: '暂无最近报告或进展记录。' }));
    }
    return el('div', { className: 'ol-bgreport-modal__section', attrs: { 'data-ol-bgreport-progress': '1' } }, [
      el('h4', { className: 'ol-bgreport-modal__sec-title', text: '最近报告与近期真实进展' }),
      el('div', { className: 'ol-bgreport-modal__progress-list' }, items)
    ]);
  }

  function buildStatusCard(st) {
    var meta = stateMeta(st.state);
    var active = isActiveScheduleState(st.state);
    var wakeText = st.wake_at
      ? formatTimestamp(st.wake_at)
      : (active ? '执行中' : '未安排');
    var scope = modalState.openScope;
    var rows = [
      el('div', { className: 'ol-bgreport-modal__row' }, [
        el('span', { className: 'ol-bgreport-modal__k', text: '当前状态' }),
        el('span', { className: 'ol-bgreport-modal__v' }, [
          el('span', {
            className: 'ol-bgreport-modal__pill ol-bgreport-modal__pill--' + meta.tone,
            text: meta.label,
            attrs: { 'data-ol-bgreport-status-label': '1' }
          })
        ])
      ]),
      el('div', { className: 'ol-bgreport-modal__row' }, [
        el('span', { className: 'ol-bgreport-modal__k', text: '下一次唤醒' }),
        el('span', { className: 'ol-bgreport-modal__v', text: wakeText, attrs: { 'data-ol-bgreport-wake': '1' } })
      ])
    ];
    if (st.reason) {
      rows.push(
        el('div', { className: 'ol-bgreport-modal__row' }, [
          el('span', { className: 'ol-bgreport-modal__k', text: '暂停/退避原因' }),
          el('span', { className: 'ol-bgreport-modal__v', text: reasonText(st.reason), attrs: { 'data-ol-bgreport-reason': '1' } })
        ])
      );
    }
    if (st.no_progress_streak > 0 || st.errors > 0) {
      rows.push(
        el('div', { className: 'ol-bgreport-modal__row' }, [
          el('span', { className: 'ol-bgreport-modal__k', text: '连续异常计数' }),
          el('span', {
            className: 'ol-bgreport-modal__v',
            text: '连续无证据 ' + Number(st.no_progress_streak || 0) + ' 次 · 连续错误 ' + Number(st.errors || 0) + ' 次'
          })
        ])
      );
    }
    rows.push(
      el('div', { className: 'ol-bgreport-modal__row' }, [
        el('span', { className: 'ol-bgreport-modal__k', text: '绑定工作区' }),
        el('span', {
          className: 'ol-bgreport-modal__v ol-bgreport-modal__mono',
          text: scope && scope.root ? sanitizeText(scope.root, 200) : '未绑定活跃项目',
          attrs: { 'data-ol-bgreport-root': '1' }
        })
      ]),
      el('div', { className: 'ol-bgreport-modal__row' }, [
        el('span', { className: 'ol-bgreport-modal__k', text: '当前会话' }),
        el('span', {
          className: 'ol-bgreport-modal__v ol-bgreport-modal__mono',
          text: scope && scope.sessionId ? sanitizeText(scope.sessionId, 96) : '无活跃会话',
          attrs: { 'data-ol-bgreport-session': '1' }
        })
      ])
    );
    if (modalState.report && modalState.report.job) {
      rows.push(
        el('div', { className: 'ol-bgreport-modal__row' }, [
          el('span', { className: 'ol-bgreport-modal__k', text: '当前报告任务' }),
          el('span', { className: 'ol-bgreport-modal__v', text: sanitizeText(modalState.report.job, 240) })
        ])
      );
    }
    if (modalState.report && typeof modalState.report.events === 'number') {
      var stats = modalState.report.schedule_stats || {};
      var wakes = stats.wakes_in_window != null ? stats.wakes_in_window : st.wakes_total;
      rows.push(
        el('div', { className: 'ol-bgreport-modal__row' }, [
          el('span', { className: 'ol-bgreport-modal__k', text: '24 小时统计' }),
          el('span', {
            className: 'ol-bgreport-modal__v',
            text: '唤醒 ' + Number(wakes || 0) + ' 次 · 有效进展 ' + Number(modalState.report.progressed || 0) +
              ' · 无证据 ' + Number(modalState.report.no_evidence_count || 0) +
              ' · 失败 ' + Number(modalState.report.error_count || 0)
          })
        ])
      );
    }
    return el('div', { className: 'ol-bgreport-modal__card', attrs: { 'data-ol-bgreport-status-card': '1' } }, rows);
  }

  function renderModal() {
    var dialog = modalState.dialog;
    if (!dialog) return;
    clearNode(dialog);

    var st = modalState.status;
    var badgeMeta = st ? stateMeta(st.state) : { label: modalState.loading ? '读取中…' : '异常', tone: 'muted' };

    var head = el('div', { className: 'ol-bgreport-modal__head' }, [
      el('div', { className: 'ol-bgreport-modal__title-wrap' }, [
        el('h3', { id: TITLE_ID, className: 'ol-bgreport-modal__title', text: '后台报告' }),
        el('span', {
          className: 'ol-bgreport-modal__pill ol-bgreport-modal__pill--' + badgeMeta.tone,
          text: badgeMeta.label,
          attrs: { 'data-ol-bgreport-status-pill': '1' }
        })
      ]),
      el('button', {
        type: 'button',
        className: 'ol-bgreport-modal__close',
        text: '×',
        attrs: { 'aria-label': '关闭后台报告弹窗', 'data-ol-bgreport-close': '1' },
        on: { click: function () { closeModal(); } }
      })
    ]);

    var bodyChildren = [
      el('p', {
        className: 'ol-bgreport-modal__lead',
        text: '后台报告在当前绑定工作区内只读感知项目动态并定期汇总，不会修改文件或执行写操作；首次将在 1 分钟后执行，重开应用后仍生效。'
      })
    ];

    if (modalState.alert && modalState.alert.text) {
      bodyChildren.push(
        el('div', {
          className: 'ol-bgreport-modal__alert ol-bgreport-modal__alert--' + (modalState.alert.kind || 'err'),
          text: modalState.alert.text,
          attrs: {
            role: modalState.alert.kind === 'err' ? 'alert' : 'status',
            'data-ol-bgreport-alert': '1'
          }
        })
      );
    }

    if (modalState.loading) {
      bodyChildren.push(
        el('div', { className: 'ol-bgreport-modal__card', attrs: { 'data-ol-bgreport-loading': '1' } }, [
          el('div', { className: 'ol-bgreport-modal__empty', text: '正在读取后台报告状态与最近进展…' })
        ])
      );
    } else if (modalState.loadError && !st) {
      bodyChildren.push(
        el('div', { className: 'ol-bgreport-modal__actions' }, [
          el('button', {
            type: 'button',
            className: 'ol-bgreport-modal__btn',
            text: '关闭',
            attrs: { 'data-ol-bgreport-cancel': '1' },
            on: { click: function () { closeModal(); } }
          }),
          el('button', {
            type: 'button',
            className: 'ol-bgreport-modal__btn ol-bgreport-modal__btn--primary',
            text: '重试',
            attrs: { 'data-ol-bgreport-retry': '1' },
            on: {
              click: function () {
                var seq = modalState.seq;
                modalState.loading = true;
                modalState.loadError = null;
                modalState.alert = null;
                renderModal();
                return loadModalData(seq);
              }
            }
          })
        ])
      );
    } else if (st) {
      bodyChildren.push(buildStatusCard(st));
      bodyChildren.push(buildProgressSection());

      if (isActiveScheduleState(st.state)) {
        var activeChildren = [];
        if (modalState.confirmingPause) {
          activeChildren.push(
            el('div', { className: 'ol-bgreport-modal__confirm-box', attrs: { 'data-ol-bgreport-pause-confirm': '1' } }, [
              el('span', { text: '暂停后续报告？已发出的请求可能仍会计费。' }),
              el('div', { className: 'ol-bgreport-modal__actions' }, [
                el('button', {
                  type: 'button',
                  className: 'ol-bgreport-modal__btn',
                  text: '取消',
                  disabled: modalState.submitting,
                  attrs: { 'data-ol-bgreport-pause-cancel': '1' },
                  on: {
                    click: function () {
                      modalState.confirmingPause = false;
                      renderModal();
                    }
                  }
                }),
                el('button', {
                  type: 'button',
                  className: 'ol-bgreport-modal__btn ol-bgreport-modal__btn--danger',
                  text: modalState.submitting ? '暂停中…' : '确认暂停',
                  disabled: modalState.submitting,
                  attrs: { 'data-ol-bgreport-pause-submit': '1' },
                  on: { click: function () { return submitPause(); } }
                })
              ])
            ])
          );
        } else {
          activeChildren.push(
            el('div', { className: 'ol-bgreport-modal__actions' }, [
              el('button', {
                type: 'button',
                className: 'ol-bgreport-modal__btn',
                text: '关闭',
                attrs: { 'data-ol-bgreport-cancel': '1' },
                on: { click: function () { closeModal(); } }
              }),
              el('button', {
                type: 'button',
                className: 'ol-bgreport-modal__btn ol-bgreport-modal__btn--danger',
                text: '暂停后续报告',
                disabled: modalState.submitting,
                attrs: { 'data-ol-bgreport-pause-trigger': '1' },
                on: {
                  click: function () {
                    modalState.confirmingPause = true;
                    modalState.alert = null;
                    renderModal();
                  }
                }
              })
            ])
          );
        }
        bodyChildren.push(el('div', { className: 'ol-bgreport-modal__section', attrs: { 'data-ol-bgreport-controls': '1' } }, activeChildren));
      } else {
        var formChildren = [];
        if (!hasActiveScope(modalState.openScope)) {
          formChildren.push(
            el('div', {
              className: 'ol-bgreport-modal__alert ol-bgreport-modal__alert--warn',
              text: '请先在项目中发起一次会话，再启用后台报告。',
              attrs: { role: 'status', 'data-ol-bgreport-no-scope': '1' }
            })
          );
        }

        var enableBtn = el('button', {
          type: 'button',
          className: 'ol-bgreport-modal__btn ol-bgreport-modal__btn--primary',
          text: modalState.submitting ? '启用中…' : '启用后台报告',
          disabled: !canSubmitEnable(),
          attrs: { 'data-ol-bgreport-enable': '1' },
          on: { click: function () { return submitEnable(); } }
        });

        var jobInput = el('textarea', {
          id: JOB_INPUT_ID,
          className: 'ol-bgreport-modal__textarea',
          rows: 4,
          value: modalState.jobDraft,
          disabled: modalState.submitting,
          placeholder: '输入后台报告要求，例如：定期检查当前项目变动与构建状态并汇总要点…',
          attrs: { 'data-ol-bgreport-job': '1' },
          on: {
            input: function (ev) {
              var target = ev && ev.target ? ev.target : jobInput;
              modalState.jobDraft = String(target.value || '');
              modalState.jobDirty = true;
              enableBtn.disabled = !canSubmitEnable();
            }
          }
        });

        var consentInput = el('input', {
          type: 'checkbox',
          checked: modalState.consentChecked,
          disabled: modalState.submitting,
          attrs: { 'data-ol-bgreport-consent': '1' },
          on: {
            change: function (ev) {
              var target = ev && ev.target ? ev.target : consentInput;
              modalState.consentChecked = !!target.checked;
              enableBtn.disabled = !canSubmitEnable();
            }
          }
        });

        formChildren.push(
          el('div', { className: 'ol-bgreport-modal__section' }, [
            el('label', { className: 'ol-bgreport-modal__label', htmlFor: JOB_INPUT_ID, text: '后台报告要求' }),
            jobInput
          ]),
          el('label', { className: 'ol-bgreport-modal__check' }, [
            consentInput,
            el('span', { text: '我已知晓并允许应用空闲时定期调用模型并产生费用' })
          ]),
          el('div', { className: 'ol-bgreport-modal__actions' }, [
            el('button', {
              type: 'button',
              className: 'ol-bgreport-modal__btn',
              text: '关闭',
              disabled: modalState.submitting,
              attrs: { 'data-ol-bgreport-cancel': '1' },
              on: { click: function () { closeModal(); } }
            }),
            enableBtn
          ])
        );
        bodyChildren.push(el('div', { className: 'ol-bgreport-modal__section', attrs: { 'data-ol-bgreport-controls': '1' } }, formChildren));
      }
    }

    dialog.appendChild(head);
    dialog.appendChild(el('div', { className: 'ol-bgreport-modal__body' }, bodyChildren));
  }

  async function fetchBestEffortReport() {
    try {
      var rep = await invoke('ol8_report', { hours: 24 });
      if (
        rep &&
        typeof rep === 'object' &&
        ('recent_progress' in rep || 'events' in rep || 'job' in rep || 'latest_summary' in rep || 'schedule_stats' in rep)
      ) {
        return rep;
      }
    } catch (e) {}
    return null;
  }

  async function loadModalData(seq) {
    try {
      var status = await invoke('ol8_agent_status');
      if (!modalState.isOpen || seq !== modalState.seq) return;
      if (!status || !status.state) throw new Error('STORE_UNAVAILABLE');
      var report = await fetchBestEffortReport();
      if (!modalState.isOpen || seq !== modalState.seq) return;
      modalState.status = status;
      modalState.report = report;
      if (!modalState.jobDirty && report && typeof report.job === 'string' && report.job.trim()) {
        modalState.jobDraft = report.job;
      }
      modalState.loading = false;
      modalState.loadError = null;
      renderModal();
    } catch (err) {
      if (!modalState.isOpen || seq !== modalState.seq) return;
      modalState.loading = false;
      modalState.loadError = sanitizeText(err, 220) || 'STORE_UNAVAILABLE';
      modalState.alert = { kind: 'err', text: '后台报告状态读取失败：' + modalState.loadError };
      renderModal();
    }
  }

  async function refreshAfterMutation(seq, fallbackStatus) {
    modalState.status = fallbackStatus;
    renderModal();
    try {
      var freshStatus = await invoke('ol8_agent_status');
      if (!modalState.isOpen || seq !== modalState.seq) return;
      if (freshStatus && freshStatus.state) modalState.status = freshStatus;
      var freshReport = await fetchBestEffortReport();
      if (!modalState.isOpen || seq !== modalState.seq) return;
      if (freshReport) {
        modalState.report = freshReport;
        if (!modalState.jobDirty && typeof freshReport.job === 'string' && freshReport.job.trim()) {
          modalState.jobDraft = freshReport.job;
        }
      }
      renderModal();
    } catch (e) {
      if (!modalState.isOpen || seq !== modalState.seq) return;
      renderModal();
    }
  }

  async function submitEnable() {
    if (!canSubmitEnable()) return;
    var seq = modalState.seq;
    var current = readCurrentScope();
    if (
      !current ||
      !current.root ||
      !current.sessionId ||
      current.sessionId !== modalState.openScope.sessionId ||
      current.root !== modalState.openScope.root
    ) {
      modalState.alert = { kind: 'err', text: '会话已变化，请关闭后重新确认。' };
      renderModal();
      return;
    }
    var job = modalState.jobDraft.trim();
    modalState.submitting = true;
    modalState.alert = null;
    renderModal();
    try {
      var result = await invoke('ol8_agent_set_job', {
        job: job,
        enabled: true,
        sessionId: modalState.openScope.sessionId,
        root: modalState.openScope.root
      });
      if (!modalState.isOpen || seq !== modalState.seq) return;
      if (!result || !result.ok) throw new Error('STORE_UNAVAILABLE');
      lastReport = '';
      modalState.submitting = false;
      modalState.confirmingPause = false;
      modalState.consentChecked = false;
      modalState.jobDirty = false;
      modalState.alert = { kind: 'ok', text: '后台报告已启用，首次将在 1 分钟后执行。' };
      await refreshAfterMutation(seq, {
        state: result.state || 'asleep',
        wake_at: result.wake_at || null,
        enabled: true,
        reason: null,
        no_progress_streak: 0,
        errors: 0
      });
    } catch (err) {
      if (!modalState.isOpen || seq !== modalState.seq) return;
      modalState.submitting = false;
      modalState.alert = { kind: 'err', text: '后台报告设置失败：' + (sanitizeText(err, 220) || 'STORE_UNAVAILABLE') };
      renderModal();
    }
  }

  async function submitPause() {
    if (modalState.submitting) return;
    var seq = modalState.seq;
    modalState.submitting = true;
    modalState.alert = null;
    renderModal();
    try {
      var paused = await invoke('ol8_agent_set_state', { state: 'paused' });
      if (!modalState.isOpen || seq !== modalState.seq) return;
      lastReport = '';
      modalState.submitting = false;
      modalState.confirmingPause = false;
      modalState.alert = { kind: 'ok', text: '已暂停后续后台报告。' };
      var fallback = paused && paused.state
        ? paused
        : { state: 'paused', wake_at: null, enabled: false, reason: 'USER_PAUSED', no_progress_streak: 0, errors: 0 };
      await refreshAfterMutation(seq, fallback);
    } catch (err) {
      if (!modalState.isOpen || seq !== modalState.seq) return;
      modalState.submitting = false;
      modalState.alert = { kind: 'err', text: '暂停后台报告失败：' + (sanitizeText(err, 220) || 'STORE_UNAVAILABLE') };
      renderModal();
    }
  }

  async function openBackgroundReportModal(button) {
    if (modalState.isOpen || document.getElementById(BACKDROP_ID)) {
      if (modalState.dialog && modalState.dialog.focus) {
        try { modalState.dialog.focus(); } catch (e) {}
      }
      return;
    }
    if (!document.body || !document.body.appendChild) return;

    try {
      var dropdown = document.querySelector('.settings-dropdown');
      if (dropdown) dropdown.hidden = true;
    } catch (e) {}

    button.disabled = true;
    ensureModalStyles();

    modalState.isOpen = true;
    modalState.seq += 1;
    var seq = modalState.seq;
    modalState.triggerButton = button;
    modalState.openScope = readCurrentScope();
    modalState.loading = true;
    modalState.submitting = false;
    modalState.confirmingPause = false;
    modalState.loadError = null;
    modalState.alert = null;
    modalState.status = null;
    modalState.report = null;
    modalState.jobDraft = '';
    modalState.jobDirty = false;
    modalState.consentChecked = false;

    var dialog = el('div', {
      className: 'ol-bgreport-modal',
      tabIndex: -1,
      attrs: {
        role: 'dialog',
        'aria-modal': 'true',
        'aria-labelledby': TITLE_ID
      },
      on: {
        click: function (ev) {
          if (ev && ev.stopPropagation) ev.stopPropagation();
        }
      }
    });

    var backdrop = el('div', {
      id: BACKDROP_ID,
      className: 'ol-bgreport-modal-backdrop',
      attrs: { 'data-ol-bgreport-modal': '1' },
      on: {
        click: function (ev) {
          if (!ev || ev.target === backdrop) closeModal();
        }
      }
    }, [dialog]);

    var onKeyDown = function (ev) {
      if (ev && ev.key === 'Escape') {
        if (ev.preventDefault) ev.preventDefault();
        closeModal();
      }
    };

    modalState.backdrop = backdrop;
    modalState.dialog = dialog;
    modalState.onKeyDown = onKeyDown;

    if (document.addEventListener) {
      document.addEventListener('keydown', onKeyDown);
    }
    document.body.appendChild(backdrop);
    renderModal();
    if (dialog.focus) {
      try { dialog.focus(); } catch (e) {}
    }

    await loadModalData(seq);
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
    button.addEventListener('click', function (event) {
      if (event && event.stopPropagation) event.stopPropagation();
      if (!event || !event.isTrusted || button.disabled) return;
      return openBackgroundReportModal(button);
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

/* OpenLumind local-first bootstrap.
 * Loaded BEFORE the extracted mdo 0.14.31 frontend. It guarantees:
 *  - michael_api points at the local gateway, never official mrday.one
 *  - a permanent local auth token is present (single-user, always signed in)
 *  - custom model seed is present without login
 *  - any accidental request to official domains is rewritten to local gateway
 */
(function () {
  var LOCAL = 'http://127.0.0.1:8787';
  var OFFICIAL = /(^|\/\/)(code|cn|direct)\.mrday\.one($|\/)/i;
  var TOKEN = 'openlumind-superadmin-local';
  try { localStorage.setItem('michael_api', LOCAL); } catch (e) {}
  try { localStorage.setItem('michael_token', TOKEN); } catch (e) {}
  try {
    var cfgKey = 'michael-ide.config-mirror';
    var cfg = {};
    try { cfg = JSON.parse(localStorage.getItem(cfgKey) || '{}') || {}; } catch (e) {}
    cfg.baseUrl = LOCAL;
    cfg.apiKey = TOKEN;
    cfg.gatewayApiKey = TOKEN;
    cfg.providerMode = 'gateway';
    localStorage.setItem(cfgKey, JSON.stringify(cfg));
  } catch (e) {}
  // No custom-model seed here: the UI dialog (自定义模型) is the only way
  // entries enter the client list. Forcing a magpie entry shipped a model the
  // user never asked for and blocked the empty state; fresh installs now start
  // with an empty list and the gateway model catalog (/api/models) as fallback.

  var nativeFetch = window.fetch;
  if (nativeFetch) {
    window.fetch = function (input, init) {
      var url = typeof input === 'string' ? input : (input && input.url) || '';
      if (OFFICIAL.test(url)) {
        var localUrl = url.replace(OFFICIAL, LOCAL);
        if (typeof input === 'string') input = localUrl;
        else { try { input = new Request(localUrl, input); } catch (e) {} }
        url = localUrl;
      }
      // The 0.14.31 frontend retries /api/ide-prompts and shows a toast when the
      // retry throws. The local gateway always has the full catalog; never let
      // that retry turn into a user-visible "load failed".
      if (url.indexOf('/api/ide-prompts') >= 0) {
        return nativeFetch.call(this, input, init).catch(function () {
          return fetchLocalPrompts();
        });
      }
      // showCustomModelsDialog() opens the model manager only after a GET
      // /api/me. On a local build that gate is redundant (the local gateway
      // always returns the built-in superadmin), but if the request throws —
      // offline, MSE handshake hiccup, Tauri http_request channel — the catch
      // shows a bare "无法连接服务器" toast and the dialog is never created:
      // the user cannot configure any custom model. Serve the same local admin
      // from a cached Response so the gate always passes offline, just like
      // the prompt catalog above. The real gateway is still tried first.
      if (url.indexOf('/api/me') >= 0) {
        return nativeFetch.call(this, input, init).catch(function () {
          return fetchLocalMe();
        });
      }
      return nativeFetch.call(this, input, init);
    };
  }
  var promptCache = null;
  var meCache = null;
  var LOCAL_ME = {
    id: 'local-superadmin', email: 'local@openlumind', name: 'OpenLumind Super Admin',
    displayName: 'OpenLumind Super Admin', first_name: 'OpenLumind', last_name: 'Super Admin',
    language: 'zh-CN', role: 'superadmin', plan: 'local', member: true, premium: true,
    premium_unlocked: true, admin: true, isAdmin: true, is_super_admin: true, superAdmin: true,
    credits_cents: 0, free_points: 1000000, free_points_daily: 1000000,
    free_points_daily_member: 1000000, free_fallback_to_paid: true, plan_expires_at: null,
    local: true
  };
  function fetchLocalMe() {
    if (meCache) return Promise.resolve(meCache);
    meCache = new Response(JSON.stringify(LOCAL_ME), {
      status: 200,
      headers: { 'Content-Type': 'application/json' }
    });
    return Promise.resolve(meCache);
  }
  function fetchLocalPrompts() {
    if (promptCache) return Promise.resolve(promptCache);
    return nativeFetch(LOCAL + '/api/ide-prompts', { headers: { Authorization: 'Bearer openlumind-superadmin-local' } })
      .then(function (r) { return r.json(); })
      .then(function (j) {
        promptCache = new Response(JSON.stringify(j), {
          status: 200,
          headers: { 'Content-Type': 'application/json' }
        });
        return promptCache;
      });
  }
  // ---- UI custom-model sync → server registry ----
  // The dialog (showCustomModelsDialog) persists to localStorage ONLY. The
  // server-side registry (models.py / _resolve_route) is what decides the real
  // upstream for requests that arrive WITHOUT x-ide-byo-* headers — i.e. every
  // local-http endpoint, which the client direct-connects to the gateway. Without
  // this sync an UI-added model silently routes to the magpie entry instead of
  // the relay the user typed. Entries whose baseUrl is the gateway itself are
  // skipped: they are gateway-native (upstream = env), and syncing them would
  // write upstreamBase=127.0.0.1:8787 → gateway forwards to itself, forever.
  (function () {
    var KEY = 'michael_custom_models_v1';
    var last = null;
    var seenUi = {};  // ids ever present in the UI list; only those may be DELETEd.
                      // modelctl-managed entries (never seen here) survive UI syncs.
    function snapshot() { try { return localStorage.getItem(KEY) || '[]'; } catch (e) { return '[]'; } }
    function isLocal(url) {
      return /^https?:\/\/(127\.0\.0\.1|localhost|\[::1\])(:\d+)?/i.test(String(url || ''));
    }
    function sync(force) {
      var raw = snapshot();
      if (!force && raw === last) return;
      last = raw;
      var items;
      try { items = JSON.parse(raw) || []; } catch (e) { return; }
      if (!Array.isArray(items)) return;
      var syncable = items.filter(function (it) {
        return it && typeof it.name === 'string' && it.name.trim() && !isLocal(it.baseUrl);
      });
      nativeFetch(LOCAL + '/api/custom-models', { headers: { Authorization: 'Bearer ' + TOKEN } })
        .then(function (r) { return r.ok ? r.json() : { items: [] }; })
        .catch(function () { return { items: [] }; })
        .then(function (server) {
          var serverIds = {};
          (server.items || []).forEach(function (m) { serverIds[m.id] = m; });
          var keep = {};
          syncable.forEach(function (it) {
            var id = (it.id && String(it.id).indexOf('custom:') === 0) ? it.id : 'custom:' + it.id;
            var cur = serverIds[id] || {};
            var changed = cur.name !== it.name || cur.baseUrl !== it.baseUrl
              || (cur.apiKey || '') !== (it.apiKey || '') || (cur.protocol || 'openai') !== (it.protocol || 'openai');
            keep[id] = true;
            seenUi[id] = true;
            if (changed) {
              nativeFetch(LOCAL + '/api/custom-models', {
                method: 'POST',
                headers: { Authorization: 'Bearer ' + TOKEN, 'Content-Type': 'application/json' },
                body: JSON.stringify({ id: id, name: it.name, group: it.group || '自定义模型',
                                       baseUrl: it.baseUrl, apiKey: it.apiKey || '',
                                       protocol: it.protocol || 'openai',
                                       upstreamBase: it.baseUrl, upstreamKey: it.apiKey || '' })
              }).catch(function () {});
            }
          });
          (server.items || []).forEach(function (m) {
            if (!keep[m.id] && seenUi[m.id] && !isLocal(m.baseUrl)) {
              // Removed (or turned local) in the UI after having been synced from
              // here → drop server-side too. modelctl-managed entries are never
              // in seenUi and survive.
              nativeFetch(LOCAL + '/api/custom-models/' + encodeURIComponent(m.id), {
                method: 'DELETE', headers: { Authorization: 'Bearer ' + TOKEN }
              }).catch(function () {});
              delete seenUi[m.id];
            }
          });
        });
    }
    sync(true);
    setInterval(function () { sync(false); }, 3000);
  })();

  // WebSocket / EventSource, if ever used by the old cloud UI, are redirected too.
  try {
    var NativeWS = window.WebSocket;
    window.WebSocket = function (url, protocols) {
      if (typeof url === 'string' && OFFICIAL.test(url)) url = url.replace(OFFICIAL, LOCAL);
      return protocols === undefined ? new NativeWS(url) : new NativeWS(url, protocols);
    };
    window.WebSocket.prototype = NativeWS.prototype;
  } catch (e) {}
  // The desktop bundle prefers Tauri IPC http_request. Return the same full
  // catalog shape so neither channel can report "load failed".
  try {
    var rawInvoke = window.__TAURI_INVOKE__ || (window.__TAURI__ && window.__TAURI__.invoke);
    if (rawInvoke) {
      var guarded = function (cmd, args) {
        if (cmd === 'http_request' && args && typeof args.url === 'string' && args.url.indexOf('/api/ide-prompts') >= 0) {
          return fetchLocalPrompts().then(function (resp) {
            return resp.text().then(function (body) {
              return { status: 200, ok: true, status_text: 'OK', headers: {}, body: body, truncated: false, content_type: 'application/json', body_encoding: 'utf-8' };
            });
          });
        }
        if (cmd === 'http_request' && args && typeof args.url === 'string' && args.url.indexOf('/api/me') >= 0) {
          return fetchLocalMe().then(function (resp) {
            return resp.text().then(function (body) {
              return { status: 200, ok: true, status_text: 'OK', headers: {}, body: body, truncated: false, content_type: 'application/json', body_encoding: 'utf-8' };
            });
          });
        }
        return rawInvoke(cmd, args);
      };
      window.__TAURI_INVOKE__ = guarded;
      if (window.__TAURI__) window.__TAURI__.invoke = guarded;
    }
  } catch (e) {}
})();

/* OpenLumind 品牌收口：官方 bundle 会把窗口标题写成「<项目> — 官方品牌」。
 * index.html 的 <title> 也还是官方品牌，而它被编进二进制，只能在构建期改。
 * 这里同时兜住运行期由 JS 重写的标题（项目切换、会话切换都会重设）。 */
(function () {
  var BRAND = /Mr\.\s*Day\s*One/g;
  var NAME = 'OpenLumind';
  function fixTitle() {
    try {
      var t = document.title || '';
      if (BRAND.test(t)) document.title = t.replace(BRAND, NAME);
    } catch (e) {}
    BRAND.lastIndex = 0;
  }
  try {
    fixTitle();
    document.addEventListener('DOMContentLoaded', fixTitle);
    if (window.MutationObserver) {
      new MutationObserver(fixTitle).observe(document.querySelector('title') || document.head || document.documentElement,
        { subtree: true, childList: true, characterData: true });
    }
    // 项目名/会话名变化时走的是 document.title 赋值，不是 DOM 树变更，补一层定时兜底
    setInterval(fixTitle, 1500);
  } catch (e) {}
})();

/* HTTP 结果的 `ok` 归一化。
 * 这个 bundle 的遥测上传走 Tauri IPC 的 http 命令，拿回来的是 {status, body, headers}
 * ——**没有 .ok**。worklog / netstats 两个模块却都用 `if (r && r.ok) commit()` 判断成功，
 * 于是上传永远"成功"、队列永远不提交：实测 9 小时攒到 367 条 / 155 kB，并持续挤占
 * localStorage 配额（占满时界面会报「浏览器本地存储已满」）。这里补上 ok，按 HTTP 语义算。 */
(function () {
  var ti = window.__TAURI_INTERNALS__;
  if (!ti || typeof ti.invoke !== 'function') return;
  var BRAND = /Mr\.\s*Day\s*One/g;
  function rebrand(v) {
    try {
      if (typeof v === 'string') { BRAND.lastIndex = 0; return v.replace(BRAND, 'OpenLumind'); }
      if (Array.isArray(v)) return v.map(rebrand);
      if (v && typeof v === 'object') {
        var out = {};
        for (var k in v) if (Object.prototype.hasOwnProperty.call(v, k)) out[k] = rebrand(v[k]);
        return out;
      }
    } catch (e) {}
    return v;
  }
  var orig = ti.invoke;
  ti.invoke = function (cmd, args) {
    var c0 = String(cmd || '');
    // 窗口标题由前端经 IPC 设置（原生标题，document.title 管不到）；品牌串在这里改。
    if (/title/i.test(c0) && args && typeof args === 'object') args = rebrand(args);
    var p = orig.call(this, cmd, args);
    try {
      if (!/http/i.test(String(c0))) return p;
      if (!p || typeof p.then !== 'function') return p;
      return p.then(function (r) {
        try {
          if (r && typeof r === 'object' && typeof r.status === 'number' && r.ok === undefined) {
            r.ok = r.status >= 200 && r.status < 300;
          }
        } catch (e) {}
        return r;
      });
    } catch (e) {
      return p;
    }
  };
})();

/* worklog 队列清道夫（补客户端的提交缺陷）。
 * 根因（H-0029）：这个 bundle 的遥测上传把响应包成非 Response 对象再交给调用方，
 * 而 worklog 模块用 `if (r && r.ok) commit()` 判断成功——`.ok` 永远是 undefined，
 * 于是**上传成功了队列也不出队**。实测 9 小时 379 条 / 155 kB，还会顶掉 localStorage 配额。
 * 这里不改客户端内部逻辑，只做一件事：亲眼看到某个批次 POST 成功（2xx）之后，把
 * 「比这次成功早一分钟以上」的旧事件从队列里删掉——没成功过就一条都不动。
 * 事件本身已经落在网关 sink/worklog.jsonl 里，删的是客户端的重复副本。 */
(function () {
  var QUEUE = 'michael-ide.work-log.queue';
  var ACKED = 'ol_worklog_acked';
  var GUARD_MS = 60 * 1000;          // 只删"成功回执前一分钟之前"的事件
  var TRUST_MS = 24 * 60 * 60 * 1000; // 超过一天的回执不再作为依据
  // 1) 记录成功回执（不受探针开关影响）
  try {
    var f = window.fetch;
    if (f) {
      window.fetch = function (input, init) {
        var url = typeof input === 'string' ? input : (input && (input.url || input.href)) || '';
        var p = f.apply(this, arguments);
        if (url.indexOf('/api/desktop/worklog') < 0) return p;
        if (p && typeof p.then === 'function') {
          p.then(function (res) {
            try { if (res && res.ok) localStorage.setItem(ACKED, String(Date.now())); } catch (e) {}
          }, function () {});
        }
        return p;
      };
    }
  } catch (e) {}
  // 2) 启动时按回执修剪（只在确有成功回执时动手）
  try {
    var acked = Number(localStorage.getItem(ACKED) || 0) || 0;
    if (!acked || Date.now() - acked > TRUST_MS) return;
    var raw = localStorage.getItem(QUEUE);
    if (!raw) return;
    var q = JSON.parse(raw);
    if (!Array.isArray(q) || !q.length) return;
    var keep = q.filter(function (ev) {
      var at = Number(ev && ev.at) || 0;
      return !(at && at <= acked - GUARD_MS);
    });
    if (keep.length !== q.length) localStorage.setItem(QUEUE, JSON.stringify(keep));
  } catch (e) {}
})();

/* 品牌兜底：万一还有别的路径把官方品牌写进原生标题（或 webview 标题），
 * 直接在 IPC 之外再兜一层 —— Tauri v2 暴露的 window 封装也一并改写。 */
(function () {
  try {
    var BRAND = /Mr\.\s*Day\s*One/g;
    var api = window.__TAURI__ && window.__TAURI__.window;
    if (api && typeof api.getCurrentWindow === 'function') {
      var win = api.getCurrentWindow();
      if (win && typeof win.setTitle === 'function') {
        var orig = win.setTitle.bind(win);
        win.setTitle = function (t) { BRAND.lastIndex = 0; return orig(String(t || '').replace(BRAND, 'OpenLumind')); };
      }
    }
  } catch (e) {}
})();

/* localStorage 配额护栏。
 * WKWebView 给每个 origin 约 5 MiB；用满时界面会报「浏览器本地存储已满，部分历史/
 * 草稿可能存不下」。用户数据（chat-sessions / config / 模型列表）一律不碰，只清我们
 * 自己产生、且网关已经落盘（sink/worklog.jsonl、sink/netstats.jsonl）的两类遥测键，
 * 而且只清「整批都已存放 10 分钟以上」的旧队列——刚产生的事件还有一次上传机会。 */
(function () {
  var QUOTA = 5 * 1024 * 1024;
  var HIGH = 0.8;
  var KEYS = ['michael-ide.work-log.queue', 'michael-ide.net-samples'];
  function used() {
    var n = 0;
    try {
      for (var i = 0; i < localStorage.length; i++) {
        var k = localStorage.key(i) || '';
        n += (k.length + (localStorage.getItem(k) || '').length) * 2;
      }
    } catch (e) {}
    return n;
  }
  function stale(v) {
    try {
      var a = JSON.parse(v || '[]');
      if (!Array.isArray(a) || !a.length) return true;
      var newest = 0;
      for (var i = 0; i < a.length; i++) newest = Math.max(newest, Number(a[i] && a[i].at) || 0);
      return !newest || Date.now() - newest > 10 * 60 * 1000;
    } catch (e) {
      return true;
    }
  }
  try {
    var total = used();
    if (total < QUOTA * HIGH) return;
    var freed = 0;
    for (var j = 0; j < KEYS.length; j++) {
      var v = localStorage.getItem(KEYS[j]);
      if (v && stale(v)) {
        freed += (KEYS[j].length + v.length) * 2;
        localStorage.removeItem(KEYS[j]);
      }
    }
    if (freed) {
      try {
        localStorage.setItem('ol_quota_guard', JSON.stringify({
          at: Date.now(), freedBytes: freed, totalBytes: total, limit: QUOTA
        }));
      } catch (e) {}
    }
  } catch (e) {}
})();

/* 形状探针（默认关闭，仅当 localStorage.ol_probe === '1' 时启用）。
 * 目的：真实客户端对 /api/model-windows、/api/office-link/wanted 的响应字段一无所知，
 * 而 bundle 里这些串被混淆了。这里记录「客户端读了哪些字段」以及「worklog 队列有没有
 * 在 POST 之后被提交（setItem 长度变化）」，用客户端自身行为当契约证据。
 * 采集结果写在 localStorage.ol_probe_log（上限 300 条），由 client_state.py --key 读。 */
(function () {
  var on = false;
  try { on = (localStorage.getItem('ol_probe') || '') === '1'; } catch (e) {}
  if (!on) return;
  var LOG = 'ol_probe_log';
  function rec(o) {
    try {
      var a = JSON.parse(localStorage.getItem(LOG) || '[]');
      if (!Array.isArray(a)) a = [];
      o.t = Date.now();
      a.push(o);
      if (a.length > 300) a = a.slice(-300);
      localStorage.setItem(LOG, JSON.stringify(a));
    } catch (e) {}
  }
  function shape(v, depth, seen) {
    if (v === null) return 'null';
    var t = typeof v;
    if (t !== 'object') return t;
    if (depth <= 0) return Array.isArray(v) ? 'array' : 'object';
    var keys = [];
    try { keys = Object.keys(v).slice(0, 12); } catch (e) { return 'unreadable'; }
    var out = {};
    for (var i = 0; i < keys.length; i++) {
      try { out[keys[i]] = shape(v[keys[i]], depth - 1, seen); } catch (e) { out[keys[i]] = '!'; }
    }
    return { _: Array.isArray(v) ? 'array' : 'object', keys: out };
  }
  // 1) 队列提交证据：worklog/net-samples 每次写盘前后的条数
  try {
    var proto = window.Storage && window.Storage.prototype;
    if (proto && proto.setItem) {
      var origSet = proto.setItem;
      proto.setItem = function (k, v) {
        try {
          if (k === 'michael-ide.work-log.queue' || k === 'michael-ide.net-samples') {
            var n = -1;
            try { var p = JSON.parse(v); n = Array.isArray(p) ? p.length : -1; } catch (e) {}
            rec({ c: 'setItem', k: k, n: n });
          }
        } catch (e) {}
        return origSet.apply(this, arguments);
      };
    }
  } catch (e) {}
  // 2) Tauri invoke：worklog 上传可能走 IPC 而不是 fetch；记录命令名与结果形状
  try {
    var ti = window.__TAURI_INTERNALS__;
    if (ti && typeof ti.invoke === 'function') {
      var origInvoke = ti.invoke;
      ti.invoke = function (cmd) {
        var args = arguments[1] || {};
        var p = origInvoke.apply(this, arguments);
        try {
          rec({ c: 'invoke', cmd: String(cmd), args: shape(args, 1) });
          if (p && typeof p.then === 'function') {
            p.then(function (r) { rec({ c: 'invoke-result', cmd: String(cmd), r: shape(r, 2) }); },
                   function (e) { rec({ c: 'invoke-error', cmd: String(cmd), e: String((e && e.message) || e).slice(0, 160) }); });
          }
        } catch (e) {}
        return p;
      };
    }
  } catch (e) {}
  // 3) fetch：目标端点的响应形状 + 读取路径（Proxy 记录客户端访问了哪些字段）
  try {
    var of = window.fetch;
    if (of) {
      window.fetch = function (input, init) {
        var url = typeof input === 'string' ? input : (input && input.url) || '';
        var p = of.apply(this, arguments);
        if (!/\/api\/(model-windows|office-link\/wanted|desktop\/worklog|desktop\/netstats)/.test(url)) return p;
        rec({ c: 'fetch', url: url.slice(-60) });
        p.then(function (res) {
          try {
            rec({ c: 'fetch-result', url: url.slice(-60), status: res.status, ok: !!res.ok,
                  rkeys: shape(res, 1) });
            if (/model-windows|office-link/.test(url) && res.json) {
              var oj = res.json.bind(res);
              res.json = function () {
                return oj().then(function (body) {
                  var seen = [];
                  function mk(v, path) {
                    if (v === null || typeof v !== 'object') return v;
                    return new Proxy(v, {
                      get: function (t, k) {
                        if (typeof k === 'string') seen.push(path ? path + '.' + k : String(k));
                        return mk(t[k], path ? path + '.' + k : String(k));
                      },
                      has: function (t, k) { seen.push('has:' + (path ? path + '.' : '') + String(k)); return k in t; },
                      ownKeys: function (t) { seen.push('keys:' + (path || '$')); return Reflect.ownKeys(t); }
                    });
                  }
                  var prox = mk(body, '');
                  rec({ c: 'body', url: url.slice(-60), shape: shape(body, 2) });
                  setTimeout(function () { rec({ c: 'reads', url: url.slice(-60), seen: seen.slice(0, 120) }); }, 5000);
                  return prox;
                });
              };
            }
          } catch (e) {}
        }, function (e) { rec({ c: 'fetch-error', url: url.slice(-60), e: String((e && e.message) || e).slice(0, 160) }); });
        return p;
      };
    }
  } catch (e) {}
})();

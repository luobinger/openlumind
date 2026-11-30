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
  try {
    if (!localStorage.getItem('michael_custom_models_v1')) {
      localStorage.setItem('michael_custom_models_v1', JSON.stringify([{
        id: 'custom:magpie-local', group: 'magpie', name: 'grok/grok-4.7@500k',
        baseUrl: LOCAL, apiKey: 'magpie', protocol: 'openai'
      }]));
    }
  } catch (e) {}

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

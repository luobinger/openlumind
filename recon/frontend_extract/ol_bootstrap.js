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

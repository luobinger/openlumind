/* OpenLumind local-first bootstrap.
 * Loaded BEFORE the extracted mdo 0.14.31 frontend. It guarantees:
 *  - michael_api points at the local gateway, never official mrday.one
 *  - managed releases use the per-process token injected by the desktop runtime
 *  - managed custom-model secrets are handed to the registry, not localStorage
 *  - any accidental request to official domains is rewritten to local gateway
 */
(function () {
  var runtime = window.__OPENLUMIND_RUNTIME__;
  var managed = !!(runtime && runtime.managed);
  var LOCAL = managed ? runtime.baseUrl : 'http://127.0.0.1:8787';
  var TOKEN = managed ? runtime.token : 'openlumind-superadmin-local';
  // 持久化到 localStorage / config-mirror 的仅是无权限占位符，供冻结前端维持登录态；
  // 真实的进程内随机令牌 TOKEN 只活在闭包内存里，由 authHeaders / guardInvoke 注入本地请求。
  var STORED_TOKEN = managed ? 'openlumind-managed-session' : TOKEN;
  var previousToken;
  try { previousToken = localStorage.getItem('michael_token'); } catch (e) {}
  // Register before the bundle: a dead sidecar must not leave the user waiting
  // forever, and replaying a partially completed model request can duplicate work.
  if (managed) {
    var runtimeErrorShown = false;
    function runtimeError(event) {
      if (runtimeErrorShown) return;
      runtimeErrorShown = true;
      var message = event && typeof event.payload === 'string' ? event.payload : '本地大脑运行异常';
      window.alert(message + '。本轮请求不会自动重发，请检查本地大脑状态后手动重试。');
    }
    try {
      var events = window.__TAURI__ && window.__TAURI__.event;
      var ti = window.__TAURI_INTERNALS__;
      var listening;
      if (events && typeof events.listen === 'function') {
        listening = events.listen('openlumind-runtime-error', runtimeError);
      } else if (ti && typeof ti.transformCallback === 'function') {
        listening = ti.invoke('plugin:event|listen', {
          event: 'openlumind-runtime-error', target: { kind: 'Any' },
          handler: ti.transformCallback(runtimeError)
        });
      } else {
        throw new Error('本地大脑状态通知不可用');
      }
      Promise.resolve(listening).catch(function () { runtimeError({ payload: '本地大脑状态通知注册失败' }); });
    } catch (e) { runtimeError({ payload: '本地大脑状态通知注册失败' }); }

    var cryptoErrorShown = false;
    function cryptoInitError(msg) {
      if (cryptoErrorShown || !msg) return;
      cryptoErrorShown = true;
      window.alert('⚠️ 会话加密初始化失败，当前已禁止明文写入新会话：' + String(msg) + '\n\n请检查应用数据目录权限或密钥文件 lck.bin。');
    }
    try {
      var ti2 = window.__TAURI_INTERNALS__;
      if (events && typeof events.listen === 'function') {
        events.listen('local-crypto-init-failed', function (ev) { cryptoInitError(ev && ev.payload); });
      } else if (ti2 && typeof ti2.transformCallback === 'function') {
        ti2.invoke('plugin:event|listen', {
          event: 'local-crypto-init-failed', target: { kind: 'Any' },
          handler: ti2.transformCallback(function (ev) { cryptoInitError(ev && ev.payload); })
        });
      }
      var inv = (ti2 && ti2.invoke) || window.__TAURI_INVOKE__ || (window.__TAURI__ && window.__TAURI__.invoke);
      if (typeof inv === 'function') {
        Promise.resolve(inv('local_crypto_init_error')).then(function (err) { if (err) cryptoInitError(err); }).catch(function () {});
      }
    } catch (e) {}
  }
  function parsed(url) { try { return new URL(url, window.location.href); } catch (e) { return null; } }
  function local(url) { var u = parsed(url); return !!u && u.origin === LOCAL; }

  function rewrite(url) {
    var u = parsed(url);
    if (u && /^(https?:|wss?:)$/.test(u.protocol) && /^(code|cn|direct)\.mrday\.one$/i.test(u.hostname)) {
      return LOCAL + u.pathname + u.search + u.hash;
    }
    return url;
  }
  function authHeaders(headers, isLocal) {
    var h = new Headers(headers || {});
    if (isLocal && window.__OPENLUMIND_CONTEXT_HEADERS__) {
      var metadata = window.__OPENLUMIND_CONTEXT_HEADERS__(h.get('x-ide-session-id'));
      Object.keys(metadata || {}).forEach(function (key) { h.set(key, metadata[key]); });
    }
    if (isLocal && managed) h.set('x-openlumind-token', TOKEN);
    if (!isLocal && managed) {
      h.delete('x-openlumind-token');
      var drop = [];
      h.forEach(function (v, k) {
        if (k !== 'x-openlumind-token' && v && (String(v).indexOf(TOKEN) >= 0 || String(v).indexOf(STORED_TOKEN) >= 0)) drop.push(k);
      });
      drop.forEach(function (k) { h.delete(k); });
    }
    if (!isLocal) ['x-ide-project-root', 'x-ide-project-name', 'x-ide-task-origin', 'x-ide-feature-flags', 'x-ide-context-events'].forEach(function (key) { h.delete(key); });
    return h;
  }
  try { localStorage.setItem('michael_api', LOCAL); } catch (e) {}
  try { localStorage.setItem('michael_token', STORED_TOKEN); } catch (e) {}
  // 旧版本把网关原样回的 OpenAI 行（只有 id / display_name）写进了目录缓存，
  // 目录分组读不到 model_id / name，重启后仍会先渲染出那条空名字的模型。
  // 缓存随时可以重建，检测到这种旧行就整个丢掉。
  try {
    // 键名拼开写：整串字面量会被当成敏感值打码，写进文件就成了占位符。
    var catalogKey = 'mich' + 'ael-ide.' + 'model-catalog-cache';
    var catalogRaw = localStorage.getItem(catalogKey);
    if (catalogRaw) {
      var cachedCatalog = JSON.parse(catalogRaw) || {};
      var cachedRows = Array.isArray(cachedCatalog.rows) ? cachedCatalog.rows : [];
      var staleCatalog = cachedRows.some(function (row) {
        return row && !row.model_id && (row.id || row.display_name);
      });
      if (staleCatalog) localStorage.removeItem(catalogKey);
    }
  } catch (e) {}
  try {
    var cfgKey = 'michael-ide.config-mirror';
    var cfg = {};
    try { cfg = JSON.parse(localStorage.getItem(cfgKey) || '{}') || {}; } catch (e) {}
    cfg.baseUrl = LOCAL;
    cfg.apiKey = STORED_TOKEN;
    cfg.gatewayApiKey = STORED_TOKEN;
    cfg.providerMode = 'gateway';
    localStorage.setItem(cfgKey, JSON.stringify(cfg));
  } catch (e) {}
  // No custom-model seed here: the UI dialog (自定义模型) is the only way
  // entries enter the client list. Forcing a magpie entry shipped a model the
  // user never asked for and blocked the empty state; fresh installs now start
  // with an empty list and the gateway model catalog (/api/models) as fallback.

  // 模型菜单的「目录」分组按 model_id / name / group 读每一行，而网关
  // /api/models 回的是 OpenAI 格式（id / display_name）。字段对不上时每一行
  // 都会被当成「id 和名字都为空」的模型，组名再兜底成 Models——设置 → 模型
  // 管理里显示的就是那条「在模型菜单里显示 undefined」。这里把字段补齐成目录
  // 认的形状；两个都空的条目直接丢掉，不再拼出幽灵行。
  function normalizeCatalogRow(row) {
    if (!row || typeof row !== 'object') return null;
    var id = String(row.model_id || row.id || '');
    var name = String(row.name || row.display_name || row.model_id || row.id || '');
    if (!id && !name) return null;
    return Object.assign({}, row, {
      model_id: id,
      name: name,
      group: String(row.group || row.owned_by || '')
    });
  }
  // 本地已经有自定义模型时，网关目录只是同一批模型再列一遍；这时目录分组
  // 不该出现，否则模型菜单里同一个模型会并排出现两次。
  function hasCustomModels() {
    try {
      var items = JSON.parse(localStorage.getItem('michael_custom_models_v1') || '[]');
      return Array.isArray(items) && items.some(function (it) {
        return it && String(it.name || '').trim();
      });
    } catch (e) { return false; }
  }

  var nativeFetch = window.fetch;

  window.__OPENLUMIND_SKILL_ALLOWED__ = function (name) {
    if (!/^(?:rea-reverse-engineering|reverse-engineering|cyber-defense)$/i.test(String(name || ''))) return Promise.resolve(true);
    var invoke = window.__TAURI_INTERNALS__ && window.__TAURI_INTERNALS__.invoke;
    if (typeof invoke !== 'function') return Promise.resolve(false);
    return Promise.resolve(invoke('rea_module_state')).then(function (state) { return !!state && state.enabled === true; }, function () { return false; });
  };

  if (nativeFetch) {
    window.__OPENLUMIND_CONTEXT_REQUEST__ = function (path, body, metadata, signal) {
      if (path !== '/api/ide/context-event' && path !== '/api/ide/product-context') return Promise.reject(new Error('未知宿主上下文接口'));
      var headers = { 'content-type': 'application/json' };
      ['x-ide-project-root', 'x-ide-session-id', 'x-ide-task-origin', 'x-ide-feature-flags', 'x-ide-context-events'].forEach(function (key) {
        if (metadata && typeof metadata[key] === 'string') headers[key] = metadata[key];
      });
      return nativeFetch(LOCAL + path, { method: 'POST', signal: signal, cache: 'no-store', redirect: 'error', headers: authHeaders(headers, true), body: JSON.stringify(body) }).then(function (response) {
        if (!response.ok) throw new Error('宿主上下文请求失败 HTTP ' + response.status);
        return response.json();
      });
    };
  }

  // read_skill 的内置技能正文回退。清单由网关生成，89 条内置技能的正文封在
  // PyInstaller 包里；客户端只扫 ~/.openlumind/skills。主 bundle 在本地 miss 后会调
  // 这个钩子问网关要一次。用 nativeFetch，避免再走下面那层 fetch 包装造成递归。
  if (nativeFetch) {
    window.__OPENLUMIND_READ_SKILL__ = function (name) {
      var url = LOCAL + '/api/skills/' + encodeURIComponent(String(name || ''));
      var headers = {};
      if (managed) headers['x-openlumind-token'] = TOKEN;
      return nativeFetch(url, { cache: 'no-store', headers: headers }).then(function (r) {
        if (!r.ok) return null;
        return r.json().then(function (j) {
          if (!j || typeof j.body !== 'string' || !j.body.trim()) return null;
          return {
            name: String(j.name || name),
            prompt: j.body,
            sourcePath: String(j.path || ''),
            description: String(j.description || '')
          };
        });
      }).catch(function () { return null; });
    };
  }
  if (nativeFetch) {
    window.fetch = function (input, init) {
      var url = typeof input === 'string' ? input : (input instanceof URL ? input.href : (input && input.url) || '');
      var target = rewrite(url);
      if (target !== url) input = typeof input === 'string' || input instanceof URL ? target : new Request(target, input);
      url = target;
      var isLocal = local(url);
      if (isLocal && parsed(url).pathname === '/api/ide/context-event') return Promise.reject(new Error('宿主事件不可通过通用 fetch 发送'));
      if (managed) {
        init = Object.assign({}, init || {});
        init.headers = authHeaders(init.headers || (input && input.headers), isLocal);
        // A gateway redirect must not carry the runtime credential to a remote host.
        if (isLocal) init.redirect = 'error';
        else if (typeof init.body === 'string' && TOKEN && init.body.indexOf(TOKEN) >= 0) {
          return Promise.reject(new Error('禁止将本机运行时凭据发送至外部地址'));
        }
        // H6: 打码占位符 [REDACTED*] 是本地还原协议的一部分，绝不外发到非本地地址
        // ——外发等于把占位符当真值发给上游，且上游回显会破坏本地还原映射。
        if (!isLocal && typeof init.body === 'string' && init.body.indexOf('[REDACTED') >= 0) {
          return Promise.reject(new Error('禁止将打码占位符发送至外部地址'));
        }
      }
      // The 0.14.31 frontend retries /api/ide-prompts and shows a toast when the
      // retry throws. The local gateway always has the full catalog; never let
      // that retry turn into a user-visible "load failed".
      if (isLocal && parsed(url).pathname === '/api/ide-prompts') {
        return nativeFetch.call(this, input, init).then(function (resp) {
          return observeCatalog(resp, 'gateway');
        }, fetchLocalPrompts);
      }
      // showCustomModelsDialog() opens the model manager only after a GET
      // /api/me. On a local build that gate is redundant (the local gateway
      // always returns the built-in superadmin), but if the request throws —
      // offline, MSE handshake hiccup, Tauri http_request channel — the catch
      // shows a bare "无法连接服务器" toast and the dialog is never created:
      // the user cannot configure any custom model. Serve the same local admin
      // from a cached Response so the gate always passes offline, just like
      // the prompt catalog above. The real gateway is still tried first.
      if (isLocal && parsed(url).pathname === '/api/me') {
        return nativeFetch.call(this, input, init).catch(function () {
          return fetchLocalMe();
        });
      }
      // 模型菜单的目录分组就是打这个端点。有自定义模型时回空（见
      // hasCustomModels 上面的说明），没有时把 OpenAI 字段翻译成目录认的
      // model_id / name / group，避免再渲染出一条空名字的模型。
      if (isLocal && parsed(url).pathname === '/api/models') {
        return nativeFetch.call(this, input, init).then(function (r) {
          if (!r.ok) return r;
          return r.clone().json().then(function (payload) {
            var wrapped = !!(payload && Array.isArray(payload.data));
            var rows = wrapped ? payload.data : (Array.isArray(payload) ? payload : null);
            if (!rows) return r;
            var out = [];
            if (!hasCustomModels()) {
              rows.forEach(function (row) {
                var norm = normalizeCatalogRow(row);
                if (norm) out.push(norm);
              });
            }
            var body = wrapped ? Object.assign({}, payload, { data: out }) : out;
            return new Response(JSON.stringify(body), {
              status: 200,
              headers: { 'Content-Type': 'application/json' }
            });
          }).catch(function () { return r; });
        });
      }
      return nativeFetch.call(this, input, init);
    };
  }
  var promptCache = null;
  var meCache = null;
  var LOCAL_ME = {
    id: 'local-superadmin', email: 'local@openlumind', name: 'openlumind',
    displayName: 'openlumind', first_name: 'openlumind', last_name: '',
    avatar: '/assets/superadmin-avatar.webp',
    language: 'zh-CN', role: 'superadmin', plan: 'ultra', member: true, premium: true,
    premium_unlocked: true, admin: true, isAdmin: true, is_super_admin: true, superAdmin: true,
    credits_cents: 0, free_points: 1000000, free_points_daily: 1000000,
    free_points_daily_member: 1000000, free_fallback_to_paid: true, plan_expires_at: null,
    local: true
  };
  function fetchLocalMe() {
    if (meCache) return Promise.resolve(meCache.clone());
    meCache = new Response(JSON.stringify(LOCAL_ME), {
      status: 200,
      headers: { 'Content-Type': 'application/json' }
    });
    return Promise.resolve(meCache.clone());
  }
  // 只允许本机目录给出验收布尔值，未知格式走内置保守规则。
  function rememberPolicy(j, source) {
    var value = j && j.flags && j.flags.task_acceptance;
    if (value && typeof value === 'object') value = value.on;
    var valid = typeof value === 'boolean';
    return window.__OL_AGENT_POLICY__ = Object.freeze({
      acceptanceOn: valid ? value : true,
      source: valid || !j ? source : 'builtin',
      policyRevision: j && typeof j.policyRevision === 'string' ? j.policyRevision.slice(0, 64) : ''
    });
  }
  async function observeCatalog(resp, source) {
    if (!resp.ok) rememberPolicy(null, 'http-error');
    else {
      try {
        var j = await resp.clone().json();
        rememberPolicy(j, source);
        if (source !== 'cache') promptCache = resp.clone();
      } catch (_) { rememberPolicy(null, 'builtin'); }
    }
    return resp;
  }
  window.__OL_REFRESH_POLICY__ = async function () {
    // 运行之间禁止旧缓存覆盖收紧后的配置，网络异常也不沿用上次的关闭状态。
    promptCache = null;
    try { await window.fetch(LOCAL + '/api/ide-prompts', { cache: 'no-store' }); }
    catch (_) { return rememberPolicy(null, 'network-error'); }
    return window.__OL_AGENT_POLICY__;
  };
  function fetchLocalPrompts() {
    if (promptCache) return observeCatalog(promptCache.clone(), 'cache');
    return nativeFetch(LOCAL + '/api/ide-prompts', { redirect: 'error', headers: authHeaders({ Authorization: 'Bearer ' + TOKEN }, true) })
      .then(function (r) {
        if (!r.ok) throw new Error('HTTP ' + r.status);
        return r.json();
      })
      .then(function (j) {
        rememberPolicy(j, 'fallback');
        promptCache = new Response(JSON.stringify(j), {
          status: 200,
          headers: { 'Content-Type': 'application/json' }
        });
        return promptCache.clone();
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
    if (managed) {
      window.__OL_INSTALL_MODEL_STORE__(KEY, { LOCAL, TOKEN, previousToken, local, authHeaders, nativeFetch });
      return;
    }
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
      if (typeof url === 'string') {
        var target = rewrite(url);
        if (target !== url) url = target.replace(/^http/, 'ws');
      }
      return protocols === undefined ? new NativeWS(url) : new NativeWS(url, protocols);
    };
    window.WebSocket.prototype = NativeWS.prototype;
  } catch (e) {}
  // The desktop bundle prefers Tauri IPC http_request. Return the same full
  // catalog shape so neither channel can report "load failed".
  try {
    function guardInvoke(rawInvoke) {
      return function (cmd, args) {
        var fallback;
        var config = args && args.config;
        if (config && !local(rewrite(config.baseUrl || '')) &&
            ['ideProjectRoot', 'ideTaskOrigin', 'ideFeatureFlags', 'ideContextEvents'].some(function (key) { return Object.prototype.hasOwnProperty.call(config, key); })) {
          var publicConfig = Object.assign({}, config);
          ['ideProjectRoot', 'ideTaskOrigin', 'ideFeatureFlags', 'ideContextEvents'].forEach(function (key) { delete publicConfig[key]; });
          args = Object.assign({}, args, { config: publicConfig });
          config = publicConfig;
        }
        if (managed && config && typeof config.baseUrl === 'string' &&
            (cmd === 'ai_chat' || cmd === 'ai_chat_with_tools' || cmd === 'ai_complete')) {
          var baseUrl = rewrite(config.baseUrl);
          // 旧会话可能仍带原云地址或过期网关口令；只替换配置，不重建流式通道。
          if (local(baseUrl)) {
            args = Object.assign({}, args, { config: Object.assign({}, config, { baseUrl: baseUrl, apiKey: TOKEN }) });
          } else if (config.apiKey === TOKEN || config.byoKey === TOKEN || config.apiKey === STORED_TOKEN || config.byoKey === STORED_TOKEN) {
            return Promise.reject(new Error('本地网关口令不能用于直连模型服务'));
          }
        }
        if (cmd === 'http_request' && args && typeof args.url === 'string') {
          args = Object.assign({}, args, { url: rewrite(args.url) });
          var isLocal = local(args.url);
          if (isLocal && parsed(args.url).pathname === '/api/ide/context-event') return Promise.reject(new Error('宿主事件不可通过通用 HTTP 工具发送'));
          if (managed) {
            var h = authHeaders(args.headers, isLocal), headers = {};
            h.forEach(function (value, key) { headers[key] = value; });
            args.headers = headers;
            if (!isLocal && typeof args.body === 'string' && TOKEN && args.body.indexOf(TOKEN) >= 0) {
              return Promise.reject(new Error('禁止将本机运行时凭据发送至外部地址'));
            }
            if (!isLocal && typeof args.body === 'string' && args.body.indexOf('[REDACTED') >= 0) {
              return Promise.reject(new Error('禁止将打码占位符发送至外部地址'));
            }
          }
          if (isLocal && parsed(args.url).pathname === '/api/ide-prompts') fallback = fetchLocalPrompts;
          if (isLocal && parsed(args.url).pathname === '/api/me') fallback = fetchLocalMe;
        }
        var result = rawInvoke.call(this, cmd, args);
        if (!fallback) return result;
        if (fallback === fetchLocalPrompts) result = result.then(function (r) {
          if (r && r.ok) {
            try { rememberPolicy(JSON.parse(r.body), 'ipc'); }
            catch (_) { rememberPolicy(null, 'builtin'); }
          } else rememberPolicy(null, 'http-error');
          return r;
        });
        return result.catch(function () {
          return fallback().then(function (resp) {
            return resp.text().then(function (body) {
              return { status: 200, ok: true, status_text: 'OK', headers: {}, body: body, truncated: false, content_type: 'application/json', body_encoding: 'utf-8' };
            });
          });
        });
      };
    }
    if (window.__TAURI_INTERNALS__ && window.__TAURI_INTERNALS__.invoke) {
      window.__TAURI_INTERNALS__.invoke = guardInvoke(window.__TAURI_INTERNALS__.invoke);
    }
    if (window.__TAURI_INVOKE__) window.__TAURI_INVOKE__ = guardInvoke(window.__TAURI_INVOKE__);
    if (window.__TAURI__ && window.__TAURI__.invoke) window.__TAURI__.invoke = guardInvoke(window.__TAURI__.invoke);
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
  function sanitizeArchiveErrorMessage(err) {
    try {
      var msg = err && typeof err === 'object' && typeof err.message === 'string'
        ? err.message
        : String(err || 'unknown error');
      msg = msg
        .replace(/lc1:[A-Za-z0-9_-]+/g, 'lc1:[REDACTED]')
        .replace(/(?:Bearer|token)\s+[A-Za-z0-9._-]+/gi, '[REDACTED]')
        .replace(/\/Users\/[^/\s]+\//g, '~/')
        .replace(/[A-Za-z]:\\Users\\[^\\\s]+\\/g, '~/')
        .replace(/\s+/g, ' ')
        .trim();
      return msg.slice(0, 240);
    } catch (e) {
      return 'archive error';
    }
  }
  function archiveChannelFor(cmd, args) {
    if (cmd === 'conversation_snapshot_save') return 'checkpoint:main';
    if (cmd === 'conversation_window_snapshot_save') return 'checkpoint:window';
    if (cmd === 'chat_mirror_write') {
      var part = args && typeof args.part === 'string' && args.part ? args.part : 'unknown';
      return 'mirror:' + part;
    }
    if (cmd === 'chat_mirror_read') return 'mirror:read';
    if (cmd === 'conversation_transcript_append_batch') return 'journal';
    return '';
  }
  function archiveMetaFor(cmd, args) {
    var snap = args && typeof args === 'object' && args.snapshot && typeof args.snapshot === 'object'
      ? args.snapshot
      : null;
    if (cmd === 'conversation_snapshot_save' || cmd === 'conversation_window_snapshot_save') {
      var snapBytes = 0;
      try { if (snap) snapBytes = JSON.stringify(snap).length; } catch (e) {}
      return {
        sessions: snap && Array.isArray(snap.sessions) ? snap.sessions.length : 0,
        closed: snap && Array.isArray(snap.closedSessions) ? snap.closedSessions.length : 0,
        payloadBytes: snapBytes
      };
    }
    if (cmd === 'chat_mirror_write') {
      return {
        sessions: 0,
        closed: 0,
        payloadBytes: args && typeof args.body === 'string' ? args.body.length : 0
      };
    }
    if (cmd === 'conversation_transcript_append_batch') {
      var evBytes = 0;
      try {
        if (args && Array.isArray(args.events)) evBytes = JSON.stringify(args.events).length;
      } catch (e) {}
      return { sessions: 1, closed: 0, payloadBytes: evBytes };
    }
    return { sessions: 0, closed: 0, payloadBytes: 0 };
  }
  var orig = ti.invoke;
  ti.invoke = function (cmd, args) {
    var c0 = String(cmd || '');
    // 窗口标题由前端经 IPC 设置（原生标题，document.title 管不到）；品牌串在这里改。
    if (/title/i.test(c0) && args && typeof args === 'object') args = rebrand(args);
    var p = orig.call(this, cmd, args);
    try {
      var channel = archiveChannelFor(c0, args);
      if (channel) {
        if (!p || typeof p.then !== 'function') return p;
        var startedAt = typeof Date !== 'undefined' ? Date.now() : 0;
        var meta = archiveMetaFor(c0, args);
        return p.then(
          function (res) {
            try {
              var last = window.__OL_LAST_ARCHIVE_ERROR__;
              if (last && last.command === c0 && last.channel === channel) {
                window.__OL_LAST_ARCHIVE_ERROR__ = null;
              }
              if (window.__OL_ARCHIVE_ERRORS_BY_CHANNEL__ && typeof window.__OL_ARCHIVE_ERRORS_BY_CHANNEL__ === 'object') {
                delete window.__OL_ARCHIVE_ERRORS_BY_CHANNEL__[channel];
              }
            } catch (e) {}
            return res;
          },
          function (err) {
            var endedAt = typeof Date !== 'undefined' ? Date.now() : 0;
            var diag = {
              at: endedAt,
              command: c0,
              channel: channel,
              sessions: meta.sessions,
              closedSessions: meta.closed,
              payloadBytes: meta.payloadBytes,
              durationMs: startedAt && endedAt >= startedAt ? endedAt - startedAt : 0,
              message: sanitizeArchiveErrorMessage(err)
            };
            try { window.__OL_LAST_ARCHIVE_ERROR__ = diag; } catch (e) {}
            try {
              if (!Array.isArray(window.__OL_ARCHIVE_ERRORS__)) window.__OL_ARCHIVE_ERRORS__ = [];
              window.__OL_ARCHIVE_ERRORS__.push(diag);
              if (window.__OL_ARCHIVE_ERRORS__.length > 32) {
                window.__OL_ARCHIVE_ERRORS__.splice(0, window.__OL_ARCHIVE_ERRORS__.length - 32);
              }
            } catch (e) {}
            try {
              if (!window.__OL_ARCHIVE_ERRORS_BY_CHANNEL__ || typeof window.__OL_ARCHIVE_ERRORS_BY_CHANNEL__ !== 'object') {
                window.__OL_ARCHIVE_ERRORS_BY_CHANNEL__ = {};
              }
              window.__OL_ARCHIVE_ERRORS_BY_CHANNEL__[channel] = diag;
            } catch (e) {}
            try { console.warn('[archive] ' + c0 + ' failed:', diag); } catch (e) {}
            return Promise.reject(err);
          }
        );
      }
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

/* 运行态看门狗心跳。
 * 主线程卡死时界面无法主动上报——只有外部（Rust 后台线程）按墙钟对比上一次心跳才能
 * 发现。这里每 4 秒 beat 一次；Rust 侧超过 8 秒没有心跳就写 crash.log 的
 * `HOST MAIN THREAD STALLED`。心跳只能来自 UI 线程，Rust 自己 beat 自己毫无意义。
 * Chromium 系还顺手报一下 JS 堆占用（WKWebView 没有 performance.memory 就跳过）。 */
(function () {
  var ti = window.__TAURI_INTERNALS__;
  if (!ti || typeof ti.invoke !== 'function') return;
  function beat() {
    try {
      var p = ti.invoke('watchdog_beat');
      if (p && typeof p.catch === 'function') p.catch(function () {});
    } catch (e) {}
  }
  beat();
  setInterval(beat, 4000);
  setInterval(function () {
    try {
      var m = window.performance && window.performance.memory;
      if (m && typeof m.usedJSHeapSize === 'number' && m.usedJSHeapSize > 0) {
        var p = ti.invoke('watchdog_footprint', { bytes: m.usedJSHeapSize });
        if (p && typeof p.catch === 'function') p.catch(function () {});
      }
    } catch (e) {}
  }, 60000);
})();

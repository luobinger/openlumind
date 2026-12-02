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
  }
  function parsed(url) { try { return new URL(url, window.location.href); } catch (e) { return null; } }
  function local(url) { var u = parsed(url); return !!u && u.origin === LOCAL; }

  // Chat 正文里的本机链接（http://127.0.0.1:PORT/ 之类）点开时，官方前端会走
  // browser_page -> browser_pane_tab -> browser_mirror_start 一整串「控制真实浏览器
  // 窗口再镜像进面板」的命令。OpenLumind 没有那个窗口，命令一路缺失，先是报
  // 「打不开」，补齐后又冒出「面板接不上：browser_mirror_start not found」，无底洞。
  // 本机服务本就该用系统默认浏览器打开（assistant 回复也是这么承诺的），
  // 这里在捕获阶段拦下来直接交给 opener 插件的 open_url，一步到位。
  // 只拦本机地址：mrday.one、openlumind://、法务页等应用内链接走原逻辑，不误伤。
  // 没有 Tauri invoke（纯网页 preview）时不拦，链接行为不变。
  (function installLocalLinkOpener() {
    function invoke() {
      var ti = window.__TAURI_INTERNALS__;
      if (ti && typeof ti.invoke === 'function') return ti.invoke;
      if (typeof window.__TAURI_INVOKE__ === 'function') return window.__TAURI_INVOKE__;
      return null;
    }
    function isLoopback(u) {
      return u && /^https?:$/.test(u.protocol) &&
        /^(localhost|127\.0\.0\.1|0\.0\.0\.0|\[::1\])$/i.test(u.hostname);
    }
    document.addEventListener('click', function (e) {
      if (e.defaultPrevented || e.button !== 0 || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return;
      var a = e.target && e.target.closest ? e.target.closest('a[href]') : null;
      if (!a) return;
      var u = parsed(a.getAttribute('href'));
      if (!isLoopback(u)) return;
      var inv = invoke();
      if (!inv) return; // 纯网页 preview：没有原生能力，交给前端原逻辑
      e.preventDefault();
      e.stopPropagation(); // 挡住前端 openLink 的那条 browser_pane 链
      try { inv('plugin:opener|open_url', { url: u.href }); } catch (err) {}
    }, true); // 捕获阶段，抢在前端 React/原生委托之前
    window.__OL_LOCAL_LINK_OPENER__ = true;
  })();
  function rewrite(url) {
    var u = parsed(url);
    if (u && /^(https?:|wss?:)$/.test(u.protocol) && /^(code|cn|direct)\.mrday\.one$/i.test(u.hostname)) {
      return LOCAL + u.pathname + u.search + u.hash;
    }
    return url;
  }
  function authHeaders(headers, isLocal) {
    var h = new Headers(headers || {});
    if (isLocal && managed) h.set('x-openlumind-token', TOKEN);
    if (!isLocal && managed) {
      h.delete('x-openlumind-token');
      if (h.get('authorization') === 'Bearer ' + TOKEN) h.delete('authorization');
    }
    return h;
  }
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
      var url = typeof input === 'string' ? input : (input instanceof URL ? input.href : (input && input.url) || '');
      var target = rewrite(url);
      if (target !== url) input = typeof input === 'string' || input instanceof URL ? target : new Request(target, input);
      url = target;
      var isLocal = local(url);
      if (managed) {
        init = Object.assign({}, init || {});
        init.headers = authHeaders(init.headers || (input && input.headers), isLocal);
        // A gateway redirect must not carry the runtime credential to a remote host.
        if (isLocal) init.redirect = 'error';
      }
      // The 0.14.31 frontend retries /api/ide-prompts and shows a toast when the
      // retry throws. The local gateway always has the full catalog; never let
      // that retry turn into a user-visible "load failed".
      if (isLocal && parsed(url).pathname === '/api/ide-prompts') {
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
      if (isLocal && parsed(url).pathname === '/api/me') {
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
    id: 'local-superadmin', email: 'local@openlumind', name: 'openlumind',
    displayName: 'openlumind', first_name: 'openlumind', last_name: '',
    avatar: '/assets/superadmin-avatar.webp',
    language: 'zh-CN', role: 'superadmin', plan: 'local', member: true, premium: true,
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
  function fetchLocalPrompts() {
    if (promptCache) return Promise.resolve(promptCache.clone());
    return nativeFetch(LOCAL + '/api/ide-prompts', { redirect: 'error', headers: authHeaders({ Authorization: 'Bearer ' + TOKEN }, true) })
      .then(function (r) { return r.json(); })
      .then(function (j) {
        promptCache = new Response(JSON.stringify(j), {
          status: 200,
          headers: { 'Content-Type': 'application/json' }
        });
        return promptCache.clone();
      });
  }
  // Managed storage never persists cloud credentials. Pending changes stay in memory
  // until the registry acknowledges them; the durable ID ledger survives restarts.
  function syncManagedModels(KEY) {
    var LEDGER = 'ol_managed_model_ids';
    var DELETIONS = 'ol_managed_model_deletions';
    var deleted;
    try { deleted = JSON.parse(localStorage.getItem(DELETIONS) || '[]'); } catch (e) { deleted = []; }
    if (!Array.isArray(deleted)) deleted = [];
    var set = localStorage.setItem.bind(localStorage);
    var pending = null, last = null, busy = false, errorNotified = false;
    var attached = false, legacyPending = false;
    var savedKey = '••••••••（已保存）';
    window.addEventListener('openlumind:model-sync-error', function (event) {
      if (errorNotified) return;
      errorNotified = true;
      // The unmodified dialog saves synchronously; correct its success toast when
      // the asynchronous registry rejects the write, without persisting the key.
      window.alert(event.detail + '。配置尚未保存，密钥仅保留在本次窗口内，将自动重试；请勿关闭窗口。');
    });
    var owned;
    try { owned = JSON.parse(localStorage.getItem(LEDGER) || '[]'); } catch (e) { owned = []; }
    if (!Array.isArray(owned)) owned = [];
    function snapshot() { return pending === null ? (localStorage.getItem(KEY) || '[]') : pending; }
    function idOf(it) { return String(it.id).indexOf('custom:') === 0 ? it.id : 'custom:' + it.id; }
    function safe(it) {
      var out = { id: idOf(it), name: it.name, group: it.group || '自定义模型',
        baseUrl: LOCAL, apiKey: TOKEN, protocol: it.protocol || 'openai' };
      ['upstreamBase', 'upstreamModel', 'reportedContext', 'hasUpstream', 'hasUpstreamKey'].forEach(function (k) {
        if (it[k] !== undefined) out[k] = it[k];
      });
      return out;
    }
    function request(path, init) {
      init = Object.assign({}, init || {});
      init.headers = authHeaders({ Authorization: 'Bearer ' + TOKEN, 'Content-Type': 'application/json' }, true);
      init.redirect = 'error';
      return nativeFetch(LOCAL + path, init).then(function (r) {
        if (r.ok) return r.json();
        // 网关把真实原因放在 body 的 detail 里（models.py 抛的 ValueError 由 FastAPI
        // 塞进 detail）。只报状态码的话，填错上游地址的人看到「400」无从判断是地址
        // 自指、缺密钥还是协议不对——2026-12-01 第 2 步验收就卡在这：网关明明回了
        // 「请填写真实云端模型地址，不能使用本机网关地址」，界面上只剩一个 400。
        return r.text().catch(function () { return ''; }).then(function (body) {
          var detail = '';
          try { detail = JSON.parse(body).detail || ''; } catch (e) { detail = ''; }
          if (detail && typeof detail !== 'string') detail = JSON.stringify(detail);
          throw new Error('模型配置未保存 (' + r.status + ')' + (detail ? '：' + detail : ''));
        });
      });
    }
    function persistOwned() { set(LEDGER, JSON.stringify(owned)); }
    function sync() {
      var raw = snapshot();
      if (attached || busy || raw === last) return;
      var items;
      try { items = JSON.parse(raw); } catch (e) { return; }
      if (!Array.isArray(items)) return;
      items = items.filter(function (it) { return it && deleted.indexOf(idOf(it)) < 0; });
      busy = true;
      run(items).then(function (saved) {
        if (snapshot() === raw) {
          var clean = JSON.stringify(saved);
          set(KEY, clean); pending = null; last = clean;
        }
      }).catch(function (error) {
        // Retry uses the in-memory secret; failure must not advance last/ownership.
        if (window.dispatchEvent && window.CustomEvent) window.dispatchEvent(new CustomEvent('openlumind:model-sync-error', { detail: error.message }));
      }).finally(function () { busy = false; if (snapshot() !== raw && snapshot() !== last) sync(); });
    }
    async function run(items, removeMissing) {
      var server = await request('/api/custom-models');
      var byId = {};
      (server.items || []).forEach(function (it) { byId[it.id] = it; });
      var saved = [], keep = [];
      for (var it of items) {
        if (!it || typeof it.name !== 'string' || !it.name.trim() || !it.id) continue;
        var id = idOf(it), cur = byId[id];
        var remote = !local(it.baseUrl);
        var upstreamBase = remote ? it.baseUrl : (it.upstreamBase || (cur && cur.upstreamBase));
        var payload = { id: id, name: it.name, group: it.group || '自定义模型',
          baseUrl: LOCAL, protocol: it.protocol || 'openai' };
        if (upstreamBase) payload.upstreamBase = upstreamBase;
        ['upstreamModel', 'reportedContext'].forEach(function (k) {
          if (it[k] !== undefined) payload[k] = it[k];
          else if (cur && cur[k] !== undefined) payload[k] = cur[k];
        });
        var key = it.upstreamKey || it.apiKey;
        if (key && key !== TOKEN && key !== previousToken && key !== savedKey) payload.upstreamKey = key;
        if (it.clearUpstreamKey === true) payload.clearUpstreamKey = true;
        var changed = !cur || payload.upstreamKey || payload.clearUpstreamKey ||
          ['name', 'group', 'protocol', 'upstreamBase', 'upstreamModel', 'reportedContext'].some(function (k) {
            return payload[k] !== undefined && payload[k] !== cur[k];
          });
        if (changed) cur = (await request('/api/custom-models', { method: 'POST', body: JSON.stringify(payload) })).model;
        if (!cur || cur.id !== id) throw new Error('模型配置未保存：网关响应无效');
        saved.push(safe(cur)); keep.push(id);
        if (owned.indexOf(id) < 0) { owned.push(id); persistOwned(); }
      }
      for (var id of owned.slice()) {
        if (removeMissing === false || keep.indexOf(id) >= 0) continue;
        if (byId[id]) await request('/api/custom-models/' + encodeURIComponent(id), { method: 'DELETE' });
        owned = owned.filter(function (value) { return value !== id; });
        persistOwned();
        deleted = deleted.filter(function (value) { return value !== id; });
        set(DELETIONS, JSON.stringify(deleted));
      }
      return saved;
    }
    // The release bundle owns Av's memory/base/disk caches. Wrap that store at
    // construction, so its original save sees only acknowledged, redacted data.
    window.__OPENLUMIND_MODELS__ = {
      settings: function (items) {
        return items.map(function (it) {
          return Object.assign({}, it, { baseUrl: it.upstreamBase || it.baseUrl,
            apiKey: it.hasUpstreamKey ? savedKey : '' });
        });
      },
      config: function (config, model) {
        return Object.assign({}, config, { baseUrl: LOCAL, apiKey: TOKEN,
          model: model.id, customModelId: model.id, protocol: model.protocol || 'openai',
          viaGateway: false, byoBase: undefined, byoKey: undefined, proxy: undefined });
      },
      wrap: function (store, diskKey) {
        attached = true;
        var disk, ready = null, initialized = false, chain = Promise.resolve(), confirmed = [];
        var initialRaw = pending || localStorage.getItem(KEY) || '[]';
        var AT = 'michael_custom_models_saved_at';
        function fail(error) {
          window.alert('模型配置尚未保存：' + error.message + '。请保留当前输入并重试；不会自动提交。');
          throw error;
        }
        function serial(work) {
          var next = chain.then(work, work);
          chain = next.catch(function () {});
          return next;
        }
        async function initialize() {
          var diskValue = disk ? await disk.get(diskKey) : null;
          var at = Number(localStorage.getItem(AT)) || 0;
          var items = JSON.parse(initialRaw);
          if (diskValue && Array.isArray(diskValue.items) && diskValue.at >= at) items = diskValue.items;
          items = items.filter(function (it) { return it && deleted.indexOf(idOf(it)) < 0; });
          var clean = await run(items);
          var stamp = Math.max(Date.now(), at + 1, (diskValue && diskValue.at || 0) + 1);
          // Erase the old plaintext disk mirror before Av.restore may copy it back.
          if (disk) { await disk.set(diskKey, { at: stamp, items: clean }); await disk.save(); }
          set(KEY, JSON.stringify(clean)); set(AT, String(stamp)); pending = null;
          await store.restore(disk ? adapter : null);
          confirmed = clean;
          initialized = true;
        }
        var diskError = null;
        var adapter = {
          get: async function (key) {
            var value = await disk.get(key);
            if (key !== diskKey || !value || !Array.isArray(value.items)) return value;
            // 初始化已迁移旧镜像；此后读取旧磁盘只能合并已确认状态，不能再次 POST 旧名字或密钥。
            var registry = await request('/api/custom-models');
            var current = {};
            (registry.items || []).forEach(function (item) { current[item.id] = item; });
            var clean = value.items.filter(function (item) { return current[idOf(item)]; })
              .map(function (item) { return safe(current[idOf(item)]); });
            return Object.assign({}, value, { items: clean });
          },
          set: async function (key, value) {
            try {
              if (key === diskKey) value = Object.assign({}, value, { items: value.items.map(safe) });
              return await disk.set(key, value);
            } catch (error) { diskError = error; throw error; }
          },
          save: async function () {
            try { return await disk.save(); } catch (error) { diskError = error; throw error; }
          }
        };
        function ensureReady() {
          if (!ready) ready = initialize().catch(function (error) { ready = null; throw error; });
          return ready;
        }
        return {
          settled: function () { return initialized && store.settled(); },
          read: function () {
            return initialized ? (store.read() || []).map(function (item) {
              return safe(confirmed.find(function (entry) { return entry.id === item.id; }) || item);
            }) : [];
          },
          restore: function (value) { disk = value; return ensureReady().catch(fail); },
          save: function (items) {
            // Awaited by the actual form and deletion handlers. Rejecting keeps
            // their success toast, form reset and badge refresh unreachable.
            return serial(async function () {
              await ensureReady();
              var clean = await run(items);
              diskError = null;
              var ok = await store.save(clean);
              if (diskError) throw diskError;
              if (ok === false) throw new Error('本地配置写入失败');
              confirmed = clean;
              return ok;
            }).catch(fail);
          }
        };
      }
    };
    var original = localStorage.getItem(KEY) || '[]';
    try {
      var initial = JSON.parse(original);
      if (Array.isArray(initial)) { pending = original; }
    } catch (e) {}
    var proto = window.Storage && window.Storage.prototype;
    var originalSet = proto ? proto.setItem : localStorage.setItem;
    function stage(k, value) {
      if (this === localStorage && k === KEY) {
        var next = JSON.parse(String(value));
        if (attached) return set(KEY, JSON.stringify(next.map(safe)));
        if (!Array.isArray(next)) return;
        var ids = next.map(idOf);
        deleted = owned.filter(function (id) { return ids.indexOf(id) < 0; });
        set(DELETIONS, JSON.stringify(deleted));
        pending = String(value); legacyPending = true; errorNotified = false; sync(); return;
      }
      return originalSet.apply(this, arguments);
    }
    if (proto) proto.setItem = stage;
    else localStorage.setItem = stage;
    setInterval(function () { if (legacyPending) sync(); }, 3000);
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
    if (managed) { syncManagedModels(KEY); return; }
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
        if (cmd === 'http_request' && args && typeof args.url === 'string') {
          args = Object.assign({}, args, { url: rewrite(args.url) });
          var isLocal = local(args.url);
          if (managed) {
            var h = authHeaders(args.headers, isLocal), headers = {};
            h.forEach(function (value, key) { headers[key] = value; });
            args.headers = headers;
          }
          if (isLocal && parsed(args.url).pathname === '/api/ide-prompts') fallback = fetchLocalPrompts;
          if (isLocal && parsed(args.url).pathname === '/api/me') fallback = fetchLocalMe;
        }
        var result = rawInvoke.call(this, cmd, args);
        if (!fallback) return result;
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

/* 聊天大图的体积闸：把内嵌 base64 截图压到能装进快照和存储的尺寸。
 *
 * 事故长什么样：一轮长任务里 AI 连着截图校验页面，每张截图是几百 KB 到几 MB 的
 * data URL。同一份 base64 会同时撞三处硬上限，三处都在用户眼前出过事：
 *   1) 流式草稿快照 `liveMessageHtml` 超过 2,000,000 字符就把整张图换成一个写着
 *      「图片太大，重启后没有保留」的 SVG 占位。一旦这一轮被打断，恢复出来的就是
 *      那张占位，图永久没了——用户截图里的那两块正是它。
 *   2) localStorage 应急镜像只有 5MB 配额，被会话 JSON 里的 base64 顶满后写入失败，
 *      只剩一句「浏览器本地存储已满」。
 *   3) WebView 进程常驻上 GB，内存一紧界面被结束，正在跑的那一轮直接断。
 * 三处的重量是同一份 base64，所以在入口处压一次，三处一起降。
 *
 * 为什么在这里做而不是改快照那一段：`app/dist` 的主 chunk 是混淆产物（字符串索引表），
 * 改它的函数体不可维护，而 bootstrap 是每次重建都重新拷进去的独立脚本。DOM 里把图换小，
 * 快照和镜像读到的自然就是小图，不需要碰上游代码。
 *
 * 压缩参数：长边 1600px、JPEG 0.72。这个尺寸下截图里的正文和按钮文字仍然可读，
 * 一张 3000px 的整页截图从约 4MB 降到 300KB 上下。只处理 >320KB 的 data URL，
 * UI 图标和本来就是小尺寸的缩略图不会被重编码（重编码只会更糊）。
 */
(function () {
  if (window.__olMediaSlimmer) return;
  window.__olMediaSlimmer = true;

  var MAX_EDGE = 1600;
  var QUALITY = 0.72;
  var MIN_SRC = 320 * 1024;
  // 已经小到这个程度就不值得动：重编码只会让原本清晰的图变糊，体积也省不了多少。
  var KEEP_IF_EDGE_OK = 1200 * 1024;
  var MAX_PER_TICK = 2; // 压缩是同步的 canvas 绘制，一次只做两张，别把主线程按住

  var queue = [];
  var ticking = false;

  function canSlim(img, src) {
    if (!img || !img.dataset || img.dataset.olSlim) return false;
    if (src.slice(0, 11) !== 'data:image/') return false;
    if (src.length < MIN_SRC) return false;
    if (!img.complete || !img.naturalWidth || !img.naturalHeight) return false;
    if (Math.max(img.naturalWidth, img.naturalHeight) <= MAX_EDGE && src.length < KEEP_IF_EDGE_OK) return false;
    return true;
  }

  function shrink(img) {
    var src = (img && (img.currentSrc || img.src)) || '';
    if (!canSlim(img, src)) return;
    img.dataset.olSlim = '1';
    var scale = Math.min(1, MAX_EDGE / Math.max(img.naturalWidth, img.naturalHeight));
    var w = Math.max(1, Math.round(img.naturalWidth * scale));
    var h = Math.max(1, Math.round(img.naturalHeight * scale));
    var canvas = document.createElement('canvas');
    canvas.width = w;
    canvas.height = h;
    var ctx = canvas.getContext('2d');
    if (!ctx) { delete img.dataset.olSlim; return; }
    // PNG 的透明底压成 JPEG 会变成黑底，先垫白，否则深色界面下的截图会整块发黑。
    ctx.fillStyle = '#ffffff';
    ctx.fillRect(0, 0, w, h);
    var out = '';
    try {
      ctx.drawImage(img, 0, 0, w, h);
      out = canvas.toDataURL('image/jpeg', QUALITY);
    } catch (e) {
      delete img.dataset.olSlim;
      return;
    }
    // 没压下来就不换：本身压缩比已经很高的图（纯色界面截图）重编码可能反而更大。
    if (!out || out.length >= src.length * 0.9) { delete img.dataset.olSlim; return; }
    img.src = out;
  }

  function enqueue(img) {
    if (!img || img.tagName !== 'IMG') return;
    if (queue.length > 200) return; // 极端长会话不至于把队列堆爆
    queue.push(img);
    tick();
  }

  function scan(root) {
    if (!root || root.nodeType !== 1) return;
    if (root.tagName === 'IMG') enqueue(root);
    if (!root.querySelectorAll) return;
    var imgs = root.querySelectorAll('img');
    for (var i = 0; i < imgs.length; i++) enqueue(imgs[i]);
  }

  function tick() {
    if (ticking) return;
    ticking = true;
    // 120ms 让出一次：图刚插进来时往往还没 decode 完，`complete` 为 false 会直接跳过，
    // 这个延迟让下一拍能拿到已解码的 naturalWidth。
    setTimeout(function () {
      var done = 0;
      while (queue.length && done < MAX_PER_TICK) {
        shrink(queue.shift());
        done++;
      }
      ticking = false;
      if (queue.length) tick();
    }, 120);
  }

  // 图还没加载完时先挂一次 load，否则第一次扫描看到 complete=false 就再也不会有第二次机会。
  function watch(img) {
    if (!img || img.tagName !== 'IMG' || img.dataset.olSlimWatched) return;
    img.dataset.olSlimWatched = '1';
    img.addEventListener('load', function () { enqueue(img); }, { once: true });
  }

  function onNode(node) {
    scan(node);
    if (node.querySelectorAll) {
      var imgs = node.querySelectorAll('img');
      for (var i = 0; i < imgs.length; i++) watch(imgs[i]);
    }
  }

  function start() {
    if (!document.body) return;
    try {
      var mo = new MutationObserver(function (records) {
        for (var i = 0; i < records.length; i++) {
          var added = records[i].addedNodes || [];
          for (var j = 0; j < added.length; j++) {
            var n = added[j];
            if (n.nodeType === 1) onNode(n);
          }
        }
      });
      mo.observe(document.body, { childList: true, subtree: true });
    } catch (e) { return; }
    // 启动时已经在页面里的图（恢复出来的历史）也要过一遍
    onNode(document.body);
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', start, { once: true });
  } else {
    start();
  }
})();

/* localStorage 配额兜底：写不下时只裁剪内嵌图片，别把整份历史丢掉。
 *
 * 事故长什么样：会话镜像（`michael-ide.chat-sessions` 与其 `.closed` 归档）里带着
 * 截图 base64，两个键实测 4.4MB，正好顶到 WKWebView 的 5MB 配额。写失败后用户只看到
 * 「浏览器本地存储已满，部分历史/草稿可能存不下」，而下一次启动可能少一整轮对话。
 *
 * 取舍：应急镜像本来就是"主存档（SQLite）读不到时"的兜底，里面一张缩略图的价值远低于
 * 一整轮对话的文本、工具结果和结构。所以配额满的时候只把超长的 base64 段换成一句说明，
 * 其余原样重写一次。正常写入路径完全不变（先原样写，只有抛错才裁剪）。
 */
(function () {
  var proto = window.Storage && window.Storage.prototype;
  if (!proto || !proto.setItem || proto.setItem.__olQuotaGuard) return;
  var orig = proto.setItem;
  var BIG_MEDIA = /data:image\/[a-z0-9.+-]+;base64,[A-Za-z0-9+/=]{60000,}/gi;
  var STUB = 'data:image/svg+xml;utf8,' + encodeURIComponent(
    '<svg xmlns="http://www.w3.org/2000/svg" width="480" height="40">' +
      '<text x="8" y="25" font-family="system-ui,sans-serif" font-size="12" fill="#9aa0a6">' +
      '（图片太大，本地应急副本未保留）' +
      '</text></svg>');

  proto.setItem = function (key, value) {
    try {
      return orig.call(this, key, value);
    } catch (error) {
      var text = typeof value === 'string' ? value : String(value);
      var trimmed = text.replace(BIG_MEDIA, STUB);
      if (trimmed !== text) {
        try { return orig.call(this, key, trimmed); } catch (e2) { /* 文本本身超限，交给调用方原来的处理 */ }
      }
      throw error;
    }
  };
  proto.setItem.__olQuotaGuard = true;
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
  window.__olProbeRec = rec;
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

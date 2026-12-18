/* 模型存储必须在启动脚本接管 localStorage 前同步装载，避免旧配置先被读入。 */
(function () {
  'use strict';
  // Managed storage never persists cloud credentials. Pending changes stay in memory
  // until the registry acknowledges them; the durable ID ledger survives restarts.
  window.__OL_INSTALL_MODEL_STORE__ = function (KEY, { LOCAL, TOKEN, previousToken, local, authHeaders, nativeFetch }) {
    var LEDGER = 'ol_managed_model_ids';
    var DELETIONS = 'ol_managed_model_deletions';
    var deleted;
    try { deleted = JSON.parse(localStorage.getItem(DELETIONS) || '[]'); } catch (e) { deleted = []; }
    if (!Array.isArray(deleted)) deleted = [];
    var set = localStorage.setItem.bind(localStorage);
    var pending = null, last = null, busy = false, errorNotified = false;
    var attached = false, legacyPending = false;
    var savedKey = '••••••••（已保存）';
    var storedToken = 'openlumind-managed-session';
    var confirmed = [];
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
        baseUrl: LOCAL, apiKey: storedToken, protocol: it.protocol || 'openai' };
      ['upstreamBase', 'upstreamModel', 'reportedContext', 'context', 'price', 'proxy', 'provider', 'groupRatio', 'responsesFirst', 'advisor', 'hasUpstream', 'hasUpstreamKey'].forEach(function (k) {
        if (it[k] !== undefined && it[k] !== null) out[k] = it[k];
      });
      return out;
    }
    function sameValue(a, b) {
      if (a === b) return true;
      if (a == null || b == null) return a == null && b == null;
      if (typeof a === 'object' || typeof b === 'object') {
        try { return JSON.stringify(a) === JSON.stringify(b); } catch (e) { return false; }
      }
      return false;
    }
    function request(path, init) {
      init = Object.assign({}, init || {});
      init.headers = authHeaders({ Authorization: 'Bearer ' + TOKEN, 'Content-Type': 'application/json' }, true);
      init.redirect = 'error';
      return nativeFetch(LOCAL + path, init).then(function (r) {
        if (r.ok) return r.json();
        // 网关的错误原因有两个来源：FastAPI 的 HTTPException 放在 detail，而
        // local_api.py 的 upsert 路由自己捕获异常后回的是 {"ok":false,"error":...}。
        // 只读 detail 的话，第二类永远是空——2026-12-03 装包验收就卡在这：网关明明回了
        // 「请填写真实云端模型地址，不能使用本机网关地址」，界面上只剩一个 400。
        return r.text().catch(function () { return ''; }).then(function (body) {
          var detail = '';
          try { var payload = JSON.parse(body) || {}; detail = payload.detail || payload.error || ''; } catch (e) { detail = ''; }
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
          confirmed = saved;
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
      var batchKeyByBase = {};
      for (var pre of items) {
        if (!pre || typeof pre.name !== 'string' || !pre.name.trim() || !pre.id) continue;
        var preCur = byId[idOf(pre)];
        var preRemote = !local(pre.baseUrl);
        var preBase = String(preRemote ? pre.baseUrl : (pre.upstreamBase || (preCur && preCur.upstreamBase) || '')).trim().replace(/\/+$/, '');
        var preKey = pre.upstreamKey || pre.apiKey;
        if (preBase && preKey && preKey !== TOKEN && preKey !== storedToken && preKey !== previousToken && preKey !== savedKey) {
          batchKeyByBase[preBase] = preKey;
        }
      }
      var saved = [], keep = [];
      for (var it of items) {
        if (!it || typeof it.name !== 'string' || !it.name.trim() || !it.id) continue;
        var id = idOf(it), cur = byId[id];
        var remote = !local(it.baseUrl);
        var upstreamBase = remote ? it.baseUrl : (it.upstreamBase || (cur && cur.upstreamBase));
        var normBase = String(upstreamBase || '').trim().replace(/\/+$/, '');
        var payload = { id: id, name: it.name, group: it.group || '自定义模型',
          baseUrl: LOCAL, protocol: it.protocol || 'openai' };
        if (upstreamBase) payload.upstreamBase = upstreamBase;
        if (it.upstreamModel !== undefined) payload.upstreamModel = it.upstreamModel;
        else if (cur && cur.upstreamModel !== undefined) payload.upstreamModel = cur.upstreamModel;
        ['reportedContext', 'context', 'price', 'provider', 'groupRatio', 'responsesFirst', 'advisor'].forEach(function (k) {
          if (it[k] !== undefined && it[k] !== null) payload[k] = it[k];
          else if (cur && cur[k] !== undefined && cur[k] !== null) payload[k] = null;
        });
        var rawProxy = it.proxy !== undefined && it.proxy !== null ? String(it.proxy).trim() : '';
        if (rawProxy) payload.proxy = rawProxy;
        else if (cur && cur.proxy) payload.proxy = null;
        var key = it.upstreamKey || it.apiKey;
        if (key && key !== TOKEN && key !== storedToken && key !== previousToken && key !== savedKey) payload.upstreamKey = key;
        else if (it.clearUpstreamKey !== true && normBase && batchKeyByBase[normBase]) payload.upstreamKey = batchKeyByBase[normBase];
        if (it.clearUpstreamKey === true) payload.clearUpstreamKey = true;
        var changed = !cur || payload.upstreamKey || payload.clearUpstreamKey ||
          ['name', 'group', 'protocol', 'upstreamBase', 'upstreamModel', 'reportedContext', 'context', 'price', 'proxy', 'provider', 'groupRatio', 'responsesFirst', 'advisor'].some(function (k) {
            return Object.prototype.hasOwnProperty.call(payload, k) && !sameValue(payload[k], cur[k]);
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
          // 主 bundle 的 cH() 会经由 package chunk 里的 nn() 白名单重建对象，剥掉
          // upstreamBase 和 hasUpstreamKey；按 id 回查托管存储已确认记录补齐，避免
          // 编辑弹窗把对接地址回显成 127.0.0.1:8787、把已保存密钥回显为空。
          var raw = confirmed.find(function (entry) { return entry && entry.id === it.id; });
          var upstreamBase = it.upstreamBase || (raw && raw.upstreamBase);
          var hasKey = it.hasUpstreamKey !== undefined ? it.hasUpstreamKey : (raw && raw.hasUpstreamKey);
          var proxy = it.proxy !== undefined && it.proxy !== '' ? it.proxy : (raw && raw.proxy);
          var out = Object.assign({}, it, { baseUrl: upstreamBase || it.baseUrl,
            apiKey: hasKey ? savedKey : '' });
          if (proxy) out.proxy = proxy;
          return out;
        });
      },
      config: function (config, model) {
        // 出货前端的 config 漏斗。这类条目的对接地址就是本机网关，请求物理上落在网关。
        // 清掉 customModelId 才能让固定主 bundle 的线路判据认出这是网关请求、打开 L0；
        // 网关靠请求里的模型名和注册表仍能找到真实上游，显示名和密钥一个字节不改。
        // 只认「当前选中且地址确实是本机网关」的条目，其它自定义端点完全不变。
        var selfGateway = false;
        try {
          var u = new URL(String(model.baseUrl || ''));
          var l = new URL(LOCAL);
          var host = function (x) {
            var h = String(x.hostname || '').toLowerCase().replace(/^\[|\]$/g, '');
            return (h === 'localhost' || h === '::1') ? '127.0.0.1' : h;
          };
          selfGateway = u.protocol === l.protocol && host(u) === host(l) && u.port === l.port;
        } catch (e) { selfGateway = false; }
        var cfg = Object.assign({}, config, { baseUrl: LOCAL, apiKey: TOKEN,
          model: model.id, customModelId: model.id, openlumindModelId: model.id,
          protocol: model.protocol || 'openai',
          // localAssemble 恒真：两种连接方式都先经本机网关全量装配提示词与工具，
          // 不存在「没登录只有简化版」的降级路径（2026-12-11 用户要求；主 bundle
          // 侧由 patch_no_simplified_prompt.py 同步恒真化，口径一致）。
          localAssemble: true,
          viaGateway: false, byoBase: undefined, byoKey: undefined, proxy: undefined });
        if (Number(model.context) > 0) cfg.context = Number(model.context);
        if (Number(model.reportedContext) > 0) cfg.reportedContext = Number(model.reportedContext);
        if (selfGateway) delete cfg.customModelId;
        return cfg;
      },
      wrap: function (store, diskKey) {
        attached = true;
        var disk, ready = null, initialized = false, chain = Promise.resolve();
        confirmed = [];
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
        var next;
        try { next = JSON.parse(String(value)); } catch (e) { return; }
        if (!Array.isArray(next)) return;
        if (attached) return set(KEY, JSON.stringify(next.map(safe)));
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
  };
})();

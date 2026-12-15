// 在每个文档创建前注入，记录控制台消息、错误事件和 fetch/XHR 请求，
// 供 Rust 侧 browser_console / browser_network / 诊断快照读取；只保留边界与摘要，不抓请求/响应头。
(() => {
  if (window.__OPENLUMIND_OBSERVER__) return;
  Object.defineProperty(window, '__OPENLUMIND_OBSERVER__', { value: true });
  const MAX_EVENTS = 80;
  const errors = window.__MERR__ = [];
  const network = window.__MNET__ = [];
  const networkLog = window.__MNETLOG__ = [];
  const consoleLog = window.__MCON__ = [];
  const push = (queue, entry) => {
    queue.push(entry);
    if (queue.length > MAX_EVENTS) queue.splice(0, queue.length - MAX_EVENTS);
  };
  const safeText = value => {
    try {
      if (typeof value === 'string') return value.slice(0, 500);
      if (value instanceof Error) return ((value.name || 'Error') + ': ' + (value.message || '')).slice(0, 500);
      if (value === undefined) return 'undefined';
      if (value === null) return 'null';
      if (typeof value === 'object') return JSON.stringify(value).slice(0, 500);
      return String(value).slice(0, 500);
    } catch (_) { return String(value).slice(0, 500); }
  };
  const errorKind = value => {
    const name = value && value.name;
    return ['TypeError', 'SyntaxError', 'ReferenceError', 'RangeError', 'URIError'].includes(name) ? name : 'Error';
  };
  const fault = (kind, value, message) => {
    const entry = { kind, error: errorKind(value) };
    const detail = (message || safeText(value || '')).slice(0, 300);
    if (detail) entry.message = detail;
    if (!window.__MFIRST__) window.__MFIRST__ = entry;
    push(errors, entry);
  };
  for (const level of ['error', 'warn', 'info', 'log']) {
    const original = console[level];
    console[level] = function (...args) {
      const text = args.map(safeText).join(' ').slice(0, 500);
      push(consoleLog, { level, text, at: Date.now() });
      if (level === 'error') fault('console', args[0], text);
      return original.apply(this, args);
    };
  }
  window.addEventListener('error', event => {
    if (event.target && event.target !== window) {
      const tag = event.target.tagName || 'resource';
      const src = event.target.src || event.target.href || '';
      fault('resource', event.error, tag + ' ' + String(src).slice(0, 200));
    } else {
      fault('script', event.error, event.message || '');
    }
  }, true);
  window.addEventListener('unhandledrejection', event => fault('rejection', event.reason));
  const route = value => {
    try {
      const parsed = new URL(String(value || ''), location.href);
      if (!['http:', 'https:'].includes(parsed.protocol) || parsed.origin !== location.origin) return null;
      const words = ['api', 'v1', 'v2', 'v3', 'users', 'items', 'list', 'search', 'status', 'health', 'assets'];
      const parts = parsed.pathname.split('/').filter(Boolean).slice(0, 8);
      return {
        origin: parsed.origin,
        path: '/' + parts.map(part => words.includes(part) ? part : ':segment').join('/'),
        urlPath: parsed.pathname.slice(0, 300),
      };
    } catch (_) { return null; }
  };
  let nextNetworkId = 1;
  const record = (target, method, status, contentType, extra) => {
    if (!target) return null;
    method = String(method || 'GET').toUpperCase();
    if (!['GET', 'POST', 'PUT', 'PATCH', 'DELETE', 'HEAD', 'OPTIONS'].includes(method)) method = 'OTHER';
    const mime = String(contentType || '').split(';')[0].trim().toLowerCase();
    const responseType = ['application/json', 'text/html', 'text/plain', 'application/octet-stream'].includes(mime) ? mime : 'other';
    const entry = { id: nextNetworkId++, ...target, method, status, responseType, ...(extra || {}) };
    if ((status === 0 || status >= 400) && !window.__MFIRST__) window.__MFIRST__ = { kind: 'network', ...entry };
    push(network, entry);
    push(networkLog, entry);
    return entry;
  };
  const preview = (entry, text) => {
    if (!entry || typeof text !== 'string' || !text) return;
    entry.bodyPreview = text.slice(0, 2000);
  };
  const matchRoute = rawUrl => {
    if (!Array.isArray(window.__MROUTE__)) return null;
    let full = String(rawUrl || '');
    try { full = new URL(full, location.href).href; } catch (_) {}
    return window.__MROUTE__.find(rule => {
      if (!rule || !rule.url) return false;
      if (rule.url === '*') return true;
      try { if (new RegExp(rule.url, 'i').test(full)) return true; } catch (_) {}
      return full.includes(String(rule.url));
    }) || null;
  };
  if (window.fetch) {
    const original = window.fetch;
    window.fetch = function (input, init) {
      const rawUrl = typeof input === 'string' || input instanceof URL ? input : input && input.url;
      const method = init && init.method || input && input.method || 'GET';
      const target = route(rawUrl);
      const matched = matchRoute(rawUrl);
      if (matched) {
        matched.hits = (matched.hits || 0) + 1;
        if (matched.block) {
          record(target, method, 0, '', { durationMs: 0, route: true, error: 'blocked by route' });
          return Promise.reject(new TypeError('Failed to fetch (blocked by route)'));
        }
        const status = Number(matched.status) || 200;
        const body = [204, 304].includes(status) ? '' : (matched.body == null ? '' : String(matched.body));
        const contentType = matched.contentType || 'application/json';
        const headers = Object.assign({ 'content-type': contentType }, matched.headers && typeof matched.headers === 'object' ? matched.headers : {});
        const entry = record(target, method, status, contentType, { durationMs: 0, route: true });
        preview(entry, body);
        return Promise.resolve(new Response(body, { status, headers }));
      }
      const startedAt = Date.now();
      return original.apply(this, arguments).then(response => {
        const entry = record(target, method, response.status, response.headers.get('content-type'), {
          durationMs: Date.now() - startedAt,
        });
        try {
          response.clone().text().then(text => preview(entry, text)).catch(() => {});
        } catch (_) {}
        return response;
      }, error => {
        record(target, method, 0, '', { durationMs: Date.now() - startedAt, error: safeText(error) });
        throw error;
      });
    };
  }
  const Xhr = window.XMLHttpRequest;
  if (Xhr && Xhr.prototype) {
    const metadata = new WeakMap();
    const open = Xhr.prototype.open;
    const send = Xhr.prototype.send;
    Xhr.prototype.open = function (method, url) {
      metadata.set(this, { target: route(url), method, url: String(url || '') });
      return open.apply(this, arguments);
    };
    Xhr.prototype.send = function () {
      const entry = metadata.get(this);
      const startedAt = Date.now();
      const matched = entry ? matchRoute(entry.url) : null;
      if (matched) {
        matched.hits = (matched.hits || 0) + 1;
        const xhr = this;
        setTimeout(() => {
          if (matched.block) {
            record(entry.target, entry.method, 0, '', { durationMs: 0, route: true, error: 'blocked by route' });
            Object.defineProperty(xhr, 'readyState', { value: 4, configurable: true });
            Object.defineProperty(xhr, 'status', { value: 0, configurable: true });
            Object.defineProperty(xhr, 'responseText', { value: '', configurable: true });
            xhr.dispatchEvent(new Event('error'));
            xhr.dispatchEvent(new Event('loadend'));
            return;
          }
          const status = Number(matched.status) || 200;
          const body = [204, 304].includes(status) ? '' : (matched.body == null ? '' : String(matched.body));
          const contentType = matched.contentType || 'application/json';
          const headers = Object.assign({ 'content-type': contentType }, matched.headers && typeof matched.headers === 'object' ? matched.headers : {});
          const recorded = record(entry.target, entry.method, status, contentType, { durationMs: 0, route: true });
          preview(recorded, body);
          Object.defineProperty(xhr, 'readyState', { value: 4, configurable: true });
          Object.defineProperty(xhr, 'status', { value: status, configurable: true });
          Object.defineProperty(xhr, 'statusText', { value: 'OK', configurable: true });
          Object.defineProperty(xhr, 'responseText', { value: body, configurable: true });
          let response = body;
          if (xhr.responseType === 'json') {
            try { response = JSON.parse(body); } catch (_) { response = null; }
          }
          Object.defineProperty(xhr, 'response', { value: response, configurable: true });
          xhr.getResponseHeader = name => {
            const key = String(name).toLowerCase();
            const found = Object.keys(headers).find(k => k.toLowerCase() === key);
            return found ? String(headers[found]) : null;
          };
          xhr.getAllResponseHeaders = () => Object.entries(headers).map(([k, v]) => `${k}: ${v}`).join('\r\n') + '\r\n';
          xhr.dispatchEvent(new Event('load'));
          xhr.dispatchEvent(new Event('loadend'));
        }, 0);
        return;
      }
      this.addEventListener('loadend', () => {
        if (!entry) return;
        const recorded = record(entry.target, entry.method, this.status || 0, this.getResponseHeader('content-type'), {
          durationMs: Date.now() - startedAt,
        });
        try {
          if (!this.responseType || this.responseType === 'text') preview(recorded, this.responseText);
        } catch (_) {}
      }, { once: true });
      return send.apply(this, arguments);
    };
  }
})();

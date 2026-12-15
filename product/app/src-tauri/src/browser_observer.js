// 在每个文档创建前注入，只记录轻量元数据（控制台摘要、错误事件和 fetch/XHR 状态摘要），
// 供 Rust 侧 browser_console / browser_network / 诊断快照读取；绝不抓取请求/响应头或正文。
(() => {
  if (window.__OPENLUMIND_OBSERVER__) return;
  Object.defineProperty(window, '__OPENLUMIND_OBSERVER__', { value: true });
  try {
    Object.defineProperty(window, '__MICHAEL_IDE_OBSERVER__', { value: true, configurable: true });
  } catch (_) {
    window.__MICHAEL_IDE_OBSERVER__ = true;
  }
  const MAX_EVENTS = 80;
  const errors = window.__MERR__ = [];
  const network = window.__MNET__ = [];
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
      if (typeof value === 'object') {
        try {
          const json = JSON.stringify(value);
          if (typeof json === 'string') return json.slice(0, 500);
        } catch (_) {}
      }
      try {
        return String(value).slice(0, 500);
      } catch (_) {
        return Object.prototype.toString.call(value).slice(0, 500);
      }
    } catch (_) {
      return '[unprintable]';
    }
  };
  const errorKind = value => {
    try {
      const name = value && value.name;
      return ['TypeError', 'SyntaxError', 'ReferenceError', 'RangeError', 'URIError'].includes(name) ? name : 'Error';
    } catch (_) {
      return 'Error';
    }
  };
  const fault = (kind, value, message) => {
    try {
      const entry = { kind, error: errorKind(value) };
      const detail = (message || safeText(value || '')).slice(0, 300);
      if (detail) entry.message = detail;
      if (!window.__MFIRST__) window.__MFIRST__ = entry;
      push(errors, entry);
    } catch (_) {}
  };
  for (const level of ['error', 'warn', 'info', 'log']) {
    const original = console[level];
    if (typeof original !== 'function') continue;
    console[level] = function (...args) {
      try {
        const text = args.map(safeText).join(' ').slice(0, 500);
        push(consoleLog, { level, text, at: Date.now() });
        if (level === 'error') fault('console', args[0], text);
      } catch (_) {}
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
      if (!['http:', 'https:'].includes(parsed.protocol)) return null;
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
    return entry;
  };
  if (window.fetch) {
    const original = window.fetch;
    window.fetch = function (input, init) {
      const rawUrl = typeof input === 'string' || input instanceof URL ? input : input && input.url;
      const method = (init && init.method) || (input && input.method) || 'GET';
      const target = route(rawUrl);
      const startedAt = Date.now();
      return original.apply(this, arguments).then(response => {
        try {
          record(target, method, response.status, response.headers && response.headers.get('content-type'), {
            durationMs: Date.now() - startedAt,
          });
        } catch (_) {}
        return response;
      }, error => {
        try {
          record(target, method, 0, '', { durationMs: Date.now() - startedAt, error: safeText(error) });
        } catch (_) {}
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
      metadata.set(this, { target: route(url), method });
      return open.apply(this, arguments);
    };
    Xhr.prototype.send = function () {
      const entry = metadata.get(this);
      const startedAt = Date.now();
      this.addEventListener('loadend', () => {
        if (!entry) return;
        try {
          record(entry.target, entry.method, this.status || 0, this.getResponseHeader('content-type'), {
            durationMs: Date.now() - startedAt,
          });
        } catch (_) {}
      }, { once: true });
      return send.apply(this, arguments);
    };
  }
})();

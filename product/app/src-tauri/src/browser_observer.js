(() => {
  if (window.__OPENLUMIND_OBSERVER__) return;
  Object.defineProperty(window, '__OPENLUMIND_OBSERVER__', { value: true });
  const MAX_EVENTS = 80;
  const errors = window.__MERR__ = [];
  const network = window.__MNET__ = [];
  const push = (queue, entry) => {
    queue.push(entry);
    if (queue.length > MAX_EVENTS) queue.splice(0, queue.length - MAX_EVENTS);
  };
  const errorKind = value => {
    const name = value && value.name;
    return ['TypeError', 'SyntaxError', 'ReferenceError', 'RangeError', 'URIError'].includes(name) ? name : 'Error';
  };
  const fault = (kind, value) => {
    const entry = { kind, error: errorKind(value) };
    if (!window.__MFIRST__) window.__MFIRST__ = entry;
    push(errors, entry);
  };
  for (const level of ['error', 'warn']) {
    const original = console[level];
    console[level] = function (...args) {
      if (level === 'error') fault('console', args[0]);
      return original.apply(this, args);
    };
  }
  window.addEventListener('error', event => fault(event.target && event.target !== window ? 'resource' : 'script', event.error), true);
  window.addEventListener('unhandledrejection', event => fault('rejection', event.reason));
  const route = value => {
    try {
      const parsed = new URL(String(value || ''), location.href);
      if (!['http:', 'https:'].includes(parsed.protocol) || parsed.origin !== location.origin) return null;
      const words = ['api', 'v1', 'v2', 'v3', 'users', 'items', 'list', 'search', 'status', 'health', 'assets'];
      const parts = parsed.pathname.split('/').filter(Boolean).slice(0, 8);
      return { origin: parsed.origin, path: '/' + parts.map(part => words.includes(part) ? part : ':segment').join('/') };
    } catch (_) { return null; }
  };
  const record = (target, method, status, contentType) => {
    if (!target) return;
    method = String(method || 'GET').toUpperCase();
    if (!['GET', 'POST', 'PUT', 'PATCH', 'DELETE', 'HEAD', 'OPTIONS'].includes(method)) method = 'OTHER';
    const mime = String(contentType || '').split(';')[0].trim().toLowerCase();
    const responseType = ['application/json', 'text/html', 'text/plain', 'application/octet-stream'].includes(mime) ? mime : 'other';
    const entry = { ...target, method, status, responseType };
    if ((status === 0 || status >= 400) && !window.__MFIRST__) window.__MFIRST__ = { kind: 'network', ...entry };
    push(network, entry);
  };
  if (window.fetch) {
    const original = window.fetch;
    window.fetch = function (input, init) {
      const target = route(typeof input === 'string' || input instanceof URL ? input : input && input.url);
      const method = init && init.method || input && input.method || 'GET';
      return original.apply(this, arguments).then(response => {
        record(target, method, response.status, response.headers.get('content-type'));
        return response;
      }, error => { record(target, method, 0, ''); throw error; });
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
      this.addEventListener('loadend', () => {
        if (entry) record(entry.target, entry.method, this.status || 0, this.getResponseHeader('content-type'));
      }, { once: true });
      return send.apply(this, arguments);
    };
  }
})();

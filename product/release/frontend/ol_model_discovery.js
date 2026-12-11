const relayPath = '/api/byo/relay-fetch';

/** 只接受模型服务的 HTTPS 基址，不在发现请求中携带 URL 凭据或参数。 */
function modelBase(value) {
  try {
    const url = new URL(value);
    if (url.protocol === 'https:' && !url.username && !url.password && !url.search && !url.hash) {
      return url.href.replace(/\/+$/, '');
    }
  } catch {
    // 地址校验失败时由调用方显示表单提示。
  }
  return null;
}

/** 占位符代发接受 HTTP/HTTPS 上游基址（本地/内网服务也是 http://），禁止携带凭据或参数。 */
function savedKeyBase(value) {
  try {
    const url = new URL(value);
    if ((url.protocol === 'https:' || url.protocol === 'http:') && !url.username && !url.password && !url.search && !url.hash) {
      return url.href.replace(/\/+$/, '');
    }
  } catch {
    // 地址校验失败时由调用方显示表单提示。
  }
  return null;
}

/**
 * 密钥框里是不是「••••••••（已保存）」这类回显占位符。
 *
 * 编辑已保存的模型时，ol_model_store 把 apiKey 换成占位符，真密钥只在网关 0600
 * 库里。把它原样塞进 Authorization: Bearer 发给上游必然 401，界面报「密钥不对」，
 * 用户只能删掉整条重建。判据与网关 gateway.py 的 _masked_key 对齐：真 key 都是
 * ASCII，占位符含圆点/中文括号，天然不是 ASCII。
 */
function isMaskedKey(key) {
  return typeof key === 'string' && /[^\x00-\x7F]/.test(key);
}

/** 校验可选 HTTP 代理字符串：仅保留单行纯 ASCII，具体 URL/自循环/元数据校验由网关兜底。 */
function sanitizeProxy(value) {
  if (typeof value !== 'string') return '';
  const trimmed = value.trim();
  if (!trimmed || /[\s\x00-\x1f\x7f]|[^\x00-\x7F]/.test(trimmed)) return '';
  return trimmed;
}

/** 按原生 qt() 契约校验上下文窗口 token 数（1024..20M）。 */
function parseContextTokens(value) {
  const n = Math.round(Number(value) || 0);
  return n >= 1024 && n <= 20_000_000 ? n : 0;
}

/** 从 OpenAI / Gemini / 中转模型列表响应里同时提取模型 ID 与上报上下文窗口。 */
function extractModelsAndContexts(payload) {
  const rows = Array.isArray(payload)
    ? payload
    : Array.isArray(payload?.data)
      ? payload.data
      : Array.isArray(payload?.models)
        ? payload.models
        : null;
  if (!Array.isArray(rows)) return null;
  const seen = new Set();
  const models = [];
  const contexts = {};
  for (const row of rows) {
    const rawId = typeof row === 'string'
      ? row
      : row && typeof row === 'object'
        ? (row.id ?? row.slug ?? row.name ?? row.model ?? '')
        : '';
    const id = String(rawId).trim().replace(/^models\//, '');
    if (!id || id.includes('*')) continue;
    if (!seen.has(id)) {
      seen.add(id);
      models.push(id);
    }
    if (row && typeof row === 'object' && !contexts[id]) {
      const ctx = [
        row.context_length,
        row.top_provider?.context_length,
        row.max_model_len,
        row.max_context_length,
        row.max_input_tokens,
        row.inputTokenLimit,
        row.input_token_limit,
        row.context_window,
        row.contextWindow,
      ].map(parseContextTokens).find(Boolean);
      if (ctx) contexts[id] = ctx;
    }
  }
  return { models, contexts };
}

/** 从网关返回的模型列表信封里挑名字与上下文窗口；非 2xx / 非 JSON 都给出可读错误。 */
function parseModelEnvelope(upstream) {
  if (upstream?.status === 404) return { skip: true };
  if (!Number.isInteger(upstream?.status) || upstream.status < 200 || upstream.status >= 300) {
    return { error: upstream?.status > 0 ? `模型服务拒绝了请求（HTTP ${upstream.status}）` : '本地网关未能取得模型列表' };
  }
  if (typeof upstream.body !== 'string') return { error: '模型服务没有返回模型列表' };
  try {
    const payload = JSON.parse(upstream.body);
    publishGroupRatios(payload);
    const extracted = extractModelsAndContexts(payload);
    const models = extracted ? extracted.models : [];
    const contexts = extracted ? extracted.contexts : {};
    return { models, contexts, error: models.length ? '' : '模型服务没有返回模型，可以手填模型名' };
  } catch {
    return { error: '模型服务没有返回模型列表' };
  }
}

/** 通过托管网关获取 OpenAI 兼容模型，区分网关和模型服务各自的请求结果。 */
export async function discoverModels({ baseUrl, apiKey, proxy }, fetchRelay) {
  const base = modelBase(baseUrl);
  if (!base) return { models: [], contexts: {}, error: '请填写有效的 HTTPS 模型服务地址' };
  const headers = { Accept: 'application/json' };
  if (apiKey) headers.Authorization = `Bearer ${apiKey}`;
  const cleanProxy = sanitizeProxy(proxy);
  const targets = [`${base}/models`];
  if (!new URL(base).pathname.endsWith('/v1')) targets.push(`${base}/v1/models`);
  try {
    for (const url of targets) {
      const payload = { base_url: base, url, method: 'GET', headers, body: null, timeout_secs: 20 };
      if (cleanProxy) payload.proxy = cleanProxy;
      const response = await fetchRelay(relayPath, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
      });
      if (!response.ok) return { models: [], contexts: {}, error: `本地网关未能拉取模型（HTTP ${response.status}）` };
      const result = parseModelEnvelope(await response.json());
      if (result.skip) continue;
      if (result.error) return { models: [], contexts: {}, error: result.error };
      return { models: result.models, contexts: result.contexts, error: result.error };
    }
    return { models: [], contexts: {}, error: '模型服务没有提供模型清单接口' };
  } catch {
    return { models: [], contexts: {}, error: '无法读取模型列表，请检查服务地址或手填模型名' };
  }
}

export const localModelPorts = [11434, 1234, 8000, 8080, 1337];

export function extractGroupRatios(payload) {
  const groups = payload?.groups || payload?.data?.groups || [];
  const entries = Array.isArray(groups) ? groups : Object.entries(groups).map(([name, ratio]) => ({ name, ratio }));
  return entries.flatMap(group => {
    const ratio = Number(group.rate_multiplier ?? group.ratio ?? group.multiplier);
    const name = String(group.name || group.id || '');
    return name && Number.isFinite(ratio) && ratio > 0 && ratio <= 100 ? [{ name, ratio }] : [];
  });
}

function publishGroupRatios(payload) {
  const ratios = extractGroupRatios(payload);
  const field = globalThis.document?.querySelector('.cm-group-ratio');
  if (!field || !ratios.length) return;
  let summary = field.parentElement.querySelector('.cm-group-ratios');
  if (!summary) { summary = document.createElement('span'); summary.className = 'cm-group-ratios'; field.parentElement.append(summary); }
  summary.replaceChildren();
  for (const group of ratios) {
    const button = document.createElement('button'); button.type = 'button'; button.textContent = `${group.name} ×${group.ratio}`;
    button.addEventListener('click', () => { field.value = String(group.ratio); field.dispatchEvent(new Event('change', { bubbles: true })); });
    summary.append(button);
  }
}

export async function discoverLocalModels(runtime, fetchImpl = fetch) {
  const tauri = globalThis.__TAURI_INTERNALS__ || globalThis.__TAURI__?.core || globalThis.__TAURI__;
  const invoke = tauri?.invoke || globalThis.__TAURI_INVOKE__;
  if (typeof invoke === 'function') {
    const models = await invoke('local_models_discover');
    return models.map(model => ({
      id: `custom:local-${new URL(model.baseUrl).port}-${model.id}`,
      name: model.id,
      group: `${model.service} :${new URL(model.baseUrl).port}`,
      baseUrl: model.baseUrl,
      protocol: 'openai',
    }));
  }
  const response = await fetchImpl(new URL('/api/custom-models/discover-local', runtime.baseUrl), {
    redirect: 'error', headers: { Authorization: `Bearer ${runtime.token}`, 'x-openlumind-token': runtime.token },
  });
  if (!response.ok) throw new Error(`本机模型发现失败（HTTP ${response.status}）`);
  const payload = await response.json();
  return Array.isArray(payload.items) ? payload.items : [];
}

/** 托管探测专用：走网关 /v1/models，支持占位符回查真 key、本地无密钥 HTTP 服务与模型级 HTTP 代理。 */
async function discoverWithSavedKey({ baseUrl, apiKey, proxy }, fetchRelay) {
  const base = savedKeyBase(baseUrl);
  if (!base) return { models: [], contexts: {}, error: '请填写有效的 HTTP(S) 模型服务地址' };
  const reqHeaders = {
    Accept: 'application/json',
    // 网关 _probe_key 用 base 精确匹配注册表；Fetch Headers 只接受 ISO-8859-1 ByteString，
    // 绝不能把含圆点/中文的「••••••••（已保存）」塞进请求头，传纯 ASCII 的 **** 即可触发网关查库。
    'x-ide-byo-base': base,
  };
  if (isMaskedKey(apiKey)) reqHeaders['x-ide-byo-key'] = '****';
  else if (typeof apiKey === 'string' && apiKey.trim() && /^[\x20-\x7e]+$/.test(apiKey.trim())) {
    reqHeaders['x-ide-byo-key'] = apiKey.trim();
  }
  const cleanProxy = sanitizeProxy(proxy);
  if (cleanProxy) reqHeaders['x-ide-byo-proxy'] = cleanProxy;
  try {
    const response = await fetchRelay('/v1/models', {
      method: 'GET',
      headers: reqHeaders,
    });
    if (response.status === 401 || response.status === 403) {
      return { models: [], contexts: {}, error: '密钥不对，或这个密钥没有列模型的权限', keyRejected: true };
    }
    if (!response.ok) {
      let detail = '';
      try {
        const errPayload = await response.json();
        detail = typeof errPayload?.error === 'string' ? errPayload.error : '';
      } catch {}
      return { models: [], contexts: {}, error: detail || `本地网关未能拉取模型（HTTP ${response.status}）` };
    }
    const payload = await response.json();
    publishGroupRatios(payload);
    const extracted = extractModelsAndContexts(payload);
    const models = extracted ? extracted.models : [];
    const contexts = extracted ? extracted.contexts : {};
    return { models, contexts, error: models.length ? '' : '模型服务没有返回模型，可以手填模型名' };
  } catch {
    return { models: [], contexts: {}, error: '无法读取模型列表，请检查服务地址或手填模型名' };
  }
}

/** 根据测试调用的协议或目标路径选择本机网关对应的推理入口。 */
function gatewayProbePath(protocol, targetUrl) {
  const proto = String(protocol || '').toLowerCase();
  if (proto === 'anthropic') return '/v1/messages';
  if (proto === 'xai' || proto === 'xai_responses') return '/v1/responses';
  try {
    const p = new URL(String(targetUrl || '')).pathname;
    if (p.endsWith('/messages')) return '/v1/messages';
    if (p.endsWith('/responses')) return '/v1/responses';
  } catch {}
  return '/v1/chat/completions';
}

/** 适配过渡窗口的模型控制器；统一接管托管拉取与「测试调用」（占位符/本地无密钥/HTTP代理）。 */
export function wireModelDiscovery(createLegacyClient, legacyDiscover, runtime, fetchImpl) {
  const managedForms = new WeakMap();
  const origin = runtime?.managed ? new URL(runtime.baseUrl) : null;
  const localGateway = origin?.protocol === 'http:' && origin.hostname === '127.0.0.1' && runtime.token;

  function makeGatewayTestClient(legacyClient, formSpec) {
    return async function managedModelClient(method, url, headers, body = null, timeoutSecs) {
      if (String(method || '').toUpperCase() !== 'POST') {
        return legacyClient(method, url, headers, body, timeoutSecs);
      }
      const base = savedKeyBase(formSpec.baseUrl);
      if (!base) return legacyClient(method, url, headers, body, timeoutSecs);
      const reqHeaders = {
        'Content-Type': 'application/json',
        Accept: 'application/json',
        Authorization: `Bearer ${runtime.token}`,
        'x-openlumind-token': runtime.token,
        'x-ide-byo-base': base,
        'x-ide-byo-proto': formSpec.protocol || 'openai',
      };
      if (formSpec.masked) reqHeaders['x-ide-byo-key'] = '****';
      else if (formSpec.apiKey && /^[\x20-\x7e]+$/.test(formSpec.apiKey)) reqHeaders['x-ide-byo-key'] = formSpec.apiKey;
      if (formSpec.proxy) reqHeaders['x-ide-byo-proxy'] = formSpec.proxy;
      const bodyStr = typeof body === 'string' ? body : (body == null ? '{}' : JSON.stringify(body));
      try {
        const parsed = JSON.parse(bodyStr);
        if (parsed && typeof parsed.model === 'string' && parsed.model.trim() && /^[\x20-\x7e]+$/.test(parsed.model.trim())) {
          reqHeaders['x-ide-byo-model'] = parsed.model.trim();
        }
      } catch {}
      const gwUrl = new URL(gatewayProbePath(formSpec.protocol, url), origin).href;
      const resp = await fetchImpl(gwUrl, {
        method: 'POST',
        redirect: 'error',
        headers: reqHeaders,
        body: bodyStr,
      });
      const text = typeof resp.text === 'function'
        ? await resp.text()
        : JSON.stringify(await resp.json().catch(() => ({})));
      return { status: Number(resp.status) || 0, body: String(text || '') };
    };
  }

  return {
    createClient(form, options) {
      const client = createLegacyClient(form, options);
      const key = typeof form?.apiKey === 'string' ? form.apiKey.trim() : '';
      const proxy = sanitizeProxy(form?.proxy);
      const viaGw = typeof options?.viaGateway === 'function' && options.viaGateway(form);
      if (localGateway && typeof client === 'function' && !key.includes(runtime.token)) {
        let spec = null;
        if (isMaskedKey(key) && savedKeyBase(form?.baseUrl)) {
          // 占位符不是凭据：编辑已保存模型时真密钥只在网关 0600 库里，统一走网关代发。
          spec = { baseUrl: form.baseUrl, apiKey: key, protocol: form.protocol || 'openai', proxy, masked: true, viaModels: true };
        } else if (!key && savedKeyBase(form?.baseUrl)) {
          // 本地/内网无密钥服务（Ollama / llama.cpp / LM Studio）：统一走本机网关探测与测试调用。
          spec = { baseUrl: form.baseUrl, apiKey: '', protocol: form.protocol || 'openai', proxy, masked: false, viaModels: true };
        } else if (form?.protocol === 'openai' && modelBase(form.baseUrl) && viaGw && /^[\x20-\x7e]+$/.test(key)) {
          // 真 key 且经服务器转发时走 relay-fetch 透明转发（支持可选 proxy），测试调用走网关。
          spec = { baseUrl: form.baseUrl, apiKey: key, protocol: form.protocol || 'openai', proxy, masked: false, viaModels: false };
        } else if (proxy && savedKeyBase(form?.baseUrl) && /^[\x20-\x7e]*$/.test(key)) {
          // 配置了模型级 HTTP 代理时，统一经本机网关携带 x-ide-byo-proxy 转发。
          spec = { baseUrl: form.baseUrl, apiKey: key, protocol: form.protocol || 'openai', proxy, masked: false, viaModels: true };
        }
        if (spec) {
          const wrapped = makeGatewayTestClient(client, spec);
          managedForms.set(wrapped, spec);
          managedForms.set(client, spec);
          return wrapped;
        }
      }
      return client;
    },
    discover(client, form) {
      const managedForm = managedForms.get(client);
      if (!managedForm) return legacyDiscover(client, form);
      const run = (managedForm.masked || managedForm.viaModels) ? discoverWithSavedKey : discoverModels;
      return run(managedForm, (path, init) => fetchImpl(new URL(path, origin).href, {
        ...init,
        redirect: 'error',
        headers: { ...init.headers, Authorization: `Bearer ${runtime.token}`, 'x-openlumind-token': runtime.token },
      }));
    },
  };
}

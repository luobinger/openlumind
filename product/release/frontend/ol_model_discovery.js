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
    const extracted = extractModelsAndContexts(JSON.parse(upstream.body));
    const models = extracted ? extracted.models : [];
    const contexts = extracted ? extracted.contexts : {};
    return { models, contexts, error: models.length ? '' : '模型服务没有返回模型，可以手填模型名' };
  } catch {
    return { error: '模型服务没有返回模型列表' };
  }
}

/** 通过托管网关获取 OpenAI 兼容模型，区分网关和模型服务各自的请求结果。 */
export async function discoverModels({ baseUrl, apiKey }, fetchRelay) {
  const base = modelBase(baseUrl);
  if (!base) return { models: [], contexts: {}, error: '请填写有效的 HTTPS 模型服务地址' };
  const headers = { Accept: 'application/json' };
  if (apiKey) headers.Authorization = `Bearer ${apiKey}`;
  const targets = [`${base}/models`];
  if (!new URL(base).pathname.endsWith('/v1')) targets.push(`${base}/v1/models`);
  try {
    for (const url of targets) {
      const response = await fetchRelay(relayPath, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ base_url: base, url, method: 'GET', headers, body: null, timeout_secs: 20 }),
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

/** 占位符专用：走网关 /v1/models，网关按 x-ide-byo-base 回注册表取真 key 代发。 */
async function discoverWithSavedKey({ baseUrl }, fetchRelay) {
  const base = savedKeyBase(baseUrl);
  if (!base) return { models: [], contexts: {}, error: '请填写有效的 HTTP(S) 模型服务地址' };
  try {
    const response = await fetchRelay('/v1/models', {
      method: 'GET',
      headers: {
        Accept: 'application/json',
        // 网关 _probe_key 用 base 精确匹配注册表；Fetch Headers 只接受 ISO-8859-1 ByteString，
        // 绝不能把含圆点/中文的「••••••••（已保存）」塞进请求头，传纯 ASCII 的 **** 即可触发网关查库。
        'x-ide-byo-base': base,
        'x-ide-byo-key': '****',
      },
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
    const extracted = extractModelsAndContexts(payload);
    const models = extracted ? extracted.models : [];
    const contexts = extracted ? extracted.contexts : {};
    return { models, contexts, error: models.length ? '' : '这个地址没有可用的密钥，请重新填一次密钥再拉取' };
  } catch {
    return { models: [], contexts: {}, error: '无法读取模型列表，请检查服务地址或手填模型名' };
  }
}

/** 适配过渡窗口的模型控制器；保持本机直连、代理和其他协议原有的处理。 */
export function wireModelDiscovery(createLegacyClient, legacyDiscover, runtime, fetchImpl) {
  const managedForms = new WeakMap();
  const origin = runtime?.managed ? new URL(runtime.baseUrl) : null;
  const localGateway = origin?.protocol === 'http:' && origin.hostname === '127.0.0.1' && runtime.token;

  return {
    createClient(form, options) {
      const client = createLegacyClient(form, options);
      const key = typeof form?.apiKey === 'string' ? form.apiKey.trim() : '';
      if (localGateway && typeof client === 'function' && !key.includes(runtime.token)) {
        if (isMaskedKey(key) && savedKeyBase(form?.baseUrl)) {
          // 占位符不是凭据：编辑已保存模型时真密钥只在网关 0600 库里，无论上游是
          // http:// 本机/内网（viaGateway=false）还是 https:// 远程中转，客户端都不可能
          // 拿着占位符直连，统一改走本机网关 /v1/models 取真 key 代发。
          managedForms.set(client, { baseUrl: form.baseUrl, apiKey: key, masked: true });
        } else if (form?.protocol === 'openai' && modelBase(form.baseUrl) &&
            typeof options?.viaGateway === 'function' && options.viaGateway(form) &&
            /^[\x20-\x7e]+$/.test(key)) {
          // 真 key 且经服务器转发时走 relay-fetch 透明转发（该路由只接受 ASCII 请求头）。
          managedForms.set(client, { baseUrl: form.baseUrl, apiKey: key });
        }
      }
      return client;
    },
    discover(client, form) {
      const managedForm = managedForms.get(client);
      if (!managedForm) return legacyDiscover(client, form);
      const run = managedForm.masked ? discoverWithSavedKey : discoverModels;
      return run(managedForm, (path, init) => fetchImpl(new URL(path, origin).href, {
        ...init,
        redirect: 'error',
        headers: { ...init.headers, Authorization: `Bearer ${runtime.token}` },
      }));
    },
  };
}

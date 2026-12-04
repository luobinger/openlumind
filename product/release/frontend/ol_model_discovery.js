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

/** 从网关返回的模型列表信封里挑名字；非 2xx / 非 JSON 都给出可读错误。 */
function parseModelEnvelope(upstream) {
  if (upstream?.status === 404) return { skip: true };
  if (!Number.isInteger(upstream?.status) || upstream.status < 200 || upstream.status >= 300) {
    return { error: upstream?.status > 0 ? `模型服务拒绝了请求（HTTP ${upstream.status}）` : '本地网关未能取得模型列表' };
  }
  if (typeof upstream.body !== 'string') return { error: '模型服务没有返回模型列表' };
  try {
    const payload = JSON.parse(upstream.body);
    const rows = Array.isArray(payload) ? payload : payload?.data;
    const models = Array.isArray(rows)
      ? [...new Set(rows.map(row => typeof row?.id === 'string' ? row.id.trim() : '').filter(Boolean))]
      : [];
    return { models, error: models.length ? '' : '模型服务没有返回模型，可以手填模型名' };
  } catch {
    return { error: '模型服务没有返回模型列表' };
  }
}

/** 通过托管网关获取 OpenAI 兼容模型，区分网关和模型服务各自的请求结果。 */
export async function discoverModels({ baseUrl, apiKey }, fetchRelay) {
  const base = modelBase(baseUrl);
  if (!base) return { models: [], error: '请填写有效的 HTTPS 模型服务地址' };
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
      if (!response.ok) return { models: [], error: `本地网关未能拉取模型（HTTP ${response.status}）` };
      const result = parseModelEnvelope(await response.json());
      if (result.skip) continue;
      if (result.error) return { models: [], error: result.error };
      return { models: result.models, error: result.error };
    }
    return { models: [], error: '模型服务没有提供模型清单接口' };
  } catch {
    return { models: [], error: '无法读取模型列表，请检查服务地址或手填模型名' };
  }
}

/** 占位符专用：走网关 /v1/models，网关按 x-ide-byo-base 回注册表取真 key 代发。 */
async function discoverWithSavedKey({ baseUrl, apiKey }, fetchRelay) {
  const base = modelBase(baseUrl);
  if (!base) return { models: [], error: '请填写有效的 HTTPS 模型服务地址' };
  try {
    const response = await fetchRelay('/v1/models', {
      method: 'GET',
      headers: {
        Accept: 'application/json',
        // 网关 _probe_key 用 base 精确匹配注册表，key 只用来识别「回显占位符」。
        'x-ide-byo-base': base,
        'x-ide-byo-key': apiKey,
      },
    });
    if (!response.ok) return { models: [], error: `本地网关未能拉取模型（HTTP ${response.status}）` };
    const payload = await response.json();
    const rows = Array.isArray(payload?.data) ? payload.data : [];
    const models = [...new Set(rows.map(row => typeof row?.id === 'string' ? row.id.trim() : '').filter(Boolean))];
    return { models, error: models.length ? '' : '这个地址没有可用的密钥，请重新填一次密钥再拉取' };
  } catch {
    return { models: [], error: '无法读取模型列表，请检查服务地址或手填模型名' };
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
      const eligible = localGateway && typeof client === 'function' && form?.protocol === 'openai' &&
        modelBase(form.baseUrl) && !key.includes(runtime.token) &&
        typeof options?.viaGateway === 'function' && options.viaGateway(form);
      if (eligible && isMaskedKey(key)) {
        // 占位符不是凭据，不能用它发请求；但编辑已保存模型时它就是密钥框里唯一的值。
        // 记下这一情形，discover 时改走网关代发并由网关回注册表取真 key。
        managedForms.set(client, { baseUrl: form.baseUrl, apiKey: key, masked: true });
      } else if (eligible && /^[\x20-\x7e]+$/.test(key)) {
        // 真 key 才走 relay-fetch 透明转发（该路由只接受 ASCII 请求头）。
        managedForms.set(client, { baseUrl: form.baseUrl, apiKey: key });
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

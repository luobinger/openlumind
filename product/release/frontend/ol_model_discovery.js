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
      const upstream = await response.json();
      // 旧兜底路由也可能返回 200；只承认包含上游状态和正文的信封。
      if (upstream?.status === 404) continue;
      if (!Number.isInteger(upstream?.status) || upstream.status < 200 || upstream.status >= 300) {
        return { models: [], error: upstream?.status > 0 ? `模型服务拒绝了请求（HTTP ${upstream.status}）` : '本地网关未能取得模型列表' };
      }
      if (typeof upstream.body !== 'string') return { models: [], error: '模型服务没有返回模型列表' };
      const payload = JSON.parse(upstream.body);
      const rows = Array.isArray(payload) ? payload : payload?.data;
      const models = Array.isArray(rows)
        ? [...new Set(rows.map(row => typeof row?.id === 'string' ? row.id.trim() : '').filter(Boolean))]
        : [];
      return { models, error: models.length ? '' : '模型服务没有返回模型，可以手填模型名' };
    }
    return { models: [], error: '模型服务没有提供模型清单接口' };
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
      // 已保存密钥的界面占位符不是凭据；转发网关也只接受 ASCII 请求头。
      const key = typeof form?.apiKey === 'string' ? form.apiKey.trim() : '';
      if (localGateway && typeof client === 'function' && form?.protocol === 'openai' &&
          modelBase(form.baseUrl) && /^[\x20-\x7e]+$/.test(key) && !key.includes(runtime.token) &&
          typeof options?.viaGateway === 'function' && options.viaGateway(form)) {
        managedForms.set(client, { baseUrl: form.baseUrl, apiKey: key });
      }
      return client;
    },
    discover(client, form) {
      const managedForm = managedForms.get(client);
      if (!managedForm) return legacyDiscover(client, form);
      return discoverModels(managedForm, (path, init) => fetchImpl(new URL(path, origin).href, {
        ...init,
        redirect: 'error',
        headers: { ...init.headers, Authorization: `Bearer ${runtime.token}` },
      }));
    },
  };
}

// 已保存模型的密钥框是「••••••••（已保存）」占位符，不是真 key。
// 编辑后点「拉取模型」曾把它当 Bearer 发给上游 → 401「密钥不对」，用户只能
// 删掉整条重建。网关 _probe_key 能按 base 回注册表取真 key，但这条路径绕开了它。
// 本测试钉住：占位符走网关 /v1/models 代发，真 key 仍走 relay-fetch 透明转发。
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

const name = 'ol_model_discovery.js';
const dist = process.env.OPENLUMIND_DIST;
const code = readFileSync(dist ? join(dist, 'assets', name) : new URL(name, import.meta.url), 'utf8');
const moduleUrl = dist
  ? new URL('file://' + join(dist, 'assets', name))
  : new URL(name, import.meta.url);
const { discoverModels, wireModelDiscovery } = await import(moduleUrl.href);

const runtime = {
  managed: true,
  baseUrl: 'http://127.0.0.1:8787',
  token: 'local-token',
};
const form = {
  apiKey: '••••••••（已保存）',
  baseUrl: 'https://relay.example.com/v1',
  protocol: 'openai',
};

function setup(key, upstream = null, overrides = {}) {
  const calls = [];
  const client = () => {};
  const targetForm = { ...form, ...overrides, apiKey: key };
  const viaGateway = overrides.viaGateway ?? (() => true);
  const wire = wireModelDiscovery(
    () => client,
    () => ({ models: ['legacy'], error: '' }),
    runtime,
    (url, init) => {
      // 用真实 Fetch Headers 校验所有请求头必须是 ISO-8859-1 ByteString（否则真机 fetch 会抛 TypeError）。
      new Headers(init.headers);
      calls.push({ url, init });
      const payload = upstream === null
        // 占位符走 /v1/models：网关直接回 OpenAI 形状。
        ? { object: 'list', data: [{ id: 'workbuddy/deepseek-v4.1-flash' }] }
        // 真 key 走 /api/byo/relay-fetch：网关回 {status, body} 信封。
        : { status: 200, body: JSON.stringify({ data: [{ id: 'workbuddy/deepseek-v4.1-flash' }] }) };
      return Promise.resolve({ ok: true, status: 200, json: async () => payload });
    },
  );
  return { calls, client, wire, targetForm, wired: wire.createClient(targetForm, { viaGateway }) };
}

test('占位符不进上游 Authorization，改走网关 /v1/models 且请求头为纯 ASCII', async () => {
  const { calls, wire, targetForm, wired } = setup(form.apiKey);
  assert.equal(typeof wired, 'function', 'createClient 必须返回可调用的 client 函数');
  const result = await wire.discover(wired, targetForm);
  assert.deepEqual(result.models, ['workbuddy/deepseek-v4.1-flash']);
  assert.equal(result.error, '');
  assert.equal(calls.length, 1);
  const call = calls[0];
  assert.equal(new URL(call.url).pathname, '/v1/models', '占位符不能走 relay-fetch（它有 ASCII 头校验）');
  assert.equal(call.init.headers['x-ide-byo-base'], form.baseUrl, '网关按 base 回注册表取真 key');
  assert.equal(call.init.headers['x-ide-byo-key'], '****', '请求头必须传纯 ASCII 占位标记，避免浏览器 Fetch 抛 ByteString TypeError');
  // 发往网关的 Authorization 是本机登录令牌，不含占位符本体。
  assert.equal(call.init.headers.Authorization, 'Bearer local-token');
  assert.ok(!JSON.stringify(call.init).includes('Bearer ' + form.apiKey), '占位符绝不能出现在 Bearer 值里');
});

test('本机 HTTP 上游（viaGateway=false）的已保存占位符同样走网关 /v1/models 取真 key', async () => {
  const localBase = 'http://127.0.0.1:3425/v1';
  const { calls, wire, targetForm, wired } = setup(form.apiKey, null, {
    baseUrl: localBase,
    viaGateway: () => false,
  });
  const result = await wire.discover(wired, targetForm);
  assert.deepEqual(result.models, ['workbuddy/deepseek-v4.1-flash']);
  assert.equal(result.error, '');
  assert.equal(calls.length, 1);
  assert.equal(new URL(calls[0].url).pathname, '/v1/models');
  assert.equal(calls[0].init.headers['x-ide-byo-base'], localBase);
  assert.equal(calls[0].init.headers['x-ide-byo-key'], '****');
});

test('真 key 仍走 relay-fetch 透明转发，headers 带真实 Bearer', async () => {
  const key = 'sk-real-key';
  const { calls, client, wire, wired } = setup(key, 'relay');
  const result = await wire.discover(wired, form);
  assert.deepEqual(result.models, ['workbuddy/deepseek-v4.1-flash']);
  assert.equal(calls.length, 1);
  assert.equal(new URL(calls[0].url).pathname, '/api/byo/relay-fetch', '真 key 的转发路径被改掉了');
  const body = JSON.parse(calls[0].init.body);
  assert.equal(body.headers.Authorization, 'Bearer ' + key);
});

test('非托管/非网关端点的输入不接管，保持原有直连', async () => {
  const localWire = wireModelDiscovery(
    () => () => {},
    () => ({ models: ['legacy'], error: '' }),
    { managed: false },
    () => Promise.resolve({ ok: true, json: async () => ({}) }),
  );
  const client = localWire.createClient(form, { viaGateway: () => true });
  const result = await localWire.discover(client, form);
  assert.deepEqual(result.models, ['legacy'], '不该接管时仍走老路径');
});

test('relay-fetch 与 /v1/models 均提取上游上下文窗口并忽略非法值', async () => {
  const rows = [
    { id: 'claude-opus-5-5', context_length: 1000000 },
    { id: 'gpt-6.2-sol', top_provider: { context_length: 400000 } },
    { id: 'deepseek-v4.1', max_model_len: 128000 },
    { id: 'gemini-3-pro', inputTokenLimit: 2000000 },
    { id: 'local-only-window', context_window: 262144 },
    { id: 'no-context-model' },
    { id: 'bad-context-model', context_length: 512 },
  ];
  const relayResult = await discoverModels(
    { baseUrl: 'https://relay.example.com/v1', apiKey: 'sk-real-key' },
    () => Promise.resolve({
      ok: true,
      status: 200,
      json: async () => ({ status: 200, body: JSON.stringify({ object: 'list', data: rows }) }),
    }),
  );
  assert.equal(relayResult.error, '');
  assert.deepEqual(relayResult.contexts, {
    'claude-opus-5-5': 1000000,
    'gpt-6.2-sol': 400000,
    'deepseek-v4.1': 128000,
    'gemini-3-pro': 2000000,
    'local-only-window': 262144,
  });

  const savedWire = wireModelDiscovery(
    () => () => {},
    () => ({ models: [], error: '' }),
    runtime,
    () => Promise.resolve({
      ok: true,
      status: 200,
      json: async () => ({ object: 'list', data: rows }),
    }),
  );
  const savedClient = savedWire.createClient(form, { viaGateway: () => true });
  const savedResult = await savedWire.discover(savedClient, form);
  assert.equal(savedResult.error, '');
  assert.deepEqual(savedResult.contexts, relayResult.contexts);
});

test('本地无密钥 HTTP 服务与带 HTTP 代理的模型拉取及测试调用均走本机网关', async () => {
  // 1. 本地无密钥 HTTP 服务（Ollama / llama.cpp）：不传 x-ide-byo-key，拉取走 /v1/models，测试调用走 /v1/chat/completions
  const localCalls = [];
  const localWire = wireModelDiscovery(
    () => () => { throw new Error('legacy direct client should not be used for managed POST probe'); },
    () => ({ models: ['legacy'], error: '' }),
    runtime,
    (url, init) => {
      new Headers(init.headers);
      localCalls.push({ url, init });
      if (new URL(url).pathname === '/v1/models') {
        return Promise.resolve({ ok: true, status: 200, json: async () => ({ object: 'list', data: [{ id: 'qwen4-35b' }] }) });
      }
      return Promise.resolve({ ok: true, status: 200, text: async () => '{"choices":[{"message":{"content":"ok"}}]}' });
    },
  );
  const localForm = { baseUrl: 'http://127.0.0.1:11434/v1', apiKey: '', protocol: 'openai' };
  const localClient = localWire.createClient(localForm, { viaGateway: () => false });
  const localDisc = await localWire.discover(localClient, localForm);
  assert.deepEqual(localDisc.models, ['qwen4-35b']);
  assert.equal(localCalls[0].init.headers['x-ide-byo-base'], 'http://127.0.0.1:11434/v1');
  assert.equal(localCalls[0].init.headers['x-ide-byo-key'], undefined);

  const probeResp = await localClient('POST', 'http://127.0.0.1:11434/v1/chat/completions', {}, JSON.stringify({ model: 'qwen4-35b', messages: [] }));
  assert.equal(probeResp.status, 200);
  assert.equal(new URL(localCalls[1].url).pathname, '/v1/chat/completions');
  assert.equal(localCalls[1].init.headers['x-ide-byo-base'], 'http://127.0.0.1:11434/v1');
  assert.equal(localCalls[1].init.headers['x-ide-byo-key'], undefined);
  assert.equal(localCalls[1].init.headers['x-ide-byo-model'], 'qwen4-35b');

  // 2. 配置了 HTTP 代理 + 占位符密钥：拉取与测试调用都携带 x-ide-byo-proxy 且用 **** 触发网关查库
  const proxyCalls = [];
  const proxyWire = wireModelDiscovery(
    () => () => {},
    () => ({ models: [], error: '' }),
    runtime,
    (url, init) => {
      new Headers(init.headers);
      proxyCalls.push({ url, init });
      if (new URL(url).pathname === '/v1/models') {
        return Promise.resolve({ ok: true, status: 200, json: async () => ({ object: 'list', data: [{ id: 'claude-4.5' }] }) });
      }
      return Promise.resolve({ ok: true, status: 200, text: async () => '{"id":"msg_1"}' });
    },
  );
  const proxyForm = { baseUrl: 'https://api.anthropic.com/v1', apiKey: form.apiKey, protocol: 'anthropic', proxy: '127.0.0.1:7890' };
  const proxyClient = proxyWire.createClient(proxyForm, { viaGateway: () => false });
  await proxyWire.discover(proxyClient, proxyForm);
  assert.equal(proxyCalls[0].init.headers['x-ide-byo-proxy'], '127.0.0.1:7890');
  assert.equal(proxyCalls[0].init.headers['x-ide-byo-key'], '****');

  const antProbe = await proxyClient('POST', 'https://api.anthropic.com/v1/messages', {}, JSON.stringify({ model: 'claude-4.5', messages: [] }));
  assert.equal(antProbe.status, 200);
  assert.equal(new URL(proxyCalls[1].url).pathname, '/v1/messages');
  assert.equal(proxyCalls[1].init.headers['x-ide-byo-proxy'], '127.0.0.1:7890');
  assert.equal(proxyCalls[1].init.headers['x-ide-byo-key'], '****');
  assert.equal(proxyCalls[1].init.headers['x-ide-byo-proto'], 'anthropic');
});

test('0.14.32 Responses-first 测试调用：目标 /responses 原样探测，回退 chat 不被改道', async () => {
  // 新前端把 protocol=openai 的测试调用先指向 /v1/responses，上游没有该端点时
  // 再拿 /v1/chat/completions 重试。网关包装层必须按目标路径逐次映射；若一律
  // 改写为 chat（或反过来），探测结果与真实聊天的第一跳就不一致。
  const calls = [];
  const wire = wireModelDiscovery(
    () => () => {},
    () => ({ models: [], error: '' }),
    runtime,
    (url, init) => {
      new Headers(init.headers);
      calls.push({ url, init });
      return Promise.resolve({ ok: true, status: 200, text: async () => '{}' });
    },
  );
  const localForm = { baseUrl: 'http://127.0.0.1:3425/v1', apiKey: form.apiKey, protocol: 'openai' };
  const client = wire.createClient(localForm, { viaGateway: () => false });
  const headers = { 'Content-Type': 'application/json' };

  await client('POST', 'http://127.0.0.1:3425/v1/responses', headers, JSON.stringify({ model: 'workbuddy/x', input: 'hi' }));
  await client('POST', 'http://127.0.0.1:3425/v1/chat/completions', headers, JSON.stringify({ model: 'workbuddy/x', messages: [] }));

  assert.deepEqual(calls.map(call => new URL(call.url).pathname), ['/v1/responses', '/v1/chat/completions']);
  assert.equal(calls[0].init.headers['x-ide-byo-proto'], 'openai');
  assert.equal(calls[1].init.headers['x-ide-byo-proto'], 'openai');
});

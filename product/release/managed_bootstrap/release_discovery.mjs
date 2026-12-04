import assert from 'node:assert/strict';
import { createInterface } from 'node:readline';
import { pathToFileURL } from 'node:url';
import { join } from 'node:path';

const source = process.env.OPENLUMIND_DIST
  ? pathToFileURL(join(process.env.OPENLUMIND_DIST, 'assets', 'ol_model_discovery.js'))
  : new URL('../frontend/ol_model_discovery.js', import.meta.url);
const { wireModelDiscovery } = await import(source.href);
const input = createInterface({ input: process.stdin });
const lines = input[Symbol.asyncIterator]();
const read = async () => JSON.parse((await lines.next()).value);
const send = value => process.stdout.write(JSON.stringify(value) + '\n');
const { form, runtime } = await read();
let legacyCalls = 0;
const adapter = wireModelDiscovery(
  () => () => { throw Error('托管发现不应调用旧的发现客户端'); },
  () => { legacyCalls++; return { models: ['local-model'], error: '' }; },
  runtime,
  async (url, init) => {
    send({ url, init });
    const { status, body } = await read();
    return new Response(body, { status });
  },
);
const local = adapter.createClient(form, { viaGateway: () => false });
assert.deepEqual(await adapter.discover(local, form), { models: ['local-model'], error: '' });
// 「••••••••（已保存）」占位符走网关 /v1/models 代发，由网关按 base 回注册表取真 key。
// 这条路径的端到端断言在 frontend/test_model_discovery.mjs；本驱动只验真 key 的
// relay-fetch 透明转发，避免两套测试对同一个请求各自维护一份期望。
const managed = adapter.createClient(form, { viaGateway: () => true });
const result = await adapter.discover(managed, form);
assert.equal(legacyCalls, 1, '显式服务密钥的托管模型发现不得重复使用旧请求');
send(result);
input.close();

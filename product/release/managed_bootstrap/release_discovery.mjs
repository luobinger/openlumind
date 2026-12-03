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
const savedForm = { ...form, apiKey: '••••••••（已保存）' };
const saved = adapter.createClient(savedForm, { viaGateway: () => true });
assert.deepEqual(await adapter.discover(saved, savedForm), { models: ['local-model'], error: '' });
const managed = adapter.createClient(form, { viaGateway: () => true });
const result = await adapter.discover(managed, form);
assert.equal(legacyCalls, 2, '显式服务密钥的托管模型发现不得重复使用旧请求');
send(result);
input.close();

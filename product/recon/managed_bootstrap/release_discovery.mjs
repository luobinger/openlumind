// 运行发行设置页所用的 nVe + SVe；通过管道把 fetch 交给 Python 中的真实 ASGI 应用。
import vm from 'node:vm';
import { createInterface } from 'node:readline';

const input = createInterface({input: process.stdin});
const lines = input[Symbol.asyncIterator]();
const read = async () => JSON.parse((await lines.next()).value);
const send = value => process.stdout.write(JSON.stringify(value) + '\n');
const {code, pkg, bindings, form, token} = await read();
// package 同时包含界面组件；导入时只需要语言与文档模式，不加载真实窗口或偏好。
globalThis.document = {compatMode: 'CSS1Compat', documentElement: {lang: 'zh-CN'}, querySelector: () => null, addEventListener() {}};
globalThis.fetch = () => { throw Error('离线守卫不允许外部 fetch'); };
const helpers = await import(pkg);
const context = Object.fromEntries(bindings.map(([name, alias]) => [alias, helpers[name]]));
Object.assign(context, {URL, form, viaGateway: () => true, gateway: {
  base: () => 'http://localhost', token: () => token,
  async fetchImpl(url, init) {
    send({url, init});
    const {status, body} = await read();
    return new Response(body, {status});
  }
}});
const result = await vm.runInNewContext(code + ';SVe(nVe(form,{viaGateway,gateway}), form)', context);
send({models: result.models, error: result.error});
input.close();

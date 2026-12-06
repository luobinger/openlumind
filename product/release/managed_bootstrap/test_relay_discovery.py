"""维护中的模型发现模块通过真实托管网关取得模型名。"""
import asyncio
import json
import os
from pathlib import Path
import sys
import tempfile
from unittest.mock import patch

import httpx

PRODUCT = Path(__file__).resolve().parents[2]
sys.path.insert(0, str(PRODUCT / 'local_brain_gateway'))

BASE = 'https://models.example/v1'
TOKEN = 'a' * 64
MODEL = 'example-chat-offline'


async def discover(app, payload):
    """管道只替换浏览器到 ASGI 的连接；HTTP 路由、鉴权及响应信封均在网关内产生。"""
    proc = await asyncio.create_subprocess_exec('node', str(Path(__file__).with_name('release_discovery.mjs')),
        stdin=asyncio.subprocess.PIPE, stdout=asyncio.subprocess.PIPE)
    async def send(value):
        proc.stdin.write((json.dumps(value) + '\n').encode())
        await proc.stdin.drain()
    try:
        await send(payload)
        async with httpx.AsyncClient(transport=httpx.ASGITransport(app=app)) as local:
            while line := await proc.stdout.readline():
                msg = json.loads(line)
                if 'models' in msg:
                    proc.stdin.close()
                    assert await proc.wait() == 0
                    return msg
                req = msg['init']
                assert msg['url'] == 'http://127.0.0.1:8787/api/byo/relay-fetch'
                spec = json.loads(req['body'])
                if spec['url'] == BASE + '/models':
                    assert req['method'] == 'POST' and req['headers']['Authorization'] == 'Bearer ' + TOKEN
                    assert spec['base_url'] == BASE and spec['method'] == 'GET'
                    assert spec['headers']['Authorization'] == 'Bearer dummy'
                    assert spec['body'] is None and spec['timeout_secs'] == 20
                response = await local.request(req['method'], msg['url'], headers=req['headers'], content=req['body'])
                await send({'status': response.status_code, 'body': response.text})
        raise AssertionError(f'发行客户端没有交回模型列表（退出码 {await proc.wait()}）')
    finally:
        if proc.returncode is None:
            proc.kill()
            await proc.wait()


async def regression():
    """断开外部 HTTP 连接；Mock 位于 HTTP transport 层而不是路由或凭据过滤器。"""
    import gateway
    import runtime
    app = gateway._MSEMiddleware(runtime.RuntimeAuth(gateway._CaptureMiddleware(gateway.app)))
    seen = []
    async def upstream(_, request):
        seen.append(str(request.url))
        assert request.method == 'GET' and str(request.url) == BASE + '/models'
        assert request.headers['authorization'] == 'Bearer dummy'
        assert not any(TOKEN in value for value in request.headers.values())
        return httpx.Response(200, json={'object': 'list', 'data': [{'id': MODEL, 'object': 'model', 'context_length': 1000000}]})

    payload = {
        'form': {'baseUrl': BASE, 'apiKey': 'dummy', 'protocol': 'openai'},
        'runtime': {'baseUrl': 'http://127.0.0.1:8787', 'token': TOKEN, 'managed': True},
    }
    with patch.object(httpx.AsyncHTTPTransport, 'handle_async_request', upstream):
        result = await discover(app, payload)
        assert result['models'] == [MODEL], result
        assert result.get('contexts') == {MODEL: 1000000}, result
        assert result['error'] == '' and seen == [BASE + '/models']
        print('PASS 发行设置页解析出 ' + MODEL)
        # 仅在当前进程撤掉正式路由；默认兜底仍返回 HTTP 200，这正是原来的假成功。
        routes = gateway.app.router.routes
        filtered = [r for r in routes if getattr(r, 'path', None) != '/api/byo/relay-fetch']
        assert len(filtered) == len(routes) - 1
        with patch.object(gateway.app.router, 'routes', filtered):
            broken = await discover(app, payload)
            assert broken['models'] == [] and broken['error'], broken
            print('KILLED 缺失模型发现路由：' + broken['error'])
        print('2/2 passed')


if __name__ == '__main__':
    with tempfile.TemporaryDirectory() as data, patch.dict(os.environ, {
        'OPENLUMIND_MANAGED_RUNTIME': '1', 'OPENLUMIND_RUNTIME_TOKEN': TOKEN,
        'OPENLUMIND_APPDATA': data, 'OPENLUMIND_CAPTURE': '', 'GATEWAY_TRUST_ENV': '0',
    }):
        asyncio.run(asyncio.wait_for(regression(), timeout=30))

"""用正式发布页面和真实网关验收拉取模型按钮。

只替换 HTTPS 上游和运行数据，避免测试读写已安装客户端的账号与会话。
"""
import argparse
import json
import os
from pathlib import Path
import sys
import tempfile
from unittest.mock import patch

import httpx
import uvicorn
from starlette.responses import HTMLResponse, JSONResponse
from starlette.staticfiles import StaticFiles

ROOT = Path(__file__).resolve().parents[2]
UPSTREAM = 'https://models.example/v1/models'
TOKEN = 'e' * 64
KEY = 'openlumind-fixture-key'


def main():
    """在选定回环端口运行；只有受控的 HTTPS 模型列表能离开网关处理层。"""
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('dist', type=Path)
    parser.add_argument('--port', type=int, default=5186)
    args = parser.parse_args()
    if args.port == 8787:
        parser.error('验收不能占用桌面网关端口 8787')
    sys.path.insert(0, str(ROOT / 'product/local_brain_gateway'))
    static = StaticFiles(directory=args.dist)
    seen = []
    runtime_shape = json.dumps({'managed': True, 'baseUrl': f'http://127.0.0.1:{args.port}', 'token': TOKEN})
    page = (args.dist / 'index.html').read_text()
    if page.count('<head>') != 1:
        parser.error('正式页面缺少唯一 head')
    page = page.replace('<head>', '<head><script>window.__OPENLUMIND_RUNTIME__=' + runtime_shape + ''';
        window.olDiscoveryCalls=[];
        const originalFetch=window.fetch;
        window.fetch=function(input,init){
          const url=typeof input==='string'?input:input.url;
          if(url?.endsWith('/api/byo/relay-fetch')){
            window.olDiscoveryCalls.push(new Error().stack.includes('ol_model_discovery.js'));
          }
          return originalFetch.apply(this,arguments);
        };</script>''', 1)

    async def upstream(_, request):
        """只替换远端连接，避免测试读取真实账号数据或请求公共服务。"""
        if str(request.url) != UPSTREAM:
            raise httpx.ConnectError('preview only provides the test model endpoint', request=request)
        assert request.method == 'GET'
        assert not any(TOKEN in value for value in request.headers.values())
        seen.append('GET /v1/models')
        if request.headers.get('authorization') != f'Bearer {KEY}':
            return httpx.Response(401, json={'error': 'invalid preview key'})
        return httpx.Response(200, json={'object': 'list', 'data': [{'id': 'openlumind-discovery-smoke'}]})

    with tempfile.TemporaryDirectory(prefix='ol-discovery-data-') as data, patch.dict(os.environ, {
        'OPENLUMIND_MANAGED_RUNTIME': '1', 'OPENLUMIND_RUNTIME_TOKEN': TOKEN,
        'OPENLUMIND_APPDATA': data, 'OPENLUMIND_CAPTURE': '', 'GATEWAY_TRUST_ENV': '0',
    }), patch.object(httpx.AsyncHTTPTransport, 'handle_async_request', upstream):
        import gateway
        import runtime
        api = gateway._MSEMiddleware(runtime.RuntimeAuth(gateway._CaptureMiddleware(gateway.app)))

        async def preview(scope, receive, send):
            """给浏览器同源提供发布页面以及托管 API。"""
            path = scope['path']
            if path == '/':
                await HTMLResponse(page, headers={'Cache-Control': 'no-store'})(scope, receive, send)
            elif path == '/__ol_smoke':
                await JSONResponse({'upstream': seen})(scope, receive, send)
            elif path.startswith(('/api/', '/v1/')) or path in ('/health', '/models'):
                await api(scope, receive, send)
            else:
                await static(scope, receive, send)

        uvicorn.run(preview, host='127.0.0.1', port=args.port, lifespan='off')


if __name__ == '__main__':
    main()

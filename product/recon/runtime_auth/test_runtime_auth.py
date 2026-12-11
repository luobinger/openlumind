"""正式网关必须拒绝无令牌调用；挑战响应不暴露令牌，也不能用于业务授权。"""
import asyncio
import hashlib
import importlib
import os
from pathlib import Path
import sys
import tempfile
import unittest
from unittest.mock import patch

ROOT = Path(__file__).resolve().parents[2]
sys.path.insert(0, str(ROOT / 'local_brain_gateway'))
import httpx
import runtime
import gateway


class RuntimeBoundary(unittest.IsolatedAsyncioTestCase):
    async def asyncSetUp(self):
        self.temp = tempfile.TemporaryDirectory()
        self.env = patch.dict(os.environ, {'OPENLUMIND_MANAGED_RUNTIME': '1', 'OPENLUMIND_RUNTIME_TOKEN': 'a' * 64,
            'OPENLUMIND_PARENT_PID': str(os.getppid()), 'OPENLUMIND_APPDATA': self.temp.name})
        self.env.start()
        importlib.reload(runtime)
        self.store = patch.object(gateway.model_registry, 'STORE', str(Path(self.temp.name) / 'models.json'))
        self.store.start()
        # 路由用例关心的是「选哪个上游」，不是凭据来源；网关常量在 import 时就把
        # managed 模式的 UPSTREAM_KEY 清空了，不显式给值会被空密钥检查拦成 400。
        self.upstream_key = patch.object(gateway, 'UPSTREAM_KEY', 'fixture-upstream-key')
        self.upstream_key.start()
        self.client = httpx.AsyncClient(transport=httpx.ASGITransport(app=gateway._MSEMiddleware(runtime.RuntimeAuth(gateway.app))), base_url='http://localhost')

    async def asyncTearDown(self):
        await self.client.aclose()
        self.upstream_key.stop()
        self.store.stop()
        self.env.stop()
        importlib.reload(runtime)
        self.temp.cleanup()

    async def test_untrusted_cannot_read_or_write_registry(self):
        for path, method in [('/api/custom-models', 'GET'), ('/api/custom-models', 'POST'), ('/v1/chat/completions', 'POST')]:
            r = await self.client.request(method, path, json={})
            self.assertEqual(r.status_code, 401)
        self.assertFalse(Path(gateway.model_registry.STORE).exists())

    async def test_challenge_is_not_a_bearer_token(self):
        challenge = '12345678-1234-1234-1234-123456789abc'
        r = await self.client.get('/health', params={'challenge': challenge})
        expected = hashlib.sha256(('a' * 64 + ':' + challenge).encode()).hexdigest()
        self.assertEqual(r.json()['proof'], expected)
        r = await self.client.get('/api/custom-models', headers={'Authorization': 'Bearer ' + expected})
        self.assertEqual(r.status_code, 401)

    async def test_token_grants_empty_registry_not_default_model(self):
        r = await self.client.get('/api/custom-models', headers={'x-openlumind-token': 'a' * 64})
        self.assertEqual(r.status_code, 200)
        self.assertEqual(r.json()['items'], [])

    async def test_custom_id_selects_exact_upstream_and_unknown_never_falls_back(self):
        import json
        items = [dict(id='custom:first', name='same', upstreamModel='first-model', upstreamBase='https://first.example/v1', protocol='openai'),
                 dict(id='custom:second', name='same', upstreamModel='second-model', upstreamBase='https://second.example/v1', protocol='openai')]
        Path(gateway.model_registry.STORE).write_text(json.dumps({'items': items, 'active': 'custom:first'}))
        calls = []
        async def upstream(request):
            calls.append((str(request.url), json.loads(request.content)['model']))
            return httpx.Response(200, json={'status': 'completed', 'output': [{'type': 'message', 'content': [{'type': 'output_text', 'text': 'fixture'}]}]})
        client_type = httpx.AsyncClient
        # 两条同名配置模拟两个供应商；通过真实路由入口验证选择，不能只测查找函数。
        with patch.object(gateway.httpx, 'AsyncClient', side_effect=lambda **kw: client_type(transport=httpx.MockTransport(upstream))):
            for model, status in [('custom:second', 200), ('custom:deleted', 400), ('same', 400)]:
                result = await self.client.post('/v1/chat/completions', headers={'x-openlumind-token': 'a' * 64},
                    json={'model': model, 'messages': [{'role': 'user', 'content': 'hello'}]})
                self.assertEqual(result.status_code, status, result.text)
        self.assertEqual(calls, [('https://second.example/v1/responses', 'second-model')])

    async def test_parent_mismatch_is_rejected(self):
        with patch.dict(os.environ, {'OPENLUMIND_PARENT_PID': '1'}):
            with self.assertRaises(RuntimeError):
                runtime.validate_environment()

    async def test_watchdog_stops_server_when_parent_disappears(self):
        class Server:
            should_exit = False
        server = Server()
        # EOF 是桌面退出留下的真实信号，不要求 freezer 保持直接父子关系。
        with patch.object(runtime.os, 'read', return_value=b''):
            await runtime.watch_parent(server, 123)
        self.assertTrue(server.should_exit)

    async def test_plain_stream_error_status_is_preserved(self):
        async def upstream(req):
            return httpx.Response(401, json={'error': 'invalid credential'})
        upstream_client = httpx.AsyncClient(transport=httpx.MockTransport(upstream))
        response = await gateway._relay_native(upstream_client, upstream_client.build_request('POST', 'https://example.test/v1/messages'), True)
        self.assertEqual(response.status_code, 401)
        self.assertTrue(upstream_client.is_closed)


if __name__ == '__main__':
    suite = unittest.defaultTestLoader.loadTestsFromModule(sys.modules[__name__])
    res = unittest.TextTestRunner(verbosity=2).run(suite)
    passed = res.testsRun - len(res.failures) - len(res.errors)
    print(f"{passed}/{res.testsRun} passed")
    raise SystemExit(0 if res.wasSuccessful() else 1)

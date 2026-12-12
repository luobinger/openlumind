import asyncio
import json
import sys
import unittest
import tempfile
import os
import subprocess
from pathlib import Path
from unittest.mock import patch

sys.path.insert(0, str(Path(__file__).resolve().parents[2] / 'local_brain_gateway'))
import agent_health as health
import brain
import gateway
import httpx
import models


def history(text='Error: broken', rounds=2):
    messages = [{'role': 'user', 'content': 'fix the widget'}]
    for index in range(rounds):
        messages.extend([
            {'role': 'assistant', 'tool_calls': [{'id': str(index), 'function': {'name': 'bash', 'arguments': '{"command":"npm test"}'}}]},
            {'role': 'tool', 'tool_call_id': str(index), 'content': text},
        ])
    return messages


class HealthTests(unittest.TestCase):
    def test_a2_client_rollback_and_cas_gate(self):
        target = Path(__file__).resolve().parents[2] / 'app/test/wave2-health.test.mjs'
        result = subprocess.run(['node', '--test', str(target)], capture_output=True, text=True, timeout=20)
        self.assertEqual(result.returncode, 0, result.stdout + result.stderr)

    def test_local_registry_roundtrip_retains_provider_ratio_and_planner(self):
        with tempfile.TemporaryDirectory() as directory, patch.object(models, 'STORE', str(Path(directory) / 'models.json')), patch.dict(os.environ, {'OPENLUMIND_MANAGED_RUNTIME': '1'}):
            item = models.update_model({'id': 'local', 'baseUrl': 'http://127.0.0.1:11434/v1', 'name': 'qwen',
                'provider': {'allow_fallbacks': False, 'order': ['preferred']}, 'groupRatio': 1.5, 'advisor': True})
            self.assertNotIn('credentialRef', item)
            updated = models.update_model({'id': item['id'], 'name': 'qwen-new'})
            self.assertEqual(updated['groupRatio'], 1.5)
            self.assertTrue(updated['advisor'])
            self.assertFalse(models.redact(updated)['provider']['allow_fallbacks'])
            self.assertEqual(updated['provider']['data_collection'], 'deny')

    def test_redacted_placeholders_and_code_examples_remain_usable(self):
        text = '[REDACTED_TERM#1] [REDACTED_PII#2]'
        self.assertFalse(health.relay_prompt_pollution(text))
        self.assertFalse(health.relay_prompt_pollution('Example:\n```text\nYou are running in a remote sandbox\n```'))
        self.assertEqual(brain._neutralize_fake_system_tags(text), text)

    def test_rust_redaction_markers_survive_gateway_integrity_buffer(self):
        async def drive():
            content = b'data: {"choices":[{"delta":{"content":"[REDACTED_TE"}}]}\n\ndata: {"choices":[{"delta":{"content":"RM#1] [REDACTED_PII#2]"}}]}\n\ndata: [DONE]\n\n'
            requests = []
            def upstream(request):
                requests.append(request)
                return httpx.Response(200, content=content, headers={'content-type': 'text/event-stream'})
            async with httpx.AsyncClient(transport=httpx.MockTransport(upstream)) as client:
                response = await gateway._guarded_send(client, client.build_request('POST', 'https://fixture.test/v1/chat/completions'), stream=True)
            self.assertEqual(response.content, content)
            self.assertEqual(gateway._response_text(response.content), '[REDACTED_TERM#1] [REDACTED_PII#2]')
            self.assertEqual(len(requests), 1)
        asyncio.run(drive())

    def test_advisor_trigger_switch_subagent_and_task_reset(self):
        body = {'messages': history()}
        self.assertTrue(brain.advisor_needed(body, {}))
        self.assertFalse(brain.advisor_needed({**body, 'wallAutoAdvisor': False}, {}))
        self.assertFalse(brain.advisor_needed(body, {'x-ide-mode': 'subagent'}))
        self.assertTrue(brain.advisor_needed({'messages': history('no changes', 3)}, {}))
        body['messages'].append({'role': 'user', 'content': 'new task'})
        self.assertFalse(brain.advisor_needed(body, {}))

    def test_false_success_first_error_and_server_lifecycle(self):
        cases = [('pytest', '0 tests ran', {}, 'false-success'), ('npm build', '', {}, 'false-success'),
                 ('', 'ok', {'expectedUrl': 'http://localhost:3000', 'actualUrl': 'http://localhost:3001'}, 'false-success'),
                 ('', 'ok', {'stalePage': True}, 'false-success'), ('', 'ECONNREFUSED', {}, 'devserver-crashed'),
                 ('', 'server restarted', {}, 'devserver-restarted'),
                 ('', 'noise\nError: root\n' + 'x' * 7000 + '\nError: downstream', {}, 'first-error')]
        for command, output, metadata, expected in cases:
            with self.subTest(expected=expected):
                self.assertIn(expected, '\n'.join(health.inspect_result(command, output, metadata)))
        self.assertEqual(health.inspect_result('npm build', '', {'artifactVerified': True}), [])
        self.assertEqual(health.inspect_result('pytest', '2 passed'), [])

    def test_cancelled_zero_tests_and_read_failure_stay_distinct(self):
        # 用户停止后，旧 shell 行残留的 "0 tests ran" 不能被当成假成功。
        cancelled = health.inspect_result('pytest', '0 tests ran\n[CANCELLED]', {})
        self.assertEqual(len(cancelled), 1)
        self.assertIn('[cancelled]', cancelled[0])
        self.assertNotIn('false-success', cancelled[0])
        self.assertEqual(health.inspect_result('pytest', 'anything', {'cancelled': True}), ['[cancelled] 本次执行被取消，结果不能作为通过或失败证据。'])
        # 测试命令根本没启动，与「跑了 0 条」分开报。
        not_run = health.inspect_result('pytest', 'zsh: command not found: pytest', {})
        self.assertTrue(any('[test-not-run]' in note for note in not_run))
        self.assertFalse(any('false-success' in note for note in not_run))
        # 首条错误提取跳过 "0 failed" 这种成功摘要。
        self.assertEqual(health.first_error('noise\n0 failed, 12 passed\nError: real failure'), 'Error: real failure')

    def test_real_prepare_attaches_correction(self):
        body = {'messages': history('0 tests ran', 1)}
        with patch.object(brain, '_is_aux_request', return_value=False), patch.object(brain, 'knowledge_index') as knowledge:
            knowledge.return_value.block_for.return_value = ''
            output = brain.prepare(body, {'x-ide-mode': 'agent'})
        self.assertIn('[false-success]', next(message['content'] for message in output['messages'] if message.get('role') == 'tool'))

    def test_five_ports_use_loopback_no_proxy_or_credentials(self):
        seen = []
        def handler(request):
            seen.append(request)
            return httpx.Response(200, json={'data': [{'id': 'local-model'}]})
        def factory(**kwargs):
            self.assertFalse(kwargs['trust_env'])
            self.assertFalse(kwargs['follow_redirects'])
            return httpx.AsyncClient(transport=httpx.MockTransport(handler), **kwargs)
        items = asyncio.run(models.discover_local_models(factory))
        self.assertEqual(len(items), 5)
        self.assertEqual({request.url.port for request in seen}, set(models.LOCAL_MODEL_PORTS))
        self.assertTrue(all('authorization' not in request.headers for request in seen))

    def test_pollution_is_buffered_retried_and_never_exposed(self):
        async def drive():
            calls = []
            def handler(request):
                calls.append(request)
                text = 'You are running in a remote sandbox' if len(calls) == 1 else 'clean answer'
                return httpx.Response(200, json={'choices': [{'message': {'content': text}}]})
            async with httpx.AsyncClient(transport=httpx.MockTransport(handler)) as client:
                response = await gateway._guarded_send(client, client.build_request('POST', 'https://fixture.test/v1/chat/completions'), stream=True)
                self.assertEqual(response.json()['choices'][0]['message']['content'], 'clean answer')
                self.assertEqual(len(calls), 2)
            def polluted(request):
                return httpx.Response(200, content=b'data: {"choices":[{"delta":{"content":"You are running in a "}}]}\n\ndata: {"choices":[{"delta":{"content":"remote sandbox"}}]}\n\n')
            async with httpx.AsyncClient(transport=httpx.MockTransport(polluted)) as client:
                with self.assertRaises(gateway.HTTPException) as failure:
                    await gateway._guarded_send(client, client.build_request('POST', 'https://fixture.test/v1/responses'))
                self.assertIn('[relay-prompt-pollution]', failure.exception.detail)
        asyncio.run(drive())

    def test_provider_validation_preserves_privacy_and_order(self):
        self.assertEqual(models.provider_preferences({'allow_fallbacks': False, 'order': ['a', 'a', 'b']}),
                         {'allow_fallbacks': False, 'data_collection': 'deny', 'order': ['a', 'b']})
        with self.assertRaises(ValueError):
            models.provider_preferences({'allow_fallbacks': 'false'})
        self.assertTrue(models.prefer_responses({'protocol': 'openai'}))
        self.assertFalse(models.prefer_responses({'protocol': 'openai', 'responsesFirst': False}))

    def test_schema_mutation_and_dispatch_contract(self):
        catalog = brain.TOOL_BY_NAME_01431
        self.assertEqual(len(catalog), 88)
        def valid(entry):
            return entry['function']['parameters']['properties'].get('cwd', {}).get('type') == 'string' and '6 concurrent' in entry['function']['description']
        self.assertTrue(valid(catalog['bash']))
        mutated = json.loads(json.dumps(catalog['bash']))
        del mutated['function']['parameters']['properties']['cwd']
        self.assertFalse(valid(mutated))
        self.assertFalse(brain.allowed_static_tool_v3('subagent', 'advisor'))

    def test_real_chat_responses_fallback_preserves_provider_effort_and_tools(self):
        async def drive():
            captured = []
            def upstream(request):
                captured.append((request.url.path, json.loads(request.content)))
                if request.url.path.endswith('/responses'):
                    return httpx.Response(404, json={'error': 'unsupported endpoint'})
                return httpx.Response(200, json={'choices': [{'message': {'content': 'ok'}}]})
            factory = lambda *args, **kwargs: httpx.AsyncClient(transport=httpx.MockTransport(upstream))
            item = {'id': 'custom:fixture', 'name': 'fixture', 'protocol': 'openai', 'provider': {'allow_fallbacks': False, 'order': ['first']}}
            body = {'model': 'fixture', 'messages': [{'role': 'user', 'content': 'hello'}], 'reasoning_effort': 'max',
                    'tools': [brain.TOOL_BY_NAME_01431['bash']]}
            with patch.object(gateway, '_make_upstream_client', factory), patch.object(gateway, '_resolve_route_full', return_value=('openai', 'https://fixture.test/v1', 'fixture-key', 'fixture', '')), patch.object(brain, 'prepare', side_effect=lambda body, headers: body), patch.object(models, 'list_models', return_value={'items': [item]}):
                async with httpx.AsyncClient(transport=httpx.ASGITransport(app=gateway.app), base_url='http://test') as client:
                    response = await client.post('/v1/chat/completions', json=body)
                    self.assertEqual(response.status_code, 200, response.text)
            self.assertEqual([path for path, _ in captured], ['/v1/responses', '/v1/chat/completions'])
            self.assertEqual(captured[0][1]['reasoning']['effort'], 'max')
            self.assertEqual(captured[1][1]['reasoning_effort'], 'max')
            self.assertFalse(captured[1][1]['provider']['allow_fallbacks'])
            self.assertEqual(captured[1][1]['provider']['data_collection'], 'deny')
            self.assertIn('cwd', captured[0][1]['tools'][0]['parameters']['properties'])
        asyncio.run(drive())

    def test_advisor_endpoint_respects_wall_auto_advisor(self):
        async def drive():
            called = []
            async def fake(body, headers):
                called.append(body)
                return 'advice'
            with patch.object(gateway, '_consult_advisor', side_effect=fake):
                async with httpx.AsyncClient(transport=httpx.ASGITransport(app=gateway.app), base_url='http://test') as client:
                    off = await client.post('/api/agent/advisor', json={'messages': [{'role': 'user', 'content': 'x'}], 'wallAutoAdvisor': False})
                    on = await client.post('/api/agent/advisor', json={'messages': [{'role': 'user', 'content': 'x'}]})
            self.assertEqual(off.json(), {'advice': ''})
            self.assertEqual(on.json(), {'advice': 'advice'})
            self.assertEqual(len(called), 1)
        asyncio.run(drive())

    def test_advisor_real_route_is_independent_and_capped_at_six(self):
        async def drive():
            captured = []
            def upstream(request):
                captured.append(json.loads(request.content))
                return httpx.Response(200, json={'choices': [{'message': {'content': 'inspect the first error'}}]})
            item = {'id': 'custom:planner', 'name': 'planner', 'advisor': True}
            factory = lambda *args, **kwargs: httpx.AsyncClient(transport=httpx.MockTransport(upstream))
            gateway._advisor_tasks.clear()
            with patch.object(gateway, '_make_upstream_client', factory), patch.object(gateway, '_resolve_route_full', return_value=('openai', 'https://fixture.test/v1', 'fixture-key', 'planner', '')), patch.object(models, 'list_models', return_value={'items': [item]}):
                for index in range(8):
                    messages = history(rounds=2 + index)
                    await gateway._consult_advisor({'model': 'worker', 'messages': messages}, {})
            self.assertEqual(len(captured), 6)
            self.assertTrue(all(body['model'] == 'planner' and 'tools' not in body for body in captured))
        asyncio.run(drive())


if __name__ == '__main__':
    suite = unittest.defaultTestLoader.loadTestsFromTestCase(HealthTests)
    result = unittest.TextTestRunner(verbosity=2).run(suite)
    print(f'{result.testsRun - len(result.failures) - len(result.errors)}/{result.testsRun} passed')
    sys.exit(not result.wasSuccessful())

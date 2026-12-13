"""R03: inspect only the names reaching the isolated loopback provider."""
import sys
import unittest
from pathlib import Path

# Reuse the isolated managed gateway and real loopback transport, not its test methods.
sys.path.insert(0, str(Path(__file__).resolve().parents[1] / 'agent_policy'))
import test_policy as fixture
import brain
import tool_policy


class Catalog(unittest.IsolatedAsyncioTestCase):
    asyncSetUp = fixture.Policy.asyncSetUp

    async def test_policy_contract_unit(self):
        parse = brain._names
        plan = brain.allowed_static_tool_v3
        catalog = brain.active_tool_catalog
        body = {'tools': [{'type':'function','function':{'name':'write_file'}}]}
        self.assertEqual(tool_policy.select_tools(body, {'x-ide-tools':''}, 'agent', plan, parse, catalog), ([], []))
        self.assertNotIn('tools', body)
        body = {'tools': [{'type':'function','function':{'name':'write_file'}}]}
        tool_policy.restrict_aux(body, {'x-ide-mode':'plan'}, parse, plan)
        self.assertNotIn('tools', body)
        body = {'tools':[{'type':'function','function':{'name':f'x{i}'}} for i in range(220)]
                + [{'type':'function','function':{'name':'read_skill'}}]}
        tool_policy.prioritize(body, ['read_skill'])
        self.assertEqual(body['tools'][0]['function']['name'], 'read_skill')

    async def observed(self, i, names=None, mode='agent', existing=(), forced=None, **extra):
        headers = {'x-ide-mode': mode, **extra}
        if names is not None:
            headers['x-ide-tools'] = names
        body = {'model': f'm{i}', 'messages': [{'role': 'user', 'content': 'hello'}]}
        if i == 1:
            body = {'model': 'm1', 'input': 'hello'}
        if i == 2:
            body['max_tokens'] = 128
        if existing:
            body['tools'] = []
            for name in existing:
                fn = {'name': name, 'input_schema' if i == 2 else 'parameters': {'type': 'object'}}
                body['tools'].append(({'type': 'function', 'function': fn}, {'type': 'function', **fn}, fn)[i])
        if forced:
            body['tool_choice'] = ({'type':'function','function':{'name':forced}},
                                   {'type':'function','name':forced}, {'type':'tool','name':forced})[i]
        self.server.calls.clear()
        path = '/v1/' + fixture.PATHS[i]
        response = await self.client.post(path, json=body, headers=headers)
        self.assertEqual(response.status_code, 200)
        self.assertEqual([p for p, _ in self.server.calls], [path])
        tools = self.server.calls[0][1].get('tools') or []
        return [t.get('function', t)['name'] for t in tools]

    async def test_explicit_empty_is_not_omitted(self):
        for i in range(3):
            with self.subTest(wire=i):
                self.assertIn('read_file', await self.observed(i))
                self.assertEqual(len(await self.observed(i, '', existing=['read_skill'])), 0)

    async def test_client_and_static_tools_obey_mode(self):
        for i in range(3):
            with self.subTest(wire=i):
                names = await self.observed(i, 'read_file,write_file', 'plan', ['write_file'])
                self.assertIn('read_file', names)
                self.assertNotIn('write_file', names)
                self.assertIn('write_file', await self.observed(i, 'write_file', existing=['write_file']))

    async def test_forced_choice_obeys_mode(self):
        # 列表已过滤但仍指名调用写工具时，上游会收到自相矛盾的请求。
        for i in range(3):
            for aux in ('', 'title'):
                for choice in ('write_file', 'read_file'):
                    with self.subTest(wire=i, aux=aux, choice=choice):
                        names = await self.observed(i, 'read_file', 'plan', ['read_file', 'write_file'],
                                                    forced=choice, **{'x-ide-aux':aux})
                        self.assertEqual(names, ['read_file'])
                        actual = self.server.calls[0][1].get('tool_choice')
                        if choice == 'write_file':
                            self.assertIsNone(actual)
                        else:
                            self.assertEqual(actual.get('function', actual)['name'], 'read_file')

    async def test_full_budget_keeps_requested_tools(self):
        limit = brain.MAX_FINAL_TOOLS_PER_REQUEST
        existing = [f'fixture{n}' for n in range(limit)]
        for i in range(3):
            with self.subTest(wire=i):
                names = await self.observed(i, 'read_skill,read_skill@media', existing=existing)
                self.assertEqual(names.count('read_skill'), 1)
                self.assertIn('fixture0', names)
                self.assertEqual(len(names), limit)


if __name__ == '__main__':
    # 子用例失败可能多于方法数，按实际成功回调计数。
    class Counts(unittest.TextTestResult):
        passed = 0

        def addSuccess(self, test):
            super().addSuccess(test)
            self.passed += 1

    runner = unittest.TextTestRunner(stream=sys.stdout, resultclass=Counts)
    result = unittest.main(testRunner=runner, exit=False).result
    print(f'{result.passed}/{result.testsRun} passed')
    sys.exit(0 if result.wasSuccessful() and result.testsRun and result.passed == result.testsRun else 1)

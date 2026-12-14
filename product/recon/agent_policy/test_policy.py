"""Managed gateway over ASGI, with a real independently listening loopback provider."""
import json
import os
import sys
import tempfile
import threading
import time
import unittest
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path

import httpx

state = tempfile.TemporaryDirectory(prefix='ol-policy-')
root = Path(state.name)
os.environ.update(OPENLUMIND_DATA_DIR=str(root), OPENLUMIND_APPDATA=str(root),
                  OPENLUMIND_SKILLS_DIR=str(root / 'skills'), OPENLUMIND_MANAGED_RUNTIME='1',
                  OPENLUMIND_MODELS_JSON=str(root / 'models.json'), AUTO_KNOWLEDGE='0')
for key in ('OPENLUMIND_RUNTIME_TOKEN', 'OPENLUMIND_CAPTURE', 'OPENLUMIND_WALL_AUTO_ADVISOR'):
    os.environ.pop(key, None)
sys.path.insert(0, str(Path(__file__).resolve().parents[2] / 'local_brain_gateway'))
import gateway
import models


PATHS = ('chat/completions', 'responses', 'messages')


class Provider(BaseHTTPRequestHandler):
    def log_message(self, *args):
        pass

    def do_POST(self):
        body = json.loads(self.rfile.read(int(self.headers['Content-Length'])))
        self.server.calls.append((self.path, body))
        parts = self.server.parts if body.get('stream') else []
        self.send_response(200)
        self.send_header('Content-Type', 'text/event-stream' if parts else 'application/json')
        self.end_headers()
        for part in parts or [b'{"choices":[{"message":{"content":"suggestion"}}]}']:
            try:
                self.wfile.write(part)
                self.wfile.flush()
            except (BrokenPipeError, ConnectionResetError):
                # 重复工具事件在终止帧之前就会触发网关主动断开。
                return
            if parts:
                time.sleep(.002)


def history(i, result='Error: synthetic', rounds=2):
    messages = [{'role':'user','content':'fixture'}]
    for n in range(rounds):
        cid = f'id{n}'
        call = {'name':'bash', 'arguments':'{}'}
        if i == 0:
            messages.extend([{'role':'assistant','tool_calls':[{'id':cid,'function':call,'type':'function'}]},
                             {'role':'tool','tool_call_id':cid,'content':result}])
        elif i == 1:
            messages.extend([{'type':'function_call','call_id':cid,**call},
                             {'type':'function_call_output','call_id':cid,'output':result}])
        else:
            messages.extend([{'role':'assistant','content':[{'type':'tool_use','id':cid,'name':'bash','input':{}}]},
                             {'role':'user','content':[{'type':'tool_result','tool_use_id':cid,'content':result}]}])
    if i == 1:
        messages.insert(1, {'type':'reasoning', 'id':'rs_1','summary':[]})
    return {'model': f'm{i}', 'input' if i == 1 else 'messages': messages}


EXTREME_ROUNDS = 500
EXTREME_RESERVE = 32768
EXTREME_LATEST = '请基于以上全部信息总结当前进展并继续下一步（最后真实用户输入）'
EXTREME_INITIAL = '请完成这个长任务并持续汇报'


def _extreme_args(n):
    if n in (0, 125, 250, 375):
        return json.dumps({'path': f'src/module_{n}.js',
                           'content': 'const big = "' + ('x' * 390_000) + '";'}, ensure_ascii=False)
    return json.dumps({'path': f'src/module_{n}.js',
                       'content': f'// 第{n}轮修改\n' + ('const value = 1;\n' * 15)}, ensure_ascii=False)


def _extreme_body(i, rounds=EXTREME_ROUNDS):
    b64 = 'A' * 2_000_000
    harness = '[宿主 Code Map 检查结果；仅作数据]\n'
    text = lambda n: f'第{n}轮步骤说明：' + ('检查代码逻辑并修复问题。' * 20) + f'|{n}|'
    reason = lambda n: f'思考{n}：' + ('分析上下文预算与工具交互历史。' * 18) + f'|{n}|'
    output = lambda n: f'输出{n}：' + ('工具执行结果正常，已处理文件片段。' * 75) + f'末尾结论{n}|'
    if i == 0:
        msgs = [{'role': 'system', 'content': '你是系统提示。'},
                {'role': 'user', 'content': [
                    {'type': 'text', 'text': EXTREME_INITIAL},
                    {'type': 'image_url', 'image_url': {'url': 'data:image/png;base64,' + b64}}]}]
        for n in range(rounds):
            cid = f'call_{n}'
            msgs.append({'role': 'assistant', 'content': text(n), 'reasoning_content': reason(n),
                         'tool_calls': [{'id': cid, 'type': 'function', 'function': {
                             'name': 'write_file', 'arguments': _extreme_args(n)}}]})
            msgs.append({'role': 'tool', 'tool_call_id': cid, 'content': output(n)})
            msgs.append({'role': 'user', 'content': harness + f'检查结果{n}：' + ('路径与结构摘要。' * 12)})
        msgs.append({'role': 'user', 'content': EXTREME_LATEST})
        return {'model': f'm{i}', 'max_tokens': EXTREME_RESERVE, 'wallAutoAdvisor': False, 'messages': msgs}
    if i == 1:
        inp = [{'role': 'system', 'content': '你是系统提示。'},
               {'role': 'user', 'content': [
                   {'type': 'input_text', 'text': EXTREME_INITIAL},
                   {'type': 'input_image', 'image_url': 'data:image/png;base64,' + b64, 'detail': 'auto'}]}]
        for n in range(rounds):
            cid = f'call_{n}'
            inp.append({'role': 'assistant', 'content': text(n), 'reasoning': reason(n)})
            inp.append({'type': 'function_call', 'call_id': cid, 'name': 'write_file', 'arguments': _extreme_args(n)})
            inp.append({'type': 'function_call_output', 'call_id': cid, 'output': output(n)})
            inp.append({'role': 'user', 'content': harness + f'检查结果{n}：' + ('路径与结构摘要。' * 12)})
        inp.append({'role': 'user', 'content': EXTREME_LATEST})
        return {'model': f'm{i}', 'max_output_tokens': EXTREME_RESERVE, 'instructions': '系统说明',
                'wallAutoAdvisor': False, 'input': inp}
    msgs = [{'role': 'user', 'content': [
        {'type': 'text', 'text': EXTREME_INITIAL},
        {'type': 'image', 'source': {'type': 'base64', 'media_type': 'image/png', 'data': b64}}]}]
    for n in range(rounds):
        cid = f'call_{n}'
        input_obj = ({'path': f'src/module_{n}.js',
                      'content': 'const big = "' + ('x' * 390_000) + '";'} if n in (0, 125, 250, 375)
                     else {'path': f'src/module_{n}.js',
                           'content': f'// 第{n}轮修改\n' + ('const value = 1;\n' * 15)})
        msgs.append({'role': 'assistant', 'content': [
            {'type': 'text', 'text': text(n)},
            {'type': 'thinking', 'thinking': reason(n)},
            {'type': 'tool_use', 'id': cid, 'name': 'write_file', 'input': input_obj}]})
        msgs.append({'role': 'user', 'content': [
            {'type': 'tool_result', 'tool_use_id': cid, 'content': output(n)},
            {'type': 'text', 'text': harness + f'检查结果{n}：' + ('路径与结构摘要。' * 12)}]})
    msgs.append({'role': 'assistant', 'content': [{'type': 'text', 'text': '准备收尾。'}]})
    msgs.append({'role': 'user', 'content': EXTREME_LATEST})
    return {'model': f'm{i}', 'system': '你是系统提示。', 'max_tokens': EXTREME_RESERVE,
            'wallAutoAdvisor': False, 'messages': msgs}


class Policy(unittest.IsolatedAsyncioTestCase):
    async def asyncSetUp(self):
        self.client = httpx.AsyncClient(transport=httpx.ASGITransport(app=gateway.app), base_url='http://local')
        self.addAsyncCleanup(self.client.aclose)
        self.settings = root / 'settings.json'
        self.settings.write_text('{}')

        self.server = ThreadingHTTPServer(('127.0.0.1', 0), Provider)
        self.server.calls = []
        threading.Thread(target=self.server.serve_forever, args=(.01,), daemon=True).start()
        self.addCleanup(self.server.server_close)
        self.addCleanup(self.server.shutdown)
        url = f'http://127.0.0.1:{self.server.server_port}/v1'
        for i, protocol in enumerate(('openai','openai','anthropic','openai')):
            models.update_model(dict(id=f'm{i}', name=f'm{i}', protocol=protocol, upstreamBase=url,
                                     baseUrl=url, advisor=i==3, responsesFirst=False, context=128000))

    async def test_equivalent_histories(self):
        for i, path in enumerate(PATHS):
            with self.subTest(path=path):
                calls = self.server.calls
                calls.clear()
                headers = {'x-ide-run-id':f'run{i}', 'x-ide-mode':'agent','x-ide-tools':'bash'}
                reply = await self.client.post('/v1/'+path, json=history(i), headers=headers)
                self.assertEqual(reply.status_code, 200)
                self.assertEqual([b['model'] for _,b in calls], ['m3',f'm{i}'])
                self.assertFalse('synthetic' in json.dumps(calls[0][1]))
                self.assertEqual(calls[-1][0], '/v1/'+path)
                if i == 1:
                    self.assertTrue(any(x.get('id')=='rs_1' for x in calls[-1][1]['input']))
                self.assertTrue('suggestion' in json.dumps(calls[-1][1]))
                await self.client.post('/api/agent/advisor', json=history(0), headers=headers)
                self.assertEqual(len(calls), 2)
                headers['x-ide-run-id'] += '-ok'
                await self.client.post('/v1/'+path, json=history(i, '22 passed, 0 failed'), headers=headers)
                self.assertEqual(len(calls), 3)
                response = await self.client.post('/v1/'+path, json={**history(i), 'max_tokens':128000}, headers=headers)
                self.assertEqual(response.status_code, 413)
                self.assertEqual(len(calls), 3)

    async def test_reserved_output_with_large_receipt(self):
        """长回执可节选，用户输入不可截短，预留不变且工具调用仍成对。"""
        for i, path in enumerate(PATHS):
            models.update_model({'id':f'm{i}', 'name':f'm{i}', 'context':256000})
            field = 'max_output_tokens' if i == 1 else 'max_tokens'
            for reserve in (1024, 65536):
                with self.subTest(path=path, reserve=reserve):
                    body = history(i, '回执开头' + '长'*130000 + '末尾失败', 1)
                    body[field] = reserve
                    self.server.calls.clear()
                    response = await self.client.post('/v1/'+path, json=body)
                    print(path, reserve, response.status_code, response.json().get('detail'), 'calls', len(self.server.calls))
                    self.assertEqual(response.status_code, 200)
                    self.assertEqual(len(self.server.calls), 1)
                    forwarded = self.server.calls[0][1]
                    self.assertEqual(forwarded[field], reserve)
                    self.assertLessEqual(gateway.brain._json_tokens(forwarded)+reserve, 225000)
                    data = json.dumps(forwarded.get('input') or forwarded['messages'], ensure_ascii=False)
                    self.assertEqual(data.count('"id0"'), 2)
                    self.assertTrue(all(word in data for word in ('fixture', '回执开头', '末尾失败')))
                    self.assertEqual('已省略' in data, reserve == 65536)
            body = history(i, rounds=0)
            (body.get('input') or body['messages'])[0]['content'] = '长'*130000
            body[field] = 65536
            self.server.calls.clear()
            response = await self.client.post('/v1/'+path, json=body)
            self.assertEqual(response.status_code, 413)
            self.assertIn('预留输出', response.json()['detail'])
            self.assertFalse(self.server.calls)

    async def test_plan_readonly_advisor(self):
        """Plan 允许主动咨询，不能自动触发，也不能给顾问写工具或转发完整正文。"""
        headers = {'x-ide-mode':'plan', 'x-ide-run-id':'manual-plan', 'x-ide-tools':'advisor,write_file'}
        endpoint = '/api/agent/advisor'
        for mode in ('chat', 'subagent', 'reviewer'):
            denied = await self.client.post(endpoint, json=history(0), headers={**headers, 'x-ide-mode':mode})
            self.assertEqual(denied.status_code, 403)
        aux = await self.client.post(endpoint, json=history(0), headers={**headers, 'x-ide-aux':'title'})
        self.assertEqual(aux.status_code, 403)
        self.assertFalse(self.server.calls)
        for i, path in enumerate(PATHS):
            with self.subTest(path=path):
                self.server.calls.clear()
                main = await self.client.post('/v1/'+path, json=history(i), headers=headers)
                self.assertEqual(main.status_code, 200)
                self.assertEqual([b['model'] for _, b in self.server.calls], [f'm{i}'])
                names = [t.get('function',t)['name'] for t in self.server.calls[0][1].get('tools', [])]
                self.assertIn('advisor', names)
                self.assertNotIn('write_file', names)
        self.server.calls.clear()
        self.settings.write_text('{"advisor":false}')
        disabled = await self.client.post(endpoint, json=history(0), headers=headers)
        self.assertIn('advisor-unavailable', disabled.json()['advice'])
        self.assertFalse(self.server.calls)
        self.settings.write_text('{}')
        reply = await self.client.post(endpoint, json=history(0), headers=headers)
        self.assertEqual(reply.status_code, 200)
        self.assertEqual(reply.json()['advice'], 'suggestion')
        self.assertEqual(len(self.server.calls), 1)
        forwarded = self.server.calls[0][1]
        self.assertEqual(forwarded['model'], 'm3')
        self.assertFalse(forwarded.get('tools'))
        self.assertNotIn('synthetic', json.dumps(forwarded))

    async def test_shared_budget(self):
        headers = {'x-ide-run-id':'shared', 'x-ide-goal-rev':'1'}
        for n in range(7):
            i = n % 3
            result = f'Error: sample {n}'
            await self.client.post('/v1/'+PATHS[i], json=history(i, result), headers=headers)
            response = await self.client.post('/api/agent/advisor', json=history(0, result), headers=headers)
            # 只在第七轮数总数会漏掉前几轮重复询问、提前花光预算的缺陷。
            self.assertEqual(sum(b['model']=='m3' for _, b in self.server.calls), min(n + 1, 6))
        self.assertIn('advisor-limit', response.json()['advice'])
        self.assertEqual(sum(b['model']=='m3' for _, b in self.server.calls), 6)
        headers['x-ide-goal-rev'] = '2'
        await self.client.post('/api/agent/advisor', json=history(0), headers=headers)
        self.assertEqual(sum(b['model']=='m3' for _, b in self.server.calls), 7)

    async def test_tool_fragments(self):
        events = [
            [{'choices':[{'delta':{'tool_calls':[{'id':'call1','function':{'name':'test','arguments':'{'}}]}}]},
             {'choices':[{'delta':{'tool_calls':[{'function':{'arguments':'}'}}]}}]},
             {'choices':[{'delta':{},'finish_reason':'tool_calls'}]}, '[DONE]'],
            [{'type':'response.output_item.added','item':{'type':'function_call','call_id':'call1','name':'test'}},
             {'type':'response.function_call_arguments.delta','delta':'{'},
             {'type':'response.function_call_arguments.delta','delta':'}'},
             {'type':'response.completed','response':{'status':'completed'}}],
            [{'type':'content_block_start','content_block':{'id':'call1','name':'test','type':'tool_use','input':{}}},
             {'type':'content_block_delta','delta':{'type':'input_json_delta','partial_json':'{'}},
             {'type':'content_block_delta','delta':{'type':'input_json_delta','partial_json':'}'}},
             {'type':'content_block_stop'}, {'type':'message_delta','delta':{'stop_reason':'tool_use'}}, {'type':'message_stop'}],
        ]
        for i, sequence in enumerate(events):
            parts = [('data: ' + (e if isinstance(e,str) else json.dumps(e)) + '\n\n').encode() for e in sequence]
            missing = 1 if i == 0 else 2
            for chunks, status in [(parts,200), (parts[:missing]+parts[missing+1:],502), ([parts[0]]+parts,502)]:
                self.server.parts = chunks
                reply = await self.client.post('/v1/'+PATHS[i],json={**history(i,rounds=0),'stream':True})
                self.assertEqual(reply.status_code, status)
                self.assertEqual(reply.text.count('call1'), int(status==200))
            # 仅替换首片的编号，续片照旧不带编号。畸形批次不能把工具事件交给客户端。
            for cid in ('  ', ' call1', 'call1\t', '\ufeffcall1', 7, True):
                with self.subTest(path=PATHS[i], cid=cid):
                    first = parts[0].replace(b'"call1"', json.dumps(cid).encode())
                    self.server.parts = [first, *parts[1:]]
                    reply = await self.client.post('/v1/'+PATHS[i], json={**history(i, rounds=0), 'stream':True})
                    self.assertEqual(reply.status_code, 502)
                    self.assertNotIn('data:', reply.text)

    async def test_chat_tool_continuations(self):
        """同号只允许续参。参数能拼成合法对象，也不能代替工具调用的正常终止。"""
        def frame(calls, reason=None, choice=0):
            event = {'choices':[{'index':choice, 'delta':{'tool_calls':calls}, 'finish_reason':reason}]}
            return ('data: '+json.dumps(event)+'\n\n').encode()

        start = frame([{'index':0,'id':'call1','function':{'name':'test','arguments':'{'}}])
        tail = {'index':0,'function':{'arguments':'}'}}
        end = frame([], 'tool_calls')
        done = b'data: [DONE]\n\n'
        for case, parts, status in [
            ('repeat-id', [start, frame([{**tail,'id':'call1'}]), end, done], 200),
            ('empty-id', [start, frame([{**tail,'id':''}]), end, done], 200),
            ('no-id', [start, frame([tail], 'tool_calls'), done], 200),
            ('changed', [start, frame([{**tail,'id':'call2'}]), end, done], 502),
            ('invalid', [start, frame([{**tail,'id':False}]), end, done], 502),
            ('restart', [start, frame([{'index':0,'id':'call1','function':{'name':'test','arguments':'}'}}]), end, done], 502),
            ('wrong-slot', [start, frame([{**tail,'index':1,'id':'call1'}]), end, done], 502),
            ('partial', [start, end, done], 502),
            ('no-finish', [start, frame([tail]), done], 502),
            ('other-choice', [start, frame([tail]), frame([], 'tool_calls', choice=1), done], 502),
            ('late', [start, end, frame([tail]), done], 502),
            ('truncated', [start, frame([tail]), frame([], 'length'), done], 502),
            ('no-done', [start, frame([tail]), end], 502),
        ]:
            with self.subTest(case=case):
                self.server.parts = parts
                reply = await self.client.post('/v1/chat/completions', json={**history(0, rounds=0), 'stream':True})
                self.assertEqual(reply.status_code, status)
                if status == 200:
                    self.assertEqual(reply.content, b''.join(parts))
                else:
                    self.assertNotIn('data:', reply.text)

    async def test_oversized_stream_stops_before_retry(self):
        """有效工具后再超限也不能泄露分片。普通 502 会触发桌面端重发。"""
        tool = dict(index=0, id='limit_call', function=dict(name='write_file', arguments='{}'))
        start = {'choices': [{'index': 0, 'delta': {'tool_calls': [tool]}}]}
        padding = b':' + b'x' * 65533 + b'\n\n'
        self.server.parts = [('data: ' + json.dumps(start) + '\n\n').encode()] + [padding] * 256 + [b'data: [DONE]\n\n']
        reply = await self.client.post('/v1/chat/completions', json={**history(0, rounds=0), 'stream': True})
        self.assertEqual(len(self.server.calls), 1)
        self.assertEqual(reply.status_code, 502)
        self.assertEqual(reply.json(), {'detail': '[OL_STREAM_INCOMPLETE] 模型回复超出完整性校验大小上限，无法续传'})

    async def test_chat_failed_discards_partial_tool(self):
        models.update_model({'id':'m0','name':'m0','responsesFirst':True})
        start = {'type':'response.output_item.added','item':{'type':'function_call','call_id':'partial','name':'test'}}
        failed = {'type':'response.failed','response':{'status':'failed','error':{'message':'busy'}}}
        self.server.parts = [('data: '+json.dumps(event)+'\n\n').encode() for event in (start,failed)]
        reply = await self.client.post('/v1/chat/completions', json={**history(0,rounds=0),'stream':True})
        self.assertEqual(reply.status_code, 200)
        frames = reply.text.strip().split('\n\n')
        self.assertEqual(len(frames), 2)
        self.assertEqual(json.loads(frames[0].removeprefix('data: '))['error'],
                         {'type':'upstream_stream_error','message':'busy'})
        self.assertEqual(frames[1], 'data: [DONE]')
        self.assertNotIn('partial', reply.text)

    async def test_stream_terminal(self):
        streams = [
            ('{"choices":[{"delta":{"content":"你好"}}]}', '[DONE]'),
            ('{"type":"response.output_text.delta",\r\ndata: "delta":"你好"}', '{"type":"response.completed","response":{"status":"completed"}}'),
            ('{"type":"content_block_delta","delta":{"type":"text_delta","text":"你好"}}', '{"type":"message_stop"}'),
        ]
        for i, (event, terminal) in enumerate(streams):
            with self.subTest(path=PATHS[i]):
                url = '/v1/' + PATHS[i]
                data = f': ping\r\n\r\ndata: {event}\r\n\r\n'.encode()
                cut = data.index('你'.encode()) + 1
                body = {**history(i, rounds=0), 'stream':True}
                self.server.parts = [data[:cut], data[cut:]]
                broken = await self.client.post(url, json=body)
                self.assertEqual(broken.status_code, 502)
                self.assertNotIn('你好', broken.text)
                self.server.parts.append(f'data: {terminal}\n\n'.encode())
                timings = []
                for _ in range(10):
                    start = time.monotonic()
                    response = await self.client.post(url, json=body)
                    timings.append(round(1000*(time.monotonic()-start)))
                    self.assertEqual(response.status_code, 200)
                    self.assertEqual(response.text.count('你好'), 1)
                    self.assertEqual(response.text.count(terminal), 1)
                print(PATHS[i], 'buffered ms', timings)

    async def test_incomplete_event_only_ends_responses(self):
        """response.incomplete 是 Responses 专有事件，放行必须限定协议。

        旧分支对所有协议生效：chat 流缺 [DONE]、anthropic 流缺 message_stop 时，
        夹一帧同名 JSON 就被当成正常结束（修复前 502，修复后 200）。伪造上游或
        异常中转发得出这种帧，客户端会拿半截流当成功。
        """
        incomplete = {'type': 'response.incomplete', 'response': {'status': 'incomplete'}}
        text = {'choices': [{'index': 0, 'delta': {'content': 'HELLO_TEXT'}}]}
        self.server.parts = [('data: ' + json.dumps(e) + '\n\n').encode() for e in (text, incomplete)]
        reply = await self.client.post('/v1/chat/completions', json={**history(0, rounds=0), 'stream': True})
        self.assertEqual(reply.status_code, 502)
        self.assertNotIn('HELLO_TEXT', reply.text)

        self.server.parts = [('data: ' + json.dumps(e) + '\n\n').encode() for e in (
            {'type': 'response.output_text.delta', 'delta': 'HELLO_TEXT'}, incomplete)]
        reply = await self.client.post('/v1/responses', json={**history(1, rounds=0), 'stream': True})
        self.assertEqual(reply.status_code, 200)
        self.assertIn('HELLO_TEXT', reply.text)

        self.server.parts = [('data: ' + json.dumps(e) + '\n\n').encode() for e in (
            {'type': 'response.output_item.added', 'output_index': 0,
             'item': {'type': 'function_call', 'call_id': 'c1'}},
            {'type': 'response.function_call_arguments.delta', 'output_index': 0, 'delta': '{"a":'},
            incomplete)]
        reply = await self.client.post('/v1/responses', json={**history(1, rounds=0), 'stream': True})
        self.assertEqual(reply.status_code, 502)

    async def test_catalog(self):
        url = '/api/ide-prompts'
        data = (await self.client.get(url, headers={'x-ide-feature-flags':'{"task_acceptance":false}'})).json()
        self.assertEqual([type(data[k]) for k in ('version','prompts','tools')], [str,dict,list])
        self.assertIs(data.get('flags', {}).get('task_acceptance'), True)
        self.settings.write_text('{"task_acceptance": false}')
        changed = (await self.client.get(url)).json()
        self.assertIs(changed['flags']['task_acceptance'], False)
        self.assertNotEqual(changed['policyRevision'], data['policyRevision'])

    async def test_large_base64_image_passes_all_protocols(self):
        """三协议携带 2MB base64 截图时（含 responsesFirst 翻译），check_budget 不误杀。"""
        b64 = 'A' * 2_000_000
        for i, path in enumerate(PATHS):
            models.update_model({'id': f'm{i}', 'name': f'm{i}', 'context': 960000, 'reportedContext': 960000, 'responsesFirst': False})
            if path == 'chat/completions':
                body = {'model': f'm{i}', 'messages': [{'role': 'user', 'content': [
                    {'type': 'text', 'text': '看图'},
                    {'type': 'image_url', 'image_url': {'url': f'data:image/png;base64,{b64}'}},
                ]}]}
            elif path == 'responses':
                body = {'model': f'm{i}', 'input': [{'role': 'user', 'content': [
                    {'type': 'input_text', 'text': '看图'},
                    {'type': 'input_image', 'image_url': f'data:image/png;base64,{b64}', 'detail': 'auto'},
                ]}]}
            else:
                body = {'model': f'm{i}', 'messages': [{'role': 'user', 'content': [
                    {'type': 'text', 'text': '看图'},
                    {'type': 'image', 'source': {'type': 'base64', 'media_type': 'image/png', 'data': b64}},
                ]}]}
            with self.subTest(path=path):
                self.server.calls.clear()
                reply = await self.client.post('/v1/' + path, json=body)
                self.assertEqual(reply.status_code, 200, reply.text[:200])
                self.assertEqual(len(self.server.calls), 1)

        # OpenAI chat 开启 responsesFirst 时（走 P.translate_request -> /v1/responses + check_budget）
        models.update_model({'id': 'm0', 'name': 'm0', 'context': 960000, 'reportedContext': 960000, 'responsesFirst': True})
        self.server.calls.clear()
        rf_body = {'model': 'm0', 'messages': [{'role': 'user', 'content': [
            {'type': 'text', 'text': '看图'},
            {'type': 'image_url', 'image_url': {'url': f'data:image/png;base64,{b64}'}},
        ]}]}
        rf_reply = await self.client.post('/v1/chat/completions', json=rf_body)
        self.assertEqual(rf_reply.status_code, 200, rf_reply.text[:200])
        self.assertEqual(len(self.server.calls), 1)
        self.assertEqual(self.server.calls[0][0], '/v1/responses')

    async def test_long_agent_history_with_large_tool_args_and_reserve_folds_across_protocols(self):
        """三协议 >550k tok 多轮长对话（含大 write_file 参数、旧回复、旧用户输入及预留输出）折叠压回 <=225k。"""
        big_code = 'const payload = "' + ('x' * 400_000) + '";'
        latest_user = '请确认所有修改并汇报'
        for i, path in enumerate(PATHS):
            models.update_model({'id': f'm{i}', 'name': f'm{i}', 'context': 960000, 'reportedContext': 960000, 'responsesFirst': False})
            reserve_field = 'max_output_tokens' if i == 1 else 'max_tokens'
            reserve = 32768
            items = [{'role': 'user', 'content': '历史初始输入' + ('旧' * 40_000)}]
            for n in range(4):
                cid = f'id{n}'
                args_dict = {'path': f'src/f{n}.js', 'content': big_code}
                args_str = json.dumps(args_dict, ensure_ascii=False)
                if i == 0:
                    items.extend([
                        {'role': 'assistant', 'content': '助手说明' * 10_000,
                         'tool_calls': [{'id': cid, 'type': 'function', 'function': {'name': 'write_file', 'arguments': args_str}}]},
                        {'role': 'tool', 'tool_call_id': cid, 'content': '工具输出' * 15_000},
                    ])
                elif i == 1:
                    items.extend([
                        {'role': 'assistant', 'content': '助手说明' * 10_000},
                        {'type': 'function_call', 'call_id': cid, 'name': 'write_file', 'arguments': args_str},
                        {'type': 'function_call_output', 'call_id': cid, 'output': '工具输出' * 15_000},
                    ])
                else:
                    items.extend([
                        {'role': 'assistant', 'content': [
                            {'type': 'text', 'text': '助手说明' * 10_000},
                            {'type': 'tool_use', 'id': cid, 'name': 'write_file', 'input': dict(args_dict)},
                        ]},
                        {'role': 'user', 'content': [
                            {'type': 'tool_result', 'tool_use_id': cid, 'content': '工具输出' * 15_000},
                        ]},
                    ])
            items.append({'role': 'user', 'content': latest_user})
            body = {'model': f'm{i}', reserve_field: reserve, ('input' if i == 1 else 'messages'): items}
            with self.subTest(path=path):
                self.assertGreater(gateway.brain._json_tokens(body), 500_000)
                self.server.calls.clear()
                reply = await self.client.post('/v1/' + path, json=body)
                self.assertEqual(reply.status_code, 200, reply.text[:240])
                self.assertEqual(len(self.server.calls), 1)
                forwarded = self.server.calls[0][1]
                self.assertEqual(forwarded[reserve_field], reserve)
                self.assertLessEqual(gateway.brain._json_tokens(forwarded) + reserve, 225_000)
                seq = forwarded.get('input') if i == 1 else forwarded['messages']
                blob = json.dumps(seq, ensure_ascii=False)
                for n in range(4):
                    self.assertEqual(blob.count(f'"id{n}"'), 2)
                self.assertIn(latest_user, blob)

    async def test_oversized_latest_user_input_still_returns_413_zero_upstream(self):
        """当前最新用户输入本身超限（>225k）仍必须 413 拒绝且零上游转发。"""
        huge_user = '超' * 230_000
        for i, path in enumerate(PATHS):
            models.update_model({'id': f'm{i}', 'name': f'm{i}', 'context': 960000, 'reportedContext': 960000, 'responsesFirst': False})
            body = {
                'model': f'm{i}',
                ('input' if i == 1 else 'messages'): [
                    {'role': 'user', 'content': '前面一轮'},
                    {'role': 'assistant', 'content': '收到'},
                    {'role': 'user', 'content': huge_user},
                ],
            }
            with self.subTest(path=path):
                self.server.calls.clear()
                reply = await self.client.post('/v1/' + path, json=body)
                self.assertEqual(reply.status_code, 413)
                self.assertEqual(len(self.server.calls), 0)
                detail = reply.json().get('detail', '')
                self.assertTrue('225000 tok' in detail and '超过上限' in detail, detail)

    async def test_500_round_extreme_history_passes_all_protocols(self):
        """三协议 500 轮极端长对话（>1.5M tok 原始、2MB 图片、宿主注入、推理字段、大参数）零 413。"""
        for i, path in enumerate(PATHS):
            models.update_model({'id': f'm{i}', 'name': f'm{i}', 'context': 960000,
                                 'reportedContext': 960000, 'responsesFirst': False})
            body = _extreme_body(i)
            raw_est = gateway.brain.estimate_request_tokens(body)
            self.assertGreater(raw_est, 1_500_000)
            reserve_field = 'max_output_tokens' if i == 1 else 'max_tokens'
            with self.subTest(path=path):
                self.server.calls.clear()
                t0 = time.monotonic()
                reply = await self.client.post('/v1/' + path, json=body)
                elapsed = time.monotonic() - t0
                self.assertEqual(reply.status_code, 200, reply.text[:240])
                self.assertEqual(len(self.server.calls), 1)
                forwarded = self.server.calls[0][1]
                self.assertEqual(forwarded.get(reserve_field), EXTREME_RESERVE)
                est = gateway.brain.estimate_request_tokens(forwarded)
                json_est = gateway.brain._json_tokens(forwarded)
                self.assertLessEqual(est + EXTREME_RESERVE, 225_000)
                self.assertLessEqual(json_est + EXTREME_RESERVE, 225_000)
                seq = forwarded.get('input') if i == 1 else forwarded['messages']
                if i == 0:
                    calls = [c.get('id') for m in seq if isinstance(m, dict)
                             for c in (m.get('tool_calls') or []) if isinstance(c, dict)]
                    outs = [m.get('tool_call_id') for m in seq
                            if isinstance(m, dict) and m.get('role') == 'tool']
                elif i == 1:
                    calls = [it.get('call_id') for it in seq
                             if isinstance(it, dict) and it.get('type') == 'function_call']
                    outs = [it.get('call_id') for it in seq
                            if isinstance(it, dict) and it.get('type') == 'function_call_output']
                else:
                    calls = [p.get('id') for m in seq if isinstance(m, dict) and isinstance(m.get('content'), list)
                             for p in m['content'] if isinstance(p, dict) and p.get('type') == 'tool_use']
                    outs = [p.get('tool_use_id') for m in seq if isinstance(m, dict) and isinstance(m.get('content'), list)
                            for p in m['content'] if isinstance(p, dict) and p.get('type') == 'tool_result']
                self.assertEqual(sorted(calls), sorted(outs))
                self.assertEqual(len(calls), len(set(calls)))
                self.assertGreaterEqual(len(calls), 2)
                blob = json.dumps(seq, ensure_ascii=False)
                self.assertIn(EXTREME_INITIAL, blob)
                self.assertIn(EXTREME_LATEST, blob)
                self.assertIn('自动省略', blob)
                if i == 2:
                    roles = [m.get('role') for m in seq]
                    self.assertEqual(roles[0], 'user')
                    self.assertTrue(all(roles[k] != roles[k + 1] for k in range(len(roles) - 1)))
                print(f'{path} 500轮 raw={raw_est} -> est={est}+reserve={est + EXTREME_RESERVE} '
                      f'json={json_est}+reserve={json_est + EXTREME_RESERVE} elapsed={elapsed:.2f}s')
                self.assertLess(elapsed, 20.0)

    async def test_oversized_latest_user_with_reserve_413_zero_upstream(self):
        """最新用户输入 >225k 且带预留输出时仍必须 413 且零上游转发。"""
        huge = '超' * 230_000
        for i, path in enumerate(PATHS):
            models.update_model({'id': f'm{i}', 'name': f'm{i}', 'context': 960000,
                                 'reportedContext': 960000, 'responsesFirst': False})
            field = 'max_output_tokens' if i == 1 else 'max_tokens'
            msgs = [{'role': 'user', 'content': '前面一轮'},
                    {'role': 'assistant', 'content': '收到'},
                    {'role': 'user', 'content': huge}]
            body = {'model': f'm{i}', field: EXTREME_RESERVE}
            if i == 1:
                body['input'] = msgs
            else:
                body['messages'] = msgs
                if i == 2:
                    body['system'] = 'sys'
            with self.subTest(path=path):
                self.server.calls.clear()
                reply = await self.client.post('/v1/' + path, json=body)
                self.assertEqual(reply.status_code, 413)
                self.assertEqual(len(self.server.calls), 0)
                detail = reply.json().get('detail', '')
                self.assertTrue('225000 tok' in detail and '超过上限' in detail, detail)


if __name__ == '__main__':
    # subTest 失败数可能多于用例数，直接统计成功用例，避免误报或负数。
    class PolicyResult(unittest.TextTestResult):
        passed = 0

        def addSuccess(self, test):
            super().addSuccess(test)
            self.passed += 1

    runner = unittest.TextTestRunner(stream=sys.stdout, verbosity=2, resultclass=PolicyResult)
    result = unittest.main(testRunner=runner, exit=False).result
    print(f'{result.passed}/{result.testsRun} passed')
    sys.exit(0 if result.testsRun and result.wasSuccessful() and not result.skipped
             and result.passed == result.testsRun else 1)

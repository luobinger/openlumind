#!/usr/bin/env python3
"""对抗性测试（网关侧）：验证 2026-12-13 对 F-01 / F-04 的修复。

F-01：知识/上下文注入落在对话中间时，回填不得错位、不得丢 reasoning、不得丢工具输出。
F-04：流结束方式——纯文字被截断放行，有未完成工具调用的截断仍报错。

只读：隔离 HOME 到临时目录，不改工作区。用产品自己的 brain.prepare_responses 与
recon/agent_policy/test_policy.py 的 ASGI 夹具（假上游、随机端口）。
"""
import asyncio
import importlib.util
import json
import os
import sys
import tempfile
import unittest
from pathlib import Path

REPO = Path('/Users/luobinger/projects/10.openlumind')
GW = REPO / 'product/local_brain_gateway'
_home = tempfile.mkdtemp(prefix='olfix-adv-')
# HOME 在 shell 里总是已存在，setdefault 不会覆盖：必须直接赋值，否则脚本会读真实
# 的 ~/.openlumind/skills 与用户应用支持目录，隔离就是假的。
os.environ['HOME'] = _home
os.environ['OPENLUMIND_DATA_DIR'] = _home + '/data'
sys.path.insert(0, str(GW))
sys.path.insert(0, str(REPO / 'product/recon/protocol'))

import brain  # noqa: E402

FAILS = []


def check(label, cond, detail=''):
    detail = (detail[:200] + '…') if len(detail) > 200 else detail
    print(f'[{"PASS" if cond else "FAIL"}] {label}{("  " + detail) if detail else ""}')
    if not cond:
        FAILS.append(label)


def dump(items):
    return json.dumps(items, ensure_ascii=False)


def find(items, needle):
    return any(isinstance(it, dict) and needle in json.dumps(it, ensure_ascii=False) for it in items)


def roles(items):
    """回填结果里，真正对话轮次的 (role, 文本) 序列，忽略注入的知识块。"""
    out = []
    for it in items:
        if not isinstance(it, dict):
            continue
        if it.get('type') in ('function_call', 'function_call_output', 'reasoning'):
            out.append((it.get('type'), ''))
            continue
        if 'role' in it:
            c = it.get('content')
            text = c if isinstance(c, str) else ' '.join(
                str(b.get('text', '')) for b in (c or []) if isinstance(b, dict))
            out.append((it.get('role'), text))
    return out


# ---------------- F-01 ----------------
def f01_prepare(body, headers=None):
    return brain.prepare_responses(body, headers or {'x-ide-mode': 'agent'})


def f01_suite():
    print('\n===== F-01 Responses 多轮回填 =====')
    tools = [{'type': 'function', 'name': 'read_file', 'description': 'r',
              'parameters': {'type': 'object', 'properties': {}}}]

    # 1) 两轮 + 工具 + 知识检索（默认开启）——注入会落在第二条 user 之前。
    # 必须打桩并断言块真的出现：用占位串命不中知识库时走的是无注入路径，
    # 修复前的代码在这条路径上本来就正确，用例会假绿。
    class _StubKnowledge:
        domains = []
        def block_for(self, mode, prompt, domain=None):
            return 'STUB_KNOWLEDGE_BLOCK'
    _orig_ki = brain.knowledge_index
    brain.knowledge_index = lambda: _StubKnowledge()
    os.environ['AUTO_KNOWLEDGE'] = '1'
    U1, U2, TOOL = 'USER_ONE_TEXT', 'USER_TWO_TEXT', 'TOOL_OUTPUT_ORIGINAL'
    out = f01_prepare({'model': 'm', 'stream': True, 'tools': tools, 'input': [
        {'role': 'user', 'content': [{'type': 'input_text', 'text': U1}]},
        {'type': 'function_call', 'call_id': 'c1', 'name': 'read_file', 'arguments': '{}'},
        {'type': 'function_call_output', 'call_id': 'c1', 'output': TOOL},
        {'role': 'user', 'content': [{'type': 'input_text', 'text': U2}]},
    ]})
    items = out['input']
    check('F-01.1 知识块确实注入（否则用例覆盖不到插入点）', find(items, 'STUB_KNOWLEDGE_BLOCK'))
    brain.knowledge_index = _orig_ki
    os.environ.pop('AUTO_KNOWLEDGE', None)
    check('F-01.1 U1 保留', find(items, U1))
    check('F-01.1 U2 保留', find(items, U2))
    check('F-01.1 工具输出未被知识块替换', find(items, TOOL))
    seq = [r for r, _ in roles(items) if r in ('user', 'assistant', 'tool')]
    # 原始轮次顺序：user -> (call) -> (output) -> user；不能出现 assistant 被塞成 user
    check('F-01.1 角色序列未错位', seq[:1] == ['user'] and seq[-1] == 'user', f'seq={seq}')
    check('F-01.1 工具输出角色仍是 function_call_output',
          any(isinstance(it, dict) and it.get('type') == 'function_call_output'
              and it.get('output') == TOOL for it in items))

    # 2) 三轮纯文字：助手的回答必须还是 assistant，不能被回填成 user。
    out = f01_prepare({'model': 'm', 'stream': True, 'tools': tools, 'input': [
        {'role': 'user', 'content': 'Q1'},
        {'role': 'assistant', 'content': 'A1'},
        {'role': 'user', 'content': 'Q2'},
        {'role': 'assistant', 'content': 'A2'},
        {'role': 'user', 'content': 'Q3'},
    ]})
    rs = roles(out['input'])
    check('F-01.2 助手回答仍为 assistant', ('assistant', 'A1') in rs and ('assistant', 'A2') in rs, f'{rs}')

    # 3) reasoning 条目必须按原样保留（Responses 多轮推理依赖它）。
    out = f01_prepare({'model': 'm', 'stream': True, 'tools': tools, 'input': [
        {'role': 'user', 'content': 'Q'},
        {'type': 'reasoning', 'id': 'r1', 'summary': [{'type': 'summary_text', 'text': 'THINK'}]},
        {'role': 'assistant', 'content': 'A'},
    ]})
    check('F-01.3 reasoning 条目保留',
          any(isinstance(it, dict) and it.get('type') == 'reasoning' and it.get('id') == 'r1'
              for it in out['input']))

    # 4) 两条工具调用 + 输出，顺序与 call_id 不得串。
    out = f01_prepare({'model': 'm', 'stream': True, 'tools': tools, 'input': [
        {'role': 'user', 'content': 'go'},
        {'type': 'function_call', 'call_id': 'a', 'name': 'read_file', 'arguments': '{"p":1}'},
        {'type': 'function_call', 'call_id': 'b', 'name': 'read_file', 'arguments': '{"p":2}'},
        {'type': 'function_call_output', 'call_id': 'a', 'output': 'OUTA'},
        {'type': 'function_call_output', 'call_id': 'b', 'output': 'OUTB'},
    ]})
    pairs = {it.get('call_id'): it.get('output') for it in out['input']
             if isinstance(it, dict) and it.get('type') == 'function_call_output'}
    check('F-01.4 两个工具输出各自对应 call_id', pairs.get('a') == 'OUTA' and pairs.get('b') == 'OUTB', f'{pairs}')

    # 5) 空 input 必须明确报错，不能静默生成空请求。
    try:
        f01_prepare({'model': 'm', 'input': []})
        check('F-01.5 空 input 报错', False)
    except ValueError:
        check('F-01.5 空 input 报错', True)

    # 6) 字符串 input 不崩，且内容保留。
    out = f01_prepare({'model': 'm', 'input': 'HELLO_STR'})
    check('F-01.6 字符串 input 不崩且保留', 'HELLO_STR' in dump(out.get('input')))

    # 7) 知识关闭时也不得错位（回归保护）。
    os.environ['AUTO_KNOWLEDGE'] = '0'
    try:
        out = f01_prepare({'model': 'm', 'stream': True, 'tools': tools, 'input': [
            {'role': 'user', 'content': 'Q1'},
            {'role': 'assistant', 'content': 'A1'},
            {'role': 'user', 'content': 'Q2'},
        ]})
        rs = roles(out['input'])
        check('F-01.7 知识关闭仍保证角色', ('assistant', 'A1') in rs, f'{rs}')
    finally:
        os.environ.pop('AUTO_KNOWLEDGE', None)


# ---------------- F-04 ----------------
spec = importlib.util.spec_from_file_location('ol_tp', REPO / 'product/recon/agent_policy/test_policy.py')
tp = importlib.util.module_from_spec(spec)
spec.loader.exec_module(tp)


def sse(*events):
    return [('data: ' + (e if isinstance(e, str) else json.dumps(e)) + '\n\n').encode() for e in events]


TEXT = {'choices': [{'index': 0, 'delta': {'content': 'HELLO_TEXT'}}]}
F04_CASES = [
    # (label, path, model, parts, expected_status, expect_text_reached)
    ('chat 截断 length', 'chat/completions', 'm0',
     sse(TEXT, {'choices': [{'index': 0, 'delta': {}, 'finish_reason': 'length'}]}, '[DONE]'), 200, True),
    ('chat 缺 [DONE]（传输不完整）', 'chat/completions', 'm0',
     sse(TEXT, {'choices': [{'index': 0, 'delta': {}, 'finish_reason': 'stop'}]}), 502, False),
    ('chat 夹 response.incomplete（协议不符，不能当结束）', 'chat/completions', 'm0',
     sse(TEXT, {'type': 'response.incomplete', 'response': {'status': 'incomplete'}}), 502, False),
    ('responses 截断 max_output_tokens', 'responses', 'm1',
     sse({'type': 'response.output_text.delta', 'delta': 'HELLO_TEXT'},
         {'type': 'response.incomplete', 'response': {'status': 'incomplete',
                                                      'incomplete_details': {'reason': 'max_output_tokens'}}}), 200, True),
    ('responses 截断 content_filter', 'responses', 'm1',
     sse({'type': 'response.output_text.delta', 'delta': 'HELLO_TEXT'},
         {'type': 'response.incomplete', 'response': {'status': 'incomplete',
                                                      'incomplete_details': {'reason': 'content_filter'}}}), 200, True),
    ('responses 有未完成工具调用时截断', 'responses', 'm1',
     sse({'type': 'response.output_item.added', 'output_index': 0,
          'item': {'type': 'function_call', 'call_id': 'c1'}},
         {'type': 'response.function_call_arguments.delta', 'output_index': 0, 'delta': '{"a":'},
         {'type': 'response.incomplete', 'response': {'status': 'incomplete'}}), 502, False),
    ('anthropic 截断 max_tokens', 'messages', 'm2',
     sse({'type': 'content_block_delta', 'delta': {'type': 'text_delta', 'text': 'HELLO_TEXT'}},
         {'type': 'message_delta', 'delta': {'stop_reason': 'max_tokens'}}, {'type': 'message_stop'}), 200, True),
]


class F04Probe(tp.Policy):
    async def test_f04(self):
        print('\n===== F-04 流结束方式 =====')
        for label, path, model, parts, expect_status, expect_text in F04_CASES:
            self.server.calls.clear()
            self.server.parts = parts
            reply = await self.client.post('/v1/' + path, json={
                'model': model, 'stream': True,
                'messages': [{'role': 'user', 'content': 'hi'}],
                'input': [{'role': 'user', 'content': 'hi'}]})
            leaked = 'HELLO_TEXT' in reply.text
            ok = reply.status_code == expect_status and leaked == expect_text
            check(f'F-04 {label} -> {expect_status}', ok,
                  f'got {reply.status_code}, text={leaked}')
            await asyncio.sleep(.02)


if __name__ == '__main__':
    f01_suite()
    runner = unittest.TextTestRunner(stream=sys.stdout, verbosity=0)
    result = runner.run(unittest.defaultTestLoader.loadTestsFromTestCase(F04Probe))
    if not result.wasSuccessful():
        FAILS.append('F04 test harness')
    print(f'\n===== 网关侧对抗结果：{len(FAILS)} 项失败 =====')
    for name in FAILS:
        print('  FAILED:', name)
    sys.exit(0 if not FAILS else 1)

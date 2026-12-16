"""网关内部逻辑视图。只取判断所需事实，不用它重建上游原生消息。"""
import hashlib
import json
import re

import brain
from agent_health import wall_state


def digest(value):
    return hashlib.sha256(json.dumps(value, sort_keys=True, ensure_ascii=False).encode()).hexdigest()


def history(body, wire):
    """把同批并发工具归到一个 assistant 轮。Anthropic 用 user 包装回执，不算新目标。"""
    messages = body.get('messages')
    if wire == 'responses' and not messages:
        messages = brain._responses_input_to_messages(body.get('input'))
    out = []
    for m in messages or []:
        if not isinstance(m, dict):
            raise ValueError('无效的对话记录')
        role, content = m.get('role'), m.get('content')
        if isinstance(content, list):
            parts = [part for part in content if isinstance(part, dict)]
            calls = [{'id':p.get('id'), 'function':{'name':p.get('name'), 'arguments':p.get('input')}}
                     for p in parts if p.get('type') == 'tool_use']
            for part in parts:
                if part.get('type') == 'tool_result':
                    out.append({'role':'tool', 'tool_call_id':part.get('tool_use_id'),
                                'content':part.get('content'), 'is_error':part.get('is_error')})
            content = ''.join(str(p.get('text') or '') for p in parts)
            if role == 'user' and not content:
                continue
            m = {**m, 'content': content, 'tool_calls': calls or m.get('tool_calls')}
        if wire == 'responses' and role == 'assistant' and out and out[-1].get('role') == 'assistant':
            out[-1]['tool_calls'] = (out[-1].get('tool_calls') or []) + (m.get('tool_calls') or [])
        else:
            out.append(dict(m))
    return out


def evidence(messages, headers):
    """证据只在本机散列；顾问收取计数和错误类别，不接收用户或工具正文。"""
    facts = wall_state(messages)
    last = next((i for i in reversed(range(len(messages))) if messages[i].get('role') == 'user'), -1)
    goal = messages[last].get('content') if last >= 0 else ''
    run = headers.get('x-ide-run-id') or headers.get('x-ide-session-id')
    key = digest([run, headers.get('x-ide-goal-rev') or goal])
    calls, results = {}, []
    for m in messages[last+1:]:
        for call in m.get('tool_calls') or []:
            fn = call.get('function') or {}
            args = fn.get('arguments')
            if isinstance(args, str):
                try:
                    args = json.loads(args)
                except ValueError:
                    pass
            calls[call.get('id')] = (fn.get('name'), args)
        if m.get('role') == 'tool':
            fn = calls.get(m.get('tool_call_id'), ('', None))
            if fn[0] != 'advisor':
                results.append((fn, m.get('content')))
    summary = {k: facts[k] for k in ('sameError', 'spin', 'rounds')}
    summary['errorClass'] = next((kind for kind in ('timeout','syntax','permission','connection','assertion')
                                  if kind in facts['error'].lower()), 'other')
    return key, digest(results[-8:]), summary, facts['consults']


def check_budget(body, entry, budget=None):
    """装配、转协议或插入建议后都要按实际请求重算，不能把预留输出当成可用输入。"""
    effective_budget = brain.request_context_budget() if budget is None else max(16000, int(budget))
    limits = [brain._context_hard_limit(effective_budget)]
    limits.extend(entry[k] for k in ('context','reportedContext') if type(entry.get(k)) is int and entry[k] > 0)
    reserve = max([0] + [body[k] for k in ('max_output_tokens','max_tokens','max_completion_tokens') if type(body.get(k)) is int])
    limit = min(limits)
    brain.fit_context_budget(body, limit - reserve, budget=effective_budget)
    used = brain.estimate_request_tokens(body)
    if used + reserve > limit:
        raise ValueError(f'最终请求含预留输出超过上下文上限 {limit} tok（估算输入 {used}，预留输出 {reserve}）')
    tools = body.get('tools') or []
    if len(tools) > brain.MAX_FINAL_TOOLS_PER_REQUEST or len(json.dumps(tools, ensure_ascii=False, separators=(',', ':')).encode()) > brain.MAX_FINAL_TOOL_SCHEMA_BYTES:
        raise ValueError('最终工具定义超出预算')


class StreamGuard:
    """按 SSE 空行而非网络分片解析。未确认终止前，不向客户端暴露工具参数。"""
    def __init__(self, path):
        self.protocol = path.rstrip('/').rsplit('/', 1)[-1]
        self.pending = bytearray()
        self.data = []
        self.events = []
        self.terminal = False
        self.tools = {}
        self.ids = {}
        self.chat_finishes = {}
        self.closed = set()

    def feed(self, chunk):
        self.pending.extend(chunk)
        start = 0
        while (end := self.pending.find(b'\n', start)) >= 0:
            line = self.pending[start:end].rstrip(b'\r').decode('utf-8')
            start = end + 1
            if line.startswith('data:'):
                self.data.append(line[5:].lstrip(' '))
            elif line.startswith('event:') and line[6:].strip() == 'error':
                raise ValueError('error')
            elif not line and self.data:
                payload = '\n'.join(self.data).strip()
                self.data.clear()
                if not payload:
                    continue
                if self.terminal:
                    raise ValueError('replay')
                if payload == '[DONE]':
                    if self.protocol != 'completions':
                        raise ValueError('wrong terminal')
                    self.terminal = True
                    continue
                event = json.loads(payload)
                if not isinstance(event, dict) or event.get('error'):
                    raise ValueError('invalid event')
                self.accept(event)
                self.events.append(event)
        del self.pending[:start]

    def start_tool(self, index, cid):
        """仅校验首片编号，续片通过槽位归并。保留原值，避免修剪后把两个调用合并。"""
        # 前端 trim 还会移除首尾 BOM，Python 的 strip 不会。
        if (not isinstance(cid, str) or not cid or cid != cid.strip() or '\ufeff' in (cid[0], cid[-1])
                or cid in self.ids or index in self.tools):
            raise ValueError('invalid or duplicate tool')
        self.ids[cid] = index
        self.tools[index] = []

    def accept(self, event):
        kind = event.get('type')
        if self.protocol == 'responses' and kind == 'response.failed':
            self.terminal = True
            return
        # 只有 Responses 协议才有这个事件。chat/anthropic 流里夹一帧同名 JSON
        # （伪造上游或异常中转）不能当正常终止，否则缺 [DONE]/message_stop 的
        # 截断流会被放行成 200。
        if self.protocol == 'responses' and kind == 'response.incomplete':
            # 纯文字被输出上限或内容过滤截断不是上游故障：已收到的文字应放行，
            # 与 chat 的 finish_reason=length、anthropic 的 stop_reason=max_tokens 一致。
            # 但本轮若已开始工具调用，残缺参数不能当成功，必须报错（交给前端重试）。
            if self.tools:
                raise ValueError('incomplete')
            self.terminal = True
            return
        if kind in ('error', 'response.failed'):
            raise ValueError('upstream error')
        if self.protocol == 'messages':
            index = event.get('index', 0)
            block = event.get('content_block') or {}
            delta = event.get('delta') or {}
            if kind == 'content_block_start' and block.get('type') == 'tool_use':
                self.start_tool(index, block.get('id'))
                if block.get('input'):
                    self.tools[index].append(json.dumps(block['input']))
            if delta.get('type') == 'input_json_delta':
                if index in self.closed:
                    raise ValueError('late delta')
                self.tools[index].append(delta['partial_json'])
            if kind == 'content_block_stop' and index in self.tools:
                self.closed.add(index)
                if not self.tools[index]:
                    self.tools[index].append('{}')
            if kind == 'message_delta' and self.tools and delta.get('stop_reason') != 'tool_use':
                raise ValueError('unfinished tool')
            if kind == 'message_stop':
                if self.tools.keys() != self.closed:
                    raise ValueError('unfinished block')
                self.terminal = True
        elif self.protocol == 'responses':
            index = event.get('output_index', 0)
            item = event.get('item') or {}
            if kind == 'response.output_item.added' and item.get('type') == 'function_call':
                self.start_tool(index, item.get('call_id'))
            if kind == 'response.function_call_arguments.delta':
                self.tools[index].append(event['delta'])
            if kind == 'response.completed':
                response = event.get('response') or {}
                if response.get('status') != 'completed' or response.get('error'):
                    raise ValueError('incomplete')
                self.terminal = True
        else:
            for choice in event.get('choices') or []:
                candidate = choice.get('index', 0)
                calls = (choice.get('delta') or {}).get('tool_calls') or []
                reason = choice.get('finish_reason')
                if candidate in self.chat_finishes and (calls or reason is not None):
                    raise ValueError('late tool or repeated finish')
                for tool in calls:
                    index = (candidate, tool.get('index', 0))
                    cid = tool.get('id')
                    fn = tool.get('function', {})
                    if index not in self.tools:
                        self.start_tool(index, cid)
                    # 续参可以复述同一编号，不能用新编号或重发函数头替换原调用。
                    elif fn.get('name') or (cid not in (None, '') and self.ids.get(cid) != index):
                        raise ValueError('conflicting tool continuation')
                    self.tools[index].append(fn.get('arguments', ''))
                if reason is not None:
                    self.chat_finishes[candidate] = reason

    def finish(self):
        if not self.terminal or self.pending.strip() or self.data:
            raise ValueError('interrupted')
        # 显式失败时整轮工具都被丢弃，残缺参数不能覆盖真实失败原因。
        if self.events and self.events[-1].get('type') == 'response.failed':
            return
        # [DONE] 只标记传输结束，不能替缺失或被截断的工具轮补一个 finish_reason。
        if self.protocol == 'completions' and any(
                self.chat_finishes.get(candidate) != 'tool_calls' for candidate, _ in self.tools):
            raise ValueError('unfinished tool')
        for fragments in self.tools.values():
            if not isinstance(json.loads(''.join(fragments)), dict):
                raise ValueError('invalid arguments')

"""V12 本地模型夹具。用网关 venv 启动，收到 stdin EOF 后关停并输出实际调用。"""
import json
import os
import sys
import tempfile

from stream_timing import Provider, frame, listeners


def user_text(body):
    """Rust 按协议发送字符串或文本块，只用用户正文选场景，避免重试被当成下一例。"""
    messages = body.get('messages', body.get('input'))
    if isinstance(messages, str):
        return messages
    text, = [m['content'] for m in messages if m.get('role') == 'user']
    return text if isinstance(text, str) else ''.join(block['text'] for block in text)


def events(i, case):
    """同一对工具按 Chat、Responses 和 Messages 的实际参数增量格式发送。"""
    if i == 2:
        yield dict(type='message_start', message=dict(id='msg_wire', type='message', role='assistant', content=[]))
    for index, side in enumerate(('left', 'right')):
        cid = 'write_' + side[0]
        raw = json.dumps(dict(path=side + '.txt', content=side.upper() + '_UPDATED'))
        if case == 'partial' and index == 1:
            raw = raw[:-3]
        parts = raw[:-6], raw[-6:]
        if i == 0:
            for n, text in enumerate(parts):
                fn = dict(arguments=text)
                tool = dict(index=index, function=fn)
                if not n:
                    fn['name'] = 'write_file'
                    tool.update(id=cid, type='function')
                yield dict(choices=[dict(index=0, delta=dict(tool_calls=[tool]), finish_reason=None)])
        elif i == 1:
            # 只有 delta 携带参数。output_index 是流中位置，call_id 才是工具回填编号。
            item = dict(type='function_call', id='fc_' + cid, call_id=cid, name='write_file', arguments='')
            yield dict(type='response.output_item.added', output_index=index, item=item)
            for text in parts:
                yield dict(type='response.function_call_arguments.delta', output_index=index, item_id=item['id'], delta=text)
        else:
            block = dict(type='tool_use', id=cid, name='write_file', input={})
            yield dict(type='content_block_start', index=index, content_block=block)
            for text in parts:
                yield dict(type='content_block_delta', index=index, delta=dict(type='input_json_delta', partial_json=text))
            yield dict(type='content_block_stop', index=index)
    if i == 0:
        yield dict(choices=[dict(index=0, delta={}, finish_reason='tool_calls')])
    elif i == 2:
        yield dict(type='message_delta', delta=dict(stop_reason='tool_use'))
    if case != 'truncated':
        yield ('[DONE]', dict(type='response.completed', response=dict(status='completed')), dict(type='message_stop'))[i]


class WireProvider(Provider):
    """保留 HTTP 分块结尾，单独缺失协议终止帧，区分断流与连接故障。"""
    def do_POST(self):
        body = json.loads(self.rfile.read(int(self.headers['Content-Length'])))
        i = self.server.paths.index(self.path)
        case = user_text(body)
        self.server.calls.append([i, case])
        if body.get('model') != f'm{i}' or body.get('stream') is not True or case not in ('normal', 'partial', 'truncated'):
            self.send_error(400)
            return
        self.send_response(200)
        self.send_header('Content-Type', 'text/event-stream')
        self.send_header('Transfer-Encoding', 'chunked')
        self.send_header('Connection', 'close')
        self.end_headers()
        for event in events(i, case):
            self.chunk(frame(event))
        self.chunk(b'')


def main():
    """在导入网关和模型注册表前隔离 HOME，关闭两端监听器后再报告次数。"""
    with tempfile.TemporaryDirectory(prefix='ol-wire-') as home:
        os.environ['HOME'] = home
        with listeners() as (upstream, port, paths, _):
            upstream.paths, upstream.calls = paths, []
            upstream.RequestHandlerClass = WireProvider
            print('OL_PORT', port, flush=True)
            sys.stdin.read()
    print('OL_CALLS', json.dumps(upstream.calls), flush=True)


if __name__ == '__main__':
    main()

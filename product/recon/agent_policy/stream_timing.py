"""V13 本机网关严格缓冲路径，时钟取自上游写入与 HTTP 客户端逐帧读回。

product/local_brain_gateway/.venv/bin/python -B product/recon/agent_policy/stream_timing.py
"""
import json
import os
import socket
import statistics
import tempfile
import threading
import time
from contextlib import closing, contextmanager
from http.client import HTTPConnection
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer

import uvicorn

HOST = '127.0.0.1'
TEXT = ('你好', '，世', '界！')
END = ('[DONE]', {'type': 'response.completed', 'response': {'status': 'completed'}},
       {'type': 'message_stop'})
ERROR = ({'error': {'message': 'fixture-error'}},
         {'type': 'response.failed', 'response': {'status': 'failed', 'error': {'message': 'fixture-error'}}},
         {'type': 'error', 'error': {'message': 'fixture-error'}})


def check(condition, reason):
    if not condition:
        raise AssertionError(reason)


def frame(event):
    data = event if isinstance(event, str) else json.dumps(event, ensure_ascii=False)
    return f'data: {data}\r\n\r\n'.encode()


def delta(i, text):
    return ({'choices': [{'delta': {'content': text}}]},
            {'type': 'response.output_text.delta', 'delta': text},
            {'type': 'content_block_delta', 'delta': {'type': 'text_delta', 'text': text}})[i]


class Provider(BaseHTTPRequestHandler):
    """上游按相对时间写 HTTP 分块，避免 TCP 合包掩盖汉字跨片。"""
    protocol_version = 'HTTP/1.1'

    def log_message(self, *args):
        pass

    def chunk(self, data):
        self.wfile.write(b'%x\r\n' % len(data) + data + b'\r\n')
        self.wfile.flush()

    def do_POST(self):
        """独立记录上游请求次数，EOF 用完整 HTTP 承载缺终止帧的 SSE。"""
        i, mode, times, calls = self.server.sample
        body = json.loads(self.rfile.read(int(self.headers['Content-Length'])))
        calls.append((self.path, body.get('model'), body.get('stream')))
        self.send_response(200)
        self.send_header('Content-Type', 'text/event-stream')
        self.send_header('Transfer-Encoding', 'chunked')
        self.send_header('Connection', 'close')
        self.end_headers()
        times['upstreamHeaders'] = time.monotonic()
        self.chunk(b': ping\r\n\r\n')
        first = frame(delta(i, TEXT[0]))
        cut = first.index('你'.encode()) + 1
        self.chunk(first[:cut])
        time.sleep(.01)
        start = times['firstUpstreamContent'] = time.monotonic()
        self.chunk(first[cut:])
        if mode == 'normal':
            for n, part in enumerate(TEXT[1:], 1):
                time.sleep(max(0, start + n * .5 - time.monotonic()))
                times['lastUpstreamContent'] = time.monotonic()
                self.chunk(frame(delta(i, part)))
            time.sleep(max(0, start + 1.5 - time.monotonic()))
            times['upstreamTerminal'] = time.monotonic()
            self.chunk(frame(END[i]))
        elif mode == 'error':
            self.chunk(frame(ERROR[i]))
        self.chunk(b'')


def read_stream(response, i, times):
    """逐帧消费到 EOF，迟到的重复正文或重复终止也必须计入。"""
    check(response.status == 200, f'unexpected HTTP {response.status}')
    check(response.headers.get_content_type() == 'text/event-stream', 'expected SSE')
    parts, lines = [], []
    for raw in response:
        line = raw.decode().rstrip('\r\n')
        if line.startswith('data:'):
            lines.append(line[5:].lstrip())
        if line or not lines:
            continue
        stamp = time.monotonic()
        payload = '\n'.join(lines)
        lines.clear()
        event = payload if payload == '[DONE]' else json.loads(payload)
        check('terminal' not in times, 'data after terminal')
        if event == END[i]:
            times['terminal'] = stamp
            continue
        if i == 0:
            part = event['choices'][0]['delta']['content']
        elif i == 1:
            check(event['type'] == 'response.output_text.delta', 'unexpected responses event')
            part = event['delta']
        else:
            check(event['type'] == 'content_block_delta' and event['delta']['type'] == 'text_delta',
                  'unexpected messages event')
            part = event['delta']['text']
        check(isinstance(part, str) and part, 'empty content')
        times.setdefault('firstVisibleContent', stamp)
        parts.append(part)
    check(not lines and 'terminal' in times, 'missing terminal')
    check(''.join(parts) == '你好，世界！', 'corrupt or duplicate text')
    check(times['firstVisibleContent'] >= times['upstreamTerminal'], 'unconfirmed content released')


@contextmanager
def listeners():
    """复用 test_policy 的隔离注册表和请求。ASGITransport 会合并响应，改用真 HTTP 读帧。"""
    with socket.socket() as sock, ThreadingHTTPServer((HOST, 0), Provider) as upstream:
        sock.bind((HOST, 0))
        port = sock.getsockname()[1]
        check(8787 not in (port, upstream.server_port), 'reserved port')
        os.environ['PORT'] = str(port)
        import test_policy as fixture
        os.environ['HOME'] = str(fixture.root)
        (fixture.root / 'settings.json').write_text('{}', encoding='utf-8')
        url = f'http://{HOST}:{upstream.server_port}/v1'
        for i, protocol in enumerate(('openai', 'openai', 'anthropic')):
            fixture.models.update_model(dict(id=f'm{i}', name=f'm{i}', protocol=protocol, upstreamBase=url,
                                             baseUrl=url, responsesFirst=False, context=128000))
        # 只暴露本次测量的三个转发端点，不对临时监听端口开放本地管理功能。
        paths = ['/v1/' + path for path in fixture.PATHS]
        async def relay(scope, receive, send):
            if scope['type'] == 'http' and scope['path'] in paths and scope['method'] == 'POST':
                return await fixture.gateway.app(scope, receive, send)
            await send({'type': 'http.response.start', 'status': 404, 'headers': []})
            await send({'type': 'http.response.body', 'body': b''})

        config = uvicorn.Config(relay, host=HOST, port=port, lifespan='off', ws='none',
                                log_level='error', access_log=False, timeout_graceful_shutdown=2)
        server = uvicorn.Server(config)
        worker = threading.Thread(target=server.run, args=([sock],), daemon=True)
        threading.Thread(target=upstream.serve_forever, args=(.01,), daemon=True).start()
        worker.start()
        try:
            deadline = time.monotonic() + 5
            while not server.started:
                check(worker.is_alive() and time.monotonic() < deadline, 'gateway startup failed')
                time.sleep(.01)
            yield upstream, port, paths, fixture.history
        finally:
            server.should_exit = True
            worker.join(5)
            upstream.shutdown()
            fixture.state.cleanup()
            check(not worker.is_alive(), 'gateway did not stop')


def sample(upstream, port, path, i, body, mode):
    """所有时钟相对本次发起请求，失败必须由流中断或错误触发。"""
    times, calls = {}, []
    upstream.sample = i, mode, times, calls
    with closing(HTTPConnection(HOST, port, timeout=8)) as client:
        times['requestStart'] = time.monotonic()
        client.request('POST', path, json.dumps(body), {'Content-Type': 'application/json'})
        with client.getresponse() as response:
            times['clientHeaders'] = time.monotonic()
            if mode == 'normal':
                read_stream(response, i, times)
            else:
                check(response.status == 502, f'{mode} HTTP {response.status}')
                error = json.loads(response.read())
                detail = error.get('detail', '')
                check('无法续传' in detail or (mode == 'error' and '请求失败' in detail), 'wrong failure')
                check(all(part not in str(error) for part in (*TEXT, 'fixture-error')), 'leaked content')
    check(calls == [(path, body['model'], True)], 'wrong route or request count')
    return {key: round((stamp - times['requestStart']) * 1000, 2) for key, stamp in times.items()}


def main():
    """仅输出相对毫秒数和测试结果，不打印请求、正文、端口或路径配置。"""
    with tempfile.TemporaryDirectory(prefix='ol-v13-') as home:
        os.environ['HOME'] = home
        with listeners() as (upstream, port, paths, history):
            for i, path in enumerate(paths):
                body = {**history(i, rounds=0), 'stream': True}
                for mode in ('error', 'eof'):
                    sample(upstream, port, path, i, body, mode)
                rows = [sample(upstream, port, path, i, body, 'normal') for _ in range(10)]
                clocks = {k: [row[k] for row in rows] for k in rows[0]}
                print(json.dumps(dict(route=path, n=len(rows), mode='strict-buffered', error=502, eof=502,
                                      medianMs={k: round(statistics.median(v), 2) for k, v in clocks.items()},
                                      maxMs={k: max(v) for k, v in clocks.items()}, samplesMs=clocks)), flush=True)


if __name__ == '__main__':
    main()

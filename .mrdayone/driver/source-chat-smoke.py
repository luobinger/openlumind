"""给源码候选窗口一个本机 OpenAI 兼容流式端点，并在隔离目录里起窗口。

端点只用于验证桌面壳真实的 SSE 解析、Channel 事件和取消链路；它不冒充线上模型。
"""
import argparse
import json
import os
from pathlib import Path
import plistlib
import sqlite3
import subprocess
import tempfile
import threading
import time
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer

APP_ID = 'ai.openlumind.sourcecheck'


def digest(payload):
    result = 0xcbf29ce484222325
    for byte in payload:
        result = ((result ^ byte) * 0x100000001b3) & 0xffffffffffffffff
    return f'{result:016x}'


def seed(home):
    data = home / 'Library' / 'Application Support' / APP_ID
    database = data / 'conversations.sqlite3'
    if database.exists():
        return
    data.mkdir(parents=True)
    with sqlite3.connect(data / 'conversations.sqlite3') as db:
        db.executescript('''
            CREATE TABLE conversation_sessions (session_id TEXT PRIMARY KEY, session_json TEXT NOT NULL, is_closed INTEGER NOT NULL DEFAULT 0, updated_at INTEGER NOT NULL);
            CREATE TABLE conversation_transcript_events (session_id TEXT NOT NULL, sequence INTEGER NOT NULL, segment_no INTEGER NOT NULL, payload TEXT NOT NULL, checksum TEXT NOT NULL, byte_len INTEGER NOT NULL, large_content INTEGER NOT NULL DEFAULT 0, content_len INTEGER NOT NULL DEFAULT 0, created_at INTEGER NOT NULL, PRIMARY KEY (session_id, sequence));
        ''')
        session = {'id': 'paged-fixture', 'name': '源码窗口验收', 'memory': {'recent': []}}
        db.execute('INSERT INTO conversation_sessions VALUES (?, ?, 0, 2)',
                   ('paged-fixture', json.dumps(session, ensure_ascii=False)))
        for index in range(3):
            raw = json.dumps({'role': 'assistant' if index % 2 else 'user',
                              'content': f'已有消息 {index}'}, ensure_ascii=False)
            body = raw.encode()
            db.execute('INSERT INTO conversation_transcript_events VALUES (?, ?, 0, ?, ?, ?, 0, 0, 1)',
                       ('paged-fixture', index, raw, digest(body), len(body)))


class MockModel(BaseHTTPRequestHandler):
    protocol_version = 'HTTP/1.1'

    def log_message(self, *args):
        pass

    def do_POST(self):
        length = int(self.headers.get('content-length') or 0)
        payload = json.loads(self.rfile.read(length) or b'{}')
        prompt = json.dumps(payload.get('messages') or [], ensure_ascii=False)
        messages = payload.get('messages') or []
        has_tool_result = any(isinstance(m, dict) and m.get('role') == 'tool' for m in messages)
        slow = '慢' in prompt
        # 「搜索」走两轮：第一轮只要 web_search，收到工具结果后第二轮给正文。
        if '搜索' in prompt and not has_tool_result:
            self.send_response(200)
            self.send_header('content-type', 'text/event-stream; charset=utf-8')
            self.send_header('cache-control', 'no-cache')
            self.send_header('connection', 'close')
            self.end_headers()
            call = {'index': 0, 'id': 'call_search_1', 'type': 'function',
                    'function': {'name': 'web_search', 'arguments': '{"query":"齿轮原理"}'}}
            self.wfile.write(('data: ' + json.dumps({'choices': [{'index': 0, 'delta': {'tool_calls': [call]}, 'finish_reason': None}]}, ensure_ascii=False) + '\n\n').encode())
            self.wfile.flush()
            self.wfile.write(('data: ' + json.dumps({'choices': [{'index': 0, 'delta': {}, 'finish_reason': 'tool_calls'}]}) + '\n\n').encode())
            self.wfile.write(b'data: [DONE]\n\n')
            self.wfile.flush()
            return
        pieces = ['根据搜索结果，', '齿轮靠齿啮合传动。'] if has_tool_result else (['这是', '一段', '真实的', '流式回复。'] if not slow else [f'慢速片段{i}，' for i in range(60)])
        self.send_response(200)
        self.send_header('content-type', 'text/event-stream; charset=utf-8')
        self.send_header('cache-control', 'no-cache')
        self.send_header('connection', 'close')
        self.end_headers()

        def emit(obj):
            self.wfile.write(f'data: {json.dumps(obj, ensure_ascii=False)}\n\n'.encode())
            self.wfile.flush()

        try:
            for piece in pieces:
                emit({'choices': [{'index': 0, 'delta': {'content': piece}, 'finish_reason': None}]})
                time.sleep(0.6 if slow else 0.12)
            emit({'choices': [{'index': 0, 'delta': {}, 'finish_reason': 'stop'}],
                  'usage': {'prompt_tokens': 8, 'completion_tokens': len(pieces), 'total_tokens': 8 + len(pieces)}})
            self.wfile.write(b'data: [DONE]\n\n')
            self.wfile.flush()
        except (BrokenPipeError, ConnectionResetError):
            pass


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('bundle', type=Path)
    args = parser.parse_args()
    bundle = args.bundle.resolve()
    with (bundle / 'Contents' / 'Info.plist').open('rb') as info:
        metadata = plistlib.load(info)
    if metadata['CFBundleIdentifier'] != APP_ID:
        parser.error('必须指定 OpenLumind Source Check 验收包')
    server = ThreadingHTTPServer(('127.0.0.1', 61188), MockModel)
    threading.Thread(target=server.serve_forever, daemon=True).start()
    binary = bundle / 'Contents' / 'MacOS' / metadata['CFBundleExecutable']
    with tempfile.TemporaryDirectory(prefix='ol-source-chat-') as temporary:
        home = Path(os.environ.get('TMPDIR') or tempfile.gettempdir()) / 'ol-source-chat-home'
        home.mkdir(parents=True, exist_ok=True)
        seed(home)
        env = {**os.environ, 'HOME': str(home), 'CFFIXED_USER_HOME': str(home),
               'OPENLUMIND_EXTERNAL_GATEWAY': '1'}
        print(f'隔离目录：{home}', flush=True)
        print(f'模拟模型：http://127.0.0.1:{server.server_port}/v1', flush=True)
        try:
            return subprocess.run([str(binary)], env=env, check=False).returncode
        finally:
            server.shutdown()


if __name__ == '__main__':
    raise SystemExit(main())

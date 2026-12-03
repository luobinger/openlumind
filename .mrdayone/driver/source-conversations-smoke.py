"""启动源码版桌面窗口，用隔离的本机会话验证已有的 Tauri 读取链。"""
import argparse
import json
import os
from pathlib import Path
import plistlib
import sqlite3
import subprocess
import tempfile

APP_ID = 'ai.openlumind.sourcecheck'


def digest(payload):
    """旧转录记录以 FNV-1a 校验；测试行仍由桌面壳执行真实校验。"""
    result = 0xcbf29ce484222325
    for byte in payload:
        result = ((result ^ byte) * 0x100000001b3) & 0xffffffffffffffff
    return f'{result:016x}'


def seed(home):
    """只在本次测试目录中创建含分页与存量摘要两种记录的数据库。"""
    data = home / 'Library' / 'Application Support' / APP_ID
    data.mkdir(parents=True)
    with sqlite3.connect(data / 'conversations.sqlite3') as db:
        db.executescript('''
            CREATE TABLE conversation_sessions (session_id TEXT PRIMARY KEY, session_json TEXT NOT NULL, is_closed INTEGER NOT NULL DEFAULT 0, updated_at INTEGER NOT NULL);
            CREATE TABLE conversation_transcript_events (session_id TEXT NOT NULL, sequence INTEGER NOT NULL, segment_no INTEGER NOT NULL, payload TEXT NOT NULL, checksum TEXT NOT NULL, byte_len INTEGER NOT NULL, large_content INTEGER NOT NULL DEFAULT 0, content_len INTEGER NOT NULL DEFAULT 0, created_at INTEGER NOT NULL, PRIMARY KEY (session_id, sequence));
        ''')
        for session_id, name, recent, closed, updated in (
            ('paged-fixture', '会话分页验收', [], 0, 2),
            ('legacy-fixture', '存量会话验收', [{'role': 'assistant', 'content': '摘要中的旧会话也能读取。'}], 1, 1),
        ):
            session = {'id': session_id, 'name': name, 'memory': {'recent': recent}}
            db.execute('INSERT INTO conversation_sessions VALUES (?, ?, ?, ?)',
                       (session_id, json.dumps(session, ensure_ascii=False), closed, updated))
        for index in range(82):
            text = {0: '更早的第一条消息。', 81: '会话最新回复已恢复。'}.get(index, f'分页验收消息 {index}')
            raw = json.dumps({'role': 'assistant' if index % 2 else 'user', 'content': text}, ensure_ascii=False)
            body = raw.encode()
            db.execute('INSERT INTO conversation_transcript_events VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)',
                       ('paged-fixture', index, 0, raw, digest(body), len(body), 0, 0, 1))


def main():
    """仅接受不同标识的验收包，避免把测试环境误用于正式安装。"""
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('bundle', type=Path)
    args = parser.parse_args()
    bundle = args.bundle.resolve()
    with (bundle / 'Contents' / 'Info.plist').open('rb') as info:
        metadata = plistlib.load(info)
    if metadata['CFBundleIdentifier'] != APP_ID:
        parser.error('必须指定 OpenLumind Source Check 验收包')
    binary = bundle / 'Contents' / 'MacOS' / metadata['CFBundleExecutable']
    with tempfile.TemporaryDirectory(prefix='ol-source-window-') as temporary:
        home = Path(temporary)
        seed(home)
        env = {**os.environ, 'HOME': temporary, 'CFFIXED_USER_HOME': temporary, 'OPENLUMIND_EXTERNAL_GATEWAY': '1'}
        print(f'隔离会话目录：{home}', flush=True)
        return subprocess.run([str(binary)], env=env, check=False).returncode


if __name__ == '__main__':
    raise SystemExit(main())

#!/usr/bin/env python3
"""复制真实侧车到独立安装目录，验证 HTTP 契约及父进程异常退出清理。"""
from __future__ import annotations

import argparse
import hashlib
import json
import os
from pathlib import Path
import secrets
import shutil
import signal
import socket
import subprocess
import sys
import tempfile
import time
import urllib.error
import urllib.request
import uuid

PRODUCT = Path(__file__).resolve().parents[2]
DEFAULT_BINARY = PRODUCT / "app/src-tauri/binaries/openlumind-brain-aarch64-apple-darwin"


def request(base, path, token=None, body=None, *, context=False):
    """请求真实 HTTP 入口，保留错误状态码供断言；不走宿主代理。"""
    headers = {"Content-Type": "application/json", "x-ide-mode": "agent"}
    if token:
        headers["x-openlumind-token"] = token
    if context:
        from urllib.parse import quote
        headers.update({'x-ide-context-events': 'host-v1', 'x-ide-project-root': quote(body['root']),
                        'x-ide-session-id': body['sessionId']})
    data = None if body is None else json.dumps(body).encode()
    req = urllib.request.Request(base + path, data=data, headers=headers)
    opener = urllib.request.build_opener(urllib.request.ProxyHandler({}))
    try:
        response = opener.open(req, timeout=10 if context else 2)
    except urllib.error.HTTPError as error:
        response = error
    with response:
        return response.status, json.loads(response.read())


def listening(port):
    with socket.socket() as sock:
        sock.settimeout(0.2)
        return sock.connect_ex(("127.0.0.1", port)) == 0


def process_alive(pid):
    try:
        os.kill(pid, 0)
        return True
    except ProcessLookupError:
        return False


def check_turns(base, token, cwd):
    """真实落盘并逐次提交事件，防止发布包漏传 turnId 时误用旧回执。"""
    maps = cwd / 'docs' / 'code-map'
    maps.mkdir(parents=True)
    (maps / 'pair.md').write_text('# 联动\n## 一起改\n- 〔必改〕 `a.js` `b.js`\n## 雷\n## 拍板\n## 验证\n', encoding='utf-8')

    def event(turn, kind, *, missing=None, **fields):
        body = dict(root=str(cwd), sessionId='paired-files', turnId=turn, event=kind, **fields)
        status, result = request(base, '/api/ide/context-event', token, body, context=True)
        if status != 200 or result.get('ok') is not (not missing) or result.get('missing') != (missing or []):
            raise AssertionError((turn, kind, status, result.get('status'), result.get('missing')))
        if missing and not any(d.get('code') == 'required_group_missing' for d in result['diagnostics']):
            raise AssertionError('missing required-group diagnostic')

    def write(turn, name, version):
        event(turn, 'PreToolUse', targets=[name])
        (cwd / name).write_text(f'export default {version};\n', encoding='utf-8')
        event(turn, 'PostToolUse', targets=[name], success=True)

    event('one', 'SessionStart')
    event('one', 'UserPromptSubmit')
    write('one', 'a.js', 1)
    write('one', 'b.js', 1)
    event('one', 'Stop')
    event('two', 'UserPromptSubmit')
    write('two', 'a.js', 2)
    event('one', 'PostToolUse', targets=['b.js'], success=True)
    event('two', 'Stop', missing=['b.js'])
    write('two', 'b.js', 2)
    event('two', 'Stop')
    print('context turns: complete -> missing b.js despite late receipt -> complete', flush=True)


def smoke(binary: Path, root: Path, *, context=False):
    """父进程模拟桌面所有者；只终止本测试创建的进程，不按端口杀服务。"""
    install, cwd, appdata = root / "install", root / "cwd", root / "appdata"
    for path in (install, cwd, appdata, root / "home", root / "tmp"):
        path.mkdir()
    copied = install / binary.name
    shutil.copy2(binary, copied)
    token = secrets.token_hex(32)
    with socket.socket() as sock:
        sock.bind(("127.0.0.1", 0))
        port = sock.getsockname()[1]
    assert port != 8787
    env = {"PATH": "/usr/bin:/bin", "HOME": str(root / "home"),
           "TMPDIR": str(root / "tmp"), "OPENLUMIND_APPDATA": str(appdata),
           "OPENLUMIND_RUNTIME_TOKEN": token, "PORT": str(port),
           "UPSTREAM_KEY": "must-not-be-used", "UPSTREAM_BASE": "http://127.0.0.1:1/v1"}
    if context:
        node = shutil.which('node')
        if not node:
            raise RuntimeError('Code Map requires Node')
        env['PATH'] = os.pathsep.join([env['PATH'], str(Path(node).resolve().parent)])
    check = subprocess.run([str(copied), "--check-resources"], cwd=cwd, env=env,
                           text=True, capture_output=True, timeout=30)
    assert check.returncode == 0, check.stderr
    stats = json.loads(check.stdout)
    log_path = root / "gateway.log"
    launcher = ("import os,subprocess,sys; os.environ['OPENLUMIND_PARENT_PID']=str(os.getpid()); "
                "log=open(sys.argv[2],'wb'); p=subprocess.Popen([sys.argv[1]],stdin=subprocess.PIPE,stdout=log,stderr=log); "
                "print(p.pid,flush=True); sys.stdin.buffer.read(1)")
    owner = subprocess.Popen([sys.executable, "-c", launcher, str(copied), str(log_path)],
                             cwd=cwd, env=env, stdin=subprocess.PIPE, stdout=subprocess.PIPE,
                             text=True)
    bootloader = int(owner.stdout.readline())
    base = f"http://127.0.0.1:{port}"
    try:
        challenge = str(uuid.uuid4())
        deadline = time.monotonic() + 30
        while True:
            try:
                status, health = request(base, "/health?challenge=" + challenge)
                break
            except (OSError, urllib.error.URLError):
                if time.monotonic() >= deadline:
                    raise AssertionError(log_path.read_text())
                time.sleep(0.1)
        assert status == 200 and health["managed"] is True, health
        assert health["proof"] == hashlib.sha256((token + ":" + challenge).encode()).hexdigest()
        assert health["tools"] == stats["tools"] > 0, health
        assert health["knowledge_chunks"] == stats["knowledge_chunks"] > 0, health
        assert str(root.resolve()) in str(Path(health['prompts']).resolve()), 'unexpected resource directory'
        if context:
            for kind in ('SessionStart', 'UserPromptSubmit', 'Stop'):
                body = dict(root=str(cwd), sessionId='first-message', event=kind)
                if kind == 'UserPromptSubmit':
                    body['prompt'] = '你好呀'
                code, result = request(base, '/api/ide/context-event', token, body, context=True)
                if code != 200 or result.get('ok') is not True or result.get('root') != str(cwd.resolve()):
                    raise AssertionError((kind, code, result.get('status'), result.get('diagnostics')))
                print(f'context {kind} ok', flush=True)
            check_turns(base, token, cwd)
        assert request(base, "/api/ide-prompts")[0] == 401
        status, prompts = request(base, "/api/ide-prompts", token)
        assert status == 200 and len(prompts["tools"]) == stats["tools"]
        assert all(text.strip() for text in prompts["prompts"].values())
        status, assembled = request(base, "/api/ide/assemble", token,
                                    {"messages": [{"role": "user", "content": "修复 Python 测试错误", "x_ide_k": 0}]})
        assert status == 200, assembled
        assert any(m["role"] == "system" and m["content"].strip() for m in assembled["messages"])
        assert any(m.get("x_ide_k") == 0 for m in assembled["messages"])
        status, models = request(base, "/v1/models", token)
        assert status == 200 and models["data"] == [], models
        status, absent = request(base, "/v1/chat/completions", token,
                                 {"model": "custom:not-configured", "messages": [{"role": "user", "content": "hello"}]})
        assert status == 400, (status, absent)
        print(json.dumps({"health_proof": "matched", "tools": health["tools"],
                          "knowledge_chunks": health["knowledge_chunks"], "assembly": "ok",
                          "unauthorized": 401, "no_model": status, "port": port,
                          "owner_pid": owner.pid, "bootloader_pid": bootloader,
                          "server_pid": health["pid"]}, sort_keys=True), flush=True)
        # SIGKILL 模拟桌面崩溃；只有者持有管道写端，网关必须自行响应 EOF。
        owner.kill()
        owner.wait(timeout=5)
        deadline = time.monotonic() + 10
        while (listening(port) or process_alive(bootloader) or process_alive(health["pid"])) and time.monotonic() < deadline:
            time.sleep(0.1)
        assert not listening(port), "gateway still serves after owner exit"
        assert not process_alive(bootloader), "onefile bootloader survived owner exit"
        assert not process_alive(health["pid"]), "gateway process survived owner exit"
        print("parent_exit_cleanup=ok (port released; bootloader and server exited)", flush=True)
    finally:
        if owner.poll() is None:
            owner.kill()
            owner.wait(timeout=5)
        if listening(port):
            os.kill(bootloader, signal.SIGTERM)
        owner.stdin.close()
        owner.stdout.close()


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--binary", type=Path, default=DEFAULT_BINARY)
    parser.add_argument("--scratch-root", type=Path, required=True)
    parser.add_argument('--context-events', action='store_true', help='用本机 Node 检查首条消息的 Code Map 事件')
    args = parser.parse_args()
    root = Path(tempfile.mkdtemp(prefix="brain-smoke-", dir=args.scratch_root))
    print(f"smoke_directory={root}", flush=True)
    smoke(args.binary.resolve(), root, context=args.context_events)


if __name__ == "__main__":
    main()

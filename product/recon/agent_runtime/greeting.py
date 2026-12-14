"""从正式聊天框提交首条消息。--binary 指向签名包内的网关，模型仅返回固定本地回执。"""
import argparse
import os
import secrets
import socket
import subprocess
import tempfile
import time
from contextlib import contextmanager
from pathlib import Path
from urllib.parse import urlsplit
from uuid import uuid4

from playwright.sync_api import sync_playwright, expect
from chat import HERE, require
from draft import serve
from layout import expect_layout, journal_stub, open_project, select_layout


def drive(browser, base, token, project, linked, layout):
    """只允许正式页面将本项目的三个事件交给本次启动的网关。"""
    events, calls, errors = [], [], []
    page = browser.new_page(locale='zh-CN', service_workers='block')
    page.set_default_timeout(12000)

    def route_event(route):
        req = route.request
        if urlsplit(req.url).path != '/api/ide/context-event' or req.method != 'POST':
            return serve(route)
        body = req.post_data_json
        if body.get('root') not in (str(project), str(project.resolve())):
            errors.append('unexpected project')
            return route.abort()
        headers = {k: v for k, v in req.headers.items() if k.startswith('x-ide-')}
        headers['x-openlumind-token'] = token
        reply = page.request.post(base + '/api/ide/context-event', headers=headers, data=body, max_redirects=0)
        result = reply.json()
        events.append((body['event'], reply.status, result.get('ok')))
        if body['event'] == 'UserPromptSubmit' and '你好呀' not in body.get('prompt', ''):
            errors.append('missing prompt')
        return route.fulfill(status=reply.status, json=result, headers={'Access-Control-Allow-Origin':'*'})

    def host(cmd, args):
        if cmd == 'plugin:dialog|open':
            return str(project)
        if cmd == 'home_dir':
            return str(project.parent)
        if cmd == 'read_dir':
            return [dict(name='entry.js', path=str(project/'entry.js'), isDir=False)] if args['path'] == str(project) else []
        if cmd == 'agent_journal':
            return journal_stub(args['request'])
        if cmd == 'ai_chat_with_tools':
            calls.append(cmd)
            return [dict(kind='token', delta='本地问候回执'), dict(kind='finishReason', reason='stop'), dict(kind='done')]

    try:
        page.route('**/*', route_event)
        page.route_web_socket('**/*', lambda ws: ws.close())
        page.on('pageerror', lambda e: errors.append(e.name))
        page.expose_function('fixtureIPC', host)
        page.add_init_script(path=HERE / 'ipc.js')
        page.goto('http://localhost/', wait_until='networkidle')
        select_layout(page, layout)
        open_project(page, layout, 'entry.js')
        page.locator('#prompt').fill('你好呀')
        # 正文先于 Stop 渲染。提交前就订阅最后一个事件，确保页面已收到回执。
        last = 'SessionStart' if linked else 'Stop'
        with page.expect_response(lambda res: urlsplit(res.url).path == '/api/ide/context-event'
                                  and res.request.method == 'POST'
                                  and res.request.post_data_json.get('event') == last) as receipt:
            page.locator('#prompt').press('Enter')
        require(receipt.value.json().get('ok') is (not linked), 'unexpected final response')
        expect(page.locator('body')).to_contain_text('符号链接' if linked else '本地问候回执', timeout=12000)
        text = page.locator('body').inner_text()
        expect_layout(page, layout)
        print(layout, 'linked' if linked else 'normal', events, 'model calls', len(calls), 'visible errors', text.count('Code Map SessionStart'))
        if linked:
            require(events == [('SessionStart', 200, False)] and not calls, 'unexpected execution')
            require(text.count('Code Map SessionStart') == 1 and 'event-failed' not in text and 'code_map_error' not in text, 'duplicate error')
        else:
            require(events == [(kind, 200, True) for kind in ('SessionStart', 'UserPromptSubmit', 'Stop')], 'missing or repeated event')
            require(len(calls) == 1 and 'Code Map SessionStart' not in text, 'wrong model call count or spurious alert')
        require(not errors, errors)
    finally:
        page.unroute_all(behavior='wait')
        page.close()


@contextmanager
def isolated_gateway(binary, root, linked=False):
    """在临时 HOME 启动独占随机端口的网关。退出时仅关闭自己的进程。"""
    home = root/'home'
    home.mkdir()
    data = home/'.openlumind'
    if linked:
        data.mkdir()
        (root/'alias').symlink_to(home.resolve(), target_is_directory=True)
        data = root/'alias'/'.openlumind'
    with socket.socket() as sock:
        sock.bind(('127.0.0.1', 0))
        port = sock.getsockname()[1]
    base = f'http://127.0.0.1:{port}'
    token = secrets.token_hex(32)
    env = dict(PATH=os.environ['PATH'], HOME=str(home), TMPDIR=str(root), HOST='127.0.0.1', PORT=str(port),
               OPENLUMIND_APPDATA=str(home/'appdata'), OPENLUMIND_DATA_DIR=str(data),
               OPENLUMIND_RUNTIME_TOKEN=token, OPENLUMIND_PARENT_PID=str(os.getpid()), OPENLUMIND_MANAGED_RUNTIME='1')
    with subprocess.Popen([str(binary)], cwd=root, env=env, stdin=subprocess.PIPE, stdout=subprocess.DEVNULL) as proc:
        try:
            import hashlib
            import json
            import urllib.request
            challenge = str(uuid4())
            opener = urllib.request.build_opener(urllib.request.ProxyHandler({}))
            deadline = time.monotonic() + 25
            while True:
                try:
                    with opener.open(base + '/health?challenge=' + challenge, timeout=2) as response:
                        proof = json.load(response)['proof']
                    require(proof == hashlib.sha256((token + ':' + challenge).encode()).hexdigest(), 'wrong gateway')
                    break
                except OSError:
                    if proc.poll() is not None or time.monotonic() >= deadline:
                        raise
                    time.sleep(0.1)
            yield base, token
            if linked:
                require(not (home/'.openlumind'/'projects').exists(), 'rejected link left project data')
        finally:
            proc.stdin.close()
            try:
                proc.wait(timeout=10)
            except subprocess.TimeoutExpired:
                proc.terminate()
                raise


if __name__ == '__main__':
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--binary', type=Path, required=True)
    args = parser.parse_args()
    with sync_playwright() as playwright:
        browser = playwright.chromium.launch(channel='chrome')
        try:
            for layout in ('ide', 'agent'):
                for linked in (False, True):
                    with tempfile.TemporaryDirectory(prefix='greeting-') as tmp:
                        project = Path(tmp).resolve() / 'project'
                        project.mkdir()
                        (project/'entry.js').write_text('export default 1;\n', encoding='utf-8')
                        with isolated_gateway(args.binary.resolve(), Path(tmp), linked) as (base, token):
                            drive(browser, base, token, project, linked, layout)
        finally:
            browser.close()

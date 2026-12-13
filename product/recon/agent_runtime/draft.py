"""正式 dist 两种工作区布局的草稿冷启动回归。只回放页面提交的偏好与快照，不覆盖桌面 SQLite。

python3 -B product/recon/agent_runtime/draft.py
"""
import json
import tempfile
from pathlib import Path
from time import time_ns
from urllib.parse import urlsplit
from uuid import uuid4

from playwright.sync_api import expect, sync_playwright

from chat import DIST, HERE, require
from layout import expect_layout, select_layout


def serve(route):
    """只读本地 dist，沿用 chat.py 的离线启动响应，禁止转发网络请求。"""
    url = urlsplit(route.request.url)
    path = (DIST / (url.path[1:] or 'index.html')).resolve()
    if url.hostname == 'localhost' and path.is_relative_to(DIST) and path.is_file():
        return route.fulfill(path=path)
    if url.path in ('/api/me', '/api/ide-prompts'):
        return route.abort()
    data = [{'id': 'local', 'display_name': 'Local'}] if url.path == '/api/models' else {}
    return route.fulfill(json=data, headers={'Access-Control-Allow-Origin': '*'})


# ipc.js 默认丢弃快照和偏好。重开时若 editor-prefs 读空，初始化会把智能体布局改回编辑器。
IPC = (HERE / 'ipc.js').read_text(encoding='utf-8') + '''
(() => {
    const ipc = window.__TAURI_INTERNALS__, invoke = ipc.invoke;
    ipc.invoke = (cmd, args) => {
        if (['conversation_snapshot_save', 'conversation_snapshot_load'].includes(cmd) ||
            (args?.key === 'editor-prefs' && ['plugin:store|get', 'plugin:store|set'].includes(cmd))) {
            return fixtureIPC(cmd, args || {});
        }
        return invoke(cmd, args);
    };
})();
'''

# 提示消失后文案仍保留在 DOM。跟踪实际显示帧，避免在关闭时漏报已消失的告警。
WATCH_TOAST = '''
(() => {
    function observe() {
        const toast = document.querySelector('#toast.is-visible');
        if (toast && toast.checkVisibility({opacityProperty:true, visibilityProperty:true}) &&
            Number(getComputedStyle(toast).opacity) > 0 &&
            /保存|存档|草稿|写入|丢失|save|draft/i.test(toast.innerText)) {
            fixtureWarning(toast.innerText);
            return;
        }
        requestAnimationFrame(observe);
    }
    requestAnimationFrame(observe);
})();
'''


def check_draft(chromium, profile, layout):
    """浏览器必须退出再启动，排除同一页面内存保留输入造成的假阳性。"""
    marker = uuid4().hex
    draft = f'未发送草稿 {marker}\n第二行'
    saved = prefs = None
    errors = []

    def host(command, args):
        """只回传本次测试实际收到的偏好和快照，任一夹带草稿都会使验证失真。"""
        nonlocal saved, prefs
        if command == 'plugin:store|get':
            return [prefs, prefs is not None]
        if command == 'plugin:store|set':
            prefs = args['value']
            if marker in json.dumps(prefs, ensure_ascii=False):
                errors.append('草稿进入编辑器偏好，无法独立验证浏览器存储')
            return None
        if command == 'conversation_snapshot_load':
            return saved
        if command == 'conversation_snapshot_save':
            snapshot = args['snapshot']
            raw = json.dumps(snapshot, ensure_ascii=False)
            if marker in raw:
                errors.append('草稿进入快照，无法独立验证浏览器存储')
            revision = saved['revision'] + 1 if saved else 1
            saved = dict(snapshot=snapshot, revision=revision, recoveredFromBackup=False,
                         updatedAt=time_ns() // 1_000_000)
            return dict(revision=revision, unchanged=False, bytes=len(raw.encode()), deferred=False)
        if command == 'ai_chat_with_tools':
            errors.append('未发送草稿触发了模型调用')
            return []

    for reopen in (False, True):
        context = chromium.launch_persistent_context(profile, channel='chrome', headless=True,
                                                     service_workers='block', locale='zh-CN')
        try:
            context.route('**/*', serve)
            context.route_web_socket('**/*', lambda ws: ws.close())
            page = context.new_page()
            page.set_default_timeout(8000)
            page.on('pageerror', lambda e: errors.append(e.name))
            page.expose_function('fixtureIPC', host)
            page.expose_function('fixtureWarning', lambda text: errors.append(text))
            page.add_init_script(script=IPC + WATCH_TOAST)
            page.goto('http://localhost/', wait_until='networkidle')
            prompt = page.locator('#prompt')
            if reopen:
                expect_layout(page, layout)
            else:
                select_layout(page, layout)
                expect(prompt).to_be_empty()
                prompt.fill(draft)
                # 等待正式输入事件的 400 ms 防抖写入，不能靠退出刷新掩盖监听断开。
                record = page.wait_for_function('''id => {
                    const key = Object.keys(localStorage).find(k => k.endsWith('.composer-drafts'));
                    const raw = key && localStorage.getItem(key);
                    return raw?.includes(id) && JSON.parse(raw).drafts;
                }''', arg=marker).json_value()
                require(saved is not None, '未收到页面保存的会话快照')
                session, = saved['snapshot']['sessions']
                require(session['id'] and record == [[session['id'], [{'text': draft}]]],
                        '存储的会话或草稿原文不符')
            expect(prompt).to_have_js_property('innerText', draft)
        finally:
            context.close()
        require(not errors, errors)


if __name__ == '__main__':
    with tempfile.TemporaryDirectory(prefix='draft-') as work, sync_playwright() as p:
        for layout in ('ide', 'agent'):
            check_draft(p.chromium, Path(work) / layout, layout)
            print(f'PASS {layout} draft')
    print('PASS draft cold reopen')

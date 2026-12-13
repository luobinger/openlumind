"""python3 -B product/recon/agent_runtime/archive_ui.py

正式 dist，沿用 draft.py 的离线页面与 IPC。只对 conversation_snapshot_save
注入拒绝，成功时仅在内存保留本次页面提交的值，不推断原生 SQLite 的状态。
"""
import json
import tempfile
from pathlib import Path
from time import time_ns
from uuid import uuid4

from playwright.sync_api import expect, sync_playwright

from chat import require
from draft import IPC, WATCH_TOAST, serve
from layout import expect_layout, select_layout


WARNING = ('对话存档没能写到这台电脑上，可能是磁盘满了。下次保存时会再试；'
           '存上之前先别退出，不然重开后最近的对话或标签可能不在。')


def check_archive(chromium, profile, layout):
    """在全新配置下切换模式触发保存，再用同一配置冷重开。"""
    marker = uuid4().hex
    draft = f'未发送草稿 {marker}\n第二行'
    attempts, warnings, errors, loads = [], [], [], []
    prefs = saved = None

    def host(command, args):
        """重开时只回放已确认的快照，失败写入绝不能成为恢复来源。"""
        nonlocal prefs, saved
        if command == 'plugin:store|get':
            return [prefs, prefs is not None]
        if command == 'plugin:store|set':
            prefs = args['value']
            if marker in json.dumps(prefs):
                errors.append('草稿进入偏好')
        if command == 'conversation_snapshot_load':
            loads.append(saved)
            return saved
        if command == 'conversation_snapshot_save':
            snapshot = args['snapshot']
            raw = json.dumps(snapshot, ensure_ascii=False)
            if marker in raw:
                errors.append('草稿进入会话快照')
            session = snapshot['sessions'][snapshot['activeIdx']]
            attempts.append((session['id'], session['mode']))
            if len(attempts) in (1, 2, 4):
                raise RuntimeError('isolated snapshot write failure')
            revision = saved['revision'] + 1 if saved else 1
            saved = dict(snapshot=snapshot, revision=revision, recoveredFromBackup=False,
                         updatedAt=time_ns() // 1_000_000)
            return dict(revision=revision, unchanged=False, bytes=len(raw.encode()), deferred=False)
        if command == 'ai_chat_with_tools':
            errors.append('不应触发模型调用')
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
            page.expose_function('fixtureWarning', lambda text: warnings.append((len(attempts), text)))
            page.add_init_script(script=IPC + WATCH_TOAST + '''
                window.saveReplies = 0;
                const dispatch = window.fixtureIPC;
                window.fixtureIPC = (command, args) => {
                    const result = dispatch(command, args);
                    if (command !== 'conversation_snapshot_save') return result;
                    return result.finally(() => window.saveReplies++);
                };
            ''')
            page.goto('http://localhost/', wait_until='networkidle')
            prompt = page.locator('#prompt')
            picker = page.locator('#modePickerBtn')
            toast = page.locator('#toast')
            if reopen:
                expect_layout(page, layout)
                require(loads == [None, confirmed], '未重载最后一次成功提交的快照')
                expect(picker).to_contain_text('Plan')
                expect(prompt).to_have_js_property('innerText', draft)
                expect(toast).to_have_css('opacity', '0')
                continue

            select_layout(page, layout)
            expect(prompt).to_be_empty()
            page.wait_for_function('() => window.saveReplies >= 1')
            session_id = attempts[0][0]
            require(session_id and attempts == [(session_id, 'agent')] and not warnings,
                    ('首次保存应静默失败', attempts, warnings))

            def switch(label, number, mode):
                """空输入框下切换模式，确保操作只修改本会话，避免发送草稿。"""
                picker.click()
                page.get_by_text(label, exact=True).filter(visible=True).click()
                page.wait_for_function('n => window.saveReplies >= n', arg=number)
                require(len(attempts) == number and attempts[-1] == (session_id, mode), attempts)

            switch('Ask', 2, 'chat')
            expect(toast).to_have_css('opacity', '1')
            expect(toast).to_be_in_viewport()
            expect(toast).to_have_text(WARNING)
            require(saved is None and warnings == [(2, WARNING)], warnings)
            print(f'{layout} 第 2 次连续失败可见「{toast.inner_text()}」')
            switch('Agent', 3, 'agent')
            require(saved and saved['revision'] == 1, '后续保存未恢复')
            # 既有提示可能延时淡出。等它不可见后重新监听，避免把上次的残留算作新告警。
            expect(toast).to_have_css('opacity', '0', timeout=15000)
            page.evaluate(WATCH_TOAST)
            switch('Ask', 4, 'chat')
            require(saved['revision'] == 1, '失败时不应更新存档')
            switch('Plan', 5, 'plan')
            require(saved['revision'] == 2, '第二次恢复后未确认写入')
            confirmed = saved
            prompt.fill(draft)
            record = page.wait_for_function('''id => {
                const key = Object.keys(localStorage).find(k => k.endsWith('.composer-drafts'));
                const raw = key && localStorage.getItem(key);
                return raw?.includes(id) && JSON.parse(raw).drafts;
            }''', arg=marker).json_value()
            require(record == [[session_id, [{'text': draft}]]], '本地草稿未绑定原会话')
        finally:
            context.close()
    require(not errors, errors)
    require(warnings == [(2, WARNING)], ('恢复后单次失败或重开仍告警', warnings))


if __name__ == '__main__':
    with tempfile.TemporaryDirectory(prefix='archive-') as work, sync_playwright() as p:
        for layout in ('ide', 'agent'):
            check_archive(p.chromium, Path(work) / layout, layout)
            print(f'PASS {layout} archive fail/fail/ok/fail/ok + cold reopen Plan & draft')

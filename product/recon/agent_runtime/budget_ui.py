"""在正式聊天页模拟 ai.rs 返回的错误。python3 -B product/recon/agent_runtime/budget_ui.py"""
from urllib.parse import urlsplit

from playwright.sync_api import expect, sync_playwright

from chat import HERE, require
from draft import serve
from layout import journal_stub, open_project, select_layout


LIMIT = '最终请求含预留输出超过上下文上限 225000 tok'
# 保留原生 invoke 的字符串拒绝，避免 Python 异常引入额外的前缀和堆栈。
IPC = (HERE / 'ipc.js').read_text(encoding='utf-8') + '''
(() => {
    const ipc = window.__TAURI_INTERNALS__, invoke = ipc.invoke;
    ipc.invoke = async (cmd, args) => {
        if (cmd === 'ai_chat_with_tools') throw await fixtureIPC(cmd, {});
        return invoke(cmd, args);
    };
})();
'''


def drive(browser, layout, detail, local):
    calls, errors = [], []
    page = browser.new_page(locale='zh-CN', service_workers='block')
    page.set_default_timeout(12000)

    def host(cmd, args):
        if cmd == 'plugin:dialog|open':
            return '/fixture/project'
        if cmd == 'home_dir':
            return '/fixture'
        if cmd == 'read_dir':
            return [dict(name='entry.js', path='/fixture/project/entry.js', isDir=False)] if args['path'] == '/fixture/project' else []
        if cmd == 'agent_journal':
            return journal_stub(args['request'])
        if cmd == 'ai_chat_with_tools':
            calls.append(cmd)
            return 'AI request failed (413 Payload Too Large): ' + detail

    def respond(route):
        if urlsplit(route.request.url).path == '/api/ide/context-event':
            return route.fulfill(json={'ok': True}, headers={'Access-Control-Allow-Origin': '*'})
        return serve(route)

    try:
        page.route('**/*', respond)
        page.route_web_socket('**/*', lambda ws: ws.close())
        page.on('pageerror', lambda e: errors.append(e.name))
        page.expose_function('fixtureIPC', host)
        page.add_init_script(IPC)
        page.goto('http://localhost/', wait_until='networkidle')
        select_layout(page, layout)
        open_project(page, layout, 'entry.js')
        page.locator('#prompt').fill('请继续')
        page.locator('#prompt').press('Enter')
        error = page.locator('.msg__body .msg__error')
        expect(error).to_be_visible(timeout=12000)
        text = error.inner_text()
        actions = page.locator('.msg__body [data-err-act]')
        print(layout, text, actions.all_inner_texts())
        require(detail in text, 'missing error details')
        if local:
            require('本地上下文不足' in text and '新建会话' in text and '模型那边' not in text, text)
            expect(actions).to_have_count(0)
        else:
            require('模型那边不接' in text and '本地上下文不足' not in text, text)
            expect(actions).to_have_text(['换个模型重试'])
        require(len(calls) == 1 and not errors, (len(calls), errors))
    finally:
        page.unroute_all(behavior='wait')
        page.close()


if __name__ == '__main__':
    with sync_playwright() as playwright:
        browser = playwright.chromium.launch(channel='chrome')
        try:
            for mode in ('ide', 'agent'):
                drive(browser, mode, LIMIT, True)
                drive(browser, mode, LIMIT + '（输入 220000，预留输出 8192）', True)
                drive(browser, mode, 'request rejected by provider', False)
        finally:
            browser.close()
        print('PASS budget UI ide agent')

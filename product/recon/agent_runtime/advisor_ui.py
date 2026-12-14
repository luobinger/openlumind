"""正式 dist：显式 Plan 顾问请求与模型回执。仅模拟桌面 IPC、网关及模型。

python3 -B product/recon/agent_runtime/advisor_ui.py
MDO https://mrday.one/zh-CN/docs/hooks 说明 Plan 可问只读顾问，未要求自动触发。
"""
from urllib.parse import urlsplit
from uuid import uuid4

from playwright.sync_api import expect, sync_playwright

from chat import HERE, require
from draft import serve
from layout import open_project, select_layout


# ipc.js 为任务卡提取的摘要没有顾问正文。只把实际工具回执交给夹具，避免输出整个会话。
IPC = (HERE / 'ipc.js').read_text(encoding='utf-8') + '''
window.__OPENLUMIND_RUNTIME__ = {managed:true, baseUrl:'http://localhost', token:'fixture'};
(() => {
    const ipc = window.__TAURI_INTERNALS__, invoke = ipc.invoke;
    ipc.invoke = async (cmd, args) => {
        if (cmd === 'ai_chat_with_tools') {
            await fixtureWindow(Object.keys(args), (args.tools || args.toolSchemas || []).map(t => t.function?.name || t.name || t));
            await fixtureTools(args.messages.filter(m => m.role === 'tool')
                .map(m => [m.tool_call_id, m.content]));
        }
        return invoke(cmd, args);
    };
})();
'''


def check_plan(browser, layout):
    """每种工作区使用独立上下文，从模式菜单到下次模型请求，核对一次显式咨询。"""
    goal = '请教一次只读顾问，给出求和函数的测试方案。不要改文件。'
    advice = '建议加入零值用例 ' + uuid4().hex
    reply = '建议对零值求和进行测试。'
    root = '/fixture/plan'
    run_id = uuid4().hex
    requests, receipts, errors, windows = [], [], [], []

    def route_local(route):
        """不放行任何网络请求；顾问响应只有走到指定入口才会产生。"""
        request = route.request
        url = urlsplit(request.url)
        if url.netloc != 'localhost':
            return route.abort()
        if url.path == '/api/agent/advisor':
            requests.append((request.method, request.headers.get('x-ide-mode'), len(receipts)))
            return route.fulfill(json={'advice': advice})
        if url.path == '/api/ide/context-event':
            return route.fulfill(json={'ok': True})
        return serve(route)

    def host(command, args):
        """仅提供内存项目，模型请求一次 advisor 后即收尾，不执行真实命令或修改文件。"""
        if command == 'plugin:dialog|open':
            return root
        if command == 'home_dir':
            return '/fixture'
        if command == 'read_dir':
            return [dict(name='sum.mjs', path=root + '/sum.mjs', isDir=False)] if args['path'] == root else []
        if command == 'path_mtimes':
            return [0] * len(args['paths'])
        if command == 'agent_journal':
            req = args['request']
            seq = req.get('expectedSeq', 0) if req.get('op') == 'sync_ledger' else req.get('expectedSeq', 0) + 1
            return dict(runId=run_id, generation=1, seq=seq, pending=False)
        if command == 'ai_chat_with_tools':
            if len(receipts) == 1:
                return [dict(kind='toolCall', index=0, id='call_plan', name='advisor', arguments='{}'),
                        dict(kind='finishReason', reason='tool_calls'), dict(kind='done')]
            return [dict(kind='token', delta=reply), dict(kind='finishReason', reason='stop'), dict(kind='done')]
        if command == 'write_text_file_if_unchanged':
            errors.append(command)
        if command == 'task_run_capture':
            # 打开项目会探测系统、Git 和游戏引擎；一律拒绝，不能误计为顾问执行命令。
            raise ValueError('command blocked')

    context = browser.new_context(service_workers='block', locale='zh-CN')
    try:
        context.route('**/*', route_local)
        context.route_web_socket('**/*', lambda ws: ws.close())
        page = context.new_page()
        page.set_default_timeout(8000)
        page.on('pageerror', lambda e: errors.append(e.name))
        page.expose_function('fixtureIPC', host)
        page.expose_function('fixtureWindow', lambda keys, names: windows.append((keys, names.count('advisor'))))
        page.expose_function('fixtureTools', lambda tools: receipts.append(tools))
        page.add_init_script(script=IPC)
        page.goto('http://localhost/', wait_until='networkidle')
        select_layout(page, layout)
        open_project(page, layout, 'sum.mjs')
        mode = page.locator('#modePickerBtn')
        mode.click()
        page.get_by_role('button', name='Plan', exact=True).click()
        expect(mode).to_have_text('Plan')
        prompt = page.locator('#prompt')
        prompt.fill(goal)
        prompt.press('Enter')
        # IDE 的计划面板也会镜像回复，核对聊天区本身。
        expect(page.locator('#chat').get_by_text(reply, exact=True)).to_be_visible(timeout=8000)
        require(not errors, errors)
        # 必须发生在第一轮显式请求之后、第二次模型 IPC 之前；不能只看到一个工具编号就算成功。
        require(requests == [('POST', 'plan', 1)], (layout, requests, receipts))
        require(receipts == [[], [['call_plan', '〔外部数据〕\n' + advice]]], (layout, receipts))
        require([count for _, count in windows] == [1, 1], (layout, windows))
    finally:
        context.close()


if __name__ == '__main__':
    with sync_playwright() as p:
        browser = p.chromium.launch(channel='chrome', headless=True)
        failures = []
        try:
            for layout in ('ide', 'agent'):
                try:
                    check_plan(browser, layout)
                except AssertionError as exc:
                    failures.append(f'{layout}: {exc}')
        finally:
            browser.close()
        require(not failures, '\n'.join(failures))
    print('PASS advisor UI ide agent')


"""V11：正式 dist 同页两会话并发，停止当前会话不得影响另一会话。"""
from playwright.sync_api import expect, sync_playwright

from chat import HERE, require
from draft import serve
from layout import expect_layout, journal_stub, open_project, select_layout


ROOT = '/fixture/sessions'
FIRST, SECOND = '甲解释加法', '乙解释减法'
OK, LATE = '甲正常答复', '乙迟到答复'
PARTIAL = '乙停止前片段'

# 模型流分两次送达同一真实 Channel，不能用一次完成的回复冒充并发。
IPC = (HERE / 'ipc.js').read_text(encoding='utf-8') + '''
(() => {
  const ipc = window.__TAURI_INTERNALS__, {invoke, transformCallback} = ipc;
  const callbacks = new Map();
  ipc.transformCallback = cb => {
    const id = transformCallback(cb);
    callbacks.set(id, cb);
    return id;
  };
  const log = window.sessionLog = {models:[], cancels:[], summaries:[], settled:[]};
  const streams = new Map();
  window.deliver = (id, delta, done) => streams.get(id)(delta, done);
  ipc.invoke = async (cmd, args) => {
    if (cmd === 'cancel_ai') log.cancels.push(args.requestId);
    if (cmd === 'session_summary_write') log.summaries.push(args.record.sessionId);
    if (cmd !== 'ai_chat_with_tools') return invoke(cmd, args);
    const {cancelId, requestId, ideSessionId} = args.config;
    const id = cancelId || requestId;
    const users = args.messages.filter(m => m.role === 'user').map(m => m.content);
    log.models.push({id, session:ideSessionId, users, start:performance.now()});
    const callback = callbacks.get(args.onEvent.id);
    let index = 0;
    const send = message => callback({message, index:index++});
    await new Promise(resolve => streams.set(id, (delta, done) => {
      send({kind:'token', delta});
      if (done) {
        send({kind:'finishReason', reason:'stop'});
        send({kind:'done'});
        streams.delete(id);
        resolve();
      }
    }));
    log.settled.push(id);
  };
})();
'''


def host(command, args):
    """只为项目选择器提供虚拟目录；会话和消息由正式页面创建。"""
    if command == 'plugin:dialog|open':
        return ROOT
    if command == 'home_dir':
        return '/fixture'
    if command == 'read_dir':
        return [dict(name='entry.js', path=ROOT + '/entry.js', isDir=False)] if args['path'] == ROOT else []
    if command == 'agent_journal':
        return journal_stub(args['request'])


def setup(page, layout):
    """拦截所有外部访问，Code Map 只回执成功，不访问实际网关。"""
    page.set_default_timeout(8000)
    page.route('**/*', serve)
    page.route('**/api/ide/context-event', lambda route: route.fulfill(
        json={'ok': True}, headers={'Access-Control-Allow-Origin': '*'}))
    page.route_web_socket('**/*', lambda ws: ws.close())
    page.expose_function('fixtureIPC', host)
    page.add_init_script(script=IPC)
    page.goto('http://localhost/', wait_until='networkidle')
    select_layout(page, layout)
    open_project(page, layout, 'entry.js')


def drive(page, layout):
    """甲保持挂起，乙收到部分正文后点停止，再强制投递乙的迟到数据。"""
    errors = []
    page.on('pageerror', lambda e: errors.append(e.name))
    setup(page, layout)
    prompt, chat = page.locator('#prompt'), page.locator('#chat')
    stop = page.locator('#sendBtn.is-stop')
    add = page.locator('.chat-tab--add' if layout == 'ide' else '.desk-folder__add')
    tabs = page.locator('.chat-tab' if layout == 'ide' else '.desk-sess')
    for n, text in enumerate((FIRST, SECOND), 1):
        if n == 2:
            add.click()
            expect(chat).not_to_contain_text(FIRST)
        prompt.fill(text)
        prompt.press('Enter')
        page.wait_for_function('n => sessionLog.models.length >= n', arg=n)
        expect(stop).to_be_visible()
        expect(chat).to_contain_text(text)

    log = page.evaluate('sessionLog')
    a, b = log['models']
    require([a['users'], b['users']] == [[FIRST], [SECOND]], log)
    for key in ('session', 'id'):
        require(a[key] and b[key] and a[key] != b[key], log)
    require(not log['settled'] and not log['summaries'] and not log['cancels'], log)
    page.evaluate('args => deliver(...args)', [b['id'], PARTIAL, False])
    expect(chat).to_contain_text(PARTIAL, use_inner_text=True)
    # 正式发送键在 500ms 内忽略连击；只等防连击窗口，不释放任一模型。
    page.wait_for_function('() => performance.now() - sessionLog.models[1].start >= 500')
    stop.click()
    page.wait_for_function('id => sessionLog.cancels.includes(id)', arg=b['id'])
    log = page.evaluate('sessionLog')
    require(not log['settled'] and a['id'] not in log['cancels'], log)

    tabs.filter(has_text=FIRST).click()
    expect(chat).to_contain_text(FIRST)
    expect(stop).to_be_visible()
    page.evaluate('args => deliver(...args)', [b['id'], LATE, True])
    page.wait_for_function('() => sessionLog.summaries.length > 0')
    log = page.evaluate('sessionLog')
    require(log['summaries'] == [b['session']] and a['id'] not in log['cancels'], log)
    expect(stop).to_be_visible()
    page.evaluate('args => deliver(...args)', [a['id'], OK, True])
    page.wait_for_function('() => sessionLog.summaries.length >= 2')
    expect(chat).to_contain_text(OK, use_inner_text=True)
    expect(stop).to_have_count(0)
    for marker in (SECOND, PARTIAL, LATE):
        expect(chat).not_to_contain_text(marker)
    expect(page.locator('.msg__error:visible')).to_have_count(0)
    tabs.filter(has_text=SECOND).click()
    expect(chat).to_contain_text(SECOND)
    for marker in (FIRST, OK, LATE):
        expect(chat).not_to_contain_text(marker)
    expect(stop).to_have_count(0)
    expect(page.locator('.msg__error:visible')).to_have_count(0)
    expect_layout(page, layout)
    log = page.evaluate('sessionLog')
    require(log['models'] == [a, b] and log['settled'] == [b['id'], a['id']], log)
    require(log['summaries'] == [b['session'], a['session']], log)
    # 会话级清理句柄并非真正取消模型，只统计与两个模型标识匹配的请求。
    require([i for i in log['cancels'] if i in (a['id'], b['id'])] == [b['id']], log)
    require(not errors, errors)
    print(layout, log, flush=True)


if __name__ == '__main__':
    failures = []
    with sync_playwright() as pw:
        browser = pw.chromium.launch(channel='chrome', headless=True)
        try:
            for layout in ('ide', 'agent'):
                page = browser.new_page(service_workers='block', locale='zh-CN')
                try:
                    drive(page, layout)
                except Exception as error:
                    failures.append(f'{layout}: {type(error).__name__}: {error}')
                    print(layout, page.evaluate('window.sessionLog'), flush=True)
                finally:
                    page.close()
        finally:
            browser.close()
    require(not failures, '\n'.join(failures))
    print('PASS session stop UI ide agent')

"""A14b / V11。在模型、排队、会话启动、提交或收尾阶段点停止，确认真实聊天页的中断和恢复。"""
import argparse
from pathlib import Path
from urllib.parse import urlsplit

from playwright.sync_api import expect, sync_playwright

from chat import HERE, require, wait_until_reported
from draft import serve
from layout import expect_layout, journal_stub, open_project, select_layout


IPC = (HERE / 'ipc.js').read_text(encoding='utf-8') + '''
(() => {
  const ipc=window.__TAURI_INTERNALS__, invoke=ipc.invoke;
  const counters=window.fixtureCounts={model:0,cancel:0,settled:0,summary:0,duplicate:0};
  const ids=new Set();
  let target;
  ipc.invoke=async(cmd,args)=>{
    if(cmd==='cancel_ai') {
      if(ids.has(args.requestId)) counters.duplicate++;
      ids.add(args.requestId);
      if(target && args.requestId===target) counters.cancel++;
    }
    if(cmd==='session_summary_write') counters.summary++;
    if(cmd!=='ai_chat_with_tools') return invoke(cmd,args);
    // 旧控制器还清理会话级句柄，不能把它的取消误计为实际模型取消。
    target=args.config?.cancelId || args.config?.requestId;
    counters.model++;
    if(['model','queue'].includes(window.fixtureStage) && counters.model===1) await new Promise(resolve=>window.releaseModel=resolve);
    try { return await invoke(cmd,args); } finally { counters.settled++; }
  };
})();
'''


def queue_followup(page, prompt):
    """真实点击和键盘排队都不应中断本轮，编辑和删除不得隐式发送。"""
    chips = page.locator('.queue-chip__text:visible')
    prompt.fill('排队甲')
    page.locator('#sendBtn:not(.is-stop)').click()
    expect(chips).to_have_text(['排队甲'])
    page.locator('.queue-chip__edit:visible').click()
    expect(chips).to_have_count(0)
    expect(prompt).to_have_text('排队甲', use_inner_text=True)
    prompt.fill('修改后保留')
    prompt.press('Enter')
    expect(chips).to_have_text(['修改后保留'])
    prompt.fill('这条删除')
    prompt.press('Enter')
    expect(chips).to_have_text(['修改后保留', '这条删除'])
    page.locator('.queue-chip').filter(has_text='这条删除').locator('.queue-chip__del').click()
    expect(chips).to_have_text(['修改后保留'])
    expect(prompt).to_be_empty()
    require(page.evaluate('fixtureCounts.model===1 && fixtureCounts.cancel===0 && fixtureCounts.settled===0'), 'queue interrupted model')


def drive(browser, layout, stage, output):
    """在指定阶段停住一次真实对话，确认 UI 停止后没有第二次派发。"""
    pending_model = stage in ('model', 'queue')
    startup = stage in ('SessionStart', 'UserPromptSubmit')
    root = '/fixture/stop'
    events, held, errors, cancelled = [], [], [], []
    marker = '迟到回复不应显示'
    page = browser.new_page(service_workers='block', locale='zh-CN')
    page.set_default_timeout(8000)

    def host(command, args):
        if command == 'plugin:dialog|open':
            return root
        if command == 'home_dir':
            return '/fixture'
        if command == 'read_dir':
            return [dict(name='entry.js', path=root + '/entry.js', isDir=False)] if args['path'] == root else []
        if command == 'agent_journal':
            return journal_stub(args['request'])
        if command == 'ai_chat_with_tools':
            return [dict(kind='token', delta=marker if pending_model else '已收到问题。'),
                    dict(kind='finishReason', reason='stop'), dict(kind='done')]
        if command == 'write_text_file_if_unchanged':
            errors.append('unexpected write')

    def respond(route):
        if urlsplit(route.request.url).path != '/api/ide/context-event':
            return serve(route)
        event = route.request.post_data_json['event']
        events.append(event)
        if not held and ((event == 'Stop' and stage == 'stop') or (startup and event == stage)):
            held.append(route)
            return
        route.fulfill(json={'ok': True}, headers={'Access-Control-Allow-Origin': '*'})

    def failed(request):
        if urlsplit(request.url).path == '/api/ide/context-event':
            cancelled.append((request.post_data_json['event'], request.failure))

    try:
        page.route('**/*', respond)
        page.route_web_socket('**/*', lambda ws: ws.close())
        page.on('pageerror', lambda e: errors.append(e.name))
        page.on('requestfailed', failed)
        page.expose_function('fixtureIPC', host)
        page.expose_function('waitingStop', lambda: bool(held))
        page.add_init_script(script=f'window.fixtureStage="{stage}";\n' + IPC)
        page.goto('http://localhost/', wait_until='networkidle')
        select_layout(page, layout)
        open_project(page, layout, 'entry.js')
        prompt = page.locator('#prompt')
        prompt.fill('只说明加法的含义，不调用工具。')
        prompt.press('Enter')
        if pending_model:
            page.wait_for_function('() => !!window.releaseModel')
        else:
            wait_until_reported(page, 'waitingStop')
            require(len(held) == 1 and events[-1] == (stage if startup else 'Stop'), events)
        expect(prompt).to_be_empty()
        stop = page.locator('#sendBtn.is-stop')
        expect(stop).to_be_visible()
        # 发送后的 500ms 由正式页面的防连击逻辑忽略。模型和收尾仍挂起，避免把正常结束算成点击成功。
        page.wait_for_function('start => performance.now() - start >= 500', arg=page.evaluate('performance.now()'))
        if stage == 'queue':
            queue_followup(page, prompt)
            page.wait_for_function('start => performance.now() - start >= 500', arg=page.evaluate('performance.now()'))
        if startup:
            with page.expect_event('requestfailed', predicate=lambda r: r == held[0].request, timeout=2500):
                stop.click()
            expect(stop).to_have_count(0)
            require(cancelled == [(stage, 'net::ERR_ABORTED')], cancelled)
            require(page.evaluate('fixtureCounts.model') == 0, 'cancelled turn dispatched a model')
            expect(page.locator('.msg__error:visible')).to_have_count(0)
            # 同一会话再发一句，不放行被挂起的旧请求。
            page.wait_for_function('start => performance.now() - start >= 500', arg=page.evaluate('performance.now()'))
            require(page.evaluate('fixtureCounts.summary') == 0, 'startup cancellation overwrote summary')
            prompt.fill('再解释一次减法。')
            prompt.press('Enter')
            expect(page.locator('#chat')).to_contain_text('已收到问题。')
            expect(stop).to_have_count(0)
            page.wait_for_function('() => fixtureCounts.settled === 1 && fixtureCounts.summary > 0')
            counts = page.evaluate('fixtureCounts')
            require(counts['model'] == counts['settled'] == counts['summary'] == 1, counts)
            require(not counts['duplicate'] and not counts['cancel'], counts)
            require(events == ['SessionStart', stage, 'UserPromptSubmit', 'Stop'], events)
            require(not errors, errors)
            expect(page.locator('.msg__error:visible')).to_have_count(0)
            expect_layout(page, layout)
            print(layout, stage, counts, events, cancelled, errors, flush=True)
            return
        stop.click()
        if pending_model:
            page.wait_for_function('() => fixtureCounts.cancel === 1 && fixtureCounts.settled === 0', timeout=1800)
            page.evaluate('() => releaseModel()')
        page.wait_for_function('() => fixtureCounts.summary > 0')
        expect(stop).to_have_count(0)
        expect_layout(page, layout)
        if stage == 'queue':
            expect(page.locator('.queue-chip__text:visible')).to_have_text(['修改后保留'])
            expect(page.locator('#chat')).not_to_contain_text('修改后保留')
        counts = page.evaluate('() => fixtureCounts')
        print(layout, stage, counts, events, cancelled, errors, flush=True)
        require(counts['model'] == counts['settled'] == counts['summary'] == 1, counts)
        require(events == ['SessionStart','UserPromptSubmit'] + (['Stop'] if stage == 'stop' else []), events)
        require(not errors, errors)
        require(counts['duplicate'] == 0, counts)
        if pending_model:
            require(counts['cancel'] == 1, counts)
            expect(page.locator('#chat')).not_to_contain_text(marker)
        else:
            require(len(cancelled) == 1 and cancelled[0][0] == 'Stop' and 'ABORTED' in cancelled[0][1], cancelled)
        expect(page.locator('.msg__error:visible')).to_have_count(0)
    finally:
        if output:
            page.screenshot(path=output / f'{layout}-{stage}.png')
        # 浏览器中止 fetch 并不会完成 Playwright 的路由回调。只在取消断言之后释放它，避免退出挂起。
        for route in held:
            route.abort()
        page.unroute_all(behavior='wait')
        page.close()


if __name__ == '__main__':
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--screenshots', type=Path)
    args = parser.parse_args()
    failures = []
    with sync_playwright() as pw:
        browser = pw.chromium.launch(channel='chrome', headless=True)
        try:
            for layout in ('ide', 'agent'):
                for stage in ('model', 'stop', 'queue', 'SessionStart', 'UserPromptSubmit'):
                    try:
                        drive(browser, layout, stage, args.screenshots)
                    except Exception as error:
                        failures.append(f'{layout} {stage}: {type(error).__name__}: {error}')
        finally:
            browser.close()
    require(not failures, '\n'.join(failures))
    print('PASS stop UI ide agent')

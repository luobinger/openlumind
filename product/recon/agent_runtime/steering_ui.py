"""A14d：比较正式页面排队和立即插入，不用摘要次数代替模型派发次数。"""
import argparse
from playwright.sync_api import expect, sync_playwright
from chat import DIST, HERE, require
from draft import serve
from layout import expect_layout, open_project, select_layout
from session_stop_ui import FIRST, IPC, host


def setup(page, layout, independent=False):
    """独立页只在本页替换宿主依赖；旧入口被选中即失败，输出一致也不算独立。"""
    page.set_default_timeout(8000)
    page.route('**/*', serve)
    page.route('**/api/ide/context-event', lambda route: route.fulfill(
        json={'ok': True}, headers={'Access-Control-Allow-Origin': '*'}))
    if independent:
        main, = (p for p in (DIST / 'assets').glob('main-*.js')
                 if 'async function eM(step,call,root,run)' in p.read_text(encoding='utf-8'))
        source = main.read_text(encoding='utf-8')
        anchor, legacy = '__olCreateContextHost({', 'run(options,__olWave3LegacyRun)'
        require(source.count(anchor) == source.count(legacy) == 1, 'driver anchor changed')
        source = source.replace(anchor, anchor + 'roundDriver:window.fixtureDriver,').replace(
            legacy, "run(options,()=>{throw Error('legacy selected')})")
        page.route('**/assets/' + main.name + '*',
                   lambda r: r.fulfill(body=source, content_type='text/javascript'))
    page.route_web_socket('**/*', lambda ws: ws.close())
    page.expose_function('fixtureIPC', host)
    driver = (HERE / 'round_adapter.js').read_text(encoding='utf-8') if independent else ''
    page.add_init_script(script='window.batchTrace={};' + IPC + driver)
    page.goto('http://localhost/', wait_until='networkidle')
    select_layout(page, layout)
    open_project(page, layout, 'entry.js')


def observe(page):
    """只看页面真实记录：派发次数、会话与取消编号、各请求里的插话、摘要和可见正文。"""
    log = page.evaluate('sessionLog')
    models = log['models']
    chat = page.locator('#chat').inner_text()
    return {
        'models': len(models),
        'sessions': sorted({m['session'] for m in models}),
        'ids_unique': len({m['id'] for m in models}) == len(models),
        'inserted': [str(m['users']).count('修改后保留') for m in models],
        # 只数本轮模型请求被取消的次数。辅助请求（意图/计划）的取消不算本轮插话行为。
        'cancels': sum(1 for item in log['cancels'] if item in {m['id'] for m in models}),
        'summaries': len(log['summaries']),
        'first_visible': chat.count('第一句答完。'),
        'second_visible': chat.count('第二句答完。'),
        'stop': page.locator('#sendBtn.is-stop').count(),
    }


def expect_trace(trace, action, independent):
    """同一份观察下逐项核对；插入的两条实现差异单独断言，不拿相等掩盖。"""
    inserted = action == 'insert'
    require(trace['models'] == 2, trace)
    require(len(trace['sessions']) == 1 and trace['ids_unique'], trace)
    require(trace['inserted'] == [0, 1], trace)
    # 摘要按轮算，不是同一轮写两份。独立循环先写完上一轮摘要再异步派发排队消息，
    # 所以排队场景两份；旧循环的派发抢在摘要之前，被取代那一轮跳过，只留一份。
    require(trace['summaries'] == (2 if independent and not inserted else 1), trace)
    # 插入的预期差异：旧循环取消首请求、丢掉首答；独立循环并入下一轮，首答保留。
    if inserted:
        require(trace['cancels'] == (0 if independent else 1), trace)
        require(trace['first_visible'] == (1 if independent else 0), trace)
    else:
        require(trace['cancels'] == 0 and trace['first_visible'] == 1, trace)
    require(trace['second_visible'] == 1 and trace['stop'] == 0, trace)


def drive(page, layout, action, independent=False):
    """在首轮挂起时编辑队列，验证补充只到本会话一次，插入后晚到正文不回显。"""
    errors = []
    page.on('pageerror', lambda e: errors.append(e.name))
    setup(page, layout, independent)
    prompt, chat = page.locator('#prompt'), page.locator('#chat')
    prompt.fill(FIRST)
    prompt.press('Enter')
    page.wait_for_function('() => sessionLog.models.length === 1')
    prompt.fill('旧补充')
    prompt.press('Enter')
    page.locator('.queue-chip__edit:visible').click()
    prompt.fill('修改后保留')
    prompt.press('Enter')
    prompt.fill('这条删除')
    prompt.press('Enter')
    page.locator('.queue-chip').filter(has_text='这条删除').locator('.queue-chip__del').click()
    expect(page.locator('.queue-chip__text:visible')).to_have_text(['修改后保留'])
    require(page.evaluate('sessionLog.models.length===1 && !sessionLog.settled.length'), 'premature dispatch')
    inserted = action == 'insert'
    if inserted:
        page.locator('.queue-chip__insert:visible').click()
        if not independent:
            page.wait_for_function('() => sessionLog.cancels.includes(sessionLog.models[0].id)')
    page.evaluate('() => deliver(sessionLog.models[0].id,"第一句答完。",true)')
    page.wait_for_function('() => sessionLog.models.length >= 2')
    page.evaluate('() => deliver(sessionLog.models[1].id,"第二句答完。",true)')
    page.wait_for_function('() => sessionLog.settled.length >= 2')
    page.wait_for_function('() => sessionLog.summaries.length >= 1')
    expect(page.locator('#sendBtn.is-stop')).to_have_count(0)
    expect(chat).to_contain_text('第二句答完。')
    expect_layout(page, layout)
    log = page.evaluate('sessionLog')
    a, b = log['models']
    require(a['session'] and a['session'] == b['session'] and a['id'] != b['id'], log)
    # 旧循环用取消首请求再重发实现插入；独立循环把插话并入下一轮，不取消也不重发。
    require((a['id'] in log['cancels']) == (inserted and not independent), log)
    require(b['id'] not in log['cancels'], log)
    require([str(m['users']).count('修改后保留') for m in (a, b)] == [0, 1], log)
    require(not errors and all(x not in str(b['users']) for x in ('旧补充', '这条删除')), (errors, log))
    require(chat.inner_text().count('第一句答完。') == int(not inserted or independent), chat.inner_text())
    trace = observe(page)
    expect_trace(trace, action, independent)
    print(layout, action, ('independent' if independent else 'legacy') + ' followup once', trace, flush=True)
    return trace


if __name__ == '__main__':
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--compare', action='store_true', help='同一场景逐项核对旧循环与独立驱动')
    options = parser.parse_args()
    with sync_playwright() as pw:
        browser = pw.chromium.launch(channel='chrome', headless=True)
        try:
            for layout in ('ide', 'agent'):
                for action in ('queued', 'insert'):
                    page = browser.new_page(service_workers='block', locale='zh-CN')
                    try:
                        legacy = drive(page, layout, action)
                    finally:
                        page.close()
                    if not options.compare:
                        continue
                    page = browser.new_page(service_workers='block', locale='zh-CN')
                    try:
                        candidate = drive(page, layout, action, independent=True)
                    finally:
                        page.close()
                    # 摘要与插入的取消差异有单独理由（见 expect_trace）；其余行为必须逐项相同。
                    # 两个页面各建自己的会话，编号天然不同；只比较数量与同一会话的约束。
                    skip = {'summaries', 'sessions', 'cancels', 'first_visible'}
                    require({k: v for k, v in legacy.items() if k not in skip} ==
                            {k: v for k, v in candidate.items() if k not in skip},
                            (layout, action, legacy, candidate))
                    print('MATCH steering', layout, action, flush=True)
        finally:
            browser.close()
    print('PASS steering compare ide agent' if options.compare else 'PASS steering UI ide agent')

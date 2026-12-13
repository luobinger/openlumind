"""V13：测正式页面从受控 IPC 到可见正文，不把这段时钟当成上游或原生首字。"""
from playwright.sync_api import expect, sync_playwright

from chat import require
from layout import expect_layout
from session_stop_ui import setup


FIRST, NEXT, LAST = '春雨', '润物', '细无声。'
LATE = '迟到片段不得显示'

# 在同一页面时钟上逐帧取样，避免把 IPC 收到首片误当作用户看到了正文，
# 也避免只看收尾 DOM 而漏报停止后曾经闪现的迟到正文。
WATCH = '''([first, next, late]) => {
    const chat = document.querySelector('#chat');
    const now = () => performance.now() - sessionLog.models[0].start;
    const t = window.streamTimes = {};
    window.mark = key => { t[key] = now(); };
    document.querySelector('#sendBtn').addEventListener('click', () => mark('click'), true);
    requestAnimationFrame(function sample() {
        const text = chat.innerText;
        if (text.includes(first)) t.first ??= now();
        if (text.includes(first + next)) t.next ??= now();
        if (text.includes(late)) t.late ??= now();
        if (!document.querySelector('#sendBtn.is-stop')) t.idle ??= now();
        if (t.end === undefined) requestAnimationFrame(sample);
        else mark('observed');
    });
}'''


def drive(page, layout, case):
    """只放行中文续片和终止条件，正常和取消共用同一正式界面与流式通道。"""
    errors = []
    page.on('pageerror', lambda e: errors.append(e.name))
    setup(page, layout)
    prompt, chat = page.locator('#prompt'), page.locator('#chat')
    stop = page.locator('#sendBtn.is-stop')
    prompt.fill('写一句诗，不调用工具。')
    prompt.press('Enter')
    page.wait_for_function('() => sessionLog.models.length === 1')
    expect(stop).to_be_visible()
    model = page.evaluate('sessionLog.models[0]')
    require(model['id'] and model['session'], model)
    page.evaluate(WATCH, [FIRST, NEXT, LATE])

    # 放行下一片前必须已经看见上一片；把整轮缓存到 done 才渲染会在这里失败。
    for key, delta, expected in [('first', FIRST, FIRST), ('next', NEXT, FIRST + NEXT)]:
        page.evaluate('([key, text]) => { mark(key+"Sent"); deliver(sessionLog.models[0].id, text, false); }',
                      [key, delta])
        page.wait_for_function('key => key in streamTimes', arg=key)
        expect(chat.get_by_text(expected, exact=True)).to_be_visible()
        expect(stop).to_be_visible()
    require(page.evaluate('!sessionLog.settled.length && !sessionLog.summaries.length'), 'early finish')
    cancel = case == 'cancel'
    if cancel:
        # 正式页面的防连击窗口内点击无效。取消指令到达后才向同一通道投递迟到正文。
        page.wait_for_function('() => performance.now() - sessionLog.models[0].start >= 500')
        stop.click()
        page.wait_for_function('id => sessionLog.cancels.includes(id)', arg=model['id'])
        page.evaluate('mark("cancelSeen")')
    page.evaluate('text => { mark("terminal"); deliver(sessionLog.models[0].id, text, true); }',
                  LATE if cancel else LAST)
    page.wait_for_function('() => sessionLog.summaries.length > 0 && "idle" in streamTimes')
    expect(stop).to_have_count(0)
    expect_layout(page, layout)
    expect(page.locator('.msg__error:visible')).to_have_count(0)
    if not cancel:
        expect(chat.get_by_text(FIRST + NEXT + LAST, exact=True)).to_be_visible()
        text = chat.inner_text()
        require(all(text.count(part) == 1 for part in (FIRST, NEXT, LAST)), text)
    page.evaluate('mark("end")')
    page.wait_for_function('() => "observed" in streamTimes')
    times, log = page.evaluate('[streamTimes, sessionLog]')
    print(layout, case, 'ms', {k: round(v, 1) for k, v in times.items()}, flush=True)
    require(not errors, errors)
    require(log['models'] == [model] and log['settled'] == [model['id']], log)
    require(log['summaries'] == [model['session']] and log['cancels'].count(model['id']) == int(cancel), log)
    require(times['firstSent'] <= times['first'] <= times['nextSent'] <= times['next'] < times['terminal'], times)
    require('late' not in times and LATE not in chat.inner_text(), times)
    if cancel:
        require(times['next'] <= times['click'] <= times['cancelSeen'] <= times['terminal'], times)
    require(times['idle'] >= times['click' if cancel else 'terminal'], times)


if __name__ == '__main__':
    failures = []
    with sync_playwright() as pw:
        browser = pw.chromium.launch(channel='chrome', headless=True)
        try:
            for layout in ('ide', 'agent'):
                for case in ('normal', 'cancel'):
                    page = browser.new_page(service_workers='block', locale='zh-CN')
                    try:
                        drive(page, layout, case)
                    except Exception as exc:
                        failures.append(f'{layout} {case}: {exc}')
                    finally:
                        page.close()
        finally:
            browser.close()
    require(not failures, '\n'.join(failures))
    print('PASS stream UI ide agent')

"""V11 正式聊天停止。默认回放 IPC；--rust 通过测试通道执行固定的临时 Node 命令。"""
import argparse
import json

from playwright.sync_api import expect, sync_playwright

from chat import COMMAND, HERE, require
from draft import serve
from layout import expect_layout, open_project, select_layout


IPC = (HERE / 'ipc.js').read_text(encoding='utf-8') + '''
(() => {
  const ipc=window.__TAURI_INTERNALS__, invoke=ipc.invoke;
  const log=window.commandLog={runs:[], cancels:[], models:0, summary:0, modelCancels:0, returned:0};
  let target;
  ipc.invoke=async (cmd,args={})=>{
    if(cmd==='task_run_capture' && args.command===window.fixtureCommand){
      log.runs.push(args.captureId);
      log.started=performance.now();
      log.executionLimit=args.timeoutSecs;
      if (window.startRust) {
        await startRust(args.captureId, args.timeoutSecs);
        // 只有前台命令的真实取消请求才能完成前台等待。后台由测试端独立放行。
        const receipt = await new Promise((resolve,reject)=>{
          window.finishCapture = (id, action)=>finishRust(id, action).then(resolve, reject);
        });
        log.returned++;
        log.native = {code:receipt.code, cancelled:receipt.cancelled, limit:receipt.effectiveTimeoutSecs};
        return receipt;
      }
      await new Promise(resolve=>window.finishCapture=resolve);
      log.returned++;
      const cancelled=log.cancels.includes(args.captureId);
      const output=cancelled?'':'BACKGROUND_OK';
      return {code:cancelled?130:0, stdout:output, stderr:'', combined:output,
              cancelled, timedOut:false, truncated:false, sandbox:'none', spoolPaths:[]};
    }
    if(cmd==='task_cancel_capture'){
      log.cancels.push(args.captureId);
      if (window.startRust) await window.finishCapture(args.captureId,'cancel');
      return log.runs.includes(args.captureId);
    }
    if(cmd==='session_summary_write') {
      log.summary++;
      (log.summaryOwners ??= []).push(args.record.sessionId);
    }
    if(cmd==='ai_chat_with_tools') {
      (log.owners ??= []).push(args.config.ideSessionId);
      if(JSON.stringify(args.messages).includes('乙未发送的草稿')) log.draftSent=true;
    }
    if(cmd==='cancel_ai' && target && args.requestId===target) log.modelCancels++;
    if(cmd==='ai_chat_with_tools' && ++log.models===2){
      log.waitMs=Math.round(performance.now()-log.started);
      target=args.config?.cancelId || args.config?.requestId;
      const result=args.messages.findLast(m=>m.role==='tool');
      log.running=result?.tool_call_id==='call_bash' && result.content.includes('"running":true') &&
          result.content.includes('"completed":false');
      await new Promise(resolve=>window.finishModel=resolve);
    }
    if(cmd==='ai_chat_with_tools' && log.models===3){
      log.notified=log.returned===1 && args.messages.some(m=>JSON.stringify(m.content).includes('BACKGROUND_OK'));
    }
    return invoke(cmd,args);
  };
})();
'''


def drive(browser, layout, stage, native=None):
    """同一条命令分别在前台、主动后台、超时转后台时点停，转交不能重启命令。"""
    background = stage != 'foreground'
    automatic = stage == 'timeout'
    switch = stage == 'switch'
    explicit = stage in ('background', 'switch')
    root = '/fixture/commands'
    errors, requests = [], []
    page = browser.new_page(service_workers='block', locale='zh-CN')
    page.set_default_timeout(8000)

    def host(command, args):
        if command == 'plugin:dialog|open':
            return root
        if command == 'home_dir':
            return '/fixture'
        if command == 'read_dir':
            return [dict(name='sum.test.mjs', path=root + '/sum.test.mjs', isDir=False)] if args['path'] == root else []
        if command == 'agent_journal':
            # 写入意图必须先取得有效的日记句柄，否则正式控制器会在发出命令前拒绝执行。
            request = args['request']
            seq = (request.get('expectedSeq') or 0) if request.get('op') == 'sync_ledger' else (request.get('expectedSeq') or 0) + 1
            return dict(runId='a' * 32, generation=1, seq=seq,
                        pending=request['op'] == 'intent')
        if command == 'ai_chat_with_tools':
            requests.append(args['receipt'].get('id'))
            if len(requests) > 1:
                # 停止后后台结果会发起独立的一轮通知，必须和刚才取消的模型回复区分开。
                reply = '迟到回复' if len(requests) == 2 else '已收到后台结果。'
                return [dict(kind='token', delta=reply), dict(kind='finishReason', reason='stop'), dict(kind='done')]
            options = dict(command=COMMAND, purpose='verify', background=explicit)
            if automatic:
                options['timeout_secs'] = 5
            return [dict(kind='toolCall', index=0, id='call_bash', name='bash', arguments=json.dumps(options)),
                    dict(kind='finishReason', reason='tool_calls'), dict(kind='done')]
        if command == 'write_text_file_if_unchanged':
            errors.append('unexpected write')
        if command == 'task_run_capture':
            raise ValueError('command blocked')

    try:
        page.route('**/*', serve)
        page.route('**/api/ide/context-event', lambda route: route.fulfill(
            json={'ok': True}, headers={'Access-Control-Allow-Origin': '*'}))
        page.route_web_socket('**/*', lambda ws: ws.close())
        page.on('pageerror', lambda e: errors.append(e.name))
        page.expose_function('fixtureIPC', host)
        if native:
            page.expose_function('startRust', native.start)
            page.expose_function('finishRust', native.finish)
        page.add_init_script(script=f'window.fixtureCommand={json.dumps(COMMAND)};\n' + IPC)
        page.goto('http://localhost/', wait_until='networkidle')
        select_layout(page, layout)
        open_project(page, layout, 'sum.test.mjs')
        prompt = page.locator('#prompt')
        question = f'请在{"后台" if explicit else "前台"}执行 `{COMMAND}`。'
        prompt.fill(question)
        prompt.press('Enter')
        page.wait_for_function('() => !!window.finishCapture', timeout=12000)
        require(page.evaluate('!!window.finishCapture'), page.evaluate('commandLog'))
        if automatic:
            # 此刻子进程确实就绪；若发出命令即转后台，这一例不能通过。
            require(page.evaluate('commandLog.models===1 && !window.finishModel'), 'not initially foreground')
        if background:
            page.wait_for_function('() => !!window.finishModel')
        expect(prompt).to_be_empty()
        stop = page.locator('#sendBtn.is-stop')
        expect(stop).to_be_visible()
        # 正式输入框忽略发出后 500ms 内的连击。此时命令仍未返回。
        page.wait_for_function('start => performance.now() - start >= 500', arg=page.evaluate('performance.now()'))
        before = page.evaluate('commandLog')
        require(len(before['runs']) == 1 and type(before['runs'][0]) is int and before['runs'][0] > 0, before)
        require(not before['cancels'] and not before['returned'] and not before['summary'], before)
        require(before['models'] == (2 if background else 1), before)
        if automatic:
            require(before['waitMs'] >= 4900 and before['executionLimit'] > 5, before)
        stop.click()
        if background:
            page.wait_for_function('() => commandLog.modelCancels > 0', timeout=2000)
            page.evaluate('() => finishModel()')
            page.wait_for_function('() => commandLog.summary > 0')
            expect(stop).to_have_count(0)
            stopped = page.evaluate('commandLog')
            require(before['running'] and stopped['models'] == 2 and stopped['summary'] == 1, stopped)
            require(not stopped['cancels'] and not stopped['returned'], stopped)
            expect(page.locator('#chat')).not_to_contain_text('迟到回复')
        else:
            page.wait_for_function('() => commandLog.cancels.length > 0', timeout=2000)
        if switch:
            # 命令已在甲启动，直到乙获得焦点后才允许完成，避免把回到甲后才通知当成通过。
            page.locator('.chat-tab--add' if layout == 'ide' else '.desk-folder__add').click()
            expect(page.locator('#chat')).not_to_contain_text(question)
            prompt.fill('乙未发送的草稿')
        if not native:
            page.evaluate('() => finishCapture()')
        elif background:
            require(not native.done and native.process.poll() is None, 'background ended before release')
            page.evaluate('id => finishCapture(id, "release")', before['runs'][0])
        page.wait_for_function('() => commandLog.summary > 0 && commandLog.returned > 0')
        if switch:
            page.wait_for_function('() => commandLog.summary >= 2')
            expect(prompt).to_have_text('乙未发送的草稿', use_inner_text=True)
            for text in (question, '后台已完成', '已收到后台结果。', 'BACKGROUND_OK'):
                expect(page.locator('#chat')).not_to_contain_text(text)
            tabs = page.locator('.chat-tab' if layout == 'ide' else '.desk-sess')
            tabs.filter(has_text='请在后台执行').click()
            expect(page.locator('#chat')).to_contain_text(question)
            expect(prompt).to_be_empty()
        if background:
            expect(page.locator('#chat')).to_contain_text('后台已完成')
            expect(page.locator('#chat')).to_contain_text('已收到后台结果。')
            page.wait_for_function('() => commandLog.summary >= 2')
        expect(stop).to_have_count(0)
        expect_layout(page, layout)
        expect(page.locator('#chat')).not_to_contain_text('迟到回复')
        after = page.evaluate('commandLog')
        if native:
            require(native.done and after['native']['cancelled'] == (not background), after)
            require(after['native']['limit'] == before['executionLimit'],
                    f"timeout requested={before['executionLimit']} effective={after['native']['limit']}")
            require((after['native']['code'] == 0) == background, after)
        require(after['runs'] == before['runs'] and after['returned'] == 1, after)
        require(after['summary'] == 1 + int(background) and after['modelCancels'] == int(background), after)
        require(after['models'] == before['models'] + int(background), after)
        owner = before['owners'][0]
        require(owner and after['owners'] == [owner] * after['models'], after)
        require(after['summaryOwners'] == [owner] * after['summary'] and not after.get('draftSent'), after)
        if background:
            require(after['notified'] and requests[1] == 'call_bash', after)
            expect(page.locator('#chat')).to_contain_text('已收到后台结果。')
            require(page.locator('#chat').inner_text().count('已收到后台结果。') == 1, after)
        require(after['cancels'] == ([] if background else before['runs']), after)
        expect(page.locator('.msg__error:visible')).to_have_count(0)
        require(not errors, errors)
    except Exception:
        print(page.locator('#chat').inner_text()[-500:], flush=True)
        raise
    finally:
        print(layout, stage, page.evaluate('window.commandLog'), errors, flush=True)
        page.close()


if __name__ == '__main__':
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--rust', action='store_true', help='Unix：核对实际执行器、子进程和磁盘状态')
    args = parser.parse_args()
    if args.rust:
        from rust_capture import RustCapture, test_executable
        executable = test_executable()
    failures = []
    with sync_playwright() as pw:
        browser = pw.chromium.launch(channel='chrome', headless=True)
        try:
            for layout in ('ide', 'agent'):
                for stage in ('foreground', 'background', 'timeout', 'switch'):
                    native = RustCapture(executable, stage != 'foreground') if args.rust else None
                    try:
                        drive(browser, layout, stage, native)
                    except Exception as exc:
                        failures.append(f'{layout} {stage} {type(exc).__name__}: {exc}')
                    finally:
                        if native:
                            native.close()
        finally:
            browser.close()
    require(not failures, '\n'.join(failures))
    print('PASS command stop Rust ide agent' if args.rust else 'PASS command stop UI ide agent')

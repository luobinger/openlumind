"""V11：在正式 dist 的审批、Worker、MCP 三处按停止。模型与 MCP 在 IPC 边界受控。"""
import json

from playwright.sync_api import expect, sync_playwright

from chat import HERE, require
from draft import serve
from layout import expect_layout, open_project, select_layout


IPC = (HERE / 'ipc.js').read_text(encoding='utf-8') + '''
(() => {
  const ipc=window.__TAURI_INTERNALS__, invoke=ipc.invoke;
  const t=window.toolTrace={models:[], cancelled:[], calls:[], stops:[], replies:0, summaries:0};
  const held=new Promise(resolve=>window.releaseTool=resolve);
  ipc.invoke=async(cmd,args={})=>{
    if(cmd==='mcp_user_config' && fixtureStage!=='worker')
      return {servers:{fixture:{command:'fixture',__michael:{approve:fixtureStage==='approval'?'ask':'auto'}}}};
    if(cmd==='mcp_connect_full') return {tools:[{name:'check',description:'检查样本',inputSchema:{type:'object',properties:{}}}]};
    if(cmd==='mcp_status') return true;
    if(cmd==='mcp_call_full') {
      t.calls.push([args.name,args.root,args.tool]);
      await held;
      t.replies++;
      return {content:[{type:'text',text:'LATE_MCP_RESULT'}]};
    }
    if(cmd==='mcp_cancel') { t.stops.push([args.name,args.root]); return true; }
    if(cmd==='cancel_ai') t.cancelled.push(args.requestId);
    if(cmd==='session_summary_write') t.summaries++;
    if(cmd==='ai_chat_with_tools') {
      t.models.push(args.config?.cancelId || args.config?.requestId);
      // Worker 后台派发时主模型也会立即取下一轮，须按子任务专有输入而非顺序定位。
      if(fixtureStage==='worker' && t.models.length>1) {
        if(args.messages.some(m=>m.role==='user' && String(m.content).includes('核对 entry.js 是否需要调整。')))
          t.child=t.models.at(-1);
        else t.parent=t.models.at(-1);
        await held;
        await invoke(cmd,args);
        t.replies++;
        return;
      }
    }
    return invoke(cmd,args);
  };
})();
'''


def drive(browser, layout, stage):
    """触发一次前台工具，Stop 后再放行宿主，检查取消对象和页面终态。"""
    root = '/fixture/stop-tools'
    worker = stage == 'worker'
    errors, models = [], []
    page = browser.new_page(service_workers='block', locale='zh-CN')
    page.set_default_timeout(5000)

    def host(command, args):
        if command == 'home_dir':
            return '/fixture'
        if command == 'plugin:dialog|open':
            return root
        if command == 'read_dir':
            return [dict(name='entry.js', path=root+'/entry.js', isDir=False)] if args['path']==root else []
        if command == 'ai_chat_with_tools':
            models.append(args['receipt'].get('id'))
            if len(models) == 1:
                payload = dict(role='frontend', description='核对入口', prompt='核对 entry.js 是否需要调整。', scope=['entry.js']) if worker else {}
                return [dict(kind='toolCall', index=0, id='call1', name='run_worker' if worker else 'mcp__fixture__check',
                             arguments=json.dumps(payload)), dict(kind='finishReason', reason='tool_calls'), dict(kind='done')]
            return [dict(kind='token',delta='LATE_WORKER_RESULT'),dict(kind='finishReason',reason='stop'),dict(kind='done')]
        if command == 'agent_journal':
            r = args['request']
            seq = (r.get('expectedSeq') or 0) if r.get('op') == 'sync_ledger' else (r.get('expectedSeq') or 0) + 1
            return dict(runId='a'*32, generation=1, seq=seq, pending=r['op']=='intent')
        if command == 'write_text_file_if_unchanged':
            errors.append('unexpected write')

    try:
        page.route('**/*', serve)
        page.route('**/api/ide/context-event', lambda r:r.fulfill(json={'ok':True},headers={'Access-Control-Allow-Origin':'*'}))
        page.route_web_socket('**/*',lambda ws:ws.close())
        page.on('pageerror',lambda e:errors.append(e.name))
        page.expose_function('fixtureIPC',host)
        page.add_init_script(script=f'window.fixtureStage="{stage}";\n' + IPC)
        page.goto('http://localhost/',wait_until='networkidle')
        select_layout(page,layout)
        open_project(page,layout,'entry.js')
        if stage == 'approval':
            if layout == 'agent':
                page.locator('.desk-account__gear').click()
            else:
                page.locator('#settingsBtn').click()
                page.get_by_text('设置', exact=True).filter(visible=True).click()
            page.get_by_text('智能体', exact=True).filter(visible=True).first.click()
            row = page.locator('.settings-row').filter(has=page.get_by_text('改动前审批', exact=True))
            toggle = row.get_by_role('switch')
            expect(toggle).to_have_attribute('aria-checked', 'false')
            toggle.click()
            expect(toggle).to_have_attribute('aria-checked', 'true')
            page.keyboard.press('Escape')
            expect(toggle).to_be_hidden()
        prompt=page.locator('#prompt')
        prompt.fill('请派 Worker 核对 entry.js。' if worker else '请使用 fixture 的 check 工具检查样本。')
        prompt.press('Enter')
        stop = page.locator('#sendBtn.is-stop')
        dialog = page.locator('dialog[open]')
        chat = page.locator('#chat')
        if worker:
            page.wait_for_function('() => toolTrace.parent && toolTrace.child')
            expect(chat).to_contain_text('核对入口')
        elif stage == 'approval':
            expect(dialog).to_contain_text('fixture/check')
        else:
            page.wait_for_function('() => toolTrace.calls.length > 0')
            expect(chat).to_contain_text('fixture · check')
        expect(stop).to_be_visible()
        # 正式页面对发送后的 500ms 防连击。等待时不允许自然收尾。
        page.wait_for_function('start => performance.now()-start >= 500', arg=page.evaluate('performance.now()'))
        before = page.evaluate('toolTrace')
        require(not before['summaries'] and not before['cancelled'] and not before['stops'], before)
        require(before['calls'] == ([['fixture', root, 'check']] if stage == 'mcp' else []), before)
        require(len(before['models']) == (3 if worker else 1), before)
        if stage == 'approval':
            # Esc 是拒绝而非停止；也不能强行穿过模态框点击底层按钮。
            dialog.get_by_text('停止本轮', exact=True).click(timeout=2000)
            expect(dialog).to_have_count(0)
        else:
            stop.click()
            if worker:
                page.wait_for_function('() => toolTrace.cancelled.includes(toolTrace.child) && toolTrace.cancelled.includes(toolTrace.parent)')
            else:
                page.wait_for_function('() => toolTrace.stops.length > 0')
            require(page.evaluate('toolTrace.replies === 0 && toolTrace.summaries === 0'), '提前收尾')
            page.evaluate('() => releaseTool()')
        expected = {'approval': 0, 'worker': 2, 'mcp': 1}[stage]
        page.wait_for_function('n => toolTrace.replies >= n && toolTrace.summaries > 0', arg=expected)
        expect(stop).to_have_count(0)
        expect_layout(page, layout)
        expect(page.locator('.msg__error:visible')).to_have_count(0)
        trace = page.evaluate('toolTrace')
        card = chat.inner_text()
        print(layout, stage, trace, card.splitlines()[-6:], flush=True)
        require(not errors and trace['summaries'] == 1 and trace['replies'] == expected, (errors, trace))
        require(trace['models'] == before['models'] and trace['calls'] == before['calls'], trace)
        require(trace['stops'] == ([['fixture', root]] if stage == 'mcp' else []), trace)
        require('LATE_WORKER_RESULT' not in card and 'LATE_MCP_RESULT' not in card, card)
        if worker:
            # 智能体布局的紧凑卡片只显示子任务标题，不单独呈现“已停止”。
            require(trace['child'] != trace['parent'] and '核对入口' in card, card)
            if layout == 'ide':
                require('已停止' in card, card)
            for target in ('child', 'parent'):
                require(trace['cancelled'].count(trace[target]) == 1, (target, trace))
        else:
            # 停止本轮不是拒绝授权，不能只因没有后续调用就让误报拒绝的卡片通过。
            require('已停止' in card and '用户已拒绝' not in card, card)
            # 同一份迟到成功在 IDE 中显示“完成 · 15 字”，智能体布局仅显示“15 字”。
            require('完成 ·' not in card and '15 字' not in card and '等你确认' not in card, card)
        require(len(trace['cancelled']) == len(set(trace['cancelled'])), trace)
    finally:
        page.close()


if __name__ == '__main__':
    failures = []
    with sync_playwright() as pw:
        browser = pw.chromium.launch(channel='chrome', headless=True)
        try:
            for layout in ('ide', 'agent'):
                for stage in ('approval', 'worker', 'mcp'):
                    try:
                        drive(browser, layout, stage)
                    except Exception as error:
                        failures.append(f'{layout} {stage}: {type(error).__name__}: {error}')
        finally:
            browser.close()
    require(not failures, '\n'.join(failures))
    print('PASS stop tools UI ide agent')

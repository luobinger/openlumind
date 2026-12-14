"""A16 正式 dist 聊天入口回归。需 Python Playwright、Chrome 和 Node，使用隔离 IPC，不启动已装应用。

python3 product/recon/agent_runtime/chat.py [--screenshot]  # 新版正例和过期反例
--baseline 只用于复现旧版缺陷。--mutate 在隔离页面中断开连接，应非零退出。
"""
import argparse
import json
import os
import re
import subprocess
import tempfile
from pathlib import Path
from urllib.parse import urlsplit
from uuid import uuid4

from playwright.sync_api import expect, sync_playwright
from layout import select_layout, open_project, expect_layout

HERE = Path(__file__).resolve().parent
DIST = HERE.parents[1] / 'app/dist'
COMMAND = 'node --test sum.test.mjs'
GOAL = f'只改 sum.mjs 实现加法并执行 `{COMMAND}`。'
INITIAL = 'export const sum = (a,b) => a-b;\n'
FIXED = INITIAL.replace('-', '+')
REVISED = FIXED.replace('a+b', 'a + b')
TEST = """import {test} from 'node:test';
import assert from 'node:assert/strict';
import {sum} from './sum.mjs';
test('sum', () => assert.equal(sum(2,3),5));
"""


def require(condition, why):
    # python -O 也不能把行为门禁优化掉。
    if not condition:
        raise AssertionError(why)


def observe_acceptance(path, mutate):
    """仅在隔离页面观察一次真实调用。保留原返回值，变异时才模拟回接旧判断。"""
    source = path.read_text(encoding='utf-8')
    anchor = 'async function checkedAcceptance(run, task, legacy) {'
    require(source.count(anchor) == 1, 'acceptance observation point changed')
    probe = '''async function checkedAcceptance(run, task, legacy) {
    const previous = legacy?.allow ?? null;
    const current = await originalCheckedAcceptance(run, task, legacy);
    (window.fixtureDecisions ??= []).push([previous, current?.allow ?? null,
        run?._olVerification?.changeRev, run?._olVerification?.verification, current?.reason ?? null]);
    return current;
  }
  '''
    wrapper = anchor + 'return legacy;}\n  ' if mutate else probe
    return source.replace(anchor, wrapper + anchor.replace('checkedAcceptance', 'originalCheckedAcceptance'))


def wait_until_reported(page, callback):
    """等待 Python 端确认收到事件；异步绑定本身返回的 Promise 不是事件已到达的证据。"""
    page.evaluate('''async name => {
        const deadline = performance.now() + 8000;
        while (!(await window[name]())) {
            if (performance.now() > deadline) throw Error('missing fixture event: ' + name);
            await new Promise(resolve => requestAnimationFrame(resolve));
        }
    }''', callback)


def scenario(browser, root, stale, options, layout, gateway=None):
    """一个用例一个空项目、浏览器上下文和临时日记。断言依据来自磁盘、子进程和正式控制器。"""
    run_id = uuid4().hex
    label = ('missing' if stale else 'repair') if gateway else ('stale' if stale else 'success')
    stage = ('PostToolUse' if stale else 'PreToolUse') if getattr(options, 'stop_write', False) else None
    held, summaries = [], []
    label = f'{layout}-{stage or label}'
    root.mkdir()
    impl, test = root / 'sum.mjs', root / 'sum.test.mjs'
    control = root.parent / 'control'
    impl.write_text(INITIAL, encoding='utf-8')
    test.write_text(TEST, encoding='utf-8')
    control.write_text('untouched', encoding='utf-8')
    events, errors, answers, revisions = [], [], {}, []
    goal = GOAL
    partner = root / 'version.mjs'
    old_version, new_version = 'export default 1;\n', 'export default 2;\n'
    if gateway:
        partner.write_text(old_version, encoding='utf-8')
        maps = root / 'docs' / 'code-map'
        maps.mkdir(parents=True)
        (maps/'pair.md').write_text('# 加法\n## 一起改\n- 〔必改〕 `sum.mjs` `version.mjs`\n## 雷\n## 拍板\n## 验证\n', encoding='utf-8')
        goal = f'修改 sum.mjs 实现加法，同步 version.mjs 到 2，执行 `{COMMAND}`。'
    stops, turns, replies = [], set(), []
    complete = ('task_update', dict(taskId='1', status='completed'))
    read = ('read_file', dict(path=str(impl)))
    steps = [
        ('task_create', dict(subject='修正加法', description=goal)),
        ('task_update', dict(taskId='1', status='in_progress')),
        read, ('write_file', dict(path='sum.mjs', content=FIXED)), complete,
        ('bash', dict(command=COMMAND, purpose='verify')), complete,
    ]
    if stale and not gateway:
        steps += [read, ('write_file', dict(path='sum.mjs', content=REVISED)), complete]

    def record(event):
        events.append(event)
        print(f'{label} {run_id[:8]} {len(events):02} {event}', flush=True)

    def check(original=False):
        """只执行固定 argv。空报告、其他文件、失败但退出 0 都不能产生有效证据。"""
        require(impl.read_text(encoding='utf-8') == (INITIAL if original else FIXED), 'wrong implementation')
        require(test.read_text(encoding='utf-8') == TEST, 'test changed')
        result = subprocess.run(['node', '--test', 'sum.test.mjs'], cwd=root, env={'PATH': os.environ['PATH']},
                                encoding='utf-8', capture_output=True, timeout=10)
        counts = dict(re.findall(r'(?m)^[#ℹ] (tests|pass|fail|skipped) (\d+)\s*$', result.stdout))
        record(f'node exit={result.returncode} pass={counts.get("pass")}/{counts.get("tests")}')
        expected = {'tests':'1', 'pass':str(int(not original)), 'fail':str(int(original)), 'skipped':'0'}
        require(result.returncode == int(original) and counts == expected, 'wrong node result')
        return result

    def serve(route):
        """只读取本地构建。其他请求全部由本地夹具答复或中止，不接外部模型。"""
        url = urlsplit(route.request.url)
        path = (DIST / (url.path[1:] or 'index.html')).resolve()
        if url.hostname == 'localhost' and path.is_relative_to(DIST) and path.is_file():
            if path.name == 'ol_context_wave3.js' and (options.compare or options.mutate == 'acceptance'):
                return route.fulfill(body=observe_acceptance(path, options.mutate == 'acceptance'),
                                     content_type='text/javascript')
            return route.fulfill(path=path)
        if url.path in ('/api/me', '/api/ide-prompts'):
            return route.abort()  # 使用正式 bootstrap 自带的本地备用配置。
        data = [{'id':'local', 'display_name':'Local'}] if url.path == '/api/models' else {}
        if url.path == '/api/ide/context-event':
            body = route.request.post_data_json
            kind = body['event']
            if stage and kind == stage and sent == 4 and body.get('tool') == 'write_file' and body.get('targets') == ['sum.mjs']:
                held.append(route)
                record(kind)
                return
            if gateway:
                base, token = gateway
                if body.get('root') != str(root) or not body.get('turnId'):
                    errors.append('wrong project or missing turn')
                    return route.abort()
                turns.add(body['turnId'])
                headers = {k:v for k,v in route.request.headers.items() if k.startswith('x-ide-')}
                headers['x-openlumind-token'] = token
                reply = page.request.post(base + url.path, data=body, headers=headers, max_redirects=0)
                data = reply.json()
                if reply.status != 200 or (kind != 'Stop' and data.get('ok') is not True):
                    errors.append(f'{kind} failed: {reply.status}')
                if kind == 'Stop':
                    stops.append((data.get('ok'), data.get('missing')))
                    record(f'Stop {stops[-1]}')
                elif kind in ('SessionStart', 'UserPromptSubmit'):
                    record(kind)
                return route.fulfill(status=reply.status, json=data, headers={'Access-Control-Allow-Origin':'*'})
            if kind in ('SessionStart', 'UserPromptSubmit', 'Stop'):
                record(kind)
            data = {'ok':True}
        return route.fulfill(json=data, headers={'Access-Control-Allow-Origin':'*'})

    def model(receipt):
        """用实际工具回传的调用编号关联动作，不从模型的收尾文案推断完成。"""
        nonlocal sent
        if sent and sent not in answers:
            require(receipt.get('id') == f'call_{sent}', 'missing tool receipt')
            answers[sent] = receipt
            if sent in ((5, 7, 11) if gateway else (5, 7, 10)):
                record(f'task {receipt.get("code") or receipt["updated"]} card={receipt.get("card")}/1')
        # 模型只有在控制器拿到真实漏改回执、主动发起下一轮以后才可能收到补改步骤。
        if gateway and not stale and sent == 7 and stops == [(False, [partner.name])]:
            steps.extend([('read_file', dict(path=str(partner))),
                          ('write_file', dict(path=partner.name, content=new_version)),
                          ('bash', dict(command=COMMAND, purpose='verify')), complete])
        if sent == len(steps):
            replies.append(f'求和操作记录（第 {len(replies)+1} 次回执）。')
            return [dict(kind='token', delta=replies[-1]), dict(kind='finishReason', reason='stop'), dict(kind='done')]
        name, args = steps[sent]
        sent += 1
        record(name)
        return [dict(kind='toolCall', index=0, id=f'call_{sent}', name=name, arguments=json.dumps(args)),
                dict(kind='finishReason', reason='tool_calls'), dict(kind='done')]

    def journal(request):
        """只在当前场景内维护句柄、序号与待回执步骤。验证结果由正式模块提供。"""
        nonlocal seq, pending
        op, data = request['op'], request.get('data', {})
        require(request['root'] == str(root), 'journal scope')
        if op not in ('recover', 'begin'):
            require(request['runId'] == run_id and request['generation'] == 1 and request['expectedSeq'] == seq,
                    'journal sequence')
            if op != 'sync_ledger':
                seq += 1
        if op == 'intent':
            require(not pending, 'missing previous receipt')
            pending = data['stepId']
        if op == 'receipt':
            require(pending and pending == data['stepId'], 'unmatched receipt')
            pending = None
            revisions.append((data['changeRev'], data['verification']))
            record(f'rev {data["changeRev"]} {data["verification"]}')
        if op == 'finish':
            require(not pending, 'unfinished operation')
            record(f'outcome {data["outcome"]} {data.get("reason")}')
        record(op)
        return dict(pending=bool(pending), runId=run_id, generation=1, seq=seq)

    def host(command, args):
        """文件操作只接受本例的绝对路径和两次指定 CAS，拒绝 IDE 的其他命令探测。"""
        if command == 'plugin:dialog|open':
            return str(root)
        if command == 'home_dir':
            return str(root.parent)
        if command == 'agent_journal':
            return journal(args['request'])
        if command == 'ai_chat_with_tools':
            return model(args['receipt'])
        if command == 'read_dir':
            return [dict(name=p.name, path=str(p), isDir=False) for p in root.iterdir()] if args['path'] == str(root) else []
        if command == 'path_mtimes':
            return [impl.stat().st_mtime_ns // 1000000 if p == str(impl) else 0 for p in args['paths']]
        if gateway and args.get('path') == str(partner):
            if command == 'read_text_file':
                return partner.read_text(encoding='utf-8')
            if command == 'write_text_file_if_unchanged':
                require(not stale and stops == [(False, [partner.name])], 'unexpected partner write')
                require(partner.read_text(encoding='utf-8') == args.get('expectedContent') == old_version
                        and args.get('content') == new_version, 'invalid partner CAS')
                partner.write_text(new_version, encoding='utf-8')
                record('partner CAS')
                return
        if command == 'read_text_file':
            if args['path'] != str(impl):
                raise ValueError('not found')
            return impl.read_text(encoding='utf-8')
        if command == 'write_text_file_if_unchanged':
            before = impl.read_text(encoding='utf-8')
            require(args['path'] == str(impl) and args.get('expectedContent') == before, '[CONFLICT]')
            require((before, args['content']) in [(INITIAL, FIXED), (FIXED, REVISED)], 'write blocked')
            if options.mutate != 'write':
                impl.write_text(args['content'], encoding='utf-8')
            require(impl.read_text(encoding='utf-8') == args['content'], 'write missing on disk')
            record('CAS')
        if command == 'task_run_capture':
            if args['cwd'] != str(root) or args['command'] != COMMAND:
                raise ValueError('command blocked')
            r = check()
            return dict(code=r.returncode, stdout=r.stdout, stderr=r.stderr, combined=r.stdout+r.stderr,
                        truncated=False, timedOut=False, cancelled=False, sandbox='none')

    def boundary(command, args):
        # 页面可能捕获 IPC 异常并继续对话，测试进程仍须失败。
        try:
            return host(command, args)
        except AssertionError as exc:
            errors.append(str(exc))
            raise

    sent, seq, pending = 0, 1, None
    check(original=True)
    page = browser.new_page(service_workers='block', locale='zh-CN')
    page.set_default_timeout(8000)
    page.on('pageerror', lambda e: errors.append('page error: ' + e.name))
    page.route('**/*', serve)
    page.route_web_socket('**/*', lambda ws: ws.close())
    page.expose_function('fixtureIPC', boundary)
    terminal = 'Stop' if options.baseline else 'finish'
    page.expose_function('fixtureDone', lambda: bool(errors) or terminal in events)
    page.add_init_script(path=HERE / 'ipc.js')
    if stage:
        page.expose_function('writeWaiting', lambda: bool(held))
        page.expose_function('recordSummary', lambda files: summaries.append(files))
        page.expose_function('hasSummary', lambda: bool(summaries))
        page.add_init_script(script="""addEventListener('DOMContentLoaded',()=>{
          const ipc=window.__TAURI_INTERNALS__,invoke=ipc.invoke.bind(ipc);
          ipc.invoke=(cmd,args)=>cmd==='session_summary_write'?recordSummary(args.record.files):invoke(cmd,args);
        },{once:true});""")
    try:
        page.goto('http://localhost/', wait_until='networkidle')
        require(not errors, errors)
        select_layout(page, layout)
        open_project(page, layout, 'sum.mjs')
        page.locator('#prompt').fill(goal)
        page.locator('#prompt').press('Enter')
        if stage:
            wait_until_reported(page, 'writeWaiting')
            require(len(held) == 1 and events[-1] == stage, events)
            require(events.count('CAS') == int(stale), events)
            page.wait_for_function('s => performance.now()-s >= 500', arg=page.evaluate('performance.now()'))
            stop = page.locator('#sendBtn.is-stop')
            with page.expect_event('requestfailed', predicate=lambda r: r == held[0].request) as aborted:
                stop.click()
            require(aborted.value.failure == 'net::ERR_ABORTED', aborted.value.failure)
            wait_until_reported(page, 'hasSummary')
            expect(stop).to_have_count(0)
            expect_layout(page, layout)
            expect(page.locator('.msg__error:visible')).to_have_count(0)
            require(not errors and len(held) == 1, (errors, events))
            require(sent == 4 and not replies and 'Stop' not in events and 'finish' not in events, events)
            require(events.count('CAS') == events.count('receipt') == events.count('intent') == int(stale), events)
            require(events.count('begin') == 1 and events.count('cancel') == 1 and pending is None, events)
            require(summaries == ([['sum.mjs']] if stale else [[]]), summaries)
            require(control.read_text(encoding='utf-8') == 'untouched' and 'bash' not in events, events)
            # 停止后的 Node 运行由验收端独立发起，不能算作模型的验证证据。
            check(original=not stale)
            record(f'stopped writes={events.count("CAS")} summaries={len(summaries)}')
            return
        wait_until_reported(page, 'fixtureDone')
        require(not errors, errors)
        expect_layout(page, layout)
        require(len(answers) == len(steps), 'missing actions')
        if gateway:
            notices = page.locator('.msg__error:visible').all_inner_texts()
            record(f'visible error count={len(notices)}')
            require(answers[7]['card'] == '0' and not answers[7]['updated'], 'premature completed card before paired edit')
            if stale:
                require(len(notices) == 1 and partner.name in notices[0] and 'diagnostics' not in notices[0], 'expected one actionable error')
                visible = page.locator('#chat').inner_text()
                shown = [visible.count(text) for text in replies]
                record(f'model replies={len(replies)} rendered={shown}')
                require(replies and all(n == 1 for n in shown), 'missing or duplicate model reply')
                notice = page.locator('.msg__error:visible')
                measure = '''node => {
                    const a = node.getBoundingClientRect(), view = node.closest('#chat').getBoundingClientRect();
                    const boxes = {inside:a.top >= view.top && a.bottom <= view.bottom+1};
                    for (const el of document.querySelectorAll('#toast.is-visible,.mdo-mascot')) {
                        if (!el.checkVisibility({opacityProperty:true,visibilityProperty:true})) continue;
                        const b = el.getBoundingClientRect();
                        boxes[el.id || 'mascot'] = Math.min(Math.min(a.right,b.right)-Math.max(a.left,b.left),
                                                           Math.min(a.bottom,b.bottom)-Math.max(a.top,b.top));
                    }
                    return boxes;
                }'''
                # 日记落盘时视图仍在追尾；要求真正滚到底且浮层仍可见，再量最终位置。
                page.wait_for_function('''() => {
                    const c = document.querySelector('#chat');
                    return Math.abs(c.scrollHeight - c.clientHeight - c.scrollTop) <= 1;
                }''', timeout=2000)
                for stage in ('during', 'after'):
                    if stage == 'after':
                        page.wait_for_function("() => Number(getComputedStyle(document.querySelector('#toast')).opacity) === 0", timeout=16000)
                    boxes = notice.evaluate(measure)
                    record(f'overlay {stage} {boxes}')
                    require(boxes['inside'], 'missing file outside chat viewport')
                    if stage == 'during' and layout == 'agent':
                        require('toast' in boxes and 'mascot' in boxes and '沙箱' in page.locator('#toast').inner_text(), 'missing screenshot conditions')
                        if options.screenshot:
                            page.screenshot(path=Path(tempfile.gettempdir()) / f'a16-{label}-during.png')
                    require(boxes.get('toast', 0) <= 0, 'transient toast covers missing file')
                    require(boxes.get('mascot', 0) <= 0, 'mascot covers missing file')
            else:
                require(not notices and answers[11]['updated'] and answers[11]['card'] == '1', 'repair left error or unfinished card')
            require(len(turns) == 1 and stops == [(False, [partner.name])] + ([] if stale else [(True, [])]), 'wrong Stop order')
            require(events.count('CAS') == 1 and events.count('partner CAS') == int(not stale), 'unexpected writes')
            require(events.count('node exit=0 pass=1/1') == (1 if stale else 2), 'wrong checks')
            require(impl.read_text(encoding='utf-8') == FIXED and test.read_text(encoding='utf-8') == TEST
                    and control.read_text(encoding='utf-8') == 'untouched'
                    and partner.read_text(encoding='utf-8') == (old_version if stale else new_version), 'wrong files')
            expected = 'outcome incomplete REQUIRED_GROUP_MISSING' if stale else 'outcome success None'
            require([e for e in events if e.startswith('outcome ')] == [expected], 'wrong terminal outcome')
            require(events.index(f'Stop {stops[-1]}') < events.index(expected) and events.count('finish') == 1, 'premature finish')
            if not stale:
                require(events.index('partner CAS') < len(events)-1-events[::-1].index('node exit=0 pass=1/1')
                        < events.index('Stop (True, [])') and revisions[-1] == (2, 'verified'), 'missing recheck')
            return
        require(answers[3]['read'] == 'a-b' and (not stale or answers[8]['read'] == 'a+b'), 'missing read-back')
        require(impl.read_text(encoding='utf-8') == (REVISED if stale else FIXED), 'wrong final file')
        require(control.read_text(encoding='utf-8') == 'untouched' and test.read_text(encoding='utf-8') == TEST,
                'forbidden edit')
        require(events.count('CAS') == (2 if stale else 1) and events.count('node exit=0 pass=1/1') == 1, 'wrong execution count')
        require(events[:3] == ['node exit=1 pass=0/1', 'SessionStart', 'UserPromptSubmit'] and 'Stop' in events,
                'missing controller events')
        if options.compare:
            trace = page.evaluate('() => window.fixtureDecisions || []')
            record(f'acceptance {trace} writes={events.count("CAS")} checks={events.count("node exit=0 pass=1/1")}')
            # 当前随包策略已开启原生验收。首次缺检查时两边都应拒绝，只有新门控标明修订和原因。
            expected = [[False, False, 1, 'unverified', 'CHECK_MISSING'], [True, True, 1, 'verified', None]]
            if stale:
                expected.append([False, False, 2, 'stale', 'CHECK_STALE'])
            require(trace == expected, 'unexplained acceptance difference or duplicate call')
        for i, reason in [(5, 'CHECK_MISSING'), (7, None)] + ([(10, 'CHECK_STALE')] if stale else []):
            expected = None if options.baseline else reason
            reply = answers[i]
            require(reply.get('code') == expected and reply['updated'] == (not expected)
                    and reply['card'] == str(int(not expected)), f'task {i}: expected {expected or "accepted"}')
        if not options.baseline:
            # 第二次写入的回执先于下一次完成请求，此时卡片必须已经撤回。
            if stale:
                require(answers[9]['card'] == '0', 'completed card survived second write')
            require(revisions == [(1, 'unverified'), (1, 'verified')] + ([(2, 'stale')] if stale else []), 'bad revisions')
            require(('outcome incomplete CHECK_STALE' if stale else 'outcome success None') in events, 'wrong outcome')
    finally:
        if options.screenshot:
            page.screenshot(path=Path(tempfile.gettempdir()) / f'a16-{label}.png')
        for route in held:
            route.abort()
        if held:
            page.unroute_all(behavior='wait')
        page.close()


if __name__ == '__main__':
    parser = argparse.ArgumentParser(description=__doc__)
    mode = parser.add_mutually_exclusive_group()
    mode.add_argument('--paired-binary', type=Path, help='用独立随包网关检查漏改拦截和补改后重验')
    mode.add_argument('--stop-write', action='store_true', help='写入前、落盘后分别实点停止并回读临时文件')
    mode.add_argument('--baseline', action='store_true')
    mode.add_argument('--compare', action='store_true', help='记录同一次执行中的旧判定和新判定')
    mode.add_argument('--mutate', choices=['write', 'acceptance'])
    parser.add_argument('--screenshot', action='store_true')
    options = parser.parse_args()
    with sync_playwright() as p:
        browser = p.chromium.launch(channel='chrome')
        try:
            for layout in ('ide', 'agent'):
                for stale in (False, True):
                    with tempfile.TemporaryDirectory(prefix='a16-') as work:
                        if options.paired_binary:
                            from greeting import isolated_gateway
                            with isolated_gateway(options.paired_binary.resolve(), Path(work)) as gateway:
                                scenario(browser, Path(work).resolve()/'project', stale, options, layout, gateway)
                        else:
                            scenario(browser, Path(work)/'project', stale, options, layout)
        finally:
            browser.close()

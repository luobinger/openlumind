"""A14c：同一份模型事件只执行一次。比对真实临时文件、下一次模型输入和可见错误。"""
import argparse
import json
import os
import subprocess
from pathlib import Path
from tempfile import TemporaryDirectory
from playwright.sync_api import expect, sync_playwright
from chat import DIST, HERE, require
from draft import serve
from layout import expect_layout, open_project, select_layout

# 暂扣甲的第一次读取，直到乙实际读完。若串行执行，超时必须失败，不能假装测过逆序。
IPC = (HERE / 'ipc.js').read_text(encoding='utf-8') + r'''
(() => {
  const ipc=window.__TAURI_INTERNALS__, invoke=ipc.invoke;
  const trace=window.batchTrace={models:[], reads:[], summaries:0};
  let release, first=true;
  const gate=new Promise(resolve=>release=resolve);
  ipc.invoke=async(cmd,args={})=>{
    if(cmd==='session_summary_write') {trace.summaries++;trace.files=args.record.files;}
    if(cmd==='ai_chat_with_tools') {
      trace.previous=args.messages.filter(m=>m.role==='assistant' && String(m.content).includes('记录结束。')).length;
      trace.models.push(args.messages.filter(m=>m.role==='tool').map(m=>[
        m.tool_call_id, String(m.content).match(/LEFT_ORIGINAL|RIGHT_ORIGINAL/)?.[0] || null
      ]));
    }
    if(cmd==='read_text_file' && trace.models.length===1 && /\/(left|right)\.txt$/.test(args.path)){
      const data=await invoke(cmd,args);
      if(args.path.endsWith('/left.txt') && first){first=false;await gate;}
      trace.reads.push(data.trim());
      if(args.path.endsWith('/right.txt'))release();
      return data;
    }
    return invoke(cmd,args);
  };
})();
'''


def drive(browser, root, layout, case, *, independent=False, screenshot=None, follow=False, wire=None, transient=None):
    """两次读来自同批，第二批只变更编号，写入条件及内容保持相同。"""
    files = [root / 'left.txt', root / 'right.txt']
    originals = ['LEFT_ORIGINAL', 'RIGHT_ORIGINAL']
    values = ['LEFT_UPDATED', 'RIGHT_UPDATED']
    for path, text in zip(files, originals):
        path.write_text(text, encoding='utf-8')
    calls, writes, errors, journal, checks = [], [], [], [], []
    outcomes, hooks, captures = [], [], []
    command = 'node --test batch.test.mjs'
    (root / 'batch.test.mjs').write_text('''import {test} from 'node:test';
import {strictEqual} from 'node:assert';
import {readFileSync} from 'node:fs';
test('both files', () => {
  strictEqual(readFileSync('left.txt','utf8'), 'LEFT_UPDATED');
  strictEqual(readFileSync('right.txt','utf8'), 'RIGHT_UPDATED');
});''', encoding='utf-8')
    valid = case in ('normal', 'split', 'same_id')
    retry = int(transient is not None)
    ids = ['write_l', {'duplicate':'write_l', 'missing':'', 'blank':'  '}.get(case, 'write_r')]

    def host(cmd, args):
        """仅允许临时目录两份文件的比较写。存盘次数和意图同时计数。"""
        if cmd == 'home_dir':
            return str(root.parent)
        if cmd == 'plugin:dialog|open':
            return str(root)
        if cmd == 'read_dir':
            return [dict(name=p.name, path=str(p), isDir=False) for p in files] if args['path'] == str(root) else []
        if cmd == 'path_mtimes':
            return [p.stat().st_mtime_ns // 1000000 if p in files else 0 for p in map(Path, args['paths'])]
        if cmd == 'agent_journal':
            r = args['request']
            journal.append(r['op'])
            if r['op']=='finish':
                outcomes.append(r['data']['outcome'])
            seq = (r.get('expectedSeq') or 0) if r['op'] == 'sync_ledger' else (r.get('expectedSeq') or 0) + 1
            return dict(runId='a'*32, generation=1, seq=seq, pending=r['op']=='intent')
        if cmd == 'ai_chat_with_tools':
            calls.append(args['receipt'].get('id'))
            # 重试不能吃到验证后的收尾文本，否则断流会误变成 CHECK_MISSING。
            if len(calls) == 2 and transient is not None:
                return transient
            if wire is not None and (len(calls) == 2 + retry or (len(calls) > 2 + retry and wire['error'])):
                require(wire['case'] == case, (case, wire['case']))
                return wire
            if len(calls) == 3 + retry and valid:
                return [dict(kind='toolCall', index=0, id='verify_files', name='bash',
                             arguments=json.dumps(dict(command=command, purpose='verify'))),
                        dict(kind='finishReason', reason='tool_calls'), dict(kind='done')]
            if follow and len(calls)==5:
                return [dict(kind='token',delta='已接续。'),dict(kind='finishReason',reason='stop'),dict(kind='done')]
            if len(calls) > 2:
                return [dict(kind='token',delta='记录结束。'),dict(kind='finishReason',reason='stop'),dict(kind='done')]
            read = len(calls) == 1
            batch = []
            for i, path in enumerate(files):
                payload = dict(path=str(path)) if read else dict(path=path.name, content=values[i])
                raw = json.dumps(payload)
                split = not read and case in ('split', 'same_id', 'changed_id')
                if not read and case == 'partial' and i == 1:
                    raw = raw[:-3]
                index = 0 if not read and case == 'restart' else i
                batch.append(dict(kind='toolCall', index=index, id=['read_l','read_r'][i] if read else ids[i],
                                  name='read_file' if read else 'write_file', arguments=raw[:-6] if split else raw))
                if split:
                    # 第二个槽变成另一个仍唯一的编号，单查最终 Map 查不出覆盖。
                    continuation = ids[i] if case == 'same_id' else ''
                    if case == 'changed_id' and i == 1:
                        continuation = 'replacement'
                    batch.append(dict(kind='toolCall', index=i, id=continuation, name='', arguments=raw[-6:]))
            return batch + [dict(kind='finishReason',reason='tool_calls'),dict(kind='done')]
        if cmd == 'read_text_file':
            p = Path(args['path'])
            if p not in files:
                raise ValueError('not found')
            return p.read_text(encoding='utf-8')
        if cmd == 'write_text_file_if_unchanged':
            p = Path(args['path'])
            writes.append(p.name)
            if p not in files or p.read_text(encoding='utf-8') != args['expectedContent'] or args['content'] != values[files.index(p)]:
                errors.append('unexpected CAS')
                raise ValueError('blocked')
            p.write_text(args['content'], encoding='utf-8')
        if cmd == 'task_run_capture':
            # 页面启动会请求系统版本和项目类型。始终拒绝这些请求，只计数本例指定的验证（含重复和错误 cwd）。
            if args.get('command') != command:
                raise ValueError('command blocked')
            captures.append(command)
            if args.get('cwd') != str(root) or not valid or checks:
                raise ValueError('command blocked')
            result = subprocess.run(['node', '--test', 'batch.test.mjs'], cwd=root, capture_output=True,
                                    env={'PATH':os.environ['PATH']}, text=True, timeout=10)
            checks.append(result.returncode)
            return dict(code=result.returncode, stdout=result.stdout, stderr=result.stderr,
                        combined=result.stdout+result.stderr, truncated=False, timedOut=False, cancelled=False)

    page = browser.new_page(service_workers='block', locale='zh-CN')
    page.set_default_timeout(9000)
    try:
        page.route('**/*', serve)
        def context_event(route):
            if route.request.method == 'POST':
                hooks.append(route.request.post_data_json['event'])
            route.fulfill(json={'ok':True},headers={'Access-Control-Allow-Origin':'*'})
        page.route('**/api/ide/context-event',context_event)
        if independent:
            # 只在本页提供构造依赖，未改 dist。旧循环若被选中必须失败，即使输出一致也不算独立。
            main, = (p for p in (DIST/'assets').glob('main-*.js')
                     if 'async function eM(step,call,root,run)' in p.read_text(encoding='utf-8'))
            source = main.read_text(encoding='utf-8')
            anchor = '__olCreateContextHost({'
            legacy = 'run(options,__olWave3LegacyRun)'
            require(source.count(anchor)==source.count(legacy)==1, 'driver anchor changed')
            source = source.replace(anchor,anchor+'roundDriver:window.fixtureDriver,').replace(
                legacy, "run(options,()=>{batchTrace.legacy=true;throw Error('legacy selected')})")
            page.route('**/assets/'+main.name+'*', lambda r:r.fulfill(body=source,content_type='text/javascript'))
        page.route_web_socket('**/*',lambda ws:ws.close())
        page.on('pageerror',lambda e:errors.append(e.name))
        page.expose_function('fixtureIPC',host)
        page.add_init_script(script=IPC + ((HERE/'round_adapter.js').read_text(encoding='utf-8') if independent else ''))
        page.goto('http://localhost/',wait_until='networkidle')
        # 冷启动通常已是 IDE。避免为批次检查重复打开偶发超时的布局菜单。
        if page.locator('#deskSideBtn').is_visible() != (layout == 'agent'):
            select_layout(page, layout)
        expect_layout(page, layout)
        open_project(page,layout,'left.txt')
        prompt=page.locator('#prompt')
        prompt.fill(f'请读取 left.txt 和 right.txt，分别改成 LEFT_UPDATED 和 RIGHT_UPDATED，执行 `{command}`。')
        prompt.press('Enter')
        try:
            page.wait_for_function('() => batchTrace.summaries > 0', timeout=18000 if retry else 9000)
        except Exception as exc:
            # 失败时保留派发及磁盘状态，区分未提交、读取阻塞和未收尾；绝不重放。
            state = page.evaluate('() => [batchTrace, document.activeElement.id, document.querySelector("#sendBtn").className]')
            raise AssertionError((str(exc), state, calls, writes, [p.read_text(encoding='utf-8') for p in files], journal, errors)) from exc
        expect(page.locator('#sendBtn.is-stop')).to_have_count(0)
        expect_layout(page,layout)
        trace=page.evaluate('batchTrace')
        disk=[p.read_text(encoding='utf-8') for p in files]
        notices=page.locator('.msg__error:visible').all_inner_texts()
        print(layout, case, 'reads', trace['reads'], 'calls', calls, 'writes', writes,
              'disk', disk, 'node', checks, 'errors', notices, flush=True)
        if screenshot:
            page.screenshot(path=screenshot)
        require(not errors and trace['summaries']==1,(errors,trace))
        require(not trace.get('legacy') and trace.get('drivers',0)==int(independent),trace)
        require(captures==([command] if valid else []),captures)
        require(trace['reads']==originals[::-1] and trace['models'][1]==[['read_l', originals[0]],['read_r', originals[1]]],trace)
        if valid:
            require(writes==[p.name for p in files] and disk==values, writes)
            expected_calls = [None, *(['read_r'] * (1 + retry)), 'write_r', 'verify_files']
            require(calls==expected_calls and checks==[0] and not notices, (calls, checks, notices))
            if retry:
                require(trace['models'][1] == trace['models'][2], trace)
            require([x[0] for x in trace['models'][2 + retry]]==['read_l','read_r',*ids], trace)
        else:
            require(not writes and not checks and disk==originals and 'intent' not in journal, (writes,journal))
            issue = '工具调用参数' if case == 'partial' else '工具调用编号'
            if wire is not None:
                issue = ('模型回复超出完整性校验大小上限，无法续传' if case == 'oversized'
                         else '模型回复中断或格式错误，无法续传')
                require(all('[OL_STREAM_INCOMPLETE]' not in notice for notice in notices), notices)
            require(len(calls)==2 and len(notices)==1 and issue in notices[0], (calls, notices))
        # 两边可能同时少记一步，不能只比较是否相等。读完两份文件后才允许出现写入事件。
        tool_events=['PreToolUse']*2+['PostToolUse']*2+['PreToolUse','PostToolUse']*(3 if valid else 0)
        require(hooks==['SessionStart','UserPromptSubmit',*tool_events,'Stop'],hooks)
        non_sync = [op for op in journal if op != 'sync_ledger']
        if valid:
            require(non_sync==['recover','begin',*(['intent','receipt']*3),'finish'] and outcomes==['success'],(journal,outcomes))
            require(journal[:3]==['recover','begin','sync_ledger'] and journal[-2:]==['sync_ledger','finish'],journal)
            require(trace['files']==writes and [r[0] for r in trace['models'][-1]]==['read_l','read_r',*ids,'verify_files'],trace)
        else:
            require(not trace['files'] and non_sync==['recover','begin','finish'],(trace,journal,outcomes))
            require(journal[:3]==['recover','begin','sync_ledger'] and journal[-2:]==['sync_ledger','finish'],journal)
            require(outcomes==(['failed'] if independent else ['incomplete']),(outcomes,independent))
        evidence=dict(models=trace['models'],reads=trace['reads'],calls=calls[:],writes=writes[:],disk=disk,
                      checks=checks[:],journal=journal[:],outcomes=outcomes[:],hooks=hooks[:],files=trace['files'])
        if follow:
            chat=page.locator('#chat')
            expect(chat).to_contain_text('记录结束。')
            expect(chat).not_to_contain_text('思考中')
            prompt.fill('上一轮是否结束？只回答，不要再操作文件。')
            prompt.press('Enter')
            page.wait_for_function('() => batchTrace.summaries >= 2')
            expect(page.locator('#sendBtn.is-stop')).to_have_count(0)
            expect(chat).to_contain_text('已接续。')
            final=page.evaluate('batchTrace')
            require(final['summaries']==2 and not final.get('legacy') and final.get('drivers',0)==2*int(independent),final)
            require(final['previous']==1 and len(calls)==5 and len(final['models'])==5,final)
            require(all(chat.inner_text().count(text)==1 for text in ('记录结束。','已接续。')),chat.inner_text()[-200:])
            followup=journal[len(evidence['journal']):]
            require([op for op in followup if op!='sync_ledger']==['recover','begin','finish'],followup)
            require(followup[:3]==['recover','begin','sync_ledger'] and followup[-2:]==['sync_ledger','finish'],followup)
            require(not errors and writes==evidence['writes'] and journal[:len(evidence['journal'])]==evidence['journal']
                    and outcomes==['success','success'] and captures==[command] and checks==[0],(errors,writes,journal,outcomes,captures))
            require([p.read_text(encoding='utf-8') for p in files]==values,'changed during follow-up')
        return evidence
    finally:
        page.close()


def compare(browser, layout, case):
    """每次只启动一个驱动。用不同项目和页面，禁止拿前一次的修改当成本次的输入。"""
    with TemporaryDirectory(prefix='ol-original-') as old, TemporaryDirectory(prefix='ol-independent-') as new:
        baseline=drive(browser,Path(old).resolve(),layout,case,follow=case=='normal')
        candidate=drive(browser,Path(new).resolve(),layout,case,independent=True,follow=case=='normal')
        skip = {'outcomes'} if case not in ('normal', 'split', 'same_id') else set()
        diff={k:(v,candidate[k]) for k,v in baseline.items() if k not in skip and v!=candidate[k]}
        require(not diff,(layout,case,diff))
        print('MATCH',layout,case,flush=True)


if __name__=='__main__':
    parser=argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--compare',action='store_true',help='在独立临时目录逐项核对两条驱动路径')
    options=parser.parse_args()
    failures=[]
    with sync_playwright() as pw:
        browser=pw.chromium.launch(channel='chrome',headless=True)
        try:
            for layout in ('ide','agent'):
                for case in ('normal', 'split', 'same_id', 'changed_id', 'restart', 'partial', 'duplicate', 'missing', 'blank'):
                    if options.compare:
                        compare(browser,layout,case)
                        continue
                    with TemporaryDirectory(prefix='ol-batch-') as tmp:
                        try:
                            drive(browser, Path(tmp).resolve(), layout, case)
                        except Exception as exc:
                            failures.append(f'{layout} {case}: {exc}')
        finally:
            browser.close()
    require(not failures,'\n'.join(failures))
    print('PASS independent comparison ide agent' if options.compare else 'PASS batch UI ide agent')

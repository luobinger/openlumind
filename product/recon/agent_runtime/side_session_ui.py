"""A14c/d：一个正式页面两次独立唤醒。只替代模型和桌面 IPC，不模拟会话路由。"""
import argparse
import json
from playwright.sync_api import expect, sync_playwright
from chat import HERE, require
from draft import serve
from layout import expect_layout, open_project, select_layout
from session_stop_ui import host

QUESTION = '原对话太长，请新开一个对话接着做。旧记录标记 OL_ONLY_OLD。'
TITLE = '验收续接'
NOTES = ('工作区只在当前分支验证，不打包、不安装、不切换分支。已确认两种布局都打开同一个测试项目，'
         '还有运行时回归在原对话等待结果。接手后先核对未完成项，不重复启动或虚报成功。交接号 OL_NOTES。')
TASK = '请独立继续验收，等待下一条回归结果，任务号 OL_TASK。'
NOTICE = '原会话已核对上轮回归，退出码 0，编号 OL_REPORT。'

# 把响应按模型请求分开放行，确保向已经空闲的新会话发消息，也能让它继续工作。
IPC = (HERE / 'ipc.js').read_text(encoding='utf-8') + '''
(() => {
  const ipc=window.__TAURI_INTERNALS__, invoke=ipc.invoke;
  const log=window.sideLog={models:[],summaries:[]};
  const pending=[];
  window.answer=(i,events)=>pending[i](events);
  window.fixtureIPC=(cmd,args)=>cmd==='ai_chat_with_tools'
    ? new Promise(resolve=>pending.push(resolve)) : projectHost(cmd,args);
  ipc.invoke=async(cmd,args={})=>{
    if(cmd==='session_summary_write')log.summaries.push(args.record.sessionId);
    if(cmd==='ai_chat_with_tools'){
      const messages=args.messages, last=messages.findLast(m=>m.role==='tool');
      const content=JSON.stringify(messages.filter(m=>m.role==='user').map(m=>m.content));
      log.models.push({sid:args.config.ideSessionId, markers:content.match(/OL_[A-Z_]+/g)||[],
        reported:content.includes('已核对原会话结果。'),
        id:last?.tool_call_id, receipt:String(last?.content||'').slice(0,360)});
    }
    return invoke(cmd,args);
  };
})();
'''


def setup(page, layout):
    """所有网络都拦在页面内，项目选择器使用原双会话夹具。"""
    page.set_default_timeout(8000)
    page.route('**/*', serve)
    page.route('**/api/ide/context-event', lambda r:r.fulfill(json={'ok':True}, headers={'Access-Control-Allow-Origin':'*'}))
    page.route_web_socket('**/*', lambda ws:ws.close())
    page.expose_function('projectHost', host)
    page.add_init_script(script=IPC)
    page.goto('http://localhost/', wait_until='networkidle')
    select_layout(page, layout)
    open_project(page, layout, 'entry.js')
    prompt = page.locator('#prompt')
    prompt.fill(QUESTION)
    prompt.press('Enter')
    page.wait_for_function('() => sideLog.models.length === 1')
    tool(page, 0, 'task_create', dict(subject='原会话待办', description='确认回归结果后交由新会话验收'))
    page.wait_for_function('() => sideLog.models.length === 2')
    tool(page, 1, 'start_session', dict(action='start', initiation='user_asked', title=TITLE,
                                      context='fresh', name='next-run', background=NOTES, prompt=TASK,
                                      wake_when_done=False))


def tool(page, index, name, payload):
    """指定一次模型响应，不触碰前端的会话存储或派发。"""
    events = [dict(kind='toolCall', index=0, id=f'call_{name}_{index}', name=name, arguments=json.dumps(payload)),
              dict(kind='finishReason', reason='tool_calls'), dict(kind='done')]
    page.evaluate('([i,e]) => answer(i,e)', [index,events])


def reply(page, index, text):
    """模型结束后由页面自己决定是否触发其他对话。"""
    events = [dict(kind='token', delta=text), dict(kind='finishReason',reason='stop'),dict(kind='done')]
    page.evaluate('([i,e]) => answer(i,e)', [index,events])


def drive(page, layout, *, link=False):
    """父子两次各自进入空闲后，靠对方的消息唤醒。新会话不继承旧用户原文或旧任务卡。"""
    errors = []
    page.on('pageerror', lambda e: errors.append(e.name))
    setup(page, layout)
    chat = page.locator('#chat')

    def models(n):
        page.wait_for_function('n => sideLog.models.length >= n', arg=n)
        rows = page.evaluate('sideLog.models')
        require(len(rows) == n, rows)
        return rows

    def pair(n):
        # 工具回执和被唤醒的另一边存在竞争，必须按会话编号而非到达顺序断言。
        rows = models(n)
        slots = {rows[i]['sid']:i for i in (n-2,n-1)}
        require(len(slots)==2 and old in slots, rows)
        return rows, slots

    rows = models(4)
    old = rows[0]['sid']
    require(old and rows[1]['sid']==old and 'Task #1 created' in rows[1]['receipt'], rows)
    rows, slots = pair(4)
    new = next(sid for sid in slots if sid != old)
    require(new and new in rows[slots[old]]['receipt'], rows)
    require(rows[slots[new]]['markers'] == ['OL_NOTES','OL_TASK'], rows)
    expect(chat).to_contain_text(QUESTION)
    tool(page, slots[new], 'task_list', {})
    fresh = models(5)[-1]
    require(fresh['sid']==new and fresh['receipt']=='No tasks found', fresh)
    reply(page, 4, '新对话已经接手。')
    page.wait_for_function('() => sideLog.summaries.length >= 1')
    require(page.evaluate('sideLog.summaries') == [new], '新会话未单独收尾')
    tool(page, slots[old], 'send_message', dict(to='next-run',message=NOTICE))
    rows, slots = pair(7)
    require(rows[slots[new]]['markers']==['OL_NOTES','OL_TASK','OL_REPORT'], rows)
    tool(page, slots[old], 'task_list', {})
    pending = models(8)[-1]
    require(pending['sid']==old and '#1 [pending] 原会话待办' in pending['receipt'], pending)
    tool(page, 7, 'task_update', dict(taskId='1',status='deleted'))
    cleared = models(9)[-1]
    require(cleared['sid']==old and 'Updated task #1 deleted' in cleared['receipt'], cleared)
    reply(page, 8, f'已转到[{TITLE}](#{new})。')
    page.wait_for_function('() => sideLog.summaries.length >= 2')
    require(page.evaluate('sideLog.summaries') == [new,old], '旧会话未单独收尾')
    tool(page, slots[new], 'send_message', dict(to='parent', message='已收到结果 OL_ACK。'))
    rows, slots = pair(11)
    require(rows[slots[old]]['markers']==['OL_ONLY_OLD','OL_ACK'], rows)
    # 旧会话正在处理显式回信，子会话结束时另有一条自动报告。分别校验以免误判成重复唤醒。
    reply(page, slots[new], '已核对原会话结果。')
    page.wait_for_function('() => sideLog.summaries.length >= 3')
    reply(page, slots[old], '新对话已确认。')
    report = models(12)[-1]
    require(report['sid']==old and report['reported'] and report['markers']==['OL_ONLY_OLD','OL_ACK'], report)
    reply(page, 11, '原会话可以关闭。')
    page.wait_for_function('() => sideLog.summaries.length >= 4')
    expect(chat).to_contain_text('新对话已确认。')
    expect(chat).not_to_contain_text('已核对原会话结果。')
    tabs = page.locator('.chat-tab' if layout == 'ide' else '.desk-sess')
    # 单独复现回复内链接未切换。链接路径失败时不能靠补点标签通过。
    if link:
        chat.locator(f'a[href="#{new}"]').click()
    else:
        tabs.filter(has_text=TITLE).click()
    expect(chat.get_by_text('已核对原会话结果。', exact=True)).to_be_visible()
    expect(chat.get_by_text('新对话已经接手。', exact=True)).to_be_visible()
    expect(chat).not_to_contain_text(QUESTION)
    tabs.filter(has_text='原对话太长').click()
    expect(chat.get_by_text('新对话已确认。', exact=True)).to_be_visible()
    expect_layout(page, layout)
    summaries = page.evaluate('sideLog.summaries')
    models(12)
    require(not errors and summaries == [new,old,new,old], (errors,summaries))
    print(layout, 'fresh', 'brief → idle → report → parent ack, old pending → explicit deletion', flush=True)


if __name__=='__main__':
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--link', action='store_true', help='通过回复中的会话链接进入，禁止用标签代替')
    args = parser.parse_args()
    failures=[]
    with sync_playwright() as pw:
        browser=pw.chromium.launch(channel='chrome',headless=True)
        try:
            for layout in ('ide','agent'):
                page=browser.new_page(service_workers='block',locale='zh-CN')
                try:
                    drive(page,layout,link=args.link)
                except Exception as exc:
                    failures.append(f'{layout}: {exc}')
                finally:
                    page.close()
        finally:
            browser.close()
    require(not failures,'\n'.join(failures))
    print('PASS side session UI ide agent')

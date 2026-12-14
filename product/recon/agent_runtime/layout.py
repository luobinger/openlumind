"""正式 dist 的工作区布局与打开项目操作，供同步 Playwright 夹具共用。"""
from uuid import uuid4
from playwright.sync_api import TimeoutError as PlaywrightTimeoutError, expect


LABELS = {'ide': '编辑器', 'agent': '智能体'}


def journal_stub(request):
    """Lightweight in-memory agent_journal stub matching journal.js wire contract."""
    op = request.get('op')
    seq = request.get('expectedSeq') or 0
    if op == 'recover':
        return dict(pending=False, seq=0, generation=1)
    if op == 'begin':
        return dict(runId=uuid4().hex, generation=1, seq=1, pending=False)
    if op == 'sync_ledger':
        return dict(runId=request.get('runId'), generation=request.get('generation') or 1, seq=seq, pending=False)
    return dict(runId=request.get('runId'), generation=request.get('generation') or 1, seq=seq + 1, pending=op == 'intent')


def expect_layout(page, layout):
    """只检查已显示的工作区，尤其是冷启动后不能主动把错误的布局切回去。"""
    # 两种布局的输入框都能显示 Agent 模式，必须同时核对真实工作区和侧栏。
    if layout == 'agent':
        expect(page.locator('html')).to_have_attribute('data-ui-mode', 'desktop')
        expect(page.locator('#deskSideBtn')).to_be_visible()
        expect(page.locator('#explorer')).to_be_hidden()
    elif layout == 'ide':
        expect(page.locator('html')).not_to_have_attribute('data-ui-mode', 'desktop')
        expect(page.locator('#explorer')).to_be_visible()
        expect(page.locator('#deskSideBtn')).to_be_hidden()
    else:
        raise ValueError(layout)
    expect(page.locator('#prompt')).to_be_visible()


def select_layout(page, layout):
    """页面加载完成后，使用「设置 → 外观 → 布局」选择 ide 或 agent。"""
    label = LABELS[layout]
    if page.locator('#deskSideBtn').is_visible():
        page.locator('.desk-account__gear').click()
    else:
        page.locator('#settingsBtn').click()
        page.get_by_text('设置', exact=True).filter(visible=True).click()
    appearance = page.get_by_text('外观', exact=True).filter(visible=True)
    appearance.click()
    row = page.locator('.settings-row').filter(has=page.get_by_text('布局', exact=True))
    trigger = row.locator('[aria-haspopup="listbox"]').filter(visible=True)
    trigger.scroll_into_view_if_needed()
    # 面板滚动或首次重绘时 window scroll 捕获监听会立即关闭挂在 body 上的 listbox，导致选项脱离 DOM；
    # 等渲染帧稳定后再点，并在菜单被瞬时关闭时重新展开一次。
    page.evaluate('() => new Promise(r => requestAnimationFrame(() => requestAnimationFrame(r)))')
    listbox = page.get_by_role('listbox')
    option = listbox.get_by_text(label, exact=True)
    for attempt in range(4):
        if listbox.count() == 0:
            trigger.click()
        try:
            option.wait_for(state='visible', timeout=1500)
            option.click(timeout=1500)
            break
        except PlaywrightTimeoutError:
            if attempt == 3 or listbox.count() > 0:
                raise
    page.keyboard.press('Escape')
    expect(appearance).to_be_hidden()
    expect_layout(page, layout)


def open_project(page, layout, filename):
    """打开夹具返回的项目，等根目录文件 filename 被实际读入后再继续聊天。"""
    expect_layout(page, layout)
    entry = page.locator('#tree').get_by_text(filename, exact=True)
    if layout == 'agent':
        page.get_by_role('button', name='添加文件夹', exact=True).click()
        # 智能体布局默认收起文件树。确认当前工作区已绑定目录，并等到文件读回。
        expect(page.locator('html')).to_have_attribute('data-desk-root', '1')
        expect(entry).to_be_attached()
    else:
        page.locator('#emptyOpenBtn').click()
        expect(entry).to_be_visible()
    expect_layout(page, layout)

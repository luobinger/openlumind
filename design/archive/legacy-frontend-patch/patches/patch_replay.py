#!/usr/bin/env python3
"""为实际发布前端接入无快照恢复；锚点变化或壳接口缺失时拒绝打包。"""
from pathlib import Path
import argparse
import os
import re

ROOT = Path(__file__).resolve().parents[3]
MARK = '/*openlumind-replay-v1*/'
ANCHOR = 'function eQn(_0x294998,_0x44ca48,_0x232286,_0x40426c){'
RENAMED = 'function __olSnapshotMap(_0x294998,_0x44ca48,_0x232286,_0x40426c){'
# 沿用发布包自己的 Markdown、思考卡及操作栏构造器，只替换缺快照时的分组。
WRAPPER = r'''/*openlumind-replay-v1*/
async function eQn(session, from, to, page) {
  const existing = await __olSnapshotMap(session, from, to, page);
  return window.__OL_REPLAY__.recover({
    session, from, to, page, existing, total: HQ(session),
    load: (a, b) => ZZn(session, a, b),
    render(message, sequence, host) {
      const body = q$('assistant', Unn(_0x1c331c(message.content), message.reasoning),
        {...session, container: host}, message.attachments || [], {
          skipPrune: true, skipFollow: true, transcriptSequence: sequence,
          modelId: message.model || '', feedback: message.feedback || '', settled: true,
          sentAt: message._ideMeta?.sentAt, imported: message._ideMeta?.imported
        });
      if (!body) return null;
      if (message.reasoning && typeof message.reasoning === 'string') {
        const card = document.createElement('div');
        card.className = 'think-card';
        card.dataset.open = '0';
        card.innerHTML = r1n(_0x19e9df(message.reasoning));
        const text = card.querySelector('.think-body');
        if (text) {
          text.dataset.rawText = message.reasoning;
          Xb(text, _0xc68f64(message.reasoning), {streaming: false, highlighter: B$});
        }
        body.prepend(card);
      }
      return body.closest('.msg');
    }
  });
}
'''


PREV_WRAPPER = WRAPPER.replace('\n      if (!body) return null;\n', '\n')


def patch(source: str) -> str:
    """接到 eQn 的原调用点；已打过补丁时验证完整内容而非只看标记。"""
    if MARK in source:
        if source.count(WRAPPER) == 1 and source.count(RENAMED) == 1:
            return source
        if source.count(PREV_WRAPPER) == 1 and source.count(RENAMED) == 1:
            return source.replace(PREV_WRAPPER, WRAPPER, 1)
        raise ValueError('replay patch incomplete or modified')
    if source.count(ANCHOR) != 1:
        raise ValueError('expected one released eQn restore boundary')
    return source.replace(ANCHOR, WRAPPER + RENAMED, 1)


def check_shell(source: str) -> None:
    """旧测试只覆盖 src，漏掉 dist 调用而壳未注册的两个 IPC。"""
    code = re.sub(r'/\*.*?\*/|//[^\n]*', '', source, flags=re.S)
    handler = code.split('.invoke_handler(tauri::generate_handler![', 1)
    if len(handler) != 2:
        raise ValueError('Tauri invoke handler anchor missing')
    registered = handler[1].split('])', 1)[0]
    for name in ('conversation_rendered_put', 'conversation_rendered_load'):
        if not re.search(r'\bconversation_store::' + name + r'\s*,', registered):
            raise ValueError(f'dist requires unregistered IPC: {name}')


def main() -> None:
    """应用或只读校验发布补丁；由 prepare_dist 在每次构建前调用。"""
    ap = argparse.ArgumentParser(description=__doc__)
    ap.add_argument('--check', action='store_true')
    args = ap.parse_args()
    dist = Path(os.environ.get('OPENLUMIND_DIST', ROOT / 'product/app/dist'))
    check_shell((ROOT / 'product/app/src-tauri/src/lib.rs').read_text())
    candidates = [p for p in (dist / 'assets').glob('main-*.js')
                  if ANCHOR in p.read_text() or RENAMED in p.read_text()]
    if len(candidates) != 1:
        raise SystemExit('expected one released replay entry')
    p = candidates[0]
    source = p.read_text()
    result = patch(source)
    if args.check:
        if source != result:
            raise SystemExit('replay fallback is not wired into shipped dist')
    else:
        p.write_text(result)
    print('replay contract OK:', p.name)


if __name__ == '__main__':
    main()

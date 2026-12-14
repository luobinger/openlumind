#!/usr/bin/env python3
"""正式前端存档可靠性补丁：
1. 修复 TZn() 仅等待打开会话、漏掉已关闭会话与失败重试队列导致 checkpoint 竞态的缺陷；
2. 写入 snapshot 前再确认一次 journal flush，并对仍挂起未落库的会话安全对齐 checkpoint；
3. 按活跃/休眠/已关闭分层瘦身 snapshot，消除 15 MB 快照膨胀。
"""
from pathlib import Path
import argparse
import os

ROOT = Path(__file__).resolve().parents[3]
MARK = '/*openlumind-snapshot-reliability-v1*/'

TZN_ANCHOR = 'async function TZn(){'
TZN_RENAMED = 'async function __olOrigTZn(){'

TZN_WRAPPER = r'''/*openlumind-snapshot-reliability-v1*/
function __olTruncStr(v, maxLen) {
  if (typeof v !== 'string' || v.length <= maxLen) return v;
  return v.slice(0, maxLen) + '…';
}
function __olCompactMsg(msg, maxLen, stripMeta) {
  if (!msg || typeof msg !== 'object') return msg;
  const out = { ...msg };
  if (stripMeta && Object.prototype.hasOwnProperty.call(out, '_ideMeta')) delete out._ideMeta;
  if (typeof out.content === 'string') {
    if (out.content.indexOf('data:image/') >= 0 && out.content.length > 16384) {
      out.content = '[image omitted from snapshot]';
    } else if (out.content.length > maxLen) {
      out.content = __olTruncStr(out.content, maxLen);
    }
  }
  if (typeof out.reasoning === 'string' && out.reasoning.length > maxLen) {
    out.reasoning = __olTruncStr(out.reasoning, maxLen);
  }
  return out;
}
function __olCompactFileHistory(fh, maxEntries, maxFiles, maxBytes) {
  if (!Array.isArray(fh) || !fh.length) return undefined;
  let list = fh.slice(-maxEntries).map((entry) => {
    if (!entry || typeof entry !== 'object') return entry;
    const files = Array.isArray(entry.files) ? entry.files.slice(0, maxFiles) : [];
    return { ...entry, files };
  });
  let rawLen = 0;
  try { rawLen = JSON.stringify(list).length; } catch { rawLen = 0; }
  if (rawLen > maxBytes) {
    list = list.map((entry) => {
      if (!entry || typeof entry !== 'object' || !Array.isArray(entry.files)) return entry;
      return {
        ...entry,
        files: entry.files.map((f) => {
          if (!f || typeof f !== 'object') return f;
          const nf = { ...f };
          if (typeof nf.backup === 'string' && nf.backup.length > 2048) {
            delete nf.backup;
            nf.big = 1;
          }
          if (typeof nf.last === 'string' && nf.last.length > 2048) delete nf.last;
          return nf;
        }),
      };
    });
    while (list.length > 1) {
      try { if (JSON.stringify(list).length <= maxBytes) break; } catch { break; }
      list.shift();
    }
    if (list.length === 1 && list[0] && Array.isArray(list[0].files)) {
      try {
        if (JSON.stringify(list).length > maxBytes) {
          list[0] = { ...list[0], files: list[0].files.slice(0, Math.max(8, Math.floor(maxFiles / 4))) };
        }
      } catch {}
    }
  }
  return list.length ? list : undefined;
}
function __olMinPendingSeq(liveSession) {
  const ops = liveSession && liveSession._transcriptUnsaved && liveSession._transcriptUnsaved.ops;
  if (!Array.isArray(ops) || !ops.length) return null;
  let minSeq = Infinity;
  for (const op of ops) {
    if (!op) continue;
    if (op.cut != null && Number.isFinite(op.cut)) minSeq = Math.min(minSeq, Math.max(0, Math.trunc(op.cut)));
    else if (Number.isFinite(op.sequence)) minSeq = Math.min(minSeq, Math.max(0, Math.trunc(op.sequence)));
  }
  return Number.isFinite(minSeq) ? minSeq : null;
}
function __olCompactSession(session, mode, totalOpen, pendingById) {
  if (!session || typeof session !== 'object') return session;
  const out = { ...session };
  delete out.html;
  delete out.recoveredMsgHtml;
  const mem = out.memory && typeof out.memory === 'object' ? { ...out.memory } : null;
  const pendingSeq = out.id ? pendingById.get(out.id) : undefined;
  if (mem && Number.isFinite(mem.transcriptCheckpoint) && pendingSeq !== undefined) {
    mem.transcriptCheckpoint = Math.min(Math.max(0, Math.trunc(mem.transcriptCheckpoint)), pendingSeq);
  }
  if (mode === 'closed') {
    delete out.fileHistory;
    delete out.ctxFloor;
    delete out.lastRun;
    if (mem) {
      delete mem.archive;
      delete mem.summaryHistory;
      delete mem.invokedSkills;
      delete mem.deadThinking;
      if (Number.isFinite(mem.transcriptCheckpoint) && Array.isArray(mem.recent) && mem.recent.length > 2) {
        mem.recent = mem.recent.slice(-2).map((m) => __olCompactMsg(m, 2048, true));
      }
      if (Array.isArray(mem.summaries)) {
        mem.summaries = mem.summaries.slice(-2).map((s) => (s && typeof s === 'object' && typeof s.text === 'string' ? { ...s, text: __olTruncStr(s.text, 4096) } : s));
      }
      if (Array.isArray(mem.fileEvidence)) mem.fileEvidence = mem.fileEvidence.slice(-8);
      if (Array.isArray(mem.userLedger)) mem.userLedger = mem.userLedger.slice(-8);
      if (Array.isArray(mem.corrections)) mem.corrections = mem.corrections.slice(-16);
      out.memory = mem;
    }
    return out;
  }
  if (mode === 'active') {
    if (out.fileHistory) {
      const cfh = __olCompactFileHistory(out.fileHistory, 8, 64, 65536);
      if (cfh) out.fileHistory = cfh; else delete out.fileHistory;
    }
    if (out.ctxFloor && typeof out.ctxFloor === 'object' && out.ctxFloor.cycle && typeof out.ctxFloor.cycle === 'object' && Array.isArray(out.ctxFloor.cycle.requests)) {
      out.ctxFloor = { ...out.ctxFloor, cycle: { ...out.ctxFloor.cycle, requests: out.ctxFloor.cycle.requests.slice(-8) } };
    }
    if (mem) {
      if (Array.isArray(mem.recent)) mem.recent = mem.recent.map((m) => __olCompactMsg(m, 49152, false));
      if (Array.isArray(mem.archive)) {
        mem.archive = mem.archive.slice(-80).map((a) => (a && typeof a === 'object' && typeof a.text === 'string' ? { ...a, text: __olTruncStr(a.text, 800) } : a));
      }
      if (Array.isArray(mem.summaryHistory)) mem.summaryHistory = mem.summaryHistory.slice(-2);
      if (Array.isArray(mem.summaries)) mem.summaries = mem.summaries.slice(-4);
      if (Array.isArray(mem.invokedSkills)) mem.invokedSkills = mem.invokedSkills.slice(-12);
      out.memory = mem;
    }
    return out;
  }
  if (totalOpen <= 4) {
    if (out.fileHistory) {
      const cfh = __olCompactFileHistory(out.fileHistory, 8, 64, 65536);
      if (cfh) out.fileHistory = cfh; else delete out.fileHistory;
    }
    if (mem) out.memory = mem;
    return out;
  }
  if (out.fileHistory) {
    const cfh = __olCompactFileHistory(out.fileHistory, 2, 16, 8192);
    if (cfh) out.fileHistory = cfh; else delete out.fileHistory;
  }
  if (out.ctxFloor && typeof out.ctxFloor === 'object' && Object.prototype.hasOwnProperty.call(out.ctxFloor, 'cycle')) {
    const cf = { ...out.ctxFloor };
    delete cf.cycle;
    out.ctxFloor = cf;
  }
  if (out.lastRun && typeof out.lastRun === 'object' && typeof out.lastRun.result === 'string' && out.lastRun.result.length > 512) {
    out.lastRun = { ...out.lastRun, result: __olTruncStr(out.lastRun.result, 512) };
  }
  if (mem) {
    if (Number.isFinite(mem.transcriptCheckpoint) && Array.isArray(mem.recent)) {
      mem.recent = mem.recent.slice(-20).map((m) => __olCompactMsg(m, 4096, true));
    }
    if (totalOpen > 16) delete mem.archive;
    else if (Array.isArray(mem.archive)) {
      mem.archive = mem.archive.slice(-20).map((a) => (a && typeof a === 'object' && typeof a.text === 'string' ? { ...a, text: __olTruncStr(a.text, 400) } : a));
    }
    delete mem.summaryHistory;
    delete mem.invokedSkills;
    delete mem.deadThinking;
    if (Array.isArray(mem.summaries)) mem.summaries = mem.summaries.slice(-2);
    out.memory = mem;
  }
  return out;
}
function __olPrepareSnapshotForSave(snapshot, openList, closedList, trackedList) {
  if (!snapshot || typeof snapshot !== 'object') return snapshot;
  const pendingById = new Map();
  for (const live of [...(Array.isArray(openList) ? openList : []), ...(Array.isArray(closedList) ? closedList : []), ...(Array.isArray(trackedList) ? trackedList : [])]) {
    if (!live || !live.id) continue;
    const seq = __olMinPendingSeq(live);
    if (seq !== null) {
      const prev = pendingById.get(live.id);
      pendingById.set(live.id, prev === undefined ? seq : Math.min(prev, seq));
    }
  }
  const sessions = Array.isArray(snapshot.sessions) ? snapshot.sessions : [];
  const closed = Array.isArray(snapshot.closedSessions) ? snapshot.closedSessions : [];
  const activeIdx = Number.isFinite(snapshot.activeIdx) ? Math.max(0, Math.trunc(snapshot.activeIdx)) : 0;
  return {
    ...snapshot,
    sessions: sessions.map((s, idx) => __olCompactSession(s, idx === activeIdx ? 'active' : 'dormant', sessions.length, pendingById)),
    closedSessions: closed.map((s) => __olCompactSession(s, 'closed', sessions.length, pendingById)),
  };
}
async function TZn(){
  await __olOrigTZn();
  if(!q)return;
  const extra=[...(Array.isArray(GZ)?GZ:[]),...(typeof Tsn==='function'?Tsn():[])];
  const pending=extra.map(s=>s?._transcriptJournalPromise).filter(Boolean);
  if(pending.length)await Promise.all(pending).catch(()=>{});
  const all=[...(Array.isArray(WZ)?WZ:[]),...extra];
  if(typeof Vsn==='function'&&all.some(s=>s?._transcriptUnsaved?.ops?.length&&s?._transcriptUnsaved?.io)){
    try{await Vsn(all,{budgetMs:3000});}catch{}
  }
}
'''

BUDGET_OLD = (
    "let _0x440f41={'remaining':0x0},_0x18aa2f=()=>({'remaining':Math[_0x2c8cb3(0x7cb6)]"
    "(0xc2a*-0x6+-0x1ee23*0x1+0x40bdf,Math['floor']((0x2*0xa5619+-0xe7e09+0xc2157)/"
    "Math['max'](0x9a5*-0x1+-0x32*-0x2+0x942,_0x43956a[_0x2c8cb3(0x1387)]))),'perValue':0xbb80}),"
)
BUDGET_NEW = (
    "let _0x440f41={'remaining':0x0},_0x18aa2f=()=>({'remaining':Math[_0x2c8cb3(0x7cb6)]"
    "(24000,Math['floor']((0x2*0xa5619+-0xe7e09+0xc2157)/"
    "Math['max'](0x9a5*-0x1+-0x32*-0x2+0x942,_0x43956a[_0x2c8cb3(0x1387)]))),'perValue':0xbb80}),"
)

CLOSED_CACHE_OLD = (
    "(!f$[_0x2c8cb3(0x1983)]||f$[_0x2c8cb3(0x1983)][_0x2c8cb3(0x7c7c)]!==_0x59913a)&&"
    "(f$[_0x2c8cb3(0x1983)]={'key':_0x59913a,'data':_0x4d3ea7[_0x2c8cb3(0x18bf)]("
    "_0x360bbd=>u$(_0x360bbd,_0x440f41,!(-0x1a*0x127+-0x1157+0x2f4e),_0x37c07e(_0x18aa2f())))});"
)
CLOSED_CACHE_NEW = (
    "(!f$[_0x2c8cb3(0x1983)]||f$[_0x2c8cb3(0x1983)][_0x2c8cb3(0x7c7c)]!==_0x59913a)&&"
    "(f$[_0x2c8cb3(0x1983)]={'key':_0x59913a,'data':_0x4d3ea7[_0x2c8cb3(0x18bf)]("
    "_0x360bbd=>u$(_0x360bbd,_0x440f41,!(-0x1a*0x127+-0x1157+0x2f4e),"
    "{'transcriptLimit':0,'externalizeTranscript':true,'recentLimit':2,'textBudget':{'remaining':4000,'perValue':1500}}))});"
)

SAVE_OLD = (
    "if(nQ&&!_0x4b2baf){console[_0x2c8cb3(0x7cc2)](_0x2c8cb3(0x4d94));return;}"
    "try{(await(_0x4b2baf?J[_0x2c8cb3(0x79ac)](_0x105b64,_0x56009e):J[_0x2c8cb3(0x2ea4)](_0x105b64,_0x56009e)))"
)
SAVE_NEW = (
    "if(nQ&&!_0x4b2baf){console[_0x2c8cb3(0x7cc2)](_0x2c8cb3(0x4d94));return;}"
    "if(q){const _olAll=[...(Array.isArray(WZ)?WZ:[]),...(Array.isArray(GZ)?GZ:[]),...(typeof Tsn==='function'?Tsn():[])];"
    "if(_olAll.some(s=>s?._transcriptUnsaved?.ops?.length||s?._transcriptJournalPromise))try{await TZn();}catch{}}"
    "_0x105b64=__olPrepareSnapshotForSave(_0x105b64,WZ,GZ,typeof Tsn==='function'?Tsn():[]);"
    "try{(await(_0x4b2baf?J[_0x2c8cb3(0x79ac)](_0x105b64,_0x56009e):J[_0x2c8cb3(0x2ea4)](_0x105b64,_0x56009e)))"
)


def patch(source: str) -> str:
    """应用或幂等校验发布包存档可靠性补丁。"""
    if MARK in source:
        checks = (
            source.count(TZN_WRAPPER) == 1,
            source.count(TZN_RENAMED) == 1,
            source.count(BUDGET_NEW) == 1,
            source.count(CLOSED_CACHE_NEW) == 1,
            source.count(SAVE_NEW) == 1,
        )
        if all(checks):
            return source
        raise ValueError('snapshot reliability patch incomplete or modified')

    for name, anchor in (
        ('TZn', TZN_ANCHOR),
        ('budget', BUDGET_OLD),
        ('closedCache', CLOSED_CACHE_OLD),
        ('save', SAVE_OLD),
    ):
        if source.count(anchor) != 1:
            raise ValueError(f'expected one {name} anchor in shipped main bundle (found {source.count(anchor)})')

    out = source.replace(TZN_ANCHOR, TZN_WRAPPER + TZN_RENAMED, 1)
    out = out.replace(BUDGET_OLD, BUDGET_NEW, 1)
    out = out.replace(CLOSED_CACHE_OLD, CLOSED_CACHE_NEW, 1)
    out = out.replace(SAVE_OLD, SAVE_NEW, 1)
    return out


def main() -> None:
    ap = argparse.ArgumentParser(description=__doc__)
    ap.add_argument('--check', action='store_true')
    args = ap.parse_args()
    dist = Path(os.environ.get('OPENLUMIND_DIST', ROOT / 'product/app/dist'))
    candidates = [
        p for p in (dist / 'assets').glob('main-*.js')
        if TZN_ANCHOR in p.read_text(encoding='utf-8') or TZN_RENAMED in p.read_text(encoding='utf-8')
    ]
    if len(candidates) != 1:
        raise SystemExit(f'expected one released snapshot entry, found {len(candidates)}')
    target = candidates[0]
    source = target.read_text(encoding='utf-8')
    result = patch(source)
    if args.check:
        if source != result:
            raise SystemExit('snapshot reliability patch is not applied in shipped dist')
    else:
        target.write_text(result, encoding='utf-8')
    print('snapshot reliability patch OK:', target.name)


if __name__ == '__main__':
    main()

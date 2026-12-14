"""正式前端存档可靠性补丁的契约、变异与运行时验证。"""
import json
import os
import subprocess
import unittest
from pathlib import Path

from patch_snapshot_reliability import (
    BUDGET_NEW,
    BUDGET_OLD,
    CLOSED_CACHE_NEW,
    CLOSED_CACHE_OLD,
    SAVE_NEW,
    SAVE_OLD,
    TZN_ANCHOR,
    TZN_RENAMED,
    TZN_WRAPPER,
    patch,
)

ROOT = Path(__file__).resolve().parents[3]


class SnapshotReliabilityReleaseTests(unittest.TestCase):
    def test_dist_bundle_has_snapshot_reliability_patch_and_is_idempotent(self):
        dist = Path(os.environ.get('OPENLUMIND_DIST', ROOT / 'product/app/dist'))
        paths = [
            p for p in (dist / 'assets').glob('main-*.js')
            if TZN_ANCHOR in p.read_text(encoding='utf-8') or TZN_RENAMED in p.read_text(encoding='utf-8')
        ]
        self.assertEqual(len(paths), 1)
        source = paths[0].read_text(encoding='utf-8')
        self.assertEqual(patch(source), source)
        self.assertIn(TZN_WRAPPER, source)
        self.assertIn(BUDGET_NEW, source)
        self.assertIn(CLOSED_CACHE_NEW, source)
        self.assertIn(SAVE_NEW, source)

    def test_mutations_dropping_patch_parts_turn_guard_red(self):
        synthetic = TZN_ANCHOR + 'stub}' + BUDGET_OLD + CLOSED_CACHE_OLD + SAVE_OLD
        patched = patch(synthetic)
        self.assertEqual(patch(patched), patched)
        for replacement in (
            (BUDGET_NEW, BUDGET_OLD),
            (CLOSED_CACHE_NEW, CLOSED_CACHE_OLD),
            (SAVE_NEW, SAVE_OLD),
            (TZN_RENAMED, TZN_ANCHOR),
        ):
            mutated = patched.replace(replacement[0], replacement[1], 1)
            with self.assertRaises(ValueError):
                patch(mutated)

    def test_runtime_tzn_flush_checkpoint_alignment_and_bloat_slimming(self):
        dist = Path(os.environ.get('OPENLUMIND_DIST', ROOT / 'product/app/dist'))
        paths = [
            p for p in (dist / 'assets').glob('main-*.js')
            if TZN_RENAMED in p.read_text(encoding='utf-8')
        ]
        self.assertEqual(len(paths), 1)
        source = paths[0].read_text(encoding='utf-8')
        start = source.index(TZN_WRAPPER)
        end = source.index(TZN_RENAMED, start)
        injected = source[start:end]

        node_script = injected + r"""
(async () => {
  const calls = [];
  globalThis.q = true;
  globalThis.WZ = [
    {
      id: 'open-1',
      _transcriptJournalPromise: Promise.resolve('open-done').then(() => calls.push('open-promise')),
      _transcriptUnsaved: { ops: [], io: {} },
    },
  ];
  globalThis.GZ = [
    {
      id: 'closed-1',
      _transcriptJournalPromise: Promise.resolve('closed-done').then(() => calls.push('closed-promise')),
      _transcriptUnsaved: { ops: [{ sequence: 7, message: { role: 'user', content: 'hi' } }], io: { ok: true } },
    },
  ];
  globalThis.Tsn = () => ([
    {
      id: 'disposed-1',
      _transcriptJournalPromise: Promise.resolve('disp-done').then(() => calls.push('disposed-promise')),
      _transcriptUnsaved: { ops: [{ sequence: 3, message: { role: 'user', content: 'd' } }], io: { ok: true } },
    },
  ]);
  globalThis.__olOrigTZn = async () => {
    const list = WZ.map(s => s._transcriptJournalPromise).filter(Boolean);
    if (list.length) await Promise.all(list);
  };
  globalThis.Vsn = async (all) => {
    calls.push('vsn:' + all.map(s => s.id).join(','));
    return 0;
  };

  await TZn();
  if (!calls.includes('open-promise') || !calls.includes('closed-promise') || !calls.includes('disposed-promise')) {
    throw new Error('TZn did not flush open+closed+disposed promises: ' + JSON.stringify(calls));
  }
  if (!calls.some(c => c.startsWith('vsn:'))) {
    throw new Error('TZn did not trigger Vsn for pending unsaved ops');
  }

  // Test checkpoint alignment + bloat slimming without mutating input cache objects
  const bigMsg = { role: 'assistant', content: 'x'.repeat(20000), reasoning: 'r'.repeat(6000), _ideMeta: { k: 'v'.repeat(1000) } };
  const bigFileHistory = Array.from({ length: 12 }, (_, i) => ({
    seq: i,
    at: 1000 + i,
    files: Array.from({ length: 80 }, (__, j) => ({ path: `/tmp/f-${j}.txt`, existed: true, backup: 'B'.repeat(4096) })),
  }));
  const makeSession = (id, closed) => ({
    id,
    name: id,
    fileHistory: bigFileHistory,
    ctxFloor: { total: 1000, cycle: { requests: Array.from({ length: 20 }, (_, i) => ({ id: i, tokens: 100 })) } },
    lastRun: { outcome: 'ok', result: 'Z'.repeat(3000) },
    html: '<div>huge</div>',
    memory: {
      totalTurns: 50,
      transcriptCheckpoint: 50,
      transcript: [],
      recent: Array.from({ length: 40 }, () => bigMsg),
      archive: Array.from({ length: 300 }, (_, i) => ({ turn: i, role: 'user', text: 'A'.repeat(1200) })),
      summaryHistory: [{ text: 'S'.repeat(8000) }, { text: 'S2'.repeat(8000) }, { text: 'S3'.repeat(8000) }],
      summaries: Array.from({ length: 6 }, (_, i) => ({ range: `${i}`, text: 'M'.repeat(5000) })),
      invokedSkills: Array.from({ length: 20 }, (_, i) => ({ name: 'sk' + i, body: 'K'.repeat(2000) })),
    },
  });

  const openSessions = [makeSession('open-1', false)];
  for (let i = 2; i <= 30; i++) openSessions.push(makeSession('open-' + i, false));
  const closedSessions = Array.from({ length: 15 }, (_, i) => makeSession('closed-' + i, true));
  const input = { version: 3, activeIdx: 0, sessions: openSessions, closedSessions };
  const beforeBytes = JSON.stringify(input).length;
  const out = __olPrepareSnapshotForSave(input, WZ, GZ, Tsn());
  const afterBytes = JSON.stringify(out).length;

  // Input must not be mutated
  if (input.sessions[1].memory.archive.length !== 300) {
    throw new Error('input session was mutated');
  }
  // Pending checkpoint alignment check: closed-1 had pending op at seq 7
  const c1 = out.closedSessions.find(s => s.id === 'closed-1');
  if (!c1 || c1.memory.transcriptCheckpoint !== 7) {
    throw new Error('expected closed-1 checkpoint aligned to 7, got ' + c1?.memory?.transcriptCheckpoint);
  }
  if (c1.fileHistory || c1.ctxFloor || c1.lastRun || c1.html || c1.memory.archive || c1.memory.summaryHistory) {
    throw new Error('closed session retained heavy derived fields');
  }
  if (c1.memory.recent.length !== 2) {
    throw new Error('closed session recent should trim to 2');
  }
  if (out.sessions[1].memory.archive || out.sessions[1].memory.summaryHistory || out.sessions[1].ctxFloor.cycle) {
    throw new Error('dormant open session retained heavy bloat');
  }
  if (afterBytes * 5 >= beforeBytes) {
    throw new Error(`expected >5x slimming, before=${beforeBytes}, after=${afterBytes}`);
  }
  console.log(JSON.stringify({ beforeBytes, afterBytes, ratio: (beforeBytes / afterBytes).toFixed(1) }));
})();
"""
        proc = subprocess.run(
            ['node', '--input-type=module'],
            input=node_script,
            capture_output=True,
            text=True,
            check=True,
        )
        metrics = json.loads(proc.stdout.strip().splitlines()[-1])
        self.assertGreater(float(metrics['ratio']), 5.0)


if __name__ == '__main__':
    import sys
    suite = unittest.defaultTestLoader.loadTestsFromModule(sys.modules[__name__])
    res = unittest.TextTestRunner(verbosity=2).run(suite)
    passed = res.testsRun - len(res.failures) - len(res.errors)
    print(f'{passed}/{res.testsRun} passed')
    raise SystemExit(0 if res.wasSuccessful() else 1)

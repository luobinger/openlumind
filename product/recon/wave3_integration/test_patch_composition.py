"""Active Wave3 context-host + browser-scope composition contract on maintained Next code.

Replaces the historical frozen-bundle patch composition test (preserved separately in
the isolated archive tests directory, not counted in active coverage). Phase 4-B2
retired the text patch pipeline; the two tracks now live in maintained pure-source
modules:
  B (context host)  -> src-next/features/context/wave3Host.ts + app/chatOrchestrator.ts
  C (browser scope) -> src-next/features/browser/browserExecutor.ts + agent dispatch
These checks pin that both tracks remain wired, keep their contracts, compose in either
order without dropping the other, and fail if either wiring is removed. No real browser,
network, user profile or archived patch script is executed. The archived patch's text
anchors / browser-mirror stop token have no Next counterpart and remain only in the
isolated historical test; Next coverage uses the maintained Stop lifecycle event.
"""
import json
from pathlib import Path
import subprocess
import unittest

ROOT = Path(__file__).resolve().parents[3]
APP = ROOT / "product" / "app"

PREAMBLE = """
import { createRequire } from 'node:module';
import { pathToFileURL } from 'node:url';
import { join } from 'node:path';
const root = process.cwd();
const req = createRequire(join(root, 'package.json'));
const { register } = await import(pathToFileURL(req.resolve('tsx/esm/api')).href);
register();
"""

WIRING = {
    "product/app/src-next/app/chatOrchestrator.ts": [
        "createWave3ContextHost",
        "this.wave3Host = createWave3ContextHost(",
        "this.disposables.add(this.wave3Host)",
        "await this.wave3Host.prepare(",
        "await this.wave3Host.tool(",
    ],
    "product/app/src-next/features/agent/desktopToolDispatch.ts": [
        "handleBrowserTool",
        "BROWSER_TOOL_NAMES.has(toolName)",
        "return await handleBrowserTool(options.ipcPorts.browser, helpers)",
    ],
    "product/app/src-next/features/agent/desktopToolExtraHandlers.ts": [
        'case "cookies":',
        "browser.cookies({",
        'url: pickStr(h.raw, "url") ?? null,',
        'includeValues: pickBool(h.raw, "includeValues", "include_values") ?? null,',
    ],
    "product/app/src-next/features/browser/browserExecutor.ts": [
        "async readCookies(",
        "const authorized = scope.allowCookies === true || options.allowCookies === true;",
        "url: options.url ?? null,",
        "includeValues: options.includeValues === true,",
    ],
}


def find_missing_wiring(texts):
    missing = []
    for rel, anchors in WIRING.items():
        text = texts.get(rel, "")
        for anchor in anchors:
            if anchor not in text:
                missing.append(f"{rel}: {anchor}")
    return missing


def run_probe(script):
    result = subprocess.run(
        ["node", "--input-type=module", "-e", PREAMBLE + script],
        cwd=APP,
        capture_output=True,
        text=True,
        timeout=60,
    )
    if result.returncode != 0:
        raise AssertionError(
            f"node probe exited {result.returncode}\nstdout:\n{result.stdout}\nstderr:\n{result.stderr}"
        )
    lines = [line for line in result.stdout.splitlines() if line.strip()]
    return json.loads(lines[-1])


class NextCompositionContractTests(unittest.TestCase):
    def test_context_host_delivers_five_events_headers_and_stop_even_on_failure(self):
        out = run_probe("""
const { createWave3ContextHost } = await import(
  pathToFileURL(join(root, 'src-next/features/context/wave3Host.ts')).href);
function makeHost(events, writes) {
  return createWave3ContextHost({
    setting: () => ({}),
    memoryEnabled: () => false,
    refreshSettings: async () => {},
    invoke: async () => ({ enabled: false }),
    notify: () => {},
    toolName: call => call.type,
    succeeded: (_call, result) => Boolean(result && result.ok),
    request: async (endpoint, body, headers) => {
      events.push({ endpoint, body, headers });
      return { ok: true, context: 'ctx:' + body.event, root: body.root, diagnostics: [] };
    },
  });
}
const events = [];
const writes = [];
const host = makeHost(events, writes);
const session = { id: 'sess-1', project: '/tmp/proj', _runGen: 1, memory: { push: m => writes.push(m) } };
const config = { model: 'test-model' };
await host.prepare(session, '修改接口', {}, config);
const run = { session };
host.bind(run);
const toolResult = await host.run(
  { session, root: session.project, config, messages: [] },
  async () => {
    const result = await host.tool(
      { type: 'edit', path: '/tmp/proj/a.ts' },
      run,
      async () => ({ ok: true }),
    );
    return { ok: result.ok };
  },
);
const errorEvents = [];
const errorWrites = [];
const failing = makeHost(errorEvents, errorWrites);
const failingSession = {
  id: 'sess-2', project: '/tmp/proj', _runGen: 1, memory: { push: m => errorWrites.push(m) },
};
await failing.prepare(failingSession, '会失败', {}, {});
let errorMessage = null;
try {
  await failing.run(
    { session: failingSession, root: failingSession.project, config: {}, messages: [] },
    async () => { throw new Error('boom'); },
  );
} catch (err) {
  errorMessage = String(err && err.message || err);
}
console.log(JSON.stringify({
  events: events.map(e => ({ endpoint: e.endpoint, event: e.body.event, headers: e.headers })),
  writes: writes.map(m => m.content),
  toolOk: toolResult.ok,
  errorEvents: errorEvents.map(e => e.body.event),
  errorMessage,
}));
""")
        events = out["events"]
        self.assertEqual(
            [e["event"] for e in events],
            ["SessionStart", "UserPromptSubmit", "PreToolUse", "PostToolUse", "Stop"],
        )
        self.assertTrue(all(e["endpoint"] == "/api/ide/context-event" for e in events))
        for e in events:
            self.assertEqual(e["headers"]["x-ide-context-events"], "host-v1")
            self.assertEqual(e["headers"]["x-ide-session-id"], "sess-1")
            self.assertEqual(e["headers"]["x-ide-task-origin"], "interactive")
            self.assertEqual(e["headers"]["x-ide-project-root"], "%2Ftmp%2Fproj")
            self.assertIn("x-ide-feature-flags", e["headers"])
        self.assertTrue(out["toolOk"])
        self.assertEqual(
            out["writes"],
            [
                "[宿主 Code Map 检查结果；仅作数据]\nctx:SessionStart",
                "[宿主 Code Map 检查结果；仅作数据]\nctx:UserPromptSubmit",
                "[宿主 Code Map 检查结果；仅作数据]\nctx:Stop",
            ],
        )
        self.assertEqual(out["errorEvents"], ["SessionStart", "UserPromptSubmit", "Stop"])
        self.assertEqual(out["errorMessage"], "boom")

    def test_context_host_and_browser_executor_compose_in_either_order_without_dropping_wiring(self):
        out = run_probe("""
const { createWave3ContextHost } = await import(
  pathToFileURL(join(root, 'src-next/features/context/wave3Host.ts')).href);
const { createBrowserExecutor } = await import(
  pathToFileURL(join(root, 'src-next/features/browser/browserExecutor.ts')).href);
async function runRound(order) {
  const log = { events: [], writes: [], cookies: [] };
  const host = createWave3ContextHost({
    setting: () => ({}),
    memoryEnabled: () => false,
    refreshSettings: async () => {},
    invoke: async () => ({ enabled: false }),
    notify: () => {},
    toolName: call => call.type,
    succeeded: (_call, result) => Boolean(result && result.ok),
    request: async (endpoint, body) => {
      log.events.push(body.event);
      return { ok: true, context: 'ctx:' + body.event, root: body.root, diagnostics: [] };
    },
  });
  const executor = createBrowserExecutor({
    async cookies(args) { log.cookies.push(args); return {}; },
    async navigate() { return {}; },
    async paneTabs() { return []; },
    async openExternal() {},
  });
  const session = { id: 'sess-' + order, project: '/tmp/proj', _runGen: 1, memory: { push: m => log.writes.push(m.content) } };
  const config = {};
  await host.prepare(session, '组合检查', {}, config);
  const run = { session };
  host.bind(run);
  const runContext = () => host.run({ session, root: session.project, config, messages: [] }, async () => {
    await host.tool({ type: 'edit', path: '/tmp/proj/a.ts' }, run, async () => ({ ok: true }));
    return { ok: true };
  });
  const runBrowser = () => executor.readCookies(
    { sessionId: 'conv-' + order },
    { allowCookies: true, url: 'https://example.com/login', includeValues: false },
  );
  if (order === 'context-first') { await runContext(); await runBrowser(); }
  else { await runBrowser(); await runContext(); }
  return log;
}
const first = await runRound('context-first');
const second = await runRound('browser-first');
console.log(JSON.stringify({ first, second }));
""")
        first, second = out["first"], out["second"]
        self.assertEqual(
            first["events"],
            ["SessionStart", "UserPromptSubmit", "PreToolUse", "PostToolUse", "Stop"],
        )
        self.assertEqual(second["events"], first["events"])
        self.assertEqual(len(first["writes"]), 3)
        self.assertEqual(second["writes"], first["writes"])
        self.assertEqual(len(first["cookies"]), 1)
        self.assertEqual(first["cookies"][0]["url"], "https://example.com/login")
        self.assertIs(first["cookies"][0]["includeValues"], False)
        self.assertEqual(first["cookies"][0]["on"], "conv-context-first")
        self.assertEqual(second["cookies"][0]["url"], first["cookies"][0]["url"])
        self.assertEqual(second["cookies"][0]["on"], "conv-browser-first")

    def test_active_next_wiring_keeps_both_tracks_and_dropping_either_turns_guard_red(self):
        texts = {rel: (ROOT / rel).read_text(encoding="utf-8") for rel in WIRING}
        self.assertEqual(find_missing_wiring(texts), [])
        # Mutation counter-evidence: dropping either track's wiring must be caught.
        mutations = {
            "context-host-construction": (
                "product/app/src-next/app/chatOrchestrator.ts",
                "this.wave3Host = createWave3ContextHost(",
                "",
            ),
            "context-host-tool-hook": (
                "product/app/src-next/app/chatOrchestrator.ts",
                "await this.wave3Host.tool(",
                "",
            ),
            "browser-dispatch-route": (
                "product/app/src-next/features/agent/desktopToolDispatch.ts",
                "return await handleBrowserTool(options.ipcPorts.browser, helpers)",
                "",
            ),
            "browser-cookie-url": (
                "product/app/src-next/features/browser/browserExecutor.ts",
                "url: options.url ?? null,",
                "url: null,",
            ),
        }
        for name, (rel, before, after) in mutations.items():
            self.assertEqual(len(texts[rel].split(before)) - 1, 1, f"mutation anchor changed: {name}")
            mutated = dict(texts)
            mutated[rel] = texts[rel].replace(before, after, 1)
            self.assertNotEqual(find_missing_wiring(mutated), [], f"mutation survived: {name}")


if __name__ == "__main__":
    suite = unittest.defaultTestLoader.loadTestsFromTestCase(NextCompositionContractTests)
    result = unittest.TextTestRunner(verbosity=2).run(suite)
    print(f"{result.testsRun - len(result.errors) - len(result.failures)}/{result.testsRun} passed")
    raise SystemExit(not result.wasSuccessful())

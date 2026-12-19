"""Active Wave3 browser cookie contract on maintained Next code.

Replaces the historical archived-patch test (preserved separately in the isolated
archive tests directory, not counted in active coverage). Exercises only maintained
pure-source modules:
  - src-next/features/browser/browserExecutor.ts   conversation scope + explicit cookie gate
  - src-next/features/agent/desktopToolExtraHandlers.ts  browser_cookies argument mapping
  - src-next/features/agent/desktopToolDispatch.ts       agent dispatch route
No browser, network, user profile or real user data is touched; IPC ports are
in-memory fakes at the boundary and the source mutation runs in a temp file.
Historical-specific parts with no direct Next counterpart (the archived patch's
browser_page conversation-handle lookup in the tool wrapper and its mirror-stop
token) stay isolated in the historical archive test; maintained Next protections
are BrowserExecutor scope validation plus Rust browser_scope handle checks.
"""
import json
from pathlib import Path
import subprocess
import tempfile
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


class NextCookieToolContractTests(unittest.TestCase):
    def test_conversation_scope_overrides_forged_call_and_cookie_read_needs_explicit_gate(self):
        out = run_probe("""
const { createBrowserExecutor } = await import(
  pathToFileURL(join(root, 'src-next/features/browser/browserExecutor.ts')).href);
const calls = [];
const port = {
  async navigate(args) {
    calls.push(['navigate', args]);
    return { title: 'ok', url: args.url, text: '', screenshot: '', elements: [], diagnostics: {} };
  },
  async cookies(args) {
    calls.push(['cookies', args]);
    return { title: '', url: '', text: '', screenshot: '', elements: [], diagnostics: {} };
  },
  async paneTabs(args) { calls.push(['paneTabs', args]); return []; },
  async openExternal(url) { calls.push(['openExternal', url]); },
};
const executor = createBrowserExecutor(port);
const errors = {};
for (const [name, scope] of [['null', null], ['blank', { sessionId: '   ' }]]) {
  try { await executor.readCookies(scope, { allowCookies: true }); errors[name] = null; }
  catch (err) { errors[name] = String(err && err.message || err); }
}
const scope = { sessionId: 'real-conv', conversationId: 'conv-1' };
try { await executor.readCookies(scope, {}); errors.noGate = null; }
catch (err) { errors.noGate = String(err && err.message || err); }
// Forged `on`/`session` fields supplied by the model must not override the host scope.
await executor.readCookies(scope, {
  allowCookies: true, url: 'https://example.com/login', includeValues: false,
  on: 'forged-999', session: 'forged-999', onSession: 'forged-999',
});
await executor.navigate(scope, 'https://example.com/page');
console.log(JSON.stringify({ errors, calls }));
""")
        self.assertIn("会话作用域", out["errors"]["null"])
        self.assertIn("会话作用域", out["errors"]["blank"])
        self.assertIn("allowCookies", out["errors"]["noGate"])
        cookies_calls = [args for name, args in out["calls"] if name == "cookies"]
        self.assertEqual(cookies_calls, [{
            "domain": None,
            "url": "https://example.com/login",
            "includeValues": False,
            "on": "real-conv",
        }])
        navigate_calls = [args for name, args in out["calls"] if name == "navigate"]
        self.assertEqual(navigate_calls, [{"url": "https://example.com/page", "on": "real-conv"}])

    def test_explicit_url_cookie_tool_and_values_opt_in_through_browser_handler(self):
        out = run_probe("""
const { handleBrowserTool } = await import(
  pathToFileURL(join(root, 'src-next/features/agent/desktopToolExtraHandlers.ts')).href);
const calls = [];
const port = {
  async cookies(args) { calls.push(args); return { cookies: [] }; },
};
const helpers = (toolName, raw) => ({
  operationId: 'op-1', toolName, call: { type: toolName }, raw,
  workspaceRoot: '/tmp/ws', sessionId: 'sess-1', resolvePath: value => value ?? null,
  ok: (content, opts) => ({ ok: true, status: 'executed', content, raw: opts && opts.raw }),
  fail: (code, message, opts) => ({
    ok: false, status: 'failed', content: message,
    failure: { code, message }, raw: opts && opts.raw,
  }),
});
const results = {};
results.urlDefault = await handleBrowserTool(port, helpers('browser_cookies', {
  url: 'https://example.com/login',
}));
results.urlValues = await handleBrowserTool(port, helpers('browser_cookies', {
  url: 'https://example.com', includeValues: true,
}));
results.domain = await handleBrowserTool(port, helpers('browser_cookies', {
  domain: '.example.com',
}));
results.browserAction = await handleBrowserTool(port, helpers('browser', {
  action: 'cookies', url: 'https://example.com/action',
}));
console.log(JSON.stringify({
  calls,
  results: Object.fromEntries(Object.entries(results).map(([k, r]) => [k, {
    ok: r.ok, status: r.status, command: r.raw && r.raw.command,
  }])),
}));
""")
        for key in ("urlDefault", "urlValues", "domain", "browserAction"):
            self.assertTrue(out["results"][key]["ok"], key)
            self.assertEqual(out["results"][key]["command"], "browser_cookies", key)
        self.assertEqual(out["calls"][0]["url"], "https://example.com/login")
        self.assertIs(out["calls"][0]["domain"], None)
        self.assertIsNot(out["calls"][0]["includeValues"], True)
        self.assertEqual(out["calls"][1]["url"], "https://example.com")
        self.assertIs(out["calls"][1]["includeValues"], True)
        self.assertEqual(out["calls"][2]["domain"], ".example.com")
        self.assertIs(out["calls"][2]["url"], None)
        self.assertEqual(out["calls"][3]["url"], "https://example.com/action")

    def test_desktop_dispatch_routes_browser_cookies_to_maintained_browser_port(self):
        out = run_probe("""
const { createDesktopToolDispatch } = await import(
  pathToFileURL(join(root, 'src-next/features/agent/desktopToolDispatch.ts')).href);
const calls = [];
const dispatch = createDesktopToolDispatch({
  getWorkspaceRoot: () => '/tmp/ws',
  getSessionId: () => 'sess-1',
  ipcPorts: {
    browser: {
      async cookies(args) { calls.push(args); return { cookies: [] }; },
    },
  },
});
const signal = new AbortController().signal;
const receipt = await dispatch({
  type: 'browser_cookies', url: 'https://example.com/login', includeValues: true, on: 71,
}, signal);
console.log(JSON.stringify({
  calls,
  receipt: { ok: receipt.ok, status: receipt.status, command: receipt.raw && receipt.raw.command },
}));
""")
        self.assertTrue(out["receipt"]["ok"])
        self.assertEqual(out["receipt"]["status"], "executed")
        self.assertEqual(out["receipt"]["command"], "browser_cookies")
        self.assertEqual(out["calls"], [{
            "domain": None,
            "url": "https://example.com/login",
            "includeValues": True,
            "on": 71,
        }])

    def test_source_mutations_dropping_url_or_values_forwarding_turn_the_guard_red(self):
        out = run_probe("""
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
const ts = req('typescript');
const sourcePath = join(root, 'src-next/features/browser/browserExecutor.ts');
const original = readFileSync(sourcePath, 'utf8');
const cases = {
  url: ['url: options.url ?? null,', 'url: null,'],
  values: ['includeValues: options.includeValues === true,', 'includeValues: false,'],
};
async function probe(sourceText) {
  const out = ts.transpileModule(sourceText, {
    compilerOptions: { module: ts.ModuleKind.ESNext, target: ts.ScriptTarget.ES2022 },
    fileName: 'browserExecutor.ts',
  }).outputText;
  const patched = out.replace(
    /import\\s*\\{[^}]*createTauriIpcTransport[^}]*\\}\\s*from\\s*[\"']\\.\\.\\/\\.\\.\\/core\\/ipc[\"'];?/,
    \"const createTauriIpcTransport=()=>{throw new Error('unused')}; const ipc={};\\n\",
  );
  const dir = mkdtempSync(join(tmpdir(), 'ol-cookie-mut-'));
  try {
    const file = join(dir, 'browserExecutor.mjs');
    writeFileSync(file, patched);
    const mod = await import(pathToFileURL(file).href);
    const calls = [];
    const executor = mod.createBrowserExecutor({
      async cookies(args) { calls.push(args); return {}; },
      async navigate() { return {}; },
      async paneTabs() { return []; },
      async openExternal() {},
    });
    await executor.readCookies({ sessionId: 'real-conv' }, {
      allowCookies: true, url: 'https://example.com/login', includeValues: true,
    });
    return calls[0];
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}
const correct = await probe(original);
const results = {};
for (const [name, [before, after]] of Object.entries(cases)) {
  if (original.split(before).length - 1 !== 1) throw new Error('mutation anchor changed: ' + name);
  const mutant = original.split(before).join(after);
  results[name] = await probe(mutant);
}
console.log(JSON.stringify({ correct, results }));
""")
        self.assertEqual(out["correct"]["url"], "https://example.com/login")
        self.assertIs(out["correct"]["includeValues"], True)
        self.assertIs(out["results"]["url"]["url"], None)
        self.assertEqual(out["results"]["url"]["includeValues"], True)
        self.assertIs(out["results"]["values"]["includeValues"], False)
        self.assertEqual(out["results"]["values"]["url"], "https://example.com/login")


if __name__ == '__main__':
    suite = unittest.defaultTestLoader.loadTestsFromTestCase(NextCookieToolContractTests)
    result = unittest.TextTestRunner(verbosity=2).run(suite)
    print(f'{result.testsRun - len(result.errors) - len(result.failures)}/{result.testsRun} passed')
    raise SystemExit(not result.wasSuccessful())

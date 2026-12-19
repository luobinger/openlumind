"""Historical archived patch test (isolated from the active offline gate).

Preserved verbatim from product/recon/wave3_browser/test_cookie_tool.py before the
Phase 4-B2 archive cutover active test was replaced with a maintained Next contract
test. It exercises the archived `patch_browser_wave3.py` patch on the frozen
frontend-baseline.zip and must NOT count toward current feature coverage.

Manual run:
  product/local_brain_gateway/.venv/bin/python design/archive/legacy-frontend-patch/tests/test_cookie_tool_historical.py
"""
import importlib.util
import json
from pathlib import Path
import subprocess
import unittest
import zipfile

ROOT = Path(__file__).resolve().parents[4]
PATCH = ROOT / 'design/archive/legacy-frontend-patch/patches/patch_browser_wave3.py'
spec = importlib.util.spec_from_file_location('browser_patch', PATCH)
browser_patch = importlib.util.module_from_spec(spec)
spec.loader.exec_module(browser_patch)


def invoke_expression(source, call):
    script = ('const _0x160a32=' + json.dumps(call) + ';'
              'const _0x4200fe="cookies"; let _0xaa8347;'
              + source + 'return {op:_0x4eb730,args:_0x194c65};};'
              'console.log(JSON.stringify(_0xaa8347("browser_cookies",{domain:_0x160a32.text||null})));')
    result = subprocess.run(['node', '--input-type=module', '-e', script],
                            capture_output=True, text=True, check=True)
    return json.loads(result.stdout)


class CookieToolTests(unittest.TestCase):
    def test_real_pinned_executor_patch_and_idempotence(self):
        with zipfile.ZipFile(ROOT / 'design/archive/legacy-frontend-patch/frontend-baseline.zip') as archive:
            sources = [archive.read(name).decode() for name in archive.namelist()
                       if '/main-' in name and name.endswith('.js')]
        source = next(source for source in sources if browser_patch.OLD in source)
        patched = browser_patch.patch(source)
        self.assertEqual(browser_patch.patch(patched), patched)
        self.assertIn(browser_patch.NEW, patched)
        self.assertIn(browser_patch.SCOPE_NEW, patched)
        self.assertIn(browser_patch.BOUND_NEW, patched)
        self.assertIn(browser_patch.STOP_NEW, patched)

    def test_real_executor_overrides_model_scope_and_old_stop_carries_its_token(self):
        with zipfile.ZipFile(ROOT / 'design/archive/legacy-frontend-patch/frontend-baseline.zip') as archive:
            source = next(archive.read(name).decode() for name in archive.namelist()
                          if name.endswith('/main-CGE5mEQB.js'))
        patched = browser_patch.patch(source)
        start = patched.index(browser_patch.SCOPE_BIND)
        end = patched.index('};if(xkt', start) + 2
        expression = patched[start:end]
        script = '''
const results=[];
async function run(conv, forged, expression) {
  let _0x160a32={action:"cookies",url:"https://example.com",on:forged,session:forged,onSession:forged};
  const _0x34949c={session:{id:conv}};
  const _0x4e4c93=()=>"has",RC=()=>"unused",MD=call=>call.on,FC=new Set();
  const IC=run=>run.session.id,sjt=()=>{};
  const _0x4b7125={invoke:async(op,args)=>{results.push({op,args}); return op==="browser_page"?{on:71}:{ok:true};}};
  return await eval("(async()=>{"+expression+";return await _0xaa8347('browser_cookies',{on:999});})()");
}
'''
        script += 'await run("real-conv",888,' + json.dumps(expression) + ');'
        script += 'console.log(JSON.stringify(results));'
        result = subprocess.run(['node', '--input-type=module', '-e', script], capture_output=True, text=True, check=True)
        calls = json.loads(result.stdout)
        self.assertEqual(calls[0], {'op': 'browser_page', 'args': {'op': 'get', 'conv': 'real-conv'}})
        self.assertEqual(calls[1], {'op': 'browser_cookies', 'args': {'url': 'https://example.com', 'includeValues': False, 'on': 71}})
        mutant = expression.replace('{..._0x194c65,on:__olBrowserPage.on}', '{..._0x194c65,on:888}')
        mutated = subprocess.run(['node', '--input-type=module', '-e', script.replace(json.dumps(expression), json.dumps(mutant))],
                                 capture_output=True, text=True, check=True)
        with self.assertRaises(AssertionError):
            self.assertEqual(json.loads(mutated.stdout)[1]['args']['on'], 71)

    def test_explicit_url_cookie_tool_reaches_direct_reader_with_values_opt_in(self):
        result = invoke_expression(browser_patch.NEW, {'url': 'https://example.com/login'})
        self.assertEqual(result, {'op': 'browser_cookies', 'args': {
            'url': 'https://example.com/login', 'includeValues': False}})
        raw = invoke_expression(browser_patch.NEW, {'url': 'https://example.com', 'includeValues': True})
        self.assertIs(raw['args']['includeValues'], True)
        old = invoke_expression(browser_patch.NEW, {'text': '.example.com'})
        self.assertEqual(old['args'], {'domain': '.example.com'})

    def test_guard_kills_missing_url_wiring_mutation(self):
        call = {'url': 'https://example.com/login'}
        correct = invoke_expression(browser_patch.NEW, call)
        mutant = invoke_expression(browser_patch.OLD, call)
        self.assertIn('url', correct['args'])
        with self.assertRaises(AssertionError):
            self.assertIn('url', mutant['args'])


if __name__ == '__main__':
    suite = unittest.defaultTestLoader.loadTestsFromTestCase(CookieToolTests)
    result = unittest.TextTestRunner(verbosity=2).run(suite)
    print(f'{result.testsRun - len(result.errors) - len(result.failures)}/{result.testsRun} passed')
    raise SystemExit(not result.wasSuccessful())

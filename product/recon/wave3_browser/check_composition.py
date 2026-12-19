#!/usr/bin/env python3
import argparse
import importlib.util
from pathlib import Path
import subprocess
import sys

sys.dont_write_bytecode = True

ROOT = Path(__file__).resolve().parents[3]


def load(path, name):
    spec = importlib.util.spec_from_file_location(name, path)
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    return module


def main():
    parser = argparse.ArgumentParser(description="Check independent context/browser patch order without writing either worktree")
    parser.add_argument('context_patch', type=Path)
    options = parser.parse_args()
    browser = load(ROOT / 'design/archive/legacy-frontend-patch/patches/patch_browser_wave3.py', 'browser_wave3')
    context = load(options.context_patch, 'context_wave3')
    sources = [path.read_text() for path in (ROOT / 'product/app/dist/assets').glob('main-*.js')]
    source = next(source for source in sources if browser.OLD in source)
    source = source.replace(browser.BOUND_NEW, browser.OLD).replace(browser.SCOPE_NEW, browser.SCOPE_OLD).replace(browser.STOP_NEW, browser.STOP_OLD)
    context_first = browser.patch(context.patch(source))
    browser_first = context.patch(browser.patch(source))
    assert context_first == browser_first, 'context/browser order changes the output'
    assert context.patch(browser.patch(context_first)) == context_first, 'combined patch is not idempotent'
    assert browser.patch(context.patch(browser_first)) == browser_first, 'reverse combined patch is not idempotent'
    assert all(anchor in context_first for anchor in [browser.SCOPE_NEW, browser.BOUND_NEW, browser.STOP_NEW])
    subprocess.run(['node', '--input-type=module', '--check'], input=context_first, text=True, check=True)
    print('context/browser composition: both orders, both idempotence checks, combined syntax passed')


if __name__ == '__main__':
    main()

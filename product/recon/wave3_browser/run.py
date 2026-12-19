#!/usr/bin/env python3
import argparse
from pathlib import Path
import subprocess
import sys

ROOT = Path(__file__).resolve().parents[3]


def main():
    parser = argparse.ArgumentParser(description="Run Wave3 browser bridge and frozen executor guards")
    parser.add_argument('--check-dist', action='store_true')
    parser.add_argument('--context-patch', type=Path)
    options = parser.parse_args()
    commands = [
        [sys.executable, 'product/openlumind_browser/test_native_host.py'],
        [sys.executable, 'product/recon/wave3_browser/test_owner_bridge.py'],
        ['node', '--test', 'product/openlumind_browser/test_extension.mjs'],
        [sys.executable, 'product/recon/wave3_browser/test_cookie_tool.py'],
    ]
    if options.check_dist:
        commands.append([sys.executable, 'design/archive/legacy-frontend-patch/patches/patch_browser_wave3.py', '--check'])
    if options.context_patch:
        commands.append([sys.executable, 'product/recon/wave3_browser/check_composition.py', str(options.context_patch)])
    for command in commands:
        subprocess.run(command, cwd=ROOT, check=True)


if __name__ == '__main__':
    main()

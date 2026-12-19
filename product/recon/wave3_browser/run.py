#!/usr/bin/env python3
import argparse
from pathlib import Path
import subprocess
import sys

ROOT = Path(__file__).resolve().parents[3]


def main():
    parser = argparse.ArgumentParser(description="Run active Wave3 browser bridge and owner-bridge guards")
    # 历史补丁检查（旧 product/app/dist 上的 patch --check 与 context/browser 组合）已随
    # Phase 4-B2 退役归档；活动链不得执行归档补丁（P2-9），旧开关显式拒绝而不是回落到归档脚本。
    parser.add_argument('--check-dist', action='store_true', help='retired with legacy app/dist; refused')
    parser.add_argument('--context-patch', type=Path, help='retired with legacy app/dist; refused')
    options = parser.parse_args()
    if options.check_dist or options.context_patch:
        parser.error('legacy app/dist patch checks are retired (Phase 4-B2); '
                     'active chain runs active guards only')
    commands = [
        [sys.executable, 'product/openlumind_browser/test_native_host.py'],
        [sys.executable, 'product/recon/wave3_browser/test_owner_bridge.py'],
        ['node', '--test', 'product/openlumind_browser/test_extension.mjs'],
        [sys.executable, 'product/recon/wave3_browser/test_cookie_tool.py'],
    ]
    for command in commands:
        subprocess.run(command, cwd=ROOT, check=True)


if __name__ == '__main__':
    main()

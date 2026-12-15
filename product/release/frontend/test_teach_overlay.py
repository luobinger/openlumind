"""教学模式浮层发布契约：teach-overlay 窗口必须拿到能力组权限，浮层页资源必须齐备。

Tauri 2 的 ACL 按窗口 label 授予权限。浮层页要监听/发送 teach:// 事件并在 ready 握手时回
报，能力组漏掉 teach-overlay 时它会 8 秒不报到，表现为教学模式启动失败而 IDE 不藏。
"""
import json
import os
import re
import threading
import unittest
from pathlib import Path

ROOT = Path(__file__).resolve().parents[3]
CAPABILITIES = ROOT / 'product/app/src-tauri/capabilities/default.json'
GEN_CAPABILITIES = ROOT / 'product/app/src-tauri/gen/schemas/capabilities.json'
LIB_RS = ROOT / 'product/app/src-tauri/src/lib.rs'


def check_capabilities(source: str) -> None:
    """teach-overlay 必须在 windows 里；浮层依赖的窗口权限不能掉。"""
    data = json.loads(source)
    windows = data.get('windows', [])
    if 'teach-overlay' not in windows:
        raise ValueError('teach-overlay window must be covered by capabilities')
    if 'main' not in windows:
        raise ValueError('main window must stay covered by capabilities')
    perms = set(data.get('permissions', []))
    for perm in ('core:default', 'core:window:allow-hide', 'core:window:allow-show',
                 'core:window:allow-set-focus', 'core:window:allow-destroy',
                 'core:window:allow-set-always-on-top',
                 'core:window:allow-set-ignore-cursor-events'):
        if perm not in perms:
            raise ValueError(f'missing capability permission: {perm}')


def check_overlay_page(dist: Path) -> None:
    """浮层入口页存在，且它引用的每个本地资源都在 dist 里。"""
    page = dist / 'teach-overlay.html'
    if not page.is_file():
        raise ValueError('teach-overlay.html is missing from dist')
    html = page.read_text(encoding='utf-8')
    refs = re.findall(r'(?:src|href)="([^"]+)"', html)
    if not refs:
        raise ValueError('teach-overlay.html references no assets')
    for ref in refs:
        rel = ref.lstrip('/')
        if not (dist / rel).is_file():
            raise ValueError(f'teach-overlay asset missing: {rel}')


def check_rust_command(source: str) -> None:
    """浮层忽略自身点击依赖 teach_self_pid，命令必须注册到 invoke handler。"""
    code = re.sub(r'/\*.*?\*/|//[^\n]*', '', source, flags=re.S)
    if 'confidential::teach_self_pid' not in code:
        raise ValueError('teach_self_pid must be registered in generate_handler')
    if 'fn teach_self_pid' not in code and 'teach_self_pid' not in code:
        raise ValueError('teach_self_pid command implementation missing')


class TeachOverlayTests(unittest.TestCase):
    def test_capabilities_cover_teach_overlay_and_mutations(self):
        source = CAPABILITIES.read_text(encoding='utf-8')
        check_capabilities(source)
        # 变异：删掉 teach-overlay 时连带它前面的逗号，否则先断在 JSON 解析上，守不到业务条件。
        with self.assertRaisesRegex(ValueError, 'teach-overlay'):
            check_capabilities(source.replace(',\n    "teach-overlay"', ''))
        with self.assertRaisesRegex(ValueError, 'allow-show'):
            check_capabilities(source.replace('    "core:window:allow-show",\n', ''))

    def test_generated_capability_snapshot_matches(self):
        src = json.loads(CAPABILITIES.read_text(encoding='utf-8'))
        gen = json.loads(GEN_CAPABILITIES.read_text(encoding='utf-8'))['default']
        self.assertEqual(src['windows'], gen['windows'])
        self.assertEqual(src['permissions'], gen['permissions'])

    def test_overlay_page_assets_are_shipped(self):
        dist = Path(os.environ.get('OPENLUMIND_DIST', ROOT / 'product/app/dist'))
        check_overlay_page(dist)
        with self.assertRaisesRegex(ValueError, 'missing'):
            check_overlay_page(dist / 'does-not-exist')

    def test_teach_self_pid_registered(self):
        source = LIB_RS.read_text(encoding='utf-8')
        check_rust_command(source)
        with self.assertRaisesRegex(ValueError, 'registered'):
            check_rust_command(source.replace('confidential::teach_self_pid,', ''))


if __name__ == '__main__':
    import sys
    suite = unittest.defaultTestLoader.loadTestsFromModule(sys.modules[__name__])
    res = unittest.TextTestRunner(verbosity=2).run(suite)
    passed = res.testsRun - len(res.failures) - len(res.errors)
    print(f'{passed}/{res.testsRun} passed')
    raise SystemExit(0 if res.wasSuccessful() else 1)

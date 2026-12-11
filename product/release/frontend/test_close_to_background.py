"""关闭到后台的发布契约：主窗口隐藏，副窗口/非 macOS 仍销毁，Dock 能叫回窗口。"""
import json
import os
import re
import unittest
from pathlib import Path

from patch_close_to_background import ANCHOR, PATCHED, patch

ROOT = Path(__file__).resolve().parents[3]
CAPABILITIES = ROOT / 'product/app/src-tauri/capabilities/default.json'

CLOSE_ARM = 'tauri::WindowEvent::CloseRequested { api, .. } if window.label() == "main"'
REOPEN_ARM = 'tauri::RunEvent::Reopen'


def check_shell(source: str) -> None:
    """Rust 壳必须真的拦住主窗口关闭（全屏安全退出后隐藏）并接住 Dock 重开，不能只在注释里写。"""
    code = re.sub(r'/\*.*?\*/|//[^\n]*', '', source, flags=re.S)
    if (CLOSE_ARM not in code or 'api.prevent_close()' not in code
            or 'hide_main_window_safely(window)' not in code
            or 'fn hide_main_window(' not in code
            or 'set_fullscreen(false)' not in code
            or 'window.hide()' not in code):
        raise ValueError('main window close must prevent destroy and safely hide')
    if (REOPEN_ARM not in code or 'get_webview_window("main")' not in code
            or 'MAIN_HIDE.cancel()' not in code):
        raise ValueError('dock reopen must cancel pending hide and bring the main window back')


def check_capabilities(source: str) -> None:
    """前端补丁调的是 plugin:window|hide；ACL 不放开就只剩 Rust 在隐藏，
    WebView 侧每次关闭都弹一条 Unhandled: Command ... not allowed by ACL。"""
    data = json.loads(source)
    if 'main' not in data.get('windows', []):
        raise ValueError('window hide capability must cover the main window')
    if 'core:window:allow-hide' not in data.get('permissions', []):
        raise ValueError('frontend close path calls hide; capabilities must allow it')


class CloseToBackgroundTests(unittest.TestCase):
    def test_frontend_close_patch_and_mutations(self):
        """主窗口走 hide；副窗口和非 macOS 必须还能 destroy。"""
        source = 'const x=1;' + ANCHOR + 'const y=2;'
        out = patch(source)
        self.assertIn(PATCHED, out)
        self.assertNotIn(ANCHOR, out)
        # 副窗口关掉要销毁，Destroyed 分支才收得掉它拉起的 MCP 子进程；
        # Windows/Linux 没有托盘，隐藏后也没有入口能回来。两者都靠这个 destroy 分支。
        self.assertEqual(out.count('_0x46b3a9[_0x433ac8(0x22a0)]()'), 1)
        self.assertIn("window.__TAURI_INTERNALS__.invoke('hide_main_window')", out)
        self.assertNotIn("_0x46b3a9['hide']()", out)
        self.assertEqual(patch(out), out)
        broken = out.replace(
            ":window.__TAURI_INTERNALS__.invoke('hide_main_window')",
            ":_0x46b3a9[_0x433ac8(0x22a0)]()",
        )
        with self.assertRaises(ValueError):
            patch(broken)
        with self.assertRaises(ValueError):
            patch('const x=1;await win.destroy();');

    def test_actual_dist_patch_idempotence(self):
        """针对真实交付 dist；锚点消失或重复都必须红。"""
        dist = Path(os.environ.get('OPENLUMIND_DIST', ROOT / 'product/app/dist'))
        paths = [p for p in (dist / 'assets').glob('main-*.js')
                 if PATCHED in p.read_text() or ANCHOR in p.read_text()]
        self.assertEqual(len(paths), 1)
        current = paths[0].read_text()
        self.assertEqual(patch(current), current)
        self.assertIn(PATCHED, current)
        self.assertNotIn(ANCHOR, current)

    def test_rust_close_and_reopen_guards(self):
        """拿掉关闭拦截或 Dock 重开，发布检查必须拒绝。"""
        source = (ROOT / 'product/app/src-tauri/src/lib.rs').read_text()
        check_shell(source)
        with self.assertRaisesRegex(ValueError, 'close'):
            check_shell(source.replace(CLOSE_ARM, 'tauri::WindowEvent::Destroyed'))
        with self.assertRaisesRegex(ValueError, 'close'):
            check_shell(source.replace('set_fullscreen(false)', 'set_fullscreen(true)'))
        with self.assertRaisesRegex(ValueError, 'reopen'):
            check_shell(source.replace(REOPEN_ARM, 'tauri::RunEvent::ExitRequested'))
        with self.assertRaisesRegex(ValueError, 'reopen'):
            check_shell(source.replace('MAIN_HIDE.cancel()', ''))

    def test_window_hide_capability_guard(self):
        """hide 的 ACL 项一掉，关闭时前端就会弹 ACL 错误；变异必须让它红。"""
        source = CAPABILITIES.read_text()
        check_capabilities(source)
        with self.assertRaisesRegex(ValueError, 'allow it'):
            check_capabilities(source.replace('    "core:window:allow-hide",\n', ''))
        with self.assertRaisesRegex(ValueError, 'main window'):
            check_capabilities(source.replace('    "main",\n', ''))


if __name__ == '__main__':
    import sys
    suite = unittest.defaultTestLoader.loadTestsFromModule(sys.modules[__name__])
    res = unittest.TextTestRunner(verbosity=2).run(suite)
    passed = res.testsRun - len(res.failures) - len(res.errors)
    print(f'{passed}/{res.testsRun} passed')
    raise SystemExit(0 if res.wasSuccessful() else 1)

"""防止发布前端的整轮恢复再次丢接线；变异直接拿掉注册或入口。"""
import os
from pathlib import Path
import unittest
from patch_replay import ANCHOR, MARK, RENAMED, WRAPPER, ROOT, check_shell, patch


class ReplayContractTests(unittest.TestCase):
    def test_registered_ipc_and_missing_registration_mutations(self):
        """只有函数实现不够；去掉任一注册必须拒绝发布，注释不能蒙混。"""
        source = (ROOT / 'product/app/src-tauri/src/lib.rs').read_text()
        check_shell(source)
        for name in ('conversation_rendered_put', 'conversation_rendered_load'):
            registration = f'conversation_store::{name},'
            self.assertIn(registration, source)
            broken = source.replace(registration, '// ' + registration)
            with self.assertRaisesRegex(ValueError, name):
                check_shell(broken)

    def test_actual_dist_patch_idempotence_and_missing_entry(self):
        """针对实际交付 dist；去掉恢复包装必须重新打补丁或失败。"""
        dist = Path(os.environ.get('OPENLUMIND_DIST', ROOT / 'product/app/dist'))
        paths = [p for p in (dist / 'assets').glob('main-*.js')
                 if ANCHOR in p.read_text() or RENAMED in p.read_text()]
        self.assertEqual(len(paths), 1)
        current = paths[0].read_text()
        original = current.replace(WRAPPER, '').replace(RENAMED, ANCHOR)
        result = patch(original)
        self.assertEqual(patch(result), result)
        self.assertIn(WRAPPER, result)
        self.assertNotEqual(original, result)
        with self.assertRaises(ValueError):
            patch(result.replace('window.__OL_REPLAY__.recover', 'window.__OL_REPLAY__.lost'))
        with self.assertRaises(ValueError):
            patch(original.replace(ANCHOR, 'function unknownRestore(){'))


if __name__ == '__main__':
    suite = unittest.defaultTestLoader.loadTestsFromTestCase(ReplayContractTests)
    res = unittest.TextTestRunner(verbosity=2).run(suite)
    passed = res.testsRun - len(res.failures) - len(res.errors)
    print(f'{passed}/{res.testsRun} passed')
    raise SystemExit(0 if res.wasSuccessful() else 1)

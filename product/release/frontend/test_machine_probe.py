#!/usr/bin/env python3
"""发布契约：`machine` 工具的基础动作必须走 `machine_probe_command`。

0.14.32 正式包的 machine handler 原来调用 `machine_status`（本仓 Rust 未注册），
6 个基础动作全部拿不到数据；高级/逆向动作仍走各自的引擎分支。这里用两件事把
路由钉住：

1. 源码级：handler 里必须出现 `machine_probe_command`，旧的
   `self_status||self_updates||self_capabilities` 分支和 `El(...sections...)`
   调用必须消失；其余字节（system/app 等路径）一个都不能变。
2. 运行时：把 handler 函数原样抽出来，在 Node 里用桩执行八个动作，断言每次
   只 invoke `machine_probe_command`，且高级动作仍委托给原引擎分支。

反证：对未打补丁的 dist 跑同一套运行时断言必须红（变异验证见
`test_unpatched_dist_turns_runtime_red`）。
"""
from __future__ import annotations

import os
import re
import sys
import unittest
from pathlib import Path

HERE = Path(__file__).resolve().parent
ROOT = HERE.parents[2]
sys.path.insert(0, str(HERE))

import patch_machine_probe as mp  # noqa: E402

DIST = Path(os.environ.get("OPENLUMIND_DIST") or (ROOT / "product" / "app" / "dist"))


def main_text() -> str:
    return mp.find_main_bundle(DIST).read_text(encoding="utf-8")


def baseline_text() -> str:
    """从冻结的 baseline zip 读出未打补丁的主包，作为变异验证的干净起点。"""
    import zipfile

    with zipfile.ZipFile(ROOT / "product" / "release" / "frontend-baseline.zip") as archive:
        for name in archive.namelist():
            if re.fullmatch(r"assets/main-[^/]+\.js", name):
                text = archive.read(name).decode("utf-8")
                if "machine_status" in text:
                    return text
    raise AssertionError("baseline main bundle with machine_status not found")


class MachineProbeRoutingTests(unittest.TestCase):
    def test_dist_routes_machine_through_machine_probe_command(self) -> None:
        text = main_text()
        mp.verify_patched(text)
        handler = mp.machine_handler(text)
        self.assertIn("'machine_probe_command'", handler)
        self.assertNotIn("'sections'", handler)
        self.assertNotIn("RTe(", handler)
        # 八个动作都从 call.action/action 取值直接透传。
        self.assertIn("__olMpOut", handler)
        self.assertIn("'self_status':'自检'", handler)
        self.assertIn("'self_capabilities':'能力'", handler)

    def test_patch_is_idempotent_and_mutation_red(self) -> None:
        text = main_text()
        self.assertEqual(mp.patch(text), text)
        unpatched = baseline_text()
        patched = mp.patch(unpatched)
        self.assertNotEqual(patched, unpatched)
        mp.verify_patched(patched)
        self.assertEqual(mp.patch(patched), patched)
        # 交付 dist 的 machine handler 必须与 baseline+patch 完全一致（其他补丁不碰它）。
        self.assertEqual(mp.machine_handler(text), mp.machine_handler(patched))
        with self.assertRaises(ValueError):
            mp.verify_patched(unpatched)
        # 把 machine 路由改回 status 通道，verify 必须拒绝。
        broken = text.replace("'machine_probe_command'", "'machine_status'", 1)
        with self.assertRaises(ValueError):
            mp.verify_patched(broken)

    def test_patch_touches_only_the_machine_handler(self) -> None:
        text = main_text()
        unpatched = baseline_text()
        patched = mp.patch(unpatched)
        start, end = mp.handler_span(unpatched)
        patched_start, patched_end = mp.handler_span(patched)
        self.assertEqual(patched_start, start)
        self.assertEqual(patched[:start], unpatched[:start])
        self.assertEqual(patched[patched_end:], unpatched[end:])
        # app/system 的桌面路径原样保留。
        self.assertEqual(text.count("'system_open_app'"), 1)
        self.assertEqual(text.count("'system_list_apps'"), 1)
        self.assertNotIn("system_frontmost", text)

    def test_unpatched_dist_turns_runtime_red(self) -> None:
        unpatched = baseline_text()
        self.assertFalse(mp.runtime_check(unpatched), "unpatched machine handler must fail runtime routing")

    def test_runtime_routes_all_basic_actions(self) -> None:
        text = main_text()
        self.assertTrue(mp.runtime_check(text), "patched machine handler must route all basic actions")

    def test_runtime_keeps_advanced_engine_branch(self) -> None:
        """threat_hunt 等高级动作必须继续走 _0x37b5de/_0x4af9c3，不被拉进只读层。"""
        self.assertTrue(mp.runtime_check(main_text(), include_advanced=True))


if __name__ == "__main__":
    suite = unittest.defaultTestLoader.loadTestsFromModule(sys.modules[__name__])
    res = unittest.TextTestRunner(verbosity=2).run(suite)
    passed = res.testsRun - len(res.failures) - len(res.errors)
    print(f"{passed}/{res.testsRun} passed")
    raise SystemExit(0 if res.wasSuccessful() else 1)

"""确认访问闸和模型唯一选择的守卫会红，避免只检查实现文本。"""
from pathlib import Path
import sys
import unittest
from unittest.mock import patch

sys.path.insert(0, str(Path(__file__).resolve().parent))
import test_runtime_auth as tests


def run_case(name):
    suite = unittest.TestSuite([tests.RuntimeBoundary(name)])
    return unittest.TextTestRunner(verbosity=0).run(suite).wasSuccessful()


async def bypass(self, scope, receive, send):
    return await self.app(scope, receive, send)


original = tests.gateway._resolve_route

def fallback(model, headers):
    """恢复错选第一条配置的事故形状；真实 HTTP 入口必须把它抓出来。"""
    return original('custom:first', headers)


if __name__ == '__main__':
    import importlib
    real_reload = importlib.reload
    def reload_with_bypass(module):
        loaded = real_reload(module)
        if module is tests.runtime:
            loaded.RuntimeAuth.__call__ = bypass
        return loaded
    with patch.object(tests.importlib, 'reload', reload_with_bypass):
        assert not run_case('test_untrusted_cannot_read_or_write_registry'), 'unauthorized mutant survived'
    real_reload(tests.runtime)
    with patch.object(tests.gateway, '_resolve_route', fallback):
        assert not run_case('test_custom_id_selects_exact_upstream_and_unknown_never_falls_back'), 'routing mutant survived'
    print('KILLED unauthorized access and wrong-model fallback')

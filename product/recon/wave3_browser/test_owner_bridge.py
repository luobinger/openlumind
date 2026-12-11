import json
from pathlib import Path
import sys
import threading
import unittest

ROOT = Path(__file__).resolve().parents[3]
HOST = ROOT / 'product/openlumind_browser/native_host.py'
sys.path.insert(0, str(HOST.parent))


def load(source):
    namespace = {'__name__': 'owner_bridge_test', '__file__': str(HOST)}
    exec(compile(source, str(HOST), 'exec'), namespace)
    return namespace['Bridge']()


class Socket:
    def __init__(self):
        self.messages = []

    def sendall(self, payload):
        self.messages.append(json.loads(payload))


def owner_contract(source):
    bridge = load(source)
    first, second = Socket(), Socket()
    bridge.clients = {first: (threading.Lock(), 71), second: (threading.Lock(), 81)}
    event = {'t': 'ev', 'on': 71, 'kind': 'tab', 'tabId': 7}
    bridge.on_message(event)
    assert first.messages == [event]
    assert second.messages == []
    bridge.on_message({**event, 'on': 81, 'tabId': 8})
    bridge.frame = lambda request: bridge.on_message({'t': 'res', 'id': request['id'], 'ok': True, 'result': {}})
    bridge.request('scope.close', {'on': 71})
    assert all(event['on'] == 81 for event in bridge.events)
    assert first not in bridge.clients and second in bridge.clients


class OwnerBridgeTests(unittest.TestCase):
    def test_real_bridge_routes_events_and_retires_only_one_conversation(self):
        owner_contract(HOST.read_text())

    def test_event_and_retirement_guards_go_red_then_restored_green(self):
        # 真实host曾将所有tab事件广播给所有订阅者，close后历史也会留下。
        source = HOST.read_text()
        for old, new in [
            ('if msg.get("on") != owner:', 'if False:'),
            ('if event.get("on") != owner', 'if True'),
        ]:
            mutant = source.replace(old, new)
            self.assertNotEqual(mutant, source)
            with self.assertRaises(AssertionError):
                owner_contract(mutant)
            owner_contract(source)


if __name__ == '__main__':
    result = unittest.TextTestRunner(verbosity=2).run(unittest.defaultTestLoader.loadTestsFromTestCase(OwnerBridgeTests))
    print(f'{result.testsRun - len(result.errors) - len(result.failures)}/{result.testsRun} passed')
    raise SystemExit(not result.wasSuccessful())

"""Exercise runtime auth and forged host events through the deployed middleware."""
import json
import os
from pathlib import Path
import sys
import tempfile
import unittest
from unittest.mock import patch
from urllib.parse import quote

ROOT = Path(__file__).resolve().parents[3]
sys.path.insert(0, str(ROOT / "product/local_brain_gateway"))
import code_map_bridge
import gateway
import runtime
from fastapi.testclient import TestClient


class HostSecurityTests(unittest.TestCase):
    def setUp(self):
        self.temp = tempfile.TemporaryDirectory(prefix="host-security-")
        self.root = Path(self.temp.name)
        self.env = patch.dict(os.environ, {"OPENLUMIND_DATA_DIR": str(self.root / "private")})
        self.env.start()
        self.managed = patch.multiple(runtime, MANAGED=True, TOKEN="runtime-fixture-only")
        self.managed.start()
        self.client = TestClient(runtime.RuntimeAuth(gateway.app))
        self.event = {"root": str(self.root), "sessionId": "security-fixture", "event": "PostToolUse", "targets": ["src/file.py"], "tool": "edit_file", "success": True}
        self.headers = {"x-openlumind-token": "runtime-fixture-only", "x-ide-project-root": quote(str(self.root), safe=""), "x-ide-session-id": "security-fixture", "x-ide-context-events": "host-v1"}

    def tearDown(self):
        self.client.close()
        self.managed.stop()
        self.env.stop()
        self.temp.cleanup()

    def test_no_or_wrong_token_never_reaches_cli(self):
        with patch.object(code_map_bridge, "handle_event", side_effect=AssertionError("unauthenticated CLI write")):
            for token in (None, "wrong-fixture"):
                headers = {key: value for key, value in self.headers.items() if key != "x-openlumind-token"}
                if token:
                    headers["x-openlumind-token"] = token
                self.assertEqual(self.client.post("/api/ide/context-event", json=self.event, headers=headers).status_code, 401)

    def test_forged_body_cannot_claim_other_host_root_or_session(self):
        with patch.object(code_map_bridge, "handle_event", side_effect=AssertionError("forged event reached CLI")):
            for body in ({**self.event, "root": "/tmp/forged"}, {**self.event, "sessionId": "forged-session"}):
                self.assertEqual(self.client.post("/api/ide/context-event", json=body, headers=self.headers).status_code, 403)
            for field in ("x-ide-context-events", "x-ide-project-root", "x-ide-session-id"):
                headers = {key: value for key, value in self.headers.items() if key != field}
                self.assertEqual(self.client.post("/api/ide/context-event", json=self.event, headers=headers).status_code, 403)

    def test_event_data_cannot_override_data_root_or_flags(self):
        for field in ("dataRoot", "flags", "rea", "commandAuthority"):
            response = self.client.post("/api/ide/context-event", json={**self.event, field: "/tmp/escape"}, headers=self.headers)
            self.assertEqual(response.status_code, 400)

    def test_symlink_target_cannot_escape_root(self):
        outside = self.root / "outside"
        project = self.root / "project"
        outside.mkdir()
        project.mkdir()
        (project / "link").symlink_to(outside, target_is_directory=True)
        event = {**self.event, "root": str(project), "targets": ["link/file.py"]}
        result = code_map_bridge.handle_event(event)
        self.assertFalse(result["ok"])
        self.assertEqual(result["status"], "invalid-targets")

    def test_explicit_events_do_not_race_prepare_initial_events(self):
        with patch.object(code_map_bridge, "handle_event", side_effect=AssertionError("duplicate initial event")):
            self.assertIsNone(code_map_bridge.prepare_context("修改接口", self.headers))

    def test_product_context_is_auth_protected_and_unknown_flags_stay_unknown(self):
        headers = {**self.headers, "x-ide-feature-flags": json.dumps({"productDocs": True, "unknownToken": "private-fixture", "commercialWriteNote": "true"})}
        response = self.client.post("/api/ide/product-context", json={"prompt": "OpenLumind 你有哪些设置开关？", "model": "test-model"}, headers=headers)
        self.assertEqual(response.status_code, 200)
        self.assertNotIn("private-fixture", response.text)
        self.assertIn('commercialWriteNote', response.text)
        facts = json.loads(response.json()["context"].split("\n")[1])
        self.assertIsNone(facts["flags"]["commercialWriteNote"])
        self.assertEqual(self.client.post("/api/ide/product-context", json={"prompt": "你是什么版本？"}).status_code, 401)


if __name__ == "__main__":
    suite = unittest.defaultTestLoader.loadTestsFromTestCase(HostSecurityTests)
    result = unittest.TextTestRunner(verbosity=2).run(suite)
    passed = result.testsRun - len(result.failures) - len(result.errors)
    print(f"{passed}/{result.testsRun} passed")
    sys.exit(0 if result.wasSuccessful() else 1)

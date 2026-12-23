"""Guard real registry/API operations; all ordinary tests use an isolated fake vault."""
import asyncio
from concurrent.futures import ThreadPoolExecutor
import json
import os
from pathlib import Path
import sys
import tempfile
import unittest
from unittest.mock import patch

ROOT = Path(__file__).resolve().parents[2]
sys.path.insert(0, str(ROOT / "local_brain_gateway"))
import credentials
import models


class FakeKeychain:
    def __init__(self):
        self.values = {}

    def get(self, ref):
        return self.values.get(ref)

    def set(self, ref, value):
        self.values[ref] = value

    def delete(self, ref):
        self.values.pop(ref, None)


@unittest.skipUnless(sys.platform == "darwin", "explicit macOS backend")
class KeyringAdapterTests(unittest.TestCase):
    def test_explicit_backend_preserves_service_and_reference(self):
        # 钉住产品公开入口→指定后端的接线；不访问真实钥匙串，也不能自动选其他后端。
        with patch("keyring.backends.macOS.Keyring", autospec=True) as backend_type:
            native = backend_type.return_value
            native.get_password.return_value = "fixture-value"
            adapter = credentials.MacOSKeychain()
            backend_type.assert_called_once_with()
            with patch.object(credentials, "_backend", adapter):
                ref = credentials.store("fixture-value")
                self.assertEqual(credentials.read(ref), "fixture-value")
                native.set_password.assert_called_once_with(credentials.SERVICE, ref, "fixture-value")
                credentials.remove(ref)
                native.delete_password.assert_called_once_with(credentials.SERVICE, ref)

    def test_missing_is_idempotent_but_denial_is_not_absence(self):
        from keyring.errors import KeyringLocked
        with patch("keyring.backends.macOS.Keyring", autospec=True) as backend_type:
            native = backend_type.return_value
            adapter = credentials.MacOSKeychain()
            native.get_password.return_value = None
            adapter.delete("missing")
            native.delete_password.assert_not_called()
            native.get_password.side_effect = KeyringLocked("private backend detail")
            with self.assertRaises(credentials.CredentialError) as error:
                adapter.delete("denied")
            self.assertNotIn("private backend detail", str(error.exception))
            native.delete_password.assert_not_called()


class RegistryTests(unittest.TestCase):
    def setUp(self):
        self.temp = tempfile.TemporaryDirectory(dir=Path(__file__).parent)
        self.addCleanup(self.temp.cleanup)
        self.fake = FakeKeychain()
        for target in (
            patch.object(models, "STORE", str(Path(self.temp.name) / "models.json")),
            patch.object(credentials, "_backend", self.fake),
            patch.dict(os.environ, {"OPENLUMIND_MANAGED_RUNTIME": "1", "OPENLUMIND_RUNTIME_TOKEN": "test-local-session", "PORT": "8787"}),
        ):
            target.start()
            self.addCleanup(target.stop)

    def add(self, **overrides):
        value = {"id": "one", "name": "display", "baseUrl": "https://relay.example/v1",
                 "apiKey": "test-cloud-secret", "upstreamModel": "actual-model"}
        value.update(overrides)
        return models.update_model(value)

    def test_empty_managed_and_developer_seed(self):
        self.assertEqual(models.redacted_list(), {"items": [], "active": ""})
        self.assertEqual(models.active_model(), {})
        with patch.dict(os.environ, {"OPENLUMIND_MANAGED_RUNTIME": "0"}):
            self.assertEqual(models.active_model()["id"], "custom:magpie-local")
        self.assertEqual(self.fake.values, {})

    def test_normalize_cloud_input_store_only_reference(self):
        item = self.add()
        saved = Path(models.STORE).read_text()
        self.assertNotIn("test-cloud-secret", saved)
        self.assertNotIn("test-local-session", saved)
        self.assertEqual(item["baseUrl"], "http://127.0.0.1:8787")
        self.assertEqual(item["upstreamBase"], "https://relay.example/v1")
        self.assertEqual(models.resolve_upstream_key(item), "test-cloud-secret")
        self.assertEqual(Path(models.STORE).stat().st_mode & 0o777, 0o600)
        self.assertEqual(models.active_model()["upstreamModel"], "actual-model")

    def test_renderer_roundtrip_does_not_replace_upstream_secret(self):
        before = self.add()
        public = models.redacted_list()["items"][0]
        self.assertEqual(public["apiKey"], models.MANAGED_SESSION_PLACEHOLDER)
        self.assertNotIn("test-local-session", json.dumps(public))
        self.assertTrue(public["hasUpstreamKey"])
        self.assertNotIn("credentialRef", public)
        self.assertNotIn("test-cloud-secret", json.dumps(public))
        public["name"] = "renamed"
        after = models.update_model(public)
        self.assertEqual(before["credentialRef"], after["credentialRef"])
        self.assertEqual(models.resolve_upstream_key(after), "test-cloud-secret")
        for fields in ({}, {"apiKey": ""}, {"upstreamKey": ""}):
            after = models.update_model({"id": "one", "group": "edited", **fields})
            self.assertEqual(models.resolve_upstream_key(after), "test-cloud-secret")

    def test_replace_clear_and_delete_credentials(self):
        first = self.add()
        second = models.update_model({"id": "one", "upstreamKey": "replacement"})
        self.assertNotEqual(first["credentialRef"], second["credentialRef"])
        self.assertNotIn(first["credentialRef"], self.fake.values)
        cleared = models.update_model({"id": "one", "clearUpstreamKey": True})
        self.assertEqual(models.resolve_upstream_key(cleared), "")
        self.assertEqual(self.fake.values, {})
        self.add()
        models.remove_model("custom:one")
        self.assertEqual(self.fake.values, {})
        self.assertEqual(models.active_model(), {})
        self.assertEqual(models.list_models()["items"], [])

    def write_legacy(self, **overrides):
        item = {"id": "custom:old", "name": "old", "baseUrl": "http://127.0.0.1:8787",
                "upstreamBase": "https://legacy.example/v1", "upstreamKey": "legacy-secret", "apiKey": "old-local-token"}
        item.update(overrides)
        raw = json.dumps({"items": [item], "active": item["id"]}).encode()
        Path(models.STORE).write_bytes(raw)
        return raw

    def test_legacy_migration_backs_up_before_replace_and_cleans_up_on_success(self):
        raw = self.write_legacy()
        seen_during_save = []
        orig_save = models._save

        def spy_save(data):
            backups = list(Path(self.temp.name).glob("*.bak"))
            seen_during_save.append(
                [(b.read_bytes(), b.stat().st_mode & 0o777) for b in backups]
            )
            return orig_save(data)

        with patch.object(models, "_save", side_effect=spy_save):
            item = models.active_model()
        self.assertEqual(models.resolve_upstream_key(item), "legacy-secret")
        self.assertNotIn("legacy-secret", Path(models.STORE).read_text())
        self.assertEqual(len(seen_during_save), 1)
        self.assertEqual(seen_during_save[0], [(raw, 0o600)])
        self.assertEqual(list(Path(self.temp.name).glob("*.bak")), [])
        models.list_models()
        self.assertEqual(list(Path(self.temp.name).glob("*.bak")), [])

    def test_cloud_api_key_migrates_but_local_only_token_does_not(self):
        self.write_legacy(upstreamBase="", upstreamKey="", baseUrl="https://legacy.example/v1", apiKey="real-api-secret")
        item = models.active_model()
        self.assertEqual(models.resolve_upstream_key(item), "real-api-secret")
        self.assertEqual(item["upstreamBase"], "https://legacy.example/v1")
        raw = self.write_legacy(upstreamBase="", upstreamKey="")
        models.list_models()
        self.assertEqual(Path(models.STORE).read_bytes(), raw)
        self.assertEqual(models.resolve_upstream_key(models.active_model()), "")
        self.assertNotIn("old-local-token", json.dumps(models.redacted_list()))

    def test_keychain_write_or_verify_failure_preserves_legacy(self):
        raw = self.write_legacy()
        for method, effect in (("set", credentials.CredentialError("denied")), ("get", None)):
            with self.subTest(method=method):
                options = {"side_effect": effect} if isinstance(effect, Exception) else {"return_value": effect}
                with patch.object(self.fake, method, **options):
                    with self.assertRaises(credentials.CredentialError):
                        models.active_model()
                self.assertEqual(Path(models.STORE).read_bytes(), raw)
                self.assertEqual(self.fake.values, {})

    def test_migration_file_failure_preserves_original_and_cleans_new_key(self):
        raw = self.write_legacy()
        with patch.object(models, "_save", side_effect=OSError("disk full")):
            with self.assertRaises(OSError):
                models.list_models()
        self.assertEqual(Path(models.STORE).read_bytes(), raw)
        self.assertEqual(self.fake.values, {})

    def test_failed_edit_preserves_old_key(self):
        item = self.add()
        original = Path(models.STORE).read_bytes()
        with patch.object(models, "_save", side_effect=OSError("disk full")):
            with self.assertRaises(OSError):
                models.update_model({"id": "one", "upstreamKey": "new-key"})
            with self.assertRaises(OSError):
                models.remove_model("custom:one")
        self.assertEqual(Path(models.STORE).read_bytes(), original)
        self.assertEqual(self.fake.values, {item["credentialRef"]: "test-cloud-secret"})

    def test_failed_delete_keeps_model_and_key(self):
        item = self.add()
        with patch.object(self.fake, "delete", side_effect=credentials.CredentialError("denied")):
            with self.assertRaises(credentials.CredentialError):
                models.remove_model(item["id"])
        self.assertEqual(models.active_model()["id"], item["id"])
        self.assertEqual(models.resolve_upstream_key(models.active_model()), "test-cloud-secret")

    def test_missing_credential_does_not_fall_back_to_environment(self):
        item = self.add()
        self.fake.values.clear()
        with patch.dict(os.environ, {"UPSTREAM_KEY": "developer-key"}):
            with self.assertRaises(credentials.CredentialError):
                models.resolve_upstream_key(item)

    def test_invalid_inputs_never_change_registry(self):
        self.add()
        original = Path(models.STORE).read_bytes()
        for fields in ({"baseUrl": "ftp://example.com"}, {"baseUrl": "https://user:secret@example.com"},
                       {"baseUrl": "https://example.com/?key=secret"}, {"protocol": "wrong"},
                       {"reportedContext": -1}, {"clearUpstreamKey": True, "upstreamKey": "new"}):
            with self.subTest(fields=tuple(fields)):
                with self.assertRaises(ValueError):
                    models.update_model({"id": "one", **fields})
                self.assertEqual(Path(models.STORE).read_bytes(), original)

    def test_concurrent_writes_do_not_lose_models(self):
        with ThreadPoolExecutor(max_workers=8) as pool:
            list(pool.map(lambda number: self.add(id=str(number), name=str(number)), range(24)))
        self.assertEqual(len(models.list_models()["items"]), 24)
        self.assertEqual(len(self.fake.values), 24)

    def test_corrupt_managed_store_fails_instead_of_seeding(self):
        Path(models.STORE).write_text("invalid json")
        with self.assertRaises(ValueError):
            models.active_model()

    def test_developer_mode_never_uses_keychain(self):
        with patch.dict(os.environ, {"OPENLUMIND_MANAGED_RUNTIME": "0"}), patch.object(credentials, "store", side_effect=AssertionError("unexpected keychain")):
            item = self.add(upstreamKey="dev-secret")
            self.assertEqual(models.resolve_upstream_key(item), "dev-secret")
            self.assertNotIn("dev-secret", json.dumps(models.redact(item)))
            self.assertNotIn("test-cloud-secret", json.dumps(models.redact(item)))
            models.remove_model(item["id"])
            self.assertEqual(models.active_model()["id"], "custom:magpie-local")

    def test_custom_model_http_surface(self):
        # POST -> GET -> edit -> active -> DELETE follows the real settings API.
        from fastapi import FastAPI
        import httpx
        import local_api
        app = FastAPI()
        local_api.install(app)

        async def drive():
            async with httpx.AsyncClient(transport=httpx.ASGITransport(app=app), base_url="http://local") as client:
                empty = await client.get("/api/custom-models")
                self.assertEqual(empty.json()["items"], [])
                response = await client.post("/api/custom-models", json={"id": "http", "name": "chat", "baseUrl": "https://relay.example/v1", "apiKey": "http-secret"})
                self.assertEqual(response.status_code, 200)
                self.assertNotIn("http-secret", response.text)
                model = response.json()["model"]
                self.assertEqual(model["apiKey"], models.MANAGED_SESSION_PLACEHOLDER)
                self.assertNotIn("test-local-session", response.text)
                model["name"] = "changed"
                self.assertEqual((await client.post("/api/custom-models", json=model)).status_code, 200)
                saved = models.find_by_name("changed")
                self.assertEqual(models.resolve_upstream_key(saved), "http-secret")
                bad = await client.post("/api/custom-models", json={"id": "invalid", "baseUrl": "https://user:secret@example.com"})
                self.assertEqual(bad.status_code, 400)
                for response in (await client.get("/api/custom-models"),
                                 await client.post("/api/custom-models/active", json={"id": "custom:http"}),
                                 await client.delete("/api/custom-models/custom:http")):
                    self.assertEqual(response.status_code, 200)
                    self.assertNotIn("http-secret", response.text)
                    self.assertNotIn("credentialRef", response.text)
                self.assertEqual((await client.get("/api/custom-models")).json()["items"], [])
                self.assertEqual(self.fake.values, {})
        asyncio.run(drive())

    def test_optional_context_and_price_persistence_without_fabricating_200k(self):
        # 缺省不伪造 reportedContext=200000，避免前端 Kt() 短路屏蔽多档上下文滑块。
        created = self.add(id="opus5", name="claude-opus-5-5")
        self.assertNotIn("reportedContext", created)
        self.assertNotIn("context", created)
        self.assertNotIn("price", created)

        # 用户手填 context 与 price（含倍率）可保存并随 redact 回传。
        updated = models.update_model({
            "id": "opus5",
            "context": 1000000,
            "reportedContext": 1000000,
            "price": {"in": 15, "out": 75, "cacheRead": 1.5, "cacheWrite": 18.75, "mul": 0.5},
        })
        self.assertEqual(updated["context"], 1000000)
        self.assertEqual(updated["reportedContext"], 1000000)
        self.assertEqual(updated["price"], {"in": 15, "out": 75, "cacheRead": 1.5, "cacheWrite": 18.75, "mul": 0.5})
        redacted = models.redact(updated)
        self.assertEqual(redacted["context"], 1000000)
        self.assertEqual(redacted["price"], updated["price"])

        # 显式传 null 可清空历史写死的 reportedContext / context / price。
        cleared = models.update_model({
            "id": "opus5",
            "context": None,
            "reportedContext": None,
            "price": None,
        })
        self.assertNotIn("context", cleared)
        self.assertNotIn("reportedContext", cleared)
        self.assertNotIn("price", cleared)

        # free 与 per_call 计费模式校验，以及非法值拦截。
        free_item = models.update_model({"id": "opus5", "price": {"mode": "free"}})
        self.assertEqual(free_item["price"], {"mode": "free"})
        per_call_item = models.update_model({"id": "opus5", "price": {"mode": "per_call", "perCall": 0.25}})
        self.assertEqual(per_call_item["price"], {"mode": "per_call", "perCall": 0.25})
        for bad_fields in ({"context": -1}, {"context": True}, {"price": "bad"}, {"price": {"in": -1, "out": 1}}):
            with self.subTest(bad_fields=bad_fields):
                with self.assertRaises(ValueError):
                    models.update_model({"id": "opus5", **bad_fields})

    def test_group_upstream_model_and_proxy_explicit_clear_semantics(self):
        # 前端字段留空即显式清空；未提交该字段时必须保留旧值。
        created = self.add(id="fields", group="中转 A", proxy="http://127.0.0.1:7890")
        self.assertEqual(created["group"], "中转 A")
        self.assertEqual(created["upstreamModel"], "actual-model")
        self.assertEqual(created["proxy"], "http://127.0.0.1:7890")

        kept = models.update_model({"id": "fields", "name": "renamed"})
        self.assertEqual(kept["group"], "中转 A")
        self.assertEqual(kept["upstreamModel"], "actual-model")
        self.assertEqual(kept["proxy"], "http://127.0.0.1:7890")

        cleared = models.update_model({
            "id": "fields", "group": "", "upstreamModel": "", "proxy": "",
        })
        self.assertEqual(cleared["group"], "自定义模型")
        self.assertNotIn("upstreamModel", cleared)
        self.assertNotIn("proxy", cleared)

    def test_sibling_model_reuses_group_credential_and_protects_shared_ref(self):
        # 缺陷 1：同组编辑新增模型时，表单密钥是占位符不传 upstreamKey；
        # 网关必须按同 upstreamBase（优先同 group）复用已有有效 credentialRef，
        # 且更新或删除单条模型时，引用计数保护不得误删另一条仍在使用的共享凭据。
        first = self.add(id="m1", name="gpt-5", group="我的中转", upstreamKey="sk-group-shared")
        second = models.update_model({
            "id": "m2",
            "name": "claude-4.5",
            "group": "我的中转",
            "baseUrl": "https://relay.example/v1",
            "apiKey": "",
        })
        self.assertEqual(second["credentialRef"], first["credentialRef"])
        self.assertEqual(models.resolve_upstream_key(second), "sk-group-shared")

        # 更新第一条的密钥为新值：第二条共享的旧 credentialRef 必须存活。
        updated_first = models.update_model({"id": "m1", "upstreamKey": "sk-group-new"})
        self.assertNotEqual(updated_first["credentialRef"], first["credentialRef"])
        self.assertIn(first["credentialRef"], self.fake.values)
        self.assertEqual(models.resolve_upstream_key(second), "sk-group-shared")
        self.assertEqual(models.resolve_upstream_key(updated_first), "sk-group-new")

        # 删除第一条：第二条凭据仍完好；删除第二条后 vault 彻底清空。
        models.remove_model("custom:m1")
        self.assertIn(first["credentialRef"], self.fake.values)
        self.assertEqual(models.resolve_upstream_key(models.find_by_name("claude-4.5")), "sk-group-shared")
        models.remove_model("custom:m2")
        self.assertEqual(self.fake.values, {})

    def test_reject_empty_key_for_public_model_and_allow_local_private_without_key(self):
        # 缺陷 1+2：公网模型无密钥且无同组可复用凭据时必须拒绝落盘；
        # 本机回环与内网私网服务（Ollama / llama.cpp / LM Studio）允许无密钥保存。
        with self.assertRaisesRegex(ValueError, "公网模型必须填写 API 密钥"):
            models.update_model({
                "id": "pub-empty",
                "name": "gpt-5-empty",
                "baseUrl": "https://api.openai.com/v1",
                "apiKey": "",
            })
        self.assertEqual(models.list_models()["items"], [])

        for mid, base in (
            ("local-ollama", "http://127.0.0.1:11434/v1"),
            ("local-llamacpp", "http://localhost:8080/v1"),
            ("lan-lmstudio", "http://192.168.1.50:1234/v1"),
        ):
            with self.subTest(base=base):
                saved = models.update_model({"id": mid, "name": mid, "baseUrl": base, "apiKey": ""})
                self.assertEqual(saved["upstreamBase"], base)
                self.assertEqual(models.resolve_upstream_key(saved), "")
                self.assertFalse(models.redact(saved)["hasUpstreamKey"])

    def test_proxy_validation_persistence_and_redaction(self):
        # 缺陷 3：合法 HTTP(S) 代理可持久化、redact 回显与清空；非法代理与网关自循环被拦截。
        created = self.add(id="proxied", name="gpt-proxied", proxy="127.0.0.1:7890")
        self.assertEqual(created["proxy"], "http://127.0.0.1:7890")
        self.assertEqual(models.redact(created)["proxy"], "http://127.0.0.1:7890")

        # 未传 proxy 字段时保留旧值；传 null/空串时清空。
        kept = models.update_model({"id": "proxied", "name": "gpt-proxied-2"})
        self.assertEqual(kept["proxy"], "http://127.0.0.1:7890")
        cleared = models.update_model({"id": "proxied", "proxy": None})
        self.assertNotIn("proxy", cleared)

        for bad_proxy in (
            "socks5://127.0.0.1:1080",
            "http://127.0.0.1:8787",
            "http://localhost:8787",
            "http://169.254.169.254:80",
            "http://user:pass@127.0.0.1:7890",
            "http://127.0.0.1:7890\r\nx-evil:1",
            "http://127.0.0.1:7890/path?q=1",
        ):
            with self.subTest(bad_proxy=bad_proxy):
                with self.assertRaises(ValueError):
                    models.update_model({"id": "proxied", "proxy": bad_proxy})


class DefaultBackendTests(unittest.TestCase):
    def test_default_backend_never_touches_keychain(self):
        # 钉住 2026-12-01 的弹窗事故：onefile 网关每次启动把自身解包到新的
        # _MEIxxxx 路径，钥匙串 ACL 记不住这个临时身份，于是每发一次请求弹一次
        # 「openlumind-brain 想要访问你的钥匙串中的密钥」。默认后端必须是文件，
        # 且读路径不得回退到钥匙串。改回去这条会红。
        with tempfile.TemporaryDirectory() as tmp, \
             patch.object(credentials, "_backend", None), \
             patch.object(credentials, "STORE", os.path.join(tmp, "credentials.json")), \
             patch.object(credentials, "_migrate_from_keychain", side_effect=AssertionError("keychain touched")):
            self.assertIsInstance(credentials.backend(), credentials.FileVault)
            ref = credentials.store("v")
            self.assertEqual(credentials.read(ref), "v")
            self.assertEqual(os.stat(credentials.STORE).st_mode & 0o777, 0o600)
            self.assertEqual(json.loads(Path(credentials.STORE).read_text()), {ref: "v"})
            credentials.remove(ref)
            self.assertNotIn(ref, json.loads(Path(credentials.STORE).read_text()))


class NativeKeychainTests(unittest.TestCase):
    @unittest.skipUnless(sys.platform == "darwin" and os.environ.get("OPENLUMIND_TEST_KEYCHAIN") == "1", "native keychain probe is opt-in")
    def test_native_roundtrip_and_cleanup(self):
        # UUID accounts and random values ensure this cannot overwrite user keys.
        import secrets
        backend = credentials.MacOSKeychain()
        with patch.object(credentials, "_backend", backend):
            value = secrets.token_urlsafe(32)
            ref = credentials.store(value)
            try:
                self.assertEqual(credentials.read(ref), value)
                backend.set(ref, value + "-updated")
                self.assertEqual(credentials.read(ref), value + "-updated")
            finally:
                credentials.remove(ref)
            self.assertIsNone(backend.get(ref))
            credentials.remove(ref)


if __name__ == "__main__":
    suite = unittest.defaultTestLoader.loadTestsFromModule(sys.modules[__name__])
    result = unittest.TextTestRunner(verbosity=2).run(suite)
    passed = result.testsRun - len(result.failures) - len(result.errors) - len(result.skipped)
    print(f"{passed}/{result.testsRun - len(result.skipped)} passed")
    raise SystemExit(0 if result.wasSuccessful() else 1)

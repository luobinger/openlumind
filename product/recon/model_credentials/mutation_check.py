"""Run targeted regressions against in-memory mutants; never alter product files."""
import io
from pathlib import Path
import types
import unittest
from unittest.mock import patch

import test_model_credentials as tests

SOURCE = Path(tests.models.__file__).read_text()


def check(label, before, after, method):
    assert SOURCE.count(before) == 1, (label, "mutation target changed")
    module = types.ModuleType("mutant_models")
    exec(compile(SOURCE.replace(before, after, 1), tests.models.__file__, "exec"), module.__dict__)
    with patch.object(tests, "models", module):
        suite = unittest.TestSuite([tests.RegistryTests(method)])
        result = unittest.TextTestRunner(stream=io.StringIO()).run(suite)
    if not result.failures or result.errors:
        raise AssertionError(f"{label}: expected assertion failure, got {len(result.failures)} failures/{len(result.errors)} errors")
    print("KILLED", label)


if __name__ == "__main__":
    check("managed default reappears", 'return {"items": [], "active": ""}',
          'return {"items": [dict(DEFAULT_MODEL)], "active": DEFAULT_MODEL["id"]}',
          "test_empty_managed_and_developer_seed")
    with patch.object(tests.credentials.MacOSKeychain, "set", lambda *args: None):
        suite = unittest.TestSuite([tests.KeyringAdapterTests("test_explicit_backend_preserves_service_and_reference")])
        result = unittest.TextTestRunner(stream=io.StringIO()).run(suite)
        assert result.failures and not result.errors, "keyring write disconnection survived"
        print("KILLED keyring write disconnection")
    with patch.object(tests.credentials.MacOSKeychain, "get", lambda *args: None):
        suite = unittest.TestSuite([tests.KeyringAdapterTests("test_missing_is_idempotent_but_denial_is_not_absence")])
        result = unittest.TextTestRunner(stream=io.StringIO()).run(suite)
        assert result.failures and not result.errors, "keyring denial swallowed survived"
        print("KILLED keyring denial swallowed")

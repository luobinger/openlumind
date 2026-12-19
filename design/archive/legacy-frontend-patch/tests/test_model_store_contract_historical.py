"""Isolated historical cross-layer contract for the archived frontend model store.

Preserved from product/recon/contracts/test_cross_layer_contracts.py before its
active test was migrated to maintained Next modules. It still covers old-frontend
fields that have no Next counterpart yet (`price`, `responsesFirst`, `advisor`),
so the protection is retained here as historical evidence, not active coverage.

Manual run:
  product/local_brain_gateway/.venv/bin/python design/archive/legacy-frontend-patch/tests/test_model_store_contract_historical.py
"""
import re
from pathlib import Path
import unittest

ROOT = Path(__file__).resolve().parents[4]
ARCHIVED_SCRIPTS = ROOT / "design" / "archive" / "legacy-frontend-patch" / "scripts"
MODEL_STORE_JS = ARCHIVED_SCRIPTS / "ol_model_store.js"
MODEL_DISCOVERY_JS = ARCHIVED_SCRIPTS / "ol_model_discovery.js"

REQUIRED_MODEL_USER_FIELDS = ("context", "reportedContext", "price", "upstreamBase", "upstreamModel")
REQUIRED_MODEL_CLEARABLE_FIELDS = ("reportedContext", "context", "price")
REQUIRED_DISCOVERY_CONTEXT_KEYS = (
    "context_length",
    "max_model_len",
    "max_context_length",
    "max_input_tokens",
    "inputTokenLimit",
    "input_token_limit",
    "context_window",
    "contextWindow",
)


def extract_store_field_sets(store_js_text: str) -> tuple[set[str], set[str], set[str]]:
    safe_m = re.search(r"function\s+safe\(it\)\s*\{(.*?)\n\s*\}", store_js_text, re.S)
    assert safe_m, "safe(it) not found in ol_model_store.js"
    safe_fields = set(re.findall(r"'([A-Za-z][A-Za-z0-9_]*)'", safe_m.group(1)))

    clear_m = re.search(r"\[([^\]]+)\]\.forEach\(function\s*\(k\)\s*\{[^}]*payload\[k\]\s*=\s*null", store_js_text, re.S)
    clear_fields = set(re.findall(r"'([A-Za-z][A-Za-z0-9_]*)'", clear_m.group(1))) if clear_m else set()

    changed_m = re.search(r"var\s+changed\s*=(.*?);\s*\n", store_js_text, re.S)
    changed_fields = set(re.findall(r"'([A-Za-z][A-Za-z0-9_]*)'", changed_m.group(1))) if changed_m else set()
    return safe_fields, clear_fields, changed_fields


class ArchivedModelStoreContractTests(unittest.TestCase):
    def test_archived_store_and_discovery_contract(self) -> None:
        store_text = MODEL_STORE_JS.read_text(encoding="utf-8")
        safe_fields, clear_fields, changed_fields = extract_store_field_sets(store_text)
        for field in ("provider", "groupRatio", "responsesFirst", "advisor"):
            self.assertIn(field, safe_fields)
            self.assertIn(field, changed_fields)
        for field in REQUIRED_MODEL_USER_FIELDS:
            self.assertIn(field, safe_fields, f"ol_model_store.safe() missing {field}")
            self.assertIn(field, changed_fields, f"ol_model_store.run() changed-diff missing {field}")
        for field in REQUIRED_MODEL_CLEARABLE_FIELDS:
            self.assertIn(field, clear_fields, f"ol_model_store.run() clear-to-null missing {field}")

        mutated_store = store_text.replace("'price', ", "")
        m_safe, _, _ = extract_store_field_sets(mutated_store)
        self.assertNotIn("price", m_safe)

        disc_text = MODEL_DISCOVERY_JS.read_text(encoding="utf-8")
        for key in REQUIRED_DISCOVERY_CONTEXT_KEYS:
            self.assertIn(key, disc_text, f"ol_model_discovery.js missing upstream context key {key}")
        self.assertIn("contexts", disc_text)


if __name__ == "__main__":
    suite = unittest.defaultTestLoader.loadTestsFromTestCase(ArchivedModelStoreContractTests)
    result = unittest.TextTestRunner(verbosity=2).run(suite)
    print(f"{result.testsRun - len(result.errors) - len(result.failures)}/{result.testsRun} passed")
    raise SystemExit(not result.wasSuccessful())

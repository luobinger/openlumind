"""V2 integration test for secret_vault.py against the real macOS Keychain.

Only touches temporary names and always cleans up. Verifies the storage model
(service `Mr. Day One 密钥库`, account=name) + set/get/list/delete + errors.
"""
import os
import sys
import tempfile
import time

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import secret_vault as V  # noqa: E402

TS = int(time.time())
N1 = f"zz_recon_{TS}_a"
N2 = f"zz_recon_{TS}_b"
IDX = os.path.join(tempfile.mkdtemp(prefix="sv-idx."), "index.json")


def cleanup():
    for n in (N1, N2):
        try:
            V.delete_secret(n)
        except Exception:  # noqa: BLE001
            pass


def run():
    cleanup()
    try:
        # set / get / list / delete round-trip on real Keychain
        V.set_secret(N1, "hello-secret")
        assert V.get_secret(N1) == "hello-secret"
        assert N1 in V.list_names()
        V.delete_secret(N1)
        try:
            V.get_secret(N1); raise AssertionError("should be MISSING")
        except V.VaultError as e:
            assert e.code == "MISSING"
        assert N1 not in V.list_names()
        print("PASS set/get/list/delete on Keychain")

        # validation errors
        try:
            V.set_secret("bad name!", "x"); raise AssertionError("BAD_NAME expected")
        except V.VaultError as e:
            assert e.code == "BAD_NAME"
        print("PASS BAD_NAME")

        try:
            V.set_secret(N1, ""); raise AssertionError("TOO_SHORT expected")
        except V.VaultError as e:
            assert e.code == "TOO_SHORT"
        print("PASS TOO_SHORT")

        # note semantics (inferred): note allowed on valueless name, refused once it has a value
        V.note(N2, "just a note", index_path=IDX)
        assert V._load_index(IDX)[N2]["note"] == "just a note"
        V.set_secret(N2, "val")
        try:
            V.note(N2, "another", index_path=IDX); raise AssertionError("NOTE_HAS_VALUE expected")
        except V.VaultError as e:
            assert e.code == "NOTE_HAS_VALUE"
        print("PASS note / NOTE_HAS_VALUE")
        print("\n4/4 passed")
    finally:
        cleanup()


if __name__ == "__main__":
    run()

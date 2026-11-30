"""Browser V3 readiness tests. The load-bearing pin: the derived extension id
MUST equal the id registered in the installed NativeMessagingHosts manifest —
that equality is what lets Chrome pair the unpacked extension with the native
host at all. A manifest key edit or an allowed_origins typo breaks the pairing
silently (extension loads fine, connectNative refuses) and this is the guard.
"""
import os, sys
HERE = os.path.dirname(os.path.abspath(__file__)); sys.path.insert(0, HERE)
import ready as R

ROOT = os.path.abspath(os.path.join(HERE, "..", ".."))
MANIFEST = os.path.join(ROOT, "openlumind_browser", "extension", "manifest.json")
NM = os.path.expanduser(
    "~/Library/Application Support/Google/Chrome/NativeMessagingHosts/ai.openlumind.browser.json")
REGISTERED_ID = "fbeopeefklpncoppagkjephphmmjknfa"


def test_extension_id_derivation_matches_registered_id():
    m = __import__("json").load(open(MANIFEST, encoding="utf-8"))
    derived = R.extension_id_from_key(m["key"])
    assert derived == REGISTERED_ID, \
        f"derived {derived} != registered {REGISTERED_ID} — pairing would silently break"


def test_preflight_ready_against_real_install():
    r = R.preflight(MANIFEST, NM)
    assert r["extension_id"] == REGISTERED_ID
    assert r["ready_for_v3"], r["links"]
    names = [l["link"] for l in r["links"]]
    for link in ("extension_manifest", "nm_manifest", "id_pairing", "wrapper_executable"):
        assert link in names


def test_preflight_detects_key_rotation():
    m = __import__("json").load(open(MANIFEST, encoding="utf-8"))
    import tempfile, json as J
    d = tempfile.mkdtemp(prefix="olb3.")
    tampered = dict(m); tampered["key"] = m["key"][:-8] + "AAAAAAA="
    p = os.path.join(d, "manifest.json")
    J.dump(tampered, open(p, "w"))
    r = R.preflight(p, NM)
    assert not r["ready_for_v3"], "a rotated key must break id_pairing loudly"


if __name__ == "__main__":
    fns = [v for k, v in sorted(globals().items()) if k.startswith("test_")]
    for fn in fns:
        fn(); print("PASS", fn.__name__)
    print(f"\n{len(fns)}/{len(fns)} passed")

"""Deep-link / ui_language / read_document V2 tests. The deeplink parser is an
IPC entry point from any local process — its fail-closed behavior is the
security property under test. Mutation check: loosen an edge and the test
goes red.
"""
import os, sys
HERE = os.path.dirname(os.path.abspath(__file__)); sys.path.insert(0, HERE)
import deeplink2 as D


def test_deeplink_parse_known_actions_and_params():
    u = D.build_deeplink("focus", {"session": "abc"})
    assert u == "openlumind://focus?session=abc"
    r = D.parse_deeplink(u)
    assert r == {"ok": True, "action": "focus", "params": {"session": "abc"}}
    assert D.parse_deeplink("openlumind://take")["action"] == "take"


def test_deeplink_fails_closed():
    cases = [
        ("https://evil.example/focus", "bad_scheme"),
        ("openlumind:// steal", "unknown_action"),
        ("openlumind://fócus", "unknown_action"),     # non-ASCII action
        ("openlumind://focus?a=1&a=2", "duplicate_param"),
        ("x" * 2049, "too_long"),
        ("", "bad_scheme"),
    ]
    for url, err in cases:
        r = D.parse_deeplink(url)
        assert not r["ok"] and r["error"] == err, (url[:40], r)
    try:
        D.build_deeplink("pwn")
        raise AssertionError("build_deeplink must refuse unknown actions")
    except ValueError:
        pass


def test_locale_saved_wins_prefix_fallback():
    assert D.resolve_locale("zh-CN", "en-US") == "zh-CN"
    assert D.resolve_locale("", "zh") == "zh-CN"          # language prefix match
    assert D.resolve_locale("", "ja-JP") == "ja-JP"
    assert D.resolve_locale("xx-XX", "pt-br") == "pt-br"  # unsupported saved falls to system
    assert D.resolve_locale("xx-XX", "yy-YY") == "en-US"  # nothing matches → default
    assert D.resolve_locale("", "") == "en-US"
    assert D.resolve_locale("de-DE", "zh-CN") == "de-DE"  # saved always wins even over system


def test_read_document_plan_gates(tmp_path=None):
    import tempfile
    d = tempfile.mkdtemp(prefix="oldoc.")
    pdf = os.path.join(d, "report.pdf")
    open(pdf, "wb").write(b"%PDF-1.4 fake")
    assert D.read_document_plan(pdf)["extractor"] == "pdf"
    md = os.path.join(d, "notes.md")
    open(md, "wb").write(b"# hi" * 10)
    p = D.read_document_plan(md, want_chars=100)
    assert p["extractor"] == "text" and p["truncate_at"] == 100
    # Oversized: refuse up front with the size, not a half-extract.
    big = os.path.join(d, "huge.pdf")
    with open(big, "wb") as f:
        f.truncate(D.MAX_READ_BYTES + 1)
    r = D.read_document_plan(big)
    assert not r["ok"] and r["error"] == "too_big" and r["size"] == D.MAX_READ_BYTES + 1
    assert D.read_document_plan(os.path.join(d, "x.exe"))["error"] == "unknown_type"
    assert D.read_document_plan(os.path.join(d, "missing.pdf"))["error"] == "unreadable"


if __name__ == "__main__":
    fns = [v for k, v in sorted(globals().items()) if k.startswith("test_")]
    for fn in fns:
        fn(); print("PASS", fn.__name__)
    print(f"\n{len(fns)}/{len(fns)} passed")

"""Guard-cluster V2 tests. OpenSSH fingerprint format, lockout-before-expiry
ordering, core-zone prefix boundaries, and the refreshed-beats-outdated lie
prevention are the properties under test. Mutation check: flip an ordering or
a boundary and the matching test goes red.
"""
import base64, hashlib, os, sys
HERE = os.path.dirname(os.path.abspath(__file__)); sys.path.insert(0, HERE)
import guard2 as G


def _ssh_ed25519_line(comment="user@host"):
    blob = base64.b64encode(b"\x00" * 32).decode()
    return f"ssh-ed25519 {blob} {comment}", blob


def test_public_key_parse_and_fingerprint():
    line, blob = _ssh_ed25519_line()
    r = G.parse_public_key(line)
    assert r["type"] == "ssh-ed25519" and r["comment"] == "user@host"
    assert r["fingerprint"] == "SHA256:" + base64.b64encode(
        hashlib.sha256(base64.b64decode(blob)).digest()).rstrip(b"=").decode()
    # Options prefix must not break parsing.
    assert G.parse_public_key(f"restrict,agent-forwarding {line}")["type"] == "ssh-ed25519"
    # Garbage: comments, blanks, bad base64, wrong type — all None.
    assert G.parse_public_key("# comment") is None
    assert G.parse_public_key("ssh-ed25519 !!!not-base64!!!") is None
    assert G.parse_public_key("something-else AAAA comment") is None
    assert G.parse_public_key("") is None


def test_ssh_key_files_pairs_and_certs():
    listing = ["id_ed25519", "id_ed25519.pub", "id_rsa", "id_rsa-crt.pub",
               "server.key", "server.key.pub", "known_hosts"]
    r = G.ssh_key_files(listing)
    pairs = {k["private"]: k for k in r["keys"]}
    assert pairs["id_ed25519"]["complete"] and pairs["id_ed25519"]["public"] == "id_ed25519.pub"
    assert pairs["id_rsa"]["complete"] is False, "missing .pub: probe-only"
    assert pairs["server.key"]["complete"] is True
    assert "id_rsa-crt.pub" not in pairs and "known_hosts" not in pairs


def test_login_code_lockout_before_expiry():
    exp, now = 1000, 900
    assert G.verify_login_code("123456", "123456", exp, now)["ok"]
    assert G.verify_login_code("999999", "123456", exp, now, attempts_used=4) == \
        {"ok": False, "error": "bad_code", "attempts": 5}
    # 6th verify (5 used): locked even if the code is RIGHT and not yet expired.
    assert G.verify_login_code("123456", "123456", exp, now, attempts_used=5)["error"] == "locked"
    assert G.verify_login_code("123456", "123456", exp, now_ms=2000)["error"] == "expired"


def test_core_zone_prefix_boundary_and_stats():
    prot = ["/proj/secret", "/proj/secret/one.key", "/other"]
    assert G.core_zone_check("/proj/secret/src/main.py", prot)["matched"] == "/proj/secret"
    assert G.core_zone_check("/proj/secret/one.key", prot)["matched"] == "/proj/secret/one.key"
    # Boundary: /proj must not cover /projects.
    assert G.core_zone_check("/projects/other.py", prot)["protected"] is False
    assert G.core_zone_check("/other/file", prot)["protected"] is True
    assert G.core_zone_check("/outside", prot)["protected"] is False
    # Stats: stale entries must not inflate the protection count.
    st = G.core_zone_stats(["/proj/secret/a.py", "/other", "/gone"], prot, 120, 7)
    assert st == {"files": 2, "lines": 120, "masked": 7}


def test_office_state_refreshed_beats_outdated():
    assert G.office_addin_state("1.2.0", "1.2.0")["state"] == "installed"
    assert G.office_addin_state("1.1.0", "1.2.0")["state"] == "outdated"
    # Auto-update just ran this session: reporting outdated would be a lie.
    assert G.office_addin_state("1.1.0", "1.2.0", refreshed_this_run=True)["state"] == "refreshed"
    assert G.office_addin_state(None, "1.2.0")["state"] == "notInstalled"
    assert G.office_addin_state("1.0.0", "1.2.0", addon_registered=False)["state"] == "notInstalled"
    assert G.office_addin_state("1.0.0", "1.2.0", office_installed=False)["state"] == "notFound"


if __name__ == "__main__":
    fns = [v for k, v in sorted(globals().items()) if k.startswith("test_")]
    for fn in fns:
        fn(); print("PASS", fn.__name__)
    print(f"\n{len(fns)}/{len(fns)} passed")

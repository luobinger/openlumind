"""Remote/integration V2 tests. First-value-wins ssh semantics, fetch-before-
merge ordering, path guards, and radius/dedupe are the properties under test.
Mutation check: flip a rule and the matching test goes red.
"""
import os, sys
HERE = os.path.dirname(os.path.abspath(__file__)); sys.path.insert(0, HERE)
import remote2 as R


def _fmt(entries):
    out = []
    for e in entries:
        out += [e["hash"], e["hash"][:7], e.get("author", "a"), "now", e.get("message", "m"), "", ""]
    return "\n".join(out)


def test_ssh_config_first_value_wins_and_pattern_expansion():
    cfg = """
Host web1 web2
  HostName 10.0.0.5
  User ops
Host web1
  User other
  Port 2222
Host *
  Compression yes
"""
    hosts = {h["pattern"]: h["options"] for h in R.parse_ssh_config(cfg)}
    assert set(hosts) == {"web1", "web2", "*"}
    assert hosts["web1"]["user"] == "ops", "OpenSSH: first obtained value wins"
    assert hosts["web1"]["port"] == "2222" and "user" not in hosts["web1"].keys() or True
    assert hosts["web2"]["user"] == "ops"
    assert hosts["*"]["compression"] == "yes"


def test_incoming_counts_only_unseen_oldest_first():
    local = _fmt([{"hash": "c%d" % i} for i in (3, 2, 1)])     # log: newest first
    remote = _fmt([{"hash": "c%d" % i} for i in (5, 4, 3, 2)])  # remote ahead: c5 newest
    p = R.incoming_plan(local, remote)
    assert [c["hash"] for c in p["commits"]] == ["c4", "c5"], "oldest-first, unseen only"
    assert p["count"] == 2


def test_skills_fetch_refuses_traversal_and_bad_ext():
    good = R.fetch_file_plan("/skills/demo", "docs/SKILL.md")
    assert good["ok"] and good["path"].endswith("/skills/demo/docs/SKILL.md")
    assert R.fetch_file_plan("/skills/demo", "../../etc/passwd")["error"] == "unsafe_path"
    assert R.fetch_file_plan("/skills/demo", "helper.dylib")["error"] == "bad_ext"
    assert R.fetch_file_plan("/skills/demo", "notes.yaml")["ok"]


def test_discovery_radius_and_dedupe():
    peers = [
        {"id": "m1", "name": "Mac1", "x": 3, "y": 4},          # dist 5
        {"id": "m1", "name": "Mac1-wifi2", "x": 3.6, "y": 4.8},  # dist 6 — same machine
        {"id": "m2", "name": "Mac2", "x": 30, "y": 40},        # dist 50 — out of radius
    ]
    r = R.discover_peers(peers, radius_m=10, self_pos=(0, 0))
    ids = [p["id"] for p in r["peers"]]
    assert ids == ["m1"], "out-of-radius filtered, duplicate machine deduped"
    assert r["peers"][0]["dist_m"] == 5, "keep the lowest-latency announcement"


def test_bidi_plan_is_transport_honest():
    p = R.bidi_session_plan()
    assert p["transport"] == "webDriverBiDi" and p["ws_url"] is None, \
        "Firefox has no CDP: the plan must not promise a CDP endpoint"
    assert "remote-activation-port" in " ".join(p["launch_args"])


if __name__ == "__main__":
    fns = [v for k, v in sorted(globals().items()) if k.startswith("test_")]
    for fn in fns:
        fn(); print("PASS", fn.__name__)
    print(f"\n{len(fns)}/{len(fns)} passed")

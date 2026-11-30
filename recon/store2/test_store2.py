"""On-disk store V2/V3 tests. Fixtures are pinned to shapes read from the LIVE
app's real files (2026-11-30) — these are runtime-confirmed schemas, not
inventions. Low-confidence note: turn-signals `gap` unit is unconfirmed
(observed 184/28/36/224 — plausibly ms between signals, possibly seconds);
the stall threshold is a parameter, not a claim. Mutation check stepwise.
"""
import os, sys
HERE = os.path.dirname(os.path.abspath(__file__)); sys.path.insert(0, HERE)
import store2 as S


def test_session_store_validates_real_shape():
    real = {"michael-ide.session": {"workspaceRoots": ["/w"], "rootPath": "/w",
                                    "activePath": None, "tabs": [], "savedAt": 1796035772053}}
    r = S.validate_session_store(real)
    assert r["ok"] and r["roots"] == ["/w"] and r["tabs"] == 0
    assert S.validate_session_store({})["error"] == "missing_session"
    assert S.validate_session_store({"michael-ide.session": {"workspaceRoots": "x"}})["error"] == "bad_workspaceRoots"
    assert S.validate_session_store({"michael-ide.session": {"workspaceRoots": []}})["error"] == "bad_savedAt"


def test_turn_gap_analysis_threshold_is_parameter():
    sigs = [{"at": 1, "gap": 100, "next": "continue"},
            {"at": 2, "gap": 400_000, "next": "continue"},
            {"at": 3, "gap": 224, "next": "continue"}]
    r = S.turn_gap_analysis(sigs, stall_gap_ms=300_000)
    assert r["count"] == 3 and r["stalled"] == 1 and r["max_gap"] == 400_000
    # Empty/bad input: never crashes.
    assert S.turn_gap_analysis([])["max_gap"] == 0
    assert S.turn_gap_analysis([None, "x", {"gap": 5}])["count"] == 1


def test_episode_summary_respects_cap():
    eps = [{"id": "e1", "task": "熟悉项目", "outcome": "partial", "steps": 22,
            "approach": "s" * 5000}]
    r = S.episode_summary(eps, cap_chars=2000)
    assert r["episodes"][0]["approach_chars"] == 5000
    assert len(r["episodes"][0]["approach"]) == 2000, "memory prompt inflation guard"
    assert r["total_steps"] == 22


def test_ledger_costs_ok_rate_and_cache_share():
    entries = [
        {"ok": True, "ms": 1000, "in": 100, "cached": 90, "diverged": 0},
        {"ok": True, "ms": 3000, "in": 100, "cached": 50, "diverged": 5},
        {"ok": False, "ms": 20000, "in": 100, "cached": 0, "diverged": None},
    ]
    r = S.ledger_costs(entries)
    assert r["count"] == 3 and r["ok_rate"] == round(2 / 3, 4)
    assert r["p50_ms"] == 3000 and r["p95_ms"] == 20000
    assert r["cache_share"] == round(140 / 300, 4)
    assert r["diverged"] == 1, "diverged rows = client replay disagreed with gateway"
    assert S.ledger_costs([])["count"] == 0


if __name__ == "__main__":
    fns = [v for k, v in sorted(globals().items()) if k.startswith("test_")]
    for fn in fns:
        fn(); print("PASS", fn.__name__)
    print(f"\n{len(fns)}/{len(fns)} passed")

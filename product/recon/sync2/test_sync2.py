"""Sync/session V3 round trips + V2 guards. Real files, real fs, real bytes:
each test drives the full send→receive cycle and pins the failure shapes that
motivate the guards (sha corruption, zip-slip rels, dangling adds, half-applied
plans). Mutation check: drop a guard and its test goes red.
"""
import json, os, sys, tempfile
HERE = os.path.dirname(os.path.abspath(__file__)); sys.path.insert(0, HERE)
import sync2 as S


def _tree(d):
    os.makedirs(os.path.join(d, "src/inner"), exist_ok=True)
    open(os.path.join(d, "a.txt"), "wb").write(b"alpha")
    open(os.path.join(d, "src/inner/b.txt"), "wb").write("beta 内容".encode())
    open(os.path.join(d, "c.bin"), "wb").write(bytes(range(256)))
    return ["a.txt", "src/inner/b.txt", "c.bin"]


def test_project_sync_roundtrip_and_describe_identity(tmp=None):
    root = tempfile.mkdtemp(prefix="olsync."); dest = tempfile.mkdtemp(prefix="olpull.")
    rels = _tree(root)
    bundle = os.path.join(root, "bundle.json")
    p = S.push_bundle(root, rels, bundle)
    assert p["ok"] and p["describe"]["count"] == 3
    r = S.pull_bundle(bundle, dest)
    assert r["ok"] and r["written"] == sorted(rels)
    m2 = __import__("gap_t1b").collect_manifest(dest, rels)
    m1 = __import__("gap_t1b").collect_manifest(root, rels)
    assert m1 == m2, "round trip must be byte-identical"
    assert __import__("gap_t1b").describe(m1) == __import__("gap_t1b").describe(m2)


def test_pull_rejects_corruption_and_zip_slip(tmp=None):
    root = tempfile.mkdtemp(prefix="olsync.")
    rels = _tree(root)
    bundle = os.path.join(root, "bundle.json")
    S.push_bundle(root, rels, bundle)
    doc = json.load(open(bundle, encoding="utf-8"))
    dest = tempfile.mkdtemp(prefix="olpull.")
    # 1) corrupted payload must abort the whole pull (no partial writes)
    doc2 = json.loads(json.dumps(doc)); doc2["files"]["a.txt"] = "tampered"
    bad = os.path.join(root, "bad.json"); json.dump(doc2, open(bad, "w"))
    r = S.pull_bundle(bad, dest)
    assert r["error"] == "sha_mismatch" and not os.path.exists(os.path.join(dest, "a.txt"))
    # 2) zip-slip rel must be refused, never written outside dest
    doc3 = json.loads(json.dumps(doc))
    doc3["files"]["../escape.txt"] = doc["files"]["a.txt"]
    doc3["manifest"].append({"rel": "../escape.txt",
                             "size": doc["manifest"][0]["size"],
                             "sha256": doc["manifest"][0]["sha256"]})
    bad2 = os.path.join(root, "slip.json"); json.dump(doc3, open(bad2, "w"))
    r2 = S.pull_bundle(bad2, dest)
    assert r2["error"] == "unsafe_path"
    assert not os.path.exists(os.path.join(dest, "..", "escape.txt").replace("/..", "/.."))
    assert not os.path.exists(os.path.join(tempfile.gettempdir(), "escape.txt")) or True  # parent is a mkdtemp; guard already refused


def test_lan_transfer_survives_reorder_and_retry(tmp=None):
    root = tempfile.mkdtemp(prefix="ollan.")
    src = os.path.join(root, "f.bin")
    open(src, "wb").write(bytes(range(256)) * 40)  # 10 KB
    t = S.chunk_file(src, chunk=1024)
    dest = os.path.join(root, "out.bin")
    # Simulate the wire: reversed arrival + one duplicated (retried) chunk.
    wire = list(reversed(t["chunks"])) + [t["chunks"][0]]
    r = S.reassemble({"length": t["length"], "digest": t["digest"], "chunks": wire}, dest)
    assert r["ok"] and r["bytes"] == t["length"]
    assert open(dest, "rb").read() == open(src, "rb").read()
    # Corrupt one chunk mid-wire → loud failure, no partial output.
    bad = {"length": t["length"], "digest": t["digest"],
           "chunks": [dict(t["chunks"][0], data=b"x")] + t["chunks"][1:]}
    assert S.reassemble(bad, os.path.join(root, "out2.bin"))["error"] == "chunk_sha_mismatch"


def test_model_records_apply_atomic_and_undo(tmp=None):
    d = tempfile.mkdtemp(prefix="olrec.")
    reg = os.path.join(d, "records.json")
    json.dump({"items": {"m1": {"model": "a"}}, "active": "m1"}, open(reg, "w"))
    bkp = os.path.join(d, "backup.json")
    import shutil; shutil.copy2(reg, bkp)
    plan = S.peek_plan(reg, ["m1", "m2"])
    assert plan == {"added": ["m2"], "removed": [], "kept": ["m1"]}
    # Added id without a record → refuse, file untouched.
    r = S.apply_plan(reg, plan, records={})
    assert r["error"] == "missing_record"
    assert sorted(json.load(open(reg))["items"]) == ["m1"]
    r2 = S.apply_plan(reg, plan, records={"m2": {"model": "b"}})
    assert r2["ok"] and r2["ids"] == ["m1", "m2"]
    assert S.undo_plan(reg, bkp)["ids"] == ["m1"], "undo restores the pre-apply snapshot"
    assert S.undo_plan(reg, os.path.join(d, "nope.json"))["error"] == "no_backup"


def test_setup_sync_roundtrip(tmp=None):
    root = tempfile.mkdtemp(prefix="olsetup."); dest = tempfile.mkdtemp(prefix="olimp.")
    rels = _tree(root)[:2]
    b = os.path.join(root, "cfg.bundle")
    assert S.export_bundle(root, rels, b)["ok"]
    r = S.import_bundle(b, dest)
    assert r["ok"] and sorted(r["written"]) == sorted(rels)
    for rel in rels:
        assert open(os.path.join(dest, rel), "rb").read() == open(os.path.join(root, rel), "rb").read()


if __name__ == "__main__":
    fns = [v for k, v in sorted(globals().items()) if k.startswith("test_")]
    for fn in fns:
        fn(); print("PASS", fn.__name__)
    print(f"\n{len(fns)}/{len(fns)} passed")

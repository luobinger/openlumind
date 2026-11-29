import os, sys, tempfile
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import crash_log as C

def test_append_and_since():
    p = os.path.join(tempfile.mkdtemp(prefix="cl."), "crash.jsonl")
    C.append(p, "e1", at=1000); C.append(p, "e2", at=2000); C.append(p, "e3", at=3000)
    assert [r["msg"] for r in C.since(p, 0)] == ["e1", "e2", "e3"]
    assert [r["msg"] for r in C.since(p, 2000)] == ["e2", "e3"]

def test_bounded():
    p = os.path.join(tempfile.mkdtemp(prefix="cl."), "crash.jsonl")
    for i in range(10):
        C.append(p, f"m{i}", at=1000 + i, max_lines=5)
    got = C.since(p, 0)
    assert len(got) == 5 and got[0]["msg"] == "m5" and got[-1]["msg"] == "m9"

def test_corrupt_line_skipped_and_clear():
    p = os.path.join(tempfile.mkdtemp(prefix="cl."), "crash.jsonl")
    open(p, "w").write('{"t":1,"kind":"error","msg":"good"}\nNOT JSON\n')
    got = C.since(p, 0)
    assert len(got) == 1 and got[0]["msg"] == "good"
    C.clear(p)
    assert C.since(p, 0) == []

if __name__ == "__main__":
    fs=[v for k,v in sorted(globals().items()) if k.startswith("test_")]
    for f in fs: f(); print("PASS", f.__name__)
    print(f"\n{len(fs)}/{len(fs)} passed")

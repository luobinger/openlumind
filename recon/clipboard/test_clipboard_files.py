import os, sys, tempfile
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import clipboard_files as C

def test_escape():
    assert C._esc('a"b\\c') == 'a\\"b\\\\c'

def test_copy_single_file_reads_back():
    p = os.path.join(tempfile.mkdtemp(prefix="cb."), "note.txt")
    open(p, "w").write("hi")
    assert C.copy_paths([p]) is True
    assert C.has_files()
    got = C.read_single()
    assert os.path.realpath(got) == os.path.realpath(p), (got, p)

def test_transient_osascript_failure_is_retried():
    """The pasteboard is machine-wide: one failed osascript (another process or a
    permission prompt owning it) must not be reported as a logic failure."""
    calls = {"n": 0}
    real = C._osascript
    def flaky(*lines):
        calls["n"] += 1
        if calls["n"] == 1:
            C._LAST["err"] = "execution error: pasteboard busy (-1)"
            return "", 1
        return real(*lines)
    C._osascript = flaky
    try:
        p = os.path.join(tempfile.mkdtemp(prefix="cb."), "note2.txt")
        open(p, "w").write("hi")
        assert C.copy_paths([p]) is True
        assert calls["n"] == 2, calls
    finally:
        C._osascript = real

def test_persistent_failure_still_fails():
    """A genuinely broken script fails every attempt — retries cannot mask it."""
    real = C._osascript
    C._osascript = lambda *lines: ("", 1)
    try:
        assert C.copy_paths(["/tmp/x"]) is False
        assert C.read_single() is None
    finally:
        C._osascript = real

if __name__ == "__main__":
    fs=[v for k,v in sorted(globals().items()) if k.startswith("test_")]
    for f in fs: f(); print("PASS", f.__name__)
    print(f"\n{len(fs)}/{len(fs)} passed")

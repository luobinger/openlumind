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

if __name__ == "__main__":
    fs=[v for k,v in sorted(globals().items()) if k.startswith("test_")]
    for f in fs: f(); print("PASS", f.__name__)
    print(f"\n{len(fs)}/{len(fs)} passed")

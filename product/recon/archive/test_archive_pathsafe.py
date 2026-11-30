import os, sys
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import archive_pathsafe as A

def test_safe_join_blocks_traversal():
    assert A.safe_join("/tmp/out", "../PWNED.txt") is None
    assert A.safe_join("/tmp/out", "a/../../etc/passwd") is None
    assert A.safe_join("/tmp/out", "/etc/passwd") is None
    assert A.safe_join("/tmp/out", "C:\\Windows\\..\\x") is None  # traversal via ..
    assert A.safe_join("/tmp/out", "http://evil") is None
    assert A.safe_join("/tmp/out", "bad\x00name") is None

def test_safe_join_allows_normal():
    assert A.safe_join("/tmp/out", "harmless.txt") == "/tmp/out/harmless.txt"
    assert A.safe_join("/tmp/out", "a/b/c.rs") == "/tmp/out/a/b/c.rs"
    assert A.safe_join("/tmp/out", "a/./b") == "/tmp/out/a/b"

def test_platform_metadata():
    assert A.is_platform_metadata("__MACOSX/x")
    assert A.is_platform_metadata("__MACOSX")
    assert A.is_platform_metadata("a/._b")
    assert not A.is_platform_metadata("a/b.txt")
    assert not A.is_platform_metadata("a/.hidden")

if __name__ == "__main__":
    fs=[v for k,v in sorted(globals().items()) if k.startswith("test_")]
    for f in fs: f(); print("PASS", f.__name__)
    print(f"\n{len(fs)}/{len(fs)} passed")

import os, sys
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import archive_sniff as A

def test_magic():
    assert A.sniff("x.bin", b"PK\x03\x04....") == "zip"
    assert A.sniff("x.bin", b"7z\xbc\xaf\x27\x1c....") == "7z"
    assert A.sniff("x.bin", b"Rar!\x1a\x07\x00") == "rar"
    assert A.sniff("x.bin", b"\x1f\x8b\x08\x00") == "gzip"
    assert A.sniff("x.bin", b"BZh9") == "bzip2"
    assert A.sniff("x.bin", b"\xfd7zXZ\x00") == "xz"
    assert A.sniff("x.bin", b"\x28\xb5\x2f\xfd") == "zstd"

def test_tar_ustar_and_ext():
    head = bytearray(300); head[257:262] = b"ustar"
    assert A.sniff("x.bin", bytes(head)) == "tar"
    assert A.sniff("report.docx", b"") == "zip"
    assert A.sniff("a.tar", b"") == "tar"
    assert A.sniff("a.7z", b"") == "7z"
    assert A.sniff("a.rar", b"") == "rar"
    assert A.sniff("a.wat", b"") == "unknown"

def test_wraps_and_looks():
    assert A.wraps_a_tar("x.tar.gz") and A.wraps_a_tar("x.tgz") and A.wraps_a_tar("x.tbz2")
    assert not A.wraps_a_tar("x.zip")
    assert A.looks_like_compressed_tar("x.tgz", b"")
    assert A.looks_like_compressed_tar("x.zip", b"PK\x03\x04")
    assert not A.looks_like_compressed_tar("x.gz", b"\x1f\x8b\x08\x00")

if __name__ == "__main__":
    fs=[v for k,v in sorted(globals().items()) if k.startswith("test_")]
    for f in fs: f(); print("PASS", f.__name__)
    print(f"\n{len(fs)}/{len(fs)} passed")

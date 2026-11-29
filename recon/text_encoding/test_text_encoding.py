import os, sys
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import text_encoding as T

def test_utf8_and_bom():
    assert T.detect("中文abc".encode()) == "UTF-8"
    assert T.detect(b"\xef\xbb\xbfhi") == "UTF-8"
    assert T.decode(b"\xef\xbb\xbfhi")[0] == "hi"

def test_utf16_bom():
    assert T.detect("hi".encode("utf-16")) == "UTF-16"
    assert T.decode("hi".encode("utf-16"))[0] == "hi"

def test_gbk():
    raw = "城市,人口\n北京,2189\n".encode("gb18030")
    assert T.detect(raw) == "GBK"
    assert "北京" in T.decode(raw)[0]

def test_binary():
    assert T.detect(bytes(range(256))) == "binary"
    assert T.decode(bytes(range(256))) == (None, "binary")

if __name__ == "__main__":
    fs=[v for k,v in sorted(globals().items()) if k.startswith("test_")]
    for f in fs: f(); print("PASS", f.__name__)
    print(f"\n{len(fs)}/{len(fs)} passed")

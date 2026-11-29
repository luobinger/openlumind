import os, sys
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import capture_util as C

def test_b64():
    assert C.b64(b"Man") == "TWFu"
    assert C.b64(b"hello") == "aGVsbG8="
    assert C.b64(b"") == ""

def test_host_is_local():
    for u in ["http://localhost:3000","http://127.0.0.1","http://10.1.2.3","http://192.168.0.5",
              "http://169.254.169.254","http://172.16.0.1","http://172.31.255.255","http://myserver",
              "http://[::1]:3000","http://0.0.0.0","http://dev.local","http://app.localhost"]:
        assert C.host_is_local(u), u
    for u in ["https://example.com","http://172.32.0.1","http://8.8.8.8"]:
        assert not C.host_is_local(u), u

def test_pick_browser():
    inst = [("chrome","/chrome"),("edge","/edge")]
    assert C.pick_browser(inst, None, "edge")[0] == "edge"      # system default wins over list order
    assert C.pick_browser(inst, "chrome", "edge")[0] == "chrome" # explicit beats default
    assert C.pick_browser(inst, None, None)[0] == "chrome"      # unknown default -> list order
    assert C.pick_browser(inst, None, "brave")[0] == "chrome"   # default not installed -> fallback
    k,p,missing = C.pick_browser(inst, "netscape", "edge")       # requested but missing -> honest
    assert k=="chrome" and missing=="netscape"
    assert C.pick_browser([], None, "chrome") is None

if __name__ == "__main__":
    fs=[v for k,v in sorted(globals().items()) if k.startswith("test_")]
    for f in fs: f(); print("PASS", f.__name__)
    print(f"\n{len(fs)}/{len(fs)} passed")

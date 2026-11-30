import base64, os, sys, tempfile
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import gap_v0 as G

PNG = base64.b64decode("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+M8AAAMBAQDJ/pLvAAAAAElFTkSuQmCC")

def test_image_clipboard_real():
    d = tempfile.mkdtemp(prefix="img.")
    p = os.path.join(d, "x.png"); open(p, "wb").write(PNG)
    assert G.copy_image(p) is True
    info = G.clipboard_info().lower()
    assert "png" in info or "tiff" in info or "furl" in info, info

def test_computer_lock():
    assert G.lock_command() == ["pmset", "displaysleepnow"]
    assert G.should_lock("idle") and not G.should_lock("never")

def test_deep_links():
    r = G.parse_deep_link("openlumind://auth/callback?token=abc&state=1")
    assert r == {"scheme":"openlumind","host":"auth","path":"callback","query":{"token":"abc","state":"1"}}
    assert G.parse_deep_link("https://evil/x") is None
    assert G.parse_deep_link("mrday://open/x")["scheme"] == "mrday"

def test_ui_language():
    assert G.normalize_lang("ZH_cn") == "zh-CN"
    assert G.pick_language(["en-US","zh-CN"], "zh") == "zh-CN"
    assert G.pick_language(["en-US","ja-JP"], "fr") == "en-US"

def test_assembly_frame():
    a, b = b"hello", b'{"x":1}'
    buf = G.frame(a) + G.frame(b)
    assert G.unframe(buf) == [a, b]
    assert G.unframe(G.frame(a) + b"\x02\x00") == [a]  # trailing partial ignored

def test_gateway_route():
    assert G.gateway_route("/look") == "look"
    assert G.gateway_route("/run?x=1") == "run"
    assert G.gateway_route("/nope") is None

if __name__ == "__main__":
    fs=[v for k,v in sorted(globals().items()) if k.startswith("test_")]
    for f in fs: f(); print("PASS", f.__name__)
    print(f"\n{len(fs)}/{len(fs)} passed")

import os, sys
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import gap_v0b as G

def test_firefox_bidi_frames():
    assert G.session_new(1) == {"id":1,"method":"session.new","params":{"capabilities":{}}}
    nav = G.navigate(2, "ctx1", "https://x")
    assert nav["method"] == "browsingContext.navigate" and nav["params"]["url"] == "https://x"
    assert G.parse_response({"id":2,"result":{"navigation":"n"}}) == {"id":2,"ok":True,"result":{"navigation":"n"}}
    assert G.parse_response({"id":3,"error":{"code":"x"}})["ok"] is False

def test_safari_applescript():
    s = G.applescript_open("https://a/b")
    assert 'open location "https://a/b"' in s and 'tell application "Safari"' in s
    assert "front document" in G.applescript_get_url()
    assert "do JavaScript" in G.applescript_run_js("1+1")

def test_account_inventory():
    inv = G.inventory({"x":1})
    assert inv["plan"] == "local" and inv["premium"] is True and inv["x"] == 1

if __name__ == "__main__":
    fs=[v for k,v in sorted(globals().items()) if k.startswith("test_")]
    for f in fs: f(); print("PASS", f.__name__)
    print(f"\n{len(fs)}/{len(fs)} passed")

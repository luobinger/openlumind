import os, sys
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import machine_status as M

def test_parse_reachable():
    s = "IPv4 network interface information\n     en0 : flags : 0x5\n           reach : 0x2 (Reachable)\n\nNetwork interfaces: en0\n"
    r = M.parse_scutil(s)
    assert r["online"] is True and r["interface"] == "en0"

def test_parse_not_reachable():
    s = "REACH : flags 0x0 (Not Reachable)\n\nNetwork interfaces: \n"
    r = M.parse_scutil(s)
    assert r["online"] is False

if __name__ == "__main__":
    fs=[v for k,v in sorted(globals().items()) if k.startswith("test_")]
    for f in fs: f(); print("PASS", f.__name__)
    print(f"\n{len(fs)}/{len(fs)} passed")

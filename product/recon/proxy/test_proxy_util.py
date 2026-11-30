import os, sys
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import proxy_util as P

def test_cancelled_start_blocks_new_generation():
    s = P.ProxySlot()
    assert s.reserve_start(1) and s.accepts_start(1)
    assert s.stop() is None
    assert s.state == ("stopping", 1)
    assert not s.accepts_start(1)
    assert not s.reserve_start(2)
    s.finish_stop(1)
    assert s.state == ("idle",)
    assert s.reserve_start(2) and s.accepts_start(2) and not s.accepts_start(1)

def test_stale_cleanup_cannot_finish_newer_lifecycle():
    s = P.ProxySlot(); s.state = ("stopping", 7)
    s.finish_stop(6); assert s.state == ("stopping", 7)
    s.finish_stop(7); assert s.state == ("idle",)

def test_unpublished_old_teardown_cannot_clear_new_active_port():
    P.set_active_port(18443)  # generation 2 published
    old = P.Running(port=18442, generation=1, owns_lifecycle=False)
    old.drop()
    assert P.active_proxy_port() == 18443
    P.set_active_port(None)

def test_parses_enabled():
    out = "Enabled: Yes\nServer: proxy.corp.example\nPort: 8080\nAuthenticated Proxy Enabled: 0\n"
    assert P.parse_proxy_readout(out) == (True, "proxy.corp.example", "8080")

def test_parses_disabled():
    out = "Enabled: No\nServer: \nPort: 0\nAuthenticated Proxy Enabled: 0\n"
    on, server, _ = P.parse_proxy_readout(out)
    assert on is False and server == ""

def test_missing_fields_no_panic():
    assert P.parse_proxy_readout("") == (False, "", "")
    assert P.parse_proxy_readout("garbage") == (False, "", "")

if __name__ == "__main__":
    fs=[v for k,v in sorted(globals().items()) if k.startswith("test_")]
    for f in fs: f(); print("PASS", f.__name__)
    print(f"\n{len(fs)}/{len(fs)} passed")

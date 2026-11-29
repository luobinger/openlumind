import os, sys, time
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import keep_awake as K

def test_keep_awake_holds_and_releases_assertion():
    ka = K.KeepAwake()
    pid = ka.start()
    try:
        time.sleep(0.6)
        owned = K.owners()
        hit = [o for o in owned if o["pid"] == pid and o["assertion"] == "PreventUserIdleSystemSleep"]
        assert hit, f"our caffeinate (pid {pid}) not seen holding PreventUserIdleSystemSleep"
        assert "caffeinate" in K.sleep_prevented_by()
    finally:
        ka.stop()
    time.sleep(0.5)
    assert not any(o["pid"] == pid for o in K.owners()), "assertion outlived stop()"

if __name__ == "__main__":
    test_keep_awake_holds_and_releases_assertion(); print("PASS keep_awake hold/release"); print("1/1 passed")

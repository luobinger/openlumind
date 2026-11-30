import os, sys
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import app_run as A

def test_quit_guard():
    g = A.QuitGuard()
    assert g.can_quit() and g.on_quit_requested() == ("quit", 0)
    g.acquire("t1"); g.acquire("t2"); g.acquire("t2")  # idempotent
    assert g.active_count() == 2 and not g.can_quit()
    assert g.on_quit_requested() == ("block", 2)
    g.release("t1")
    assert g.on_quit_requested() == ("block", 1)
    g.release("t1")  # unknown/idempotent
    g.release("t2")
    assert g.can_quit() and g.on_quit_requested() == ("quit", 0)

if __name__ == "__main__":
    test_quit_guard(); print("PASS quit_guard"); print("1/1 passed")

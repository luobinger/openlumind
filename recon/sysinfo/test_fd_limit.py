import resource, sys, os
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import fd_limit as F

def test_get_and_raise():
    r = F.get()
    assert r["soft"] >= 3  # at least stdin/out/err
    assert r["hard"] == resource.RLIM_INFINITY or r["hard"] >= r["soft"]
    r2 = F.raise_to(r["soft"])
    assert r2["soft"] >= 3
    # try raising (capped at hard); soft should not drop
    target = (r["hard"] if r["hard"] != resource.RLIM_INFINITY else r["soft"] + 256)
    r3 = F.raise_to(target)
    assert r3["soft"] >= r["soft"], (r3, r)

if __name__ == "__main__":
    test_get_and_raise(); print("PASS fd_limit get/raise"); print("1/1 passed")

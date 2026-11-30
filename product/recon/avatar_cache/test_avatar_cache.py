import os, sys, tempfile, urllib.error
HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, HERE)
sys.path.insert(0, os.path.join(HERE, "..", "static_site"))
import avatar_cache as A
import static_site as SS

def test_fetch_and_dedupe():
    root = tempfile.mkdtemp(prefix="av.")
    payload = b"\x89PNG\r\n\x1a\n" + b"fake-png-body" * 20
    open(os.path.join(root, "avatar.png"), "wb").write(payload)
    site = SS.StaticSite(root)
    cache = tempfile.mkdtemp(prefix="avc.")
    try:
        url = site.url("/avatar.png")
        r1 = A.fetch(url, cache)
        assert os.path.exists(r1["path"]) and r1["cached"] is False
        assert open(r1["path"], "rb").read() == payload
        mtime = os.path.getmtime(r1["path"])
        r2 = A.fetch(url, cache)
        assert r2["path"] == r1["path"] and r2["cached"] is True
        assert os.path.getmtime(r2["path"]) == mtime  # not rewritten
        # only one file in cache dir
        assert len([f for f in os.listdir(cache)]) == 1
    finally:
        site.stop()

if __name__ == "__main__":
    test_fetch_and_dedupe(); print("PASS avatar fetch + dedupe"); print("1/1 passed")

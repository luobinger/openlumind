import os, sys, tempfile, urllib.request, urllib.error
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import static_site as S

def _get(url):
    try:
        with urllib.request.urlopen(url, timeout=3) as r:
            return r.status, r.read().decode("utf-8", "replace")
    except urllib.error.HTTPError as e:
        return e.code, ""

def test_static_site_serves_and_blocks_traversal():
    root = tempfile.mkdtemp(prefix="ss.")
    open(os.path.join(root, "index.html"), "w").write("<h1>hello index</h1>")
    open(os.path.join(root, "a.txt"), "w").write("A-file")
    secret = os.path.join(os.path.dirname(root), "outside.txt")
    open(secret, "w").write("SECRET-OUTSIDE")
    site = S.StaticSite(root)
    try:
        st, body = _get(site.url("/"))
        assert st == 200 and "hello index" in body
        st, body = _get(site.url("/a.txt"))
        assert st == 200 and body == "A-file"
        st, _ = _get(site.url("/nope.txt"))
        assert st == 404
        # traversal must not leak the file outside root
        st, body = _get(site.url("/../outside.txt"))
        assert "SECRET-OUTSIDE" not in body, (st, body)
    finally:
        site.stop()

if __name__ == "__main__":
    test_static_site_serves_and_blocks_traversal(); print("PASS static_site serve/404/traversal"); print("1/1 passed")

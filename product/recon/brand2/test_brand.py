"""Guard: the shipped frontend must not carry the official brand.

The window title is composed by the bundle (`titlebar.title` in the i18n table),
so a refreshed `app/dist` silently reintroduces "Mr. Day One" unless
`recon/frontend_extract/patch_brand.py` runs again. This test fails the full
suite in that case instead of shipping a window titled with someone else's brand.

Run: product/local_brain_gateway/.venv/bin/python recon/brand2/test_brand.py
"""
import os
import subprocess
import sys

HERE = os.path.dirname(os.path.abspath(__file__))
ROOT = os.path.abspath(os.path.join(HERE, "..", ".."))          # product/
PATCH = os.path.join(ROOT, "recon", "frontend_extract", "patch_brand.py")
DIST = os.path.join(ROOT, "app", "dist")


def test_dist_carries_no_official_brand():
    r = subprocess.run([sys.executable, PATCH, "--check"], capture_output=True, text=True)
    assert r.returncode == 0, ("official brand still present in app/dist:\n" + r.stdout + r.stderr)[:800]


def test_shell_title_is_local():
    html = open(os.path.join(DIST, "index.html"), encoding="utf-8").read()
    assert "<title>OpenLumind</title>" in html, "index.html title drifted"


def test_patch_is_idempotent():
    r = subprocess.run([sys.executable, PATCH], capture_output=True, text=True)
    assert r.returncode == 0, r.stderr
    assert "0 file(s), 0 occurrence(s)" in r.stdout, r.stdout


if __name__ == "__main__":
    fs = [v for k, v in sorted(globals().items()) if k.startswith("test_")]
    for f in fs:
        f()
        print("PASS", f.__name__)
    print(f"\n{len(fs)}/{len(fs)} passed")

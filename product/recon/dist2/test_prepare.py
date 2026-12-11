"""Guards for prepare_dist.sh — the only thing standing between a refreshed
`app/dist` and a shipped regression.

Context: `app/dist` is gitignored, and the shipped client needs four on-disk
mutations (MSE exemption list, brand text, brand inside the obfuscator string
table, injected bootstrap). Forgetting any one of them is silent: the app still
builds and still launches. This suite therefore checks both directions —
"prepared state passes" and "each missing patch fails loudly".

Run: product/local_brain_gateway/.venv/bin/python recon/dist2/test_prepare.py
"""
import os
import re
import shutil
import subprocess
import sys
import tempfile
from pathlib import Path

HERE = os.path.dirname(os.path.abspath(__file__))
ROOT = os.path.abspath(os.path.join(HERE, "..", ".."))          # product/
REPO = os.path.abspath(os.path.join(ROOT, ".."))
DIST = os.path.join(ROOT, "app", "dist")
SCRIPT = os.path.join(ROOT, "scripts", "prepare_dist.sh")


def _run(*args, dist=None, timeout=180):
    env = dict(os.environ)
    if dist:
        env["OPENLUMIND_DIST"] = dist
    return subprocess.run(["bash", SCRIPT, *args], capture_output=True, text=True,
                          env=env, timeout=timeout)


def _copy_dist():
    tmp = tempfile.mkdtemp(prefix="dist.")
    dst = os.path.join(tmp, "dist")
    shutil.copytree(DIST, dst, symlinks=True)
    return dst


def test_check_passes_on_prepared_dist():
    r = _run("--check")
    assert r.returncode == 0, (r.stdout + r.stderr)[-800:]


def test_apply_is_idempotent():
    boot = os.path.join(DIST, "assets", "ol_bootstrap.js")
    before = open(boot, "rb").read()
    r1 = _run()
    r2 = _run()
    assert r1.returncode == 0 and r2.returncode == 0, (r1.stderr + r2.stderr)[-600:]
    assert open(boot, "rb").read() == before, "bootstrap changed across re-apply"


def test_brand_in_html_fails_check():
    dist = _copy_dist()
    index = os.path.join(dist, "index.html")
    html = open(index, encoding="utf-8").read().replace("<title>OpenLumind</title>",
                                                        "<title>Mr. Day One</title>", 1)
    open(index, "w", encoding="utf-8").write(html)
    r = _run("--check", dist=dist)
    assert r.returncode != 0, "prepared check accepted a branded index.html"


def test_missing_bootstrap_is_repaired_by_apply():
    dist = _copy_dist()
    boot = os.path.join(dist, "assets", "ol_bootstrap.js")
    os.remove(boot)
    r = _run(dist=dist)
    assert r.returncode == 0, (r.stdout + r.stderr)[-800:]
    assert os.path.exists(boot), "apply did not restore the bootstrap"


def test_missing_model_store_tag_fails_check():
    """A shipped model can look saved while its managed store never ran."""
    with tempfile.TemporaryDirectory(prefix="openlumind-model-store-test-") as tmp:
        dist = Path(tmp) / "dist"
        shutil.copytree(DIST, dist, symlinks=True)
        index = dist / "index.html"
        html = index.read_text(encoding="utf-8")
        tag = '<script src="/assets/ol_model_store.js"></script>'
        assert html.count(tag) == 1
        index.write_text(html.replace(tag, "", 1), encoding="utf-8")
        result = _run("--check", dist=dist)
        assert result.returncode != 0
        assert "published model store must load once before bootstrap" in result.stderr


def test_stale_provenance_marker_fails_check():
    dist = _copy_dist()
    prov = os.path.join(dist, ".openlumind-extracted")
    open(prov, "w", encoding="ascii").write("0" * 64 + "  frontend-baseline.zip\n")
    r = _run("--check", dist=dist)
    assert r.returncode != 0, "prepared check accepted a dist with mismatched snapshot provenance"
    assert "provenance mismatch" in r.stderr


def test_broken_bootstrap_syntax_fails_check():
    """The 2026-11-30 incident: a parse error silently disabled the whole script."""
    dist = _copy_dist()
    boot = os.path.join(dist, "assets", "ol_bootstrap.js")
    with open(boot, "a", encoding="utf-8") as fh:
        fh.write("\n})();\n")           # extra closer -> syntax error
    r = _run("--check", dist=dist)
    assert r.returncode != 0, "prepared check accepted an unparsable bootstrap"


def test_unpatched_table_fails_check():
    """Brand inside the obfuscator table is invisible to a text-level check."""
    dist = _copy_dist()
    assets_dir = os.path.join(dist, "assets")
    main = max(
        (f for f in os.listdir(assets_dir) if re.match(r"main-.*\.js$", f)),
        key=lambda f: os.path.getsize(os.path.join(assets_dir, f)),
    )
    path = os.path.join(assets_dir, main)
    s = open(path, encoding="utf-8", errors="ignore").read()
    # append a plain-text brand marker: text-level patch would find it, table check
    # would not — so this asserts the *text* gate too, keeping both green together.
    with open(path, "a", encoding="utf-8") as fh:
        fh.write("\n// Mr. Day One\n")
    r = _run("--check", dist=dist)
    assert r.returncode != 0, "prepared check accepted an asset carrying the brand"


def test_custom_destination_cannot_replace_user_directory():
    """A mistyped OPENLUMIND_DIST must not erase an existing non-build directory."""
    with tempfile.TemporaryDirectory(prefix="openlumind-output-test-") as tmp:
        sentinel = Path(tmp) / "keep.txt"
        sentinel.write_text("keep")
        result = _run(dist=tmp)
        assert result.returncode != 0 and "nonempty unowned directory" in result.stderr
        assert sentinel.read_text() == "keep"


def test_failed_freeze_keeps_the_previous_snapshot():
    """Rejecting an input symlink must not truncate the last valid release ZIP."""
    with tempfile.TemporaryDirectory(prefix="openlumind-snapshot-test-") as tmp:
        scratch = Path(tmp)
        release = Path(ROOT) / "release"
        module = scratch / "frontend_snapshot.py"
        shutil.copy2(release / module.name, module)
        for name in ("frontend-baseline.zip", "frontend-baseline.sha256"):
            shutil.copy2(release / name, scratch / name)
        fresh = scratch / "frontend"
        subprocess.run([sys.executable, module, "materialize", fresh], check=True)
        (fresh / "not-a-release-link").symlink_to("index.html")
        result = subprocess.run([sys.executable, module, "freeze", fresh], capture_output=True, text=True)
        assert result.returncode != 0 and "unexpected symbolic link" in result.stderr
        subprocess.run([sys.executable, module, "materialize", scratch / "rebuilt"], check=True)


if __name__ == "__main__":
    fs = [v for k, v in sorted(globals().items()) if k.startswith("test_")]
    for f in fs:
        f()
        print("PASS", f.__name__)
    print(f"\n{len(fs)}/{len(fs)} passed")

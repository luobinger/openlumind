import os, sys, tempfile
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import workspace as W

def test_lockfiles_decide_managers():
    d = tempfile.mkdtemp(prefix="ws.")
    for f in ["pnpm-lock.yaml", "Cargo.lock", "package.json", "Cargo.toml"]:
        open(os.path.join(d, f), "w").write("")
    r = W.workspace_facts(d)
    assert r["package_managers"] == ["pnpm", "cargo"], r
    assert "package.json" in r["manifests"] and "Cargo.toml" in r["manifests"]
    assert r["entries"] == 4

def test_declaration_without_lockfile_is_not_a_manager():
    d = tempfile.mkdtemp(prefix="ws.")
    open(os.path.join(d, "package.json"), "w").write('{"packageManager":"yarn@4"}')
    r = W.workspace_facts(d)
    assert r["package_managers"] == [], "must use lockfiles, not package.json declaration"
    assert "package.json" in r["manifests"]

def test_empty_and_missing():
    assert W.workspace_facts("")["package_managers"] == []
    assert W.workspace_facts("/no/such/dir/xyz")["notes"]

if __name__ == "__main__":
    fs=[v for k,v in sorted(globals().items()) if k.startswith("test_")]
    for f in fs: f(); print("PASS", f.__name__)
    print(f"\n{len(fs)}/{len(fs)} passed")

import os, sys
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import git_status_parse as G

def test_parse_status():
    text = "\n".join([
        " M src/main.rs",
        "A  new.txt",
        "?? untracked.py",
        "R  old.txt -> new_name.txt",
        " D gone.txt",
        '?? "\\344\\270\\255.txt"',
    ])
    exists = lambda p: not p.endswith("gone.txt")
    r = G.parse_status("/repo", text, "main", exists_fn=exists)
    assert r["is_repo"] and r["branch"] == "main"
    by_rel = {f["rel"]: f for f in r["files"]}
    assert by_rel["src/main.rs"]["code"] == " M" and by_rel["src/main.rs"]["staged"] is False
    assert by_rel["src/main.rs"]["label"] == "Modified" and by_rel["src/main.rs"]["deleted"] is False
    assert by_rel["new.txt"]["staged"] is True and by_rel["new.txt"]["label"] == "Added"
    assert by_rel["untracked.py"]["label"] == "Untracked" and by_rel["untracked.py"]["staged"] is False
    assert by_rel["new_name.txt"]["label"] == "Renamed" and by_rel["new_name.txt"]["staged"] is True
    assert by_rel["gone.txt"]["deleted"] is True
    assert "中.txt" in by_rel and by_rel["中.txt"]["label"] == "Untracked"
    # sorted by rel lowercase
    rels = [f["rel"] for f in r["files"]]
    assert rels == sorted(rels, key=str.lower)

if __name__ == "__main__":
    test_parse_status(); print("PASS parse_status"); print("1/1 passed")

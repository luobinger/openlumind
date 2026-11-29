import os, sys
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import git_log as G

def test_parses_two_commits_with_refs():
    out = "\n".join([
        "H1", "h1", "Alice", "2 hours ago", "first", "P0 P1", "HEAD -> main, origin/main",
        "H2", "h2", "Bob", "1 day ago", "second", "", "",
    ])
    e = G.parse_log_entries(out)
    assert len(e) == 2
    assert e[0] == {"hash": "H1", "short_hash": "h1", "author": "Alice", "date": "2 hours ago",
                    "message": "first", "parents": ["P0", "P1"], "refs": ["HEAD -> main", "origin/main"]}
    assert e[1]["parents"] == [] and e[1]["refs"] == []

def test_oldest_commit_missing_trailing_lines_still_parsed():
    # trailing newline trimmed -> oldest commit may only have the 5 mandatory lines
    out = "H1\nh1\nA\nd\nm1\nP\nD\nH2\nh2\nB\nd2\nm2"
    e = G.parse_log_entries(out)
    assert len(e) == 2
    assert e[1]["hash"] == "H2" and e[1]["message"] == "m2"
    assert e[1]["parents"] == [] and e[1]["refs"] == []

def test_empty():
    assert G.parse_log_entries("") == []

if __name__ == "__main__":
    fs=[v for k,v in sorted(globals().items()) if k.startswith("test_")]
    for f in fs: f(); print("PASS", f.__name__)
    print(f"\n{len(fs)}/{len(fs)} passed")

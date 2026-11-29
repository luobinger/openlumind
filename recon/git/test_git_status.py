import os, sys
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import git_status as G

def test_octal_utf8_paths():
    assert G.unquote_git_path('"\\344\\270\\255\\346\\226\\207.txt"') == "中文.txt"
    assert G.unquote_git_path('"src/\\344\\270\\255.rs"') == "src/中.rs"

def test_c_escapes():
    assert G.unquote_git_path('"a\\tb.txt"') == "a\tb.txt"
    assert G.unquote_git_path('"back\\\\slash"') == "back\\slash"

def test_unquoted_untouched():
    assert G.unquote_git_path("src/main.rs") == "src/main.rs"
    assert G.unquote_git_path("my file.txt") == "my file.txt"
    assert G.unquote_git_path("") == ""

def test_label_for():
    assert G.label_for("??") == "Untracked"
    assert G.label_for("!!") == "Ignored"
    assert G.label_for(" M") == "Modified"   # worktree modify
    assert G.label_for("M ") == "Modified"   # staged modify
    assert G.label_for("A ") == "Added"
    assert G.label_for(" D") == "Deleted"
    assert G.label_for("R ") == "Renamed"
    assert G.label_for("UU") == "Conflict"
    assert G.label_for("MM") == "Modified"

if __name__ == "__main__":
    fs=[v for k,v in sorted(globals().items()) if k.startswith("test_")]
    for f in fs: f(); print("PASS", f.__name__)
    print(f"\n{len(fs)}/{len(fs)} passed")

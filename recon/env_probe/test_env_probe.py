import os, sys
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import env_probe as E

def test_first_line_clean_and_truncate():
    assert E.first_line("\n\n  git version 2.39.5  \nmore\nlines") == "git version 2.39.5"
    assert E.first_line("") == ""
    assert len(E.first_line("x" * 200)) == 80

def test_present_with_version():
    r = E.probe_result("git version 2.39.5\n", "", True, name="git")
    assert r["found"] and "git" in r["version"]

def test_java_stub_reported_absent():
    r = E.probe_result("", "Unable to locate a Java Runtime.\nPlease install.", False, name="java")
    assert r["found"] is False and r["version"] == ""
    assert "Unable to locate" in r["note"]

def test_nonzero_but_present_is_found():
    # some tools return nonzero for --version yet are installed
    r = E.probe_result("weirdtool 3.1\n", "", False, name="weirdtool")
    assert r["found"] is True and r["version"].startswith("weirdtool")

def test_version_falls_back_to_stderr():
    r = E.probe_result("", "openjdk 21.0.1\n", True, name="java")
    assert r["found"] and r["version"].startswith("openjdk")

if __name__ == "__main__":
    fs=[v for k,v in sorted(globals().items()) if k.startswith("test_")]
    for f in fs: f(); print("PASS", f.__name__)
    print(f"\n{len(fs)}/{len(fs)} passed")

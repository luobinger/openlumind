import os, sys
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import gap_t1 as G

def test_image_region():
    assert G.clamp_region(-10, -5, 100, 50, 200, 120) == {"x":0,"y":0,"w":100,"h":50}
    assert G.clamp_region(180, 100, 100, 100, 200, 120) == {"x":180,"y":100,"w":20,"h":20}
    assert G.clamp_region(0, 0, 0, 0, 100, 100) == {"x":0,"y":0,"w":1,"h":1}

def test_pixel_grid():
    assert G.grid_coords(100, 25) == [0,25,50,75,100]
    assert G.grid_cells(100, 25) == 4
    assert G.grid_coords(10, 0) == [0]
    assert G.grid_cells(10, 0) == 0

def test_old_copies():
    for n in ["report copy.txt", "report (1).txt", "a copy 2.js", "x 副本.docx", "old_old1.txt", "a.bak"]:
        assert G.is_old_copy(n), n
    for n in ["report.txt", "main.rs", "index.html"]:
        assert not G.is_old_copy(n), n

def test_body_delta():
    d = G.diff({"a":1,"b":2}, {"b":3,"c":4})
    assert d["added"] == {"c":4}
    assert d["removed"] == {"a":1}
    assert d["changed"] == {"b":{"from":2,"to":3}}

def test_toolchains():
    assert G.toolchains({"node","cargo","python3"}) == ["javascript","python","rust"]
    assert G.toolchains({"ruby"}) == ["ruby"]
    assert G.toolchains(set()) == []

def test_traffic_lights():
    assert G.light_for("idle") == "green"
    assert G.light_for("running") == "amber"
    assert G.light_for("error") == "red"
    assert G.light_for("weird") == "grey"

def test_doc_text():
    assert G.extractor_for("PDF") == "pdf"
    assert G.extractor_for(".docx") == "docx"
    assert G.extractor_for("md") == "text"
    assert G.extractor_for("exe") is None

if __name__ == "__main__":
    fs=[v for k,v in sorted(globals().items()) if k.startswith("test_")]
    for f in fs: f(); print("PASS", f.__name__)
    print(f"\n{len(fs)}/{len(fs)} passed")

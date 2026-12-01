"""Guards for bundled skill integration (Mr. Day One 71 skill packs).

`local_skills.list_skills()` now serves a **bundled catalog** (`bundled_skills/`, one
level deep: `<skill>/SKILL.md`) merged with the user's own `custom-skills`, user
overriding bundled by name. These tests pin the integration so the product's
`/api/skills` actually lists the 71 skills (previously only the 1 user skill).
"""
import os
import sys
import tempfile

HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, os.path.join(HERE, "..", "..", "local_brain_gateway"))
import local_skills as L  # noqa: E402


def test_bundled_catalog_parses_71_skills():
    bs = L._collect(L.BUNDLED_SKILLS_DIR, deep=False, prefix="bundled")
    assert len(bs) >= 60, f"expected ~71 bundled skills, got {len(bs)}"
    assert all(s["name"] != "unreadable" for s in bs), "some SKILL.md failed to parse"
    low = {s["name"].lower() for s in bs}
    for must in ("fastapi", "ui-design", "code-review"):
        assert must in low, f"missing bundled skill {must}"
    for s in bs:
        assert s["name"].strip() and s["description"].strip(), s
        assert s["source"] == "bundled", s


def test_list_skills_merges_bundled_and_user():
    total = L.list_skills()
    assert len(total) >= 60, len(total)
    assert any(s.get("source") == "bundled" for s in total)
    # names unique after merge
    names = [s["name"].lower() for s in total]
    assert len(names) == len(set(names)), "duplicate names after merge"


def test_user_overrides_bundled_by_name():
    tmp = tempfile.mkdtemp(prefix="skills.")
    os.makedirs(os.path.join(tmp, "fastapi"), exist_ok=True)
    with open(os.path.join(tmp, "fastapi", "SKILL.md"), "w", encoding="utf-8") as fh:
        fh.write("---\nname: fastapi\ndescription: MY OVERRIDE\n---\n\n# mine\n")
    old = L.SKILLS_DIR
    try:
        L.SKILLS_DIR = tmp
        merged = {s["name"].lower(): s for s in L.list_skills()}
        assert merged["fastapi"]["source"] == "user", merged["fastapi"]
        assert "MY OVERRIDE" in merged["fastapi"]["description"]
        # exactly one fastapi after merge
        assert sum(1 for s in L.list_skills() if s["name"].lower() == "fastapi") == 1
    finally:
        L.SKILLS_DIR = old


def test_bundled_missing_dir_is_safe():
    old = L.BUNDLED_SKILLS_DIR
    try:
        L.BUNDLED_SKILLS_DIR = "/no/such/dir"
        # must not raise; just no bundled entries
        assert L._collect(L.BUNDLED_SKILLS_DIR, deep=False, prefix="bundled") == []
    finally:
        L.BUNDLED_SKILLS_DIR = old


if __name__ == "__main__":
    fs = [v for k, v in sorted(globals().items()) if k.startswith("test_")]
    for f in fs:
        f(); print("PASS", f.__name__)
    print(f"\n{len(fs)}/{len(fs)} passed")

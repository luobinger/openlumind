"""Guards for bundled skill integration (Mr. Day One 71 skill packs).

`local_skills.list_skills()` now serves a **bundled catalog** (`bundled_skills/`, one
level deep: `<skill>/SKILL.md`) merged with the user's own `custom-skills`, user
overriding bundled by name. These tests pin the integration so the product's
`/api/skills` actually lists the 71 skills (previously only the 1 user skill).
"""
import os
import re
import sys
import tempfile

HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, os.path.join(HERE, "..", "..", "local_brain_gateway"))
import local_skills as L  # noqa: E402

_FORBIDDEN_SKILL_PATTERNS = (
    ("dead-bin-code-map", re.compile(r"bin/code-map\.mjs|code-map-init\.mjs|code-map-hook\.mjs", re.IGNORECASE)),
    ("mrdayone-env", re.compile(r"\bMRDAYONE_HOME\b")),
    ("mrdayone-home-path", re.compile(r"~/\.mrdayone\b", re.IGNORECASE)),
    ("mrdayone-brand", re.compile(r"\bMr\.?\s+Day\s+One\b|(?<!\.)\b(?:MrDayOne|mrdayone)\b", re.IGNORECASE)),
    ("mrdayone-domain", re.compile(r"michaelide\.xyz|code\.mrday\.one", re.IGNORECASE)),
)


def _find_skill_violations(skills_dir: str) -> list[str]:
    hits = []
    for root, _, files in os.walk(skills_dir):
        for fname in sorted(files):
            if fname == ".mrdayone-skill.json":
                continue
            fpath = os.path.join(root, fname)
            try:
                with open(fpath, "r", encoding="utf-8") as fh:
                    text = fh.read()
            except (OSError, UnicodeDecodeError):
                continue
            rel = os.path.relpath(fpath, skills_dir)
            for label, pattern in _FORBIDDEN_SKILL_PATTERNS:
                if pattern.search(text):
                    hits.append(f"{rel}: {label}")
    return hits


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


def test_all_93_bundled_skills_have_no_dead_refs_or_brand_leaks():
    dirs = [d for d in os.listdir(L.BUNDLED_SKILLS_DIR) if os.path.isdir(os.path.join(L.BUNDLED_SKILLS_DIR, d))]
    assert len(dirs) >= 93, f"expected >= 93 bundled skill dirs, got {len(dirs)}"
    violations = _find_skill_violations(L.BUNDLED_SKILLS_DIR)
    assert not violations, f"forbidden refs/brand leaks in bundled_skills: {violations}"
    init_md = open(os.path.join(L.BUNDLED_SKILLS_DIR, "init", "SKILL.md"), encoding="utf-8").read()
    assert "scripts/cli.mjs" in init_md
    assert os.path.isfile(os.path.join(L.BUNDLED_SKILLS_DIR, "code-map", "scripts", "cli.mjs"))


def test_bundled_ui_design_is_complete_and_matches_current_rules():
    """ui-design 曾停留在 90 行旧版：缺参考站调研、双主题、本地字体、生图兜底和改版取证的四来源/双主题规则。
    这里钉住新版必须有的章节与关键断言，防止同名技能回退到旧文本。"""
    path = os.path.join(L.BUNDLED_SKILLS_DIR, "ui-design", "SKILL.md")
    text = open(path, encoding="utf-8").read()
    for needle, why in [
        ("适用范围与分工", "缺适用范围与 build-app / native-ui-design 分工"),
        ('design(action="study"', "缺先看真实参考站（design study）"),
        ("reference/notes.md", "缺参考站调研记录 reference/notes.md"),
        ("design(action=\"theme\"", "缺 design(theme, seed) 双主题令牌"),
        ("prefers-color-scheme", "缺跟随系统主题"),
        ("不连 `fonts.googleapis.com`", "缺禁止 Google Fonts 外链"),
        ("woff2", "缺本地 woff2 字体加载"),
        ("题材本身", "缺「题材本身就是合法配色依据」"),
        ('lookup(source="photos"', "缺开放图库找照片"),
        ("CREDITS.md", "缺图片许可记录"),
        ("立刻停止重试", "缺无生图模型时停止重试的兜底"),
        ("不是绝对禁用，除非这次的需求本身要它", "缺黑名单的「非绝对禁用」措辞"),
        ("禁忌（绝对禁止）", "缺绝对禁止档"),
        ("抄当前 token", "缺改已有界面先取证"),
        ('knowledge_search(domain="michael-design")', "缺知识库参考入口"),
        ("441", "缺知识库条目口径"),
    ]:
        assert needle in text, f"ui-design 技能缺 `{needle}`：{why}"
    # 旧版 ui-design 的通用字体配法和旧规则不能再出现
    assert "从 Google Fonts 真加载" not in text
    assert "Manrope / Inter / Plus Jakarta Sans" not in text


if __name__ == "__main__":
    fs = [v for k, v in sorted(globals().items()) if k.startswith("test_")]
    for f in fs:
        f(); print("PASS", f.__name__)
    print(f"\n{len(fs)}/{len(fs)} passed")

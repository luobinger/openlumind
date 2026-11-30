"""Guard tests for the web_scaffold reconstruction.

Mirrors the Rust tests in `app/src-tauri/src/web_scaffold.rs` (preset libraries,
learned-token wiring) plus the two shipped regressions its comments describe:
empty framework must NOT become Vue, and a named preset must force its own
framework no matter what the caller asked for.

Run: product/local_brain_gateway/.venv/bin/python recon/web_scaffold2/test_web_scaffold.py
"""
import json
import os
import sys
import tempfile

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import web_scaffold as W


def _ws():
    return tempfile.mkdtemp(prefix="ws.")


def test_slug_rules():
    assert W.slug("My Cool Site!") == "my-cool-site"
    assert W.slug("  __x__  ") == "__x__"
    assert W.slug("   ") == "my-site"
    assert W.slug("天气卡片") == "my-site", "非 ASCII 全部塌成 '-' 后应回落为 my-site"
    assert W.slug("a/b\\c") == "a-b-c"


def test_material_preset_ships_official_mui_and_forces_react():
    p = W.plan("site", _ws(), framework="vue", style="material")
    assert p["framework"] == "react", "Material 预设必须走 React，即使调用方说要 vue"
    deps = json.loads(p["files"]["package.json"])["dependencies"]
    assert "@mui/material" in deps and "@emotion/react" in deps, deps
    assert "/src/main.jsx" in p["files"]["index.html"]
    assert '<div id="root"></div>' in p["files"]["index.html"]


def test_tdesign_preset_ships_official_library_and_forces_vue():
    p = W.plan("site", _ws(), framework="react", style="腾讯")
    assert p["framework"] == "vue", "TDesign 预设必须走 Vue"
    deps = json.loads(p["files"]["package.json"])["dependencies"]
    assert "tdesign-vue-next" in deps and "vue" in deps, deps
    assert "/src/main.js" in p["files"]["index.html"]
    assert '<div id="app"></div>' in p["files"]["index.html"]


def test_empty_framework_defaults_to_react_not_vue():
    """The regression the Rust comment records: '' used to fall into the Vue arm."""
    for fw in (None, "", "  ", "unknown-stack"):
        p = W.plan("site", _ws(), framework=fw, style="")
        assert p["framework"] == "react", (fw, p["framework"])


def test_vue_family_is_the_only_opt_out():
    for fw in ("vue", "Vue3", "nuxt", "sveltekit"):
        assert W.plan("site", _ws(), framework=fw)["framework"] == "vue", fw
    devs = json.loads(W.plan("site", _ws(), framework="vue")["files"]["package.json"])["devDependencies"]
    assert "@vitejs/plugin-vue" in devs and "tailwindcss" in devs, devs


def test_learned_tokens_are_wired_into_the_stylesheet():
    css = ":root { --learned-ink: #101010; --learned-surface: #fafafa; }"
    p = W.plan("site", _ws(), tokens_css=css)
    assert p["files"]["src/reference-tokens.css"] == css
    style = p["files"]["src/style.css"]
    assert style.startswith("@import './reference-tokens.css';"), style
    assert "已接入 learn_design" in p["note"], p["note"]


def test_react_default_stack_is_tailwind_v4_css_first():
    p = W.plan("site", _ws())
    pkg = json.loads(p["files"]["package.json"])
    assert "@tailwindcss/vite" in pkg["devDependencies"]
    assert "tailwind.config.js" not in p["files"], "v4 是 CSS-first，不该生成 tailwind.config.js"


def test_workspace_and_collision_guards():
    ws = _ws()
    try:
        W.plan("x", os.path.join(ws, "missing"))
    except ValueError as e:
        assert "工作区不存在" in str(e)
    else:
        raise AssertionError("缺工作区必须报错")

    W.create("dup", ws)
    try:
        W.create("dup", ws)
    except (ValueError, FileExistsError) as e:
        assert "目录已存在" in str(e) or isinstance(e, FileExistsError)
    else:
        raise AssertionError("同名目录已存在时必须拒绝")


def test_create_writes_the_plan():
    ws = _ws()
    p = W.create("demo-site", ws, style="material")
    root = p["dir"]
    for rel in ("package.json", "index.html", "src/style.css", "src/main.jsx"):
        assert os.path.exists(os.path.join(root, rel)), rel
    assert json.loads(open(os.path.join(root, "package.json"), encoding="utf-8").read())["name"] == "demo-site"


if __name__ == "__main__":
    fs = [v for k, v in sorted(globals().items()) if k.startswith("test_")]
    for f in fs:
        f()
        print("PASS", f.__name__)
    print(f"\n{len(fs)}/{len(fs)} passed")

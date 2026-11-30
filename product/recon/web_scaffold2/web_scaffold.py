"""web_scaffold reconstruction: create a Vite site skeleton with a real design system.

Source of truth: `app/src-tauri/src/web_scaffold.rs` (0.14.7). The module's point
is that the scaffold ships the *official* library for a named design language
(MUI for Material, tdesign-vue-next for TDesign) instead of a hand-imitation,
and that the framework choice follows the preset rather than the caller's mood.

Ported rules (numbers and strings matter — the Rust comments record two shipped
regressions that live exactly here):
  slug()                 trim, lowercase, non [a-z0-9-_] -> '-', trim '-', '' -> "my-site"
  preset                 material | material3 | m3 | google | 谷歌   -> Material
                         tdesign  | tencent   | 腾讯              -> TDesign
  framework              Material forces React, TDesign forces Vue; otherwise
                         React is the DEFAULT (empty/unrecognised is NOT Vue —
                         that was a real bug), only an explicit Vue-family
                         request (vue/vuejs/vue.js/vue3/nuxt/svelte/sveltekit) opts out
  guards                 workspace must exist; target dir must not exist
  learned tokens         tokens_css -> src/reference-tokens.css + @import prepended,
                         and the returned note says so

Not ported: the long inline templates for App/theme/README beyond the parts the
tests pin (deps, entry names, mount id, token wiring).
"""
from __future__ import annotations
import json
import os

MATERIAL_PRESETS = {"material", "material3", "m3", "google", "谷歌"}
TDESIGN_PRESETS = {"tdesign", "tencent", "腾讯"}
VUE_FAMILY = {"vue", "vuejs", "vue.js", "vue3", "nuxt", "svelte", "sveltekit"}

RUNTIME = {"dev": "vite", "build": "vite build", "preview": "vite preview"}


def slug(name: str) -> str:
    s = "".join(c if (c.isascii() and (c.isalnum() or c in "-_")) else "-"
                for c in (name or "").strip().lower())
    s = s.strip("-")
    return s or "my-site"


def detect_preset(style: str | None) -> str:
    p = (style or "").strip().lower()
    if p in MATERIAL_PRESETS:
        return "material"
    if p in TDESIGN_PRESETS:
        return "tdesign"
    return ""


def choose_framework(framework: str | None, preset: str) -> str:
    if preset == "material":
        return "react"
    if preset == "tdesign":
        return "vue"
    fw = (framework or "").strip().lower()
    return "vue" if fw in VUE_FAMILY else "react"


def package_json(proj: str, framework: str, preset: str) -> str:
    if preset == "material":
        deps = {"@emotion/react": "^11.14.0", "@emotion/styled": "^11.14.1",
                "@mui/material": "^9.0.0", "@mui/icons-material": "^9.0.0",
                "react": "^19.2.7", "react-dom": "^19.2.7"}
        dev = {"@vitejs/plugin-react": "^6.0.3", "vite": "^8.1.5"}
    elif preset == "tdesign":
        deps = {"tdesign-vue-next": "^1.16.1", "vue": "^3.5.40"}
        dev = {"@vitejs/plugin-vue": "^6.0.8", "vite": "^8.1.5"}
    elif framework == "react":
        deps = {"react": "^19.2.7", "react-dom": "^19.2.7"}
        dev = {"@tailwindcss/vite": "^4.3.3", "@vitejs/plugin-react": "^6.0.3",
               "tailwindcss": "^4.3.3", "vite": "^8.1.5"}
    else:
        deps = {"vue": "^3.5.40"}
        dev = {"@tailwindcss/vite": "^4.3.3", "@vitejs/plugin-vue": "^6.0.8",
               "tailwindcss": "^4.3.3", "vite": "^8.1.5"}
    return json.dumps({"name": proj, "private": True, "version": "0.1.0", "type": "module",
                       "scripts": RUNTIME, "dependencies": deps, "devDependencies": dev},
                      indent=2, ensure_ascii=False) + "\n"


def index_html(proj: str, framework: str) -> str:
    entry = "/src/main.jsx" if framework == "react" else "/src/main.js"
    mount = '<div id="root"></div>' if framework == "react" else '<div id="app"></div>'
    return (f'<!doctype html>\n<html lang="en">\n  <head>\n    <meta charset="UTF-8" />\n'
            f'    <meta name="viewport" content="width=device-width, initial-scale=1.0" />\n'
            f'    <title>{proj}</title>\n  </head>\n  <body>\n    {mount}\n'
            f'    <script type="module" src="{entry}"></script>\n  </body>\n</html>\n')


NOTE = {
    "material": "谷歌 Material 3 预设：官方 MUI v9（React）+ M3 色彩角色/字阶/形状主题",
    "tdesign": "腾讯 TDesign 预设：官方 tdesign-vue-next（Vue）",
    "react": "已铺好 Vite + React + Tailwind v4（@tailwindcss/vite，CSS-first）+ shadcn 语义令牌",
    "vue": "已铺好 Vite + Vue + Tailwind v4（@tailwindcss/vite）+ 语义令牌",
}


def plan(name: str, workspace: str, framework: str | None = None,
         style: str | None = None, tokens_css: str | None = None,
         check_fs: bool = True) -> dict:
    proj = slug(name)
    preset = detect_preset(style)
    fw = choose_framework(framework, preset)
    if check_fs:
        if not os.path.isdir(workspace):
            raise ValueError(f"工作区不存在: {workspace}")
        if os.path.exists(os.path.join(workspace, proj)):
            raise ValueError(f"目录已存在: {proj}（换个名字或先删除）")

    files = {
        "package.json": package_json(proj, fw, preset),
        "index.html": index_html(proj, fw),
        "vite.config.js": "// vite config placeholder\n",
        "src/style.css": "/* base tokens: semantic variables live in :root */\n:root {}\n",
        "src/main." + ("jsx" if fw == "react" else "js"):
            "// entry\n",
    }
    note = NOTE[preset] if preset else NOTE[fw]

    learned = (tokens_css or "").strip()
    if learned:
        files["src/reference-tokens.css"] = tokens_css
        files["src/style.css"] = "@import './reference-tokens.css';\n" + files["src/style.css"]
        note += "。已接入 learn_design 学到的参考令牌（src/reference-tokens.css）——把其中的 --learned-* 映射到语义变量后使用。"

    return {"project": proj, "framework": fw, "preset": preset or "default",
            "note": note, "files": files, "dir": os.path.join(workspace, proj)}


def create(name: str, workspace: str, framework: str | None = None,
           style: str | None = None, tokens_css: str | None = None) -> dict:
    p = plan(name, workspace, framework, style, tokens_css)
    os.makedirs(p["dir"], exist_ok=False)
    for rel, content in p["files"].items():
        target = os.path.join(p["dir"], rel)
        os.makedirs(os.path.dirname(target), exist_ok=True)
        with open(target, "w", encoding="utf-8") as fh:
            fh.write(content)
    return p

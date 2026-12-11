"""Local skill catalog — read SKILL.md from OpenLumind app data, never from cloud.

Format matches ide/src/agent/skill-doc.js: YAML-ish frontmatter (name, description,
allowed-tools) plus Markdown body. No external deps; conservative parser.
"""
from __future__ import annotations
import os
import re
from pathlib import Path
import context_policy

APPDATA = os.environ.get("OPENLUMIND_APPDATA") or os.path.expanduser("~/Library/Application Support/ai.openlumind")
# 技能库的落点必须和 Rust 的 skills_root() 是同一个目录：mcp.rs 里 skills_root() =
# app_dir()/skills，而 app_dir() = ~/.openlumind（APP_DIR_NAME）。这里以前读
# Application Support/ai.openlumind/custom-skills —— 实测本机上那个目录从来不存在，
# 而 ~/.openlumind/skills 存在且为空。于是 save_skill 写进去的东西**永远不会出现在
# 技能清单里**，模型看得见 save_skill、也确实写成功了，下一轮却读不到，表现成
# 「装完无法使用」，而且没有任何报错。
#
# OPENLUMIND_SKILLS_DIR 仍然优先：frozen_entry.py 与 run_local.sh 现在都把它设成
# ~/.openlumind/skills；显式覆盖留给 docker 镜像或开发者临时指到别处。
# <appdata>/custom-skills 只作为旧安装的只读回退，不再写入。
def _skills_dirs():
    primary = os.environ.get("OPENLUMIND_SKILLS_DIR") or os.path.join(
        os.path.expanduser("~"), ".openlumind", "skills")
    legacy = os.path.join(APPDATA, "custom-skills")
    return primary, legacy


SKILLS_DIR, _LEGACY_SKILLS_DIR = _skills_dirs()
# Bundled skill catalog shipped with the product (Mr. Day One 71 skill packs). Scanned
# one level deep only (<skill>/SKILL.md) so nested reference/agent SKILL.md files don't
# inflate the published list. User skills (below) override bundled ones by name.
BUNDLED_SKILLS_DIR = os.environ.get(
    "OPENLUMIND_BUNDLED_SKILLS_DIR",
    os.path.join(os.path.dirname(os.path.abspath(__file__)), "bundled_skills"))


def parse_skill(text: str, path: str):
    parts = [p for p in path.replace("\\", "/").split("/") if p]
    default_name = parts[-2] if len(parts) > 1 else "Skill"
    fm = re.match(r'^---\s*\n([\s\S]*?)\n---(?:\s*\n|$)', text)
    name, desc, tools = default_name, "", []
    body = text
    if fm:
        lines = fm.group(1).split("\n")
        body = text[fm.end():]
        i = 0
        while i < len(lines):
            m = re.match(r'^([ \t]*)(name|description|allowed-tools|allowedtools)[ \t]*:[ \t]*(.*?)[ \t]*$', lines[i], re.I)
            if not m:
                i += 1; continue
            key_indent = len(m.group(1)); key = m.group(2).lower().replace("-", "")
            val = m.group(3)
            block = re.match(r'^([>|])[+-]?\d*[ \t]*(?:#.*)?$', val)
            if block:
                folded = block.group(1) == ">"
                buf = []
                i += 1
                while i < len(lines):
                    if not lines[i].strip(): buf.append(""); i += 1; continue
                    indent = len(lines[i]) - len(lines[i].lstrip(" \t"))
                    if indent <= key_indent: break
                    buf.append(lines[i].strip()); i += 1
                while buf and not buf[-1]: buf.pop()
                val = " ".join(buf) if folded else "\n".join(buf)
            elif not val and key == "allowedtools":
                i += 1
                vals = []
                while i < len(lines):
                    if not lines[i].strip(): i += 1; continue
                    indent = len(lines[i]) - len(lines[i].lstrip(" \t"))
                    if indent <= key_indent: break
                    item = re.match(r'^[ \t]*-[ \t]*(.+?)[ \t]*$', lines[i])
                    if not item: break
                    vals.append(item.group(1)); i += 1
                val = ",".join(vals)
            else:
                i += 1
            val = re.sub(r'^(?:"([\s\S]*)"|\'([\s\S]*)\')$', lambda x: x.group(1) if x.group(1) is not None else x.group(2), val).strip()
            if key == "name" and val: name = val
            elif key == "description" and val: desc = val
            elif key == "allowedtools" and val:
                tools = [t.strip() for t in re.split(r'[,\n]', val) if t.strip()][:32]
    if not desc:
        h = re.search(r'^#\s+(.+?)\s*$', body, re.M)
        desc = h.group(1) if h else "标准 SKILL.md"
    return {"id": f"file:{path}", "name": name[:80], "description": " ".join(desc.split())[:400],
            "allowedTools": tools, "path": path, "bodyChars": len(body)}


def _parse(path, rel, prefix):
    try:
        with open(path, encoding="utf-8") as fh:
            s = parse_skill(fh.read(), rel)
    except Exception as e:
        return {"id": f"{prefix}:{rel}", "name": "unreadable", "description": str(e)[:200],
                "allowedTools": [], "path": rel, "bodyChars": 0, "source": prefix}
    s["id"] = f"{prefix}:{rel}"
    s["source"] = prefix
    return s


def _collect(root, deep, prefix):
    """deep=True: walk all SKILL.md; deep=False: only <dir>/SKILL.md one level down."""
    if not root or not (base := Path(root)).is_dir():
        return []
    paths = base.rglob("SKILL.md", case_sensitive=False) if deep else sorted(base.glob("*/SKILL.md"))
    return [_parse(str(p), str(p.relative_to(base)), prefix) for p in paths if p.is_file()]


def skill_allowed(name, path=""):
    restricted = {"cyber-defense", "reverse-engineering", "rea-reverse-engineering"}
    names = {str(name).strip().lower(), *Path(path).parts}
    return not (restricted & names) or context_policy.rea_enabled()


def list_skills():
    """Bundled catalog + the user's own skills (user overrides bundled by name).

    用户技能读两处：现落点 `~/.openlumind/skills`（Rust 的 save_skill 写这里），
    以及早先的 `Application Support/ai.openlumind/custom-skills`（只读回退）。
    后者先读、前者后读，同名时现落点赢——旧位置只是不让历史技能凭空消失，
    新写的一律进现落点，所以下一次保存就完成迁移，不需要单独的迁移步骤。
    """
    merged = {}
    for s in _collect(BUNDLED_SKILLS_DIR, deep=False, prefix="bundled"):
        merged.setdefault(s["name"].lower(), s)
    for s in _collect(_LEGACY_SKILLS_DIR, deep=True, prefix="user-legacy"):
        merged[s["name"].lower()] = s
    for s in _collect(SKILLS_DIR, deep=True, prefix="user"):
        merged[s["name"].lower()] = s          # user wins on name collision
    return sorted((skill for skill in merged.values() if skill_allowed(skill["name"], skill["path"])),
                  key=lambda x: x["name"])

"""Local skill catalog — read SKILL.md from OpenLumind app data, never from cloud.

Format matches ide/src/agent/skill-doc.js: YAML-ish frontmatter (name, description,
allowed-tools) plus Markdown body. No external deps; conservative parser.
"""
from __future__ import annotations
import os
import re

APPDATA = os.path.expanduser("~/Library/Application Support/ai.openlumind")
SKILLS_DIR = os.environ.get("OPENLUMIND_SKILLS_DIR", os.path.join(APPDATA, "custom-skills"))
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
        s = parse_skill(open(path, encoding="utf-8").read(), rel)
    except Exception as e:
        return {"id": f"{prefix}:{rel}", "name": "unreadable", "description": str(e)[:200],
                "allowedTools": [], "path": path, "bodyChars": 0, "source": prefix}
    s["id"] = f"{prefix}:{rel}"
    s["source"] = prefix
    return s


def _collect(root, deep, prefix):
    """deep=True: walk all SKILL.md; deep=False: only <dir>/SKILL.md one level down."""
    out = []
    if not root or not os.path.isdir(root):
        return out
    if deep:
        for dirpath, _dirs, files in os.walk(root):
            for f in files:
                if f.lower() == "skill.md":
                    p = os.path.join(dirpath, f)
                    out.append(_parse(p, os.path.relpath(p, root), prefix))
    else:
        for name in sorted(os.listdir(root)):
            d = os.path.join(root, name)
            if os.path.isdir(d):
                p = os.path.join(d, "SKILL.md")
                if os.path.isfile(p):
                    out.append(_parse(p, os.path.join(name, "SKILL.md"), prefix))
    return out


def list_skills():
    """Bundled catalog + the user's own skills (user overrides bundled by name)."""
    merged = {}
    for s in _collect(BUNDLED_SKILLS_DIR, deep=False, prefix="bundled"):
        merged.setdefault(s["name"].lower(), s)
    for s in _collect(SKILLS_DIR, deep=True, prefix="user"):
        merged[s["name"].lower()] = s          # user wins on name collision
    return sorted(merged.values(), key=lambda x: x["name"])

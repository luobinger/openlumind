#!/usr/bin/env python3
"""审计 87 工具目录中每个工具的真实执行落点。

为什么需要这个脚本：`tools_01431.json` 里的工具名与参照侧同名同数，但“目录里有名字”
不等于“执行层有分支”。这个仓库栽过最多次的缺陷就是“代码存在，但没有东西调用它”。
本脚本把每个工具映射到三条真实路径之一，并显式标出落空的：

  1. direct   —— `_mapToolCall` 的 switch 里直接有 case（工具名 → 内部 call）。
  2. alias    —— `tool-aliases.js` 的别名表把它归一到一个有 case 的工具。
  3. folded   —— 名字折键（CamelCase→snake、去分隔符）后正好等于某个 case。
  4. dist     —— 发布包 dist 里有非空执行上下文（前两种在发布基线里缺失时兜底）。
  5. missing  —— 以上都没有，模型调用会落到未知工具。

输出 Markdown 表；带 `--json` 输出机器可读结果。脚本只读，不修改任何文件。
"""

import json
import re
import subprocess
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parents[3]
CATALOG = ROOT / "product/server/prompts/tools_01431.json"
MAIN = ROOT / "product/app/src/main.js"
ALIASES = ROOT / "product/app/src/agent/tool-aliases.js"
DIST = ROOT / "product/app/dist/assets/main-DJf8tMan.js"


def load_catalog():
    data = json.loads(CATALOG.read_text(encoding="utf-8"))
    out = {}
    for item in data:
        fn = item.get("function", item)
        name = fn.get("name")
        if name:
            params = fn.get("parameters", {}) or {}
            out[name] = {
                "required": params.get("required", []) or [],
                "properties": sorted((params.get("properties", {}) or {}).keys()),
                "description_len": len(fn.get("description", "") or ""),
            }
    return out


def load_cases():
    src = MAIN.read_text(encoding="utf-8")
    start = src.find("function _mapToolCall(")
    if start < 0:
        raise SystemExit("main.js 里找不到 _mapToolCall")
    body = src[start:start + 140000]
    return set(re.findall(r'case\s+"([a-z0-9_]+)"\s*:', body))


def load_aliases():
    # 用 node 真正 import 那份 ESM，避免用正则去猜对象字面量。
    script = (
        "import('file://" + str(ALIASES) + "')"
        ".then(m => process.stdout.write(JSON.stringify(m._TOOL_ALIASES || {})))"
        ".catch(e => { console.error(e.message); process.exit(1); })"
    )
    out = subprocess.run(
        ["node", "--input-type=module", "-e", script],
        capture_output=True, text=True, timeout=30,
    )
    if out.returncode != 0:
        raise SystemExit("读取别名表失败：" + out.stderr.strip())
    return json.loads(out.stdout)


def fold(name):
    # 与 _canonicalToolName 的折键顺序保持一致：先拆 CamelCase，再折分隔符。
    key = re.sub(r"([a-z0-9])([A-Z])", r"\1_\2", name)
    key = re.sub(r"([A-Z]+)([A-Z][a-z])", r"\1_\2", key)
    key = re.sub(r"[\s.-]+", "_", key.lower()).strip("_")
    return key


def dist_evidence(name):
    """在发布包里找这个工具名的所有出现，判定它有没有「执行形状」。

    只看第一次出现会把分类表误判成实现：`'agent_config':{'category':...}` 是 schema
    分类元数据，不是处理函数。这里按出现形状分类，只有 call / method / case 才算执行证据。
    """
    if not DIST.exists():
        return "none", ""
    text = DIST.read_text(encoding="utf-8", errors="replace")
    kinds = set()
    sample = ""
    for m in re.finditer(r"['\"]" + re.escape(name) + r"['\"]", text):
        after = text[m.end():m.end() + 80]
        before = text[max(0, m.start() - 12):m.start()]
        if re.match(r"\s*\(", after):
            kinds.add("call")
        elif re.match(r"\s*:\s*(?:async\s+)?(?:function\b|\(|[A-Za-z_$][\w$]*\s*=>)", after):
            kinds.add("method")
        elif re.search(r"case\s*$", before):
            kinds.add("case")
        elif re.match(r"\s*:\s*[A-Za-z_$][\w$]*\s*[,}]", after):
            # `'notebook_edit':Jf` —— 映射到一个真实函数标识符。
            kinds.add("method")
        elif re.match(r"\s*:\s*\{", after) and "'category'" in after:
            kinds.add("catalog")
        elif re.match(r"\s*:\s*['\"]", after) and before.endswith("'name'"):
            kinds.add("schema")
        else:
            kinds.add("other")
        if not sample:
            sample = text[m.start():m.end() + 80].replace("\n", " ")
    for kind in ("call", "method", "case", "catalog", "schema", "other"):
        if kind in kinds:
            return kind, sample
    return "none", ""


def classify(name, cases, aliases):
    if name in cases:
        return "direct", ""
    folded = fold(name)
    if folded in cases:
        return "folded", folded
    target = aliases.get(name) or aliases.get(folded) or aliases.get(folded.replace("_", ""))
    if target and target in cases:
        return "alias", target
    kind, sample = dist_evidence(name)
    if kind in ("call", "method", "case"):
        return "dist-exec", sample
    if kind in ("catalog", "schema", "other"):
        return "catalog-only", sample
    return "missing", ""


def main():
    catalog = load_catalog()
    cases = load_cases()
    aliases = load_aliases()
    rows = []
    for name in catalog:
        kind, detail = classify(name, cases, aliases)
        rows.append({
            "name": name,
            "kind": kind,
            "detail": detail,
            "required": catalog[name]["required"],
            "props": catalog[name]["properties"],
        })

    if "--json" in sys.argv:
        print(json.dumps(rows, ensure_ascii=False, indent=2))
        return 0

    order = {"missing": 0, "catalog-only": 1, "dist-exec": 2, "alias": 3, "folded": 4, "direct": 5}
    rows.sort(key=lambda r: (order[r["kind"]], r["name"]))
    counts = {}
    for r in rows:
        counts[r["kind"]] = counts.get(r["kind"], 0) + 1

    print(f"目录 {len(rows)} 个工具，落点统计：" + "，".join(f"{k}={v}" for k, v in counts.items()))
    print()
    print("| 工具 | 落点 | 说明 | 必填参数 |")
    print("|---|---|---|---|")
    for r in rows:
        detail = r["detail"]
        if detail.startswith("'") or detail.startswith('"'):
            detail = "dist 上下文: `" + detail[:60].replace("`", "'") + "`"
        elif detail:
            detail = "→ `" + detail + "`"
        req = ", ".join(r["required"]) or "-"
        print(f"| {r['name']} | {r['kind']} | {detail or '-'} | {req} |")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())

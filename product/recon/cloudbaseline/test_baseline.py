#!/usr/bin/env python3
"""守卫（离线）：云端内容基线必须与本机已有抓包证据自洽。

`product/scripts/cloud_content_baseline.json` 由 probe_cloud_content.py 从线上只读探测生成。
本守卫不联网，改为把基线与 `design/casebook/cloud2|cloud3` 的抓包证据逐项对齐：
  version / 知识域&主题 / 工具目录数 / 文档页数 / changelog 条数。
这样「云端漂移」要么体现在 live 探测（脚本 exit 1），要么体现在基线 vs 证据不自洽（本守卫红），
不会两处都悄悄过期。

变异验证：把基线 ide_prompts.version 改错 → 必红；还原 → 绿。
"""
import json
import pathlib
import sys

ROOT = pathlib.Path(__file__).resolve().parents[3]
BASELINE = ROOT / "product" / "scripts" / "cloud_content_baseline.json"
CB = ROOT / "design" / "casebook"

P = 0
F = 0


def ok(cond, msg):
    global P, F
    if cond:
        P += 1
        print(f"  PASS  {msg}")
    else:
        F += 1
        print(f"  FAIL  {msg}")


ok(BASELINE.is_file(), f"baseline 存在: {BASELINE.name}")
if not BASELINE.is_file():
    print(f"\n{P}/{P + F} passed")
    sys.exit(1)
base = json.loads(BASELINE.read_text(encoding="utf-8"))

print("== 1. 提示词版本 vs cloud3/ide_prompts.json ==")
p = CB / "cloud3" / "ide_prompts.json"
if p.is_file():
    ev = json.loads(p.read_text(encoding="utf-8")).get("version")
    ok(base.get("ide_prompts", {}).get("version") == ev, f"version 一致 = {ev}")
else:
    print("  SKIP  缺 cloud3/ide_prompts.json")

print("== 2. 知识域 vs cloud2/knowledge_domains.json ==")
p = CB / "cloud2" / "knowledge_domains.json"
if p.is_file():
    doms = json.loads(p.read_text(encoding="utf-8"))["domains"]
    topics = sum(len(x.get("topics", [])) for x in doms)
    mr = next((len(x.get("topics", [])) for x in doms if x.get("domain") == "mrdayone"), 0)
    k = base.get("knowledge", {})
    ok(k.get("domains") == len(doms), f"domains 一致 = {len(doms)} (基线 {k.get('domains')})")
    ok(k.get("topics") == topics, f"topics 一致 = {topics} (基线 {k.get('topics')})")
    ok(k.get("mrdayone_topics") == mr, f"mrdayone topics 一致 = {mr}")
else:
    print("  SKIP  缺 cloud2/knowledge_domains.json")

print("== 3. 工具目录 vs cloud2/tools_catalog.json ==")
p = CB / "cloud2" / "tools_catalog.json"
if p.is_file():
    n = len(json.loads(p.read_text(encoding="utf-8"))["tools"])
    ok(base.get("tools_catalog", {}).get("count") == n, f"count 一致 = {n}")
else:
    print("  SKIP  缺 cloud2/tools_catalog.json")

print("== 4. 文档页数 vs cloud2/docs_list.json ==")
p = CB / "cloud2" / "docs_list.json"
if p.is_file():
    d = json.loads(p.read_text(encoding="utf-8"))
    n = len(d.get("pages", d if isinstance(d, list) else []))
    ok(base.get("docs", {}).get("pages") == n, f"pages 一致 = {n}")
else:
    print("  SKIP  缺 cloud2/docs_list.json")

print("== 5. changelog vs cloud2/changelog.json ==")
p = CB / "cloud2" / "changelog.json"
if p.is_file():
    n = len(json.loads(p.read_text(encoding="utf-8")).get("entries", []))
    ok(base.get("changelog", {}).get("entries") == n, f"entries 一致 = {n}")
else:
    print("  SKIP  缺 cloud2/changelog.json")

print("== 6. 度量诚实性：云端知识域数 ↔ 运行时已接知识域数 ==")
# 云端说 26 域，运行时 product/server/knowledge 也必须真有 26 个域目录，否则「云端齐了、
# 本地没接」会一边写 26 一边实际少。这条把两个口径钉在一起。
kdir = ROOT / "product" / "server" / "knowledge"
if kdir.is_dir() and "knowledge" in base:
    local_domains = sorted(x.name for x in kdir.iterdir() if x.is_dir())
    ok(len(local_domains) == base["knowledge"].get("domains"),
       f"运行时知识域数 = {len(local_domains)} == 云端 {base['knowledge'].get('domains')}")
else:
    print("  SKIP  缺 server/knowledge 或基线无 knowledge 段")

print(f"\n{P}/{P + F} passed")
sys.exit(0 if F == 0 else 1)

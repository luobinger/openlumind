#!/usr/bin/env python3
"""把云端已抓取、但运行时没接的知识落成产品侧知识源 `product/server/knowledge/`。

为何存在：`design/casebook/cloud_content/` 里有云端 26 个知识域中缺的 4 个，但它们是
「证据」，不在 Docker 构建上下文（`product/`）里。网关的 BM25 索引只 rglob
`KNOWLEDGE_DIR` 下的 `*.md`，且 Dockerfile 之前只把 0908 的 65 篇拷进 `/app/knowledge`。
于是 `mrdayone`(120 主题)、`office-{excel,ppt,word}`(3 域)、`backend-api/delivery-red-lines`
这些「已抓到」的内容在运行时不命中。本脚本把它们物化进 `server/knowledge/`，让 Docker
COPY 与主机直跑用同一份权威知识集。

来源 → 目标（`knowledge.py` 按「一级目录=domain、文件名=topic」索引）：
  docs/{en,zh-CN}/*.md            -> mrdayone/<slug>.<en|zh>.md   （产品手册=云端 mrdayone 域）
  knowledge_misc/chunks.json:
     domain=backend-api           -> backend-api/delivery-red-lines.md
     domain=office-{excel,ppt,word} -> office-*/<domain>.md        （云端只有模板结构描述，无原件）

幂等：每次重建 mrdayone/ 与 office-*/ 整目录、重写 delivery-red-lines.md；
不触碰既有 22 个技术域的其它篇目。provenance 写 `_cloud_knowledge_manifest.json`
（不是 .md，不进索引）。

用法：python3 product/scripts/import_cloud_knowledge.py [--check]
"""
from __future__ import annotations

import argparse
import json
import pathlib
import shutil

HERE = pathlib.Path(__file__).resolve().parent
PRODUCT = HERE.parent
ROOT = PRODUCT.parent
SRC = ROOT / "design" / "casebook" / "cloud_content"
DST = PRODUCT / "server" / "knowledge"

# 云端 office 三域的目录名（domain），内容来自 knowledge_misc 的 chunks
OFFICE_DOMAINS = ("office-excel", "office-ppt", "office-word")
BACKEND_MISC_TOPIC = "delivery-red-lines"


def _docs_files(lang_dir: str) -> list[pathlib.Path]:
    d = SRC / "docs" / lang_dir
    return sorted(d.glob("*.md")) if d.is_dir() else []


def plan() -> dict:
    """计算将要写出的文件；--check 用它做 dry-run。"""
    out: dict[str, bytes] = {}

    # 1) mrdayone 手册：en / zh-CN 两套，各以 <slug>.<lang>.md 落盘，双语都进索引。
    for lang_dir, suffix in (("en", "en"), ("zh-CN", "zh")):
        for f in _docs_files(lang_dir):
            out[f"mrdayone/{f.stem}.{suffix}.md"] = f.read_bytes()

    # 2) knowledge_misc 的 chunks：backend-api 一节 + office 三域。
    misc = SRC / "knowledge_misc" / "chunks.json"
    chunks = json.loads(misc.read_text(encoding="utf-8")) if misc.is_file() else []
    by_dom: dict[str, list[dict]] = {}
    for c in chunks:
        by_dom.setdefault(c.get("domain", ""), []).append(c)

    # 2a) backend-api：chunks 的 text 已带 `#`/`##` 头，直接按序拼回一篇完整文档。
    bk = by_dom.get("backend-api") or []
    if bk:
        body = "\n\n".join(c["text"].strip() for c in bk if c.get("text", "").strip())
        out[f"backend-api/{BACKEND_MISC_TOPIC}.md"] = (body + "\n").encode("utf-8")

    # 2b) office 三域：每域聚成一篇，每个 chunk 作为 `## <section>` 一节。
    for dom in OFFICE_DOMAINS:
        rows = by_dom.get(dom) or []
        if not rows:
            continue
        parts = [f"# {dom} 模板目录（云端 office 模板结构描述；仅描述，无原件）\n"]
        for c in rows:
            sec = (c.get("section") or "条目").strip()
            txt = (c.get("text") or "").strip()
            if txt:
                parts.append(f"## {sec}\n\n{txt}")
        out[f"{dom}/{dom}.md"] = ("\n\n".join(parts) + "\n").encode("utf-8")

    return out


def apply(out: dict[str, bytes]) -> None:
    # 生成目录整体重建，避免源端删减后留下陈旧的 .md 被索引。
    for d in ("mrdayone", *OFFICE_DOMAINS):
        t = DST / d
        if t.is_dir():
            shutil.rmtree(t)
    (DST / "mrdayone").mkdir(parents=True, exist_ok=True)
    for name, data in out.items():
        p = DST / name
        p.parent.mkdir(parents=True, exist_ok=True)
        p.write_bytes(data)
    # provenance（.json，不参与索引）
    manifest = {
        "generated_by": "product/scripts/import_cloud_knowledge.py",
        "source": "design/casebook/cloud_content (cloud capture 2026-12-01)",
        "note": "mrdayone=产品手册(云端 mrdayone 域 en+zh)；office *=模板结构描述(无原件)；backend-api/delivery-red-lines=缺失主题",
        "counts": {
            "mrdayone": sum(1 for n in out if n.startswith("mrdayone/")),
            "office": sum(1 for n in out if n.startswith("office-")),
            "backend-api": sum(1 for n in out if n.startswith("backend-api/")),
            "total": len(out),
        },
        "files": sorted(out),
    }
    (DST / "_cloud_knowledge_manifest.json").write_text(
        json.dumps(manifest, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")


def main() -> int:
    ap = argparse.ArgumentParser()
    ap.add_argument("--check", action="store_true", help="只打印计划，不写盘")
    args = ap.parse_args()
    out = plan()
    counts = {
        "mrdayone": sum(1 for n in out if n.startswith("mrdayone/")),
        "office": sum(1 for n in out if n.startswith("office-")),
        "backend-api": sum(1 for n in out if n.startswith("backend-api/")),
    }
    print("plan:", len(out), "files", counts)
    if args.check:
        for n in sorted(out):
            print("  +", n)
        return 0
    if not out:
        print("!! 没有可写入内容：检查 design/casebook/cloud_content 是否存在")
        return 1
    apply(out)
    print("written to", DST)
    return 0


if __name__ == "__main__":
    raise SystemExit(main())

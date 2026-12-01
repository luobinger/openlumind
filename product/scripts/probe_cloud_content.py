#!/usr/bin/env python3
"""云端内容版本基线：只读探测 code.mrday.one，与本地基线比对，发现「云端更新、本地没跟上」。

背景（P3）：提示词/知识/工具的云端当前版本此前只能靠人肉再探。这里固化成脚本 + 基线：
  - 只读 GET，不碰扣费/写数据端点；
  - 比 version(提示词) / 知识域&主题数 / 工具目录数 / 文档页数 / changelog 条数；
  - 提示词正文云端永不下发（只回 version 哈希 + flags），正文一致性以 product/server/prompts
    为真源——脚本只钉 version 漂移，不假装能逐字校验正文。

鉴权：从 Mr. Day One 本机设置读 ai-config.apiKey（HS256 JWT），只读、不打印。
用法：
  python3 product/scripts/probe_cloud_content.py --write-baseline   # 用当前云端写基线
  python3 product/scripts/probe_cloud_content.py                    # 探测并与基线比对
退出码：0 一致 / 1 有漂移 / 2 无法探测（无 token / 无网络），并把原因说清。
"""
from __future__ import annotations

import argparse
import json
import os
import pathlib
import urllib.error
import urllib.request

HERE = pathlib.Path(__file__).resolve().parent
BASELINE = HERE / "cloud_content_baseline.json"
SETTINGS = os.path.expanduser("~/Library/Application Support/ai.devin.ide/settings.json")
BASE = "https://code.mrday.one"


def _token() -> str:
    try:
        return json.load(open(SETTINGS, encoding="utf-8"))["ai-config"]["apiKey"]
    except Exception:
        return ""


def _get(path: str, tok: str, auth: bool = True):
    req = urllib.request.Request(BASE + path, headers={"User-Agent": "curl/8", "Accept": "application/json"})
    if auth and tok:
        req.add_header("Authorization", "Bearer " + tok)
    try:
        with urllib.request.urlopen(req, timeout=20) as r:
            return r.status, r.read()
    except urllib.error.HTTPError as e:
        return e.code, e.read()
    except Exception:
        return None, b""


def snapshot() -> dict:
    tok = _token()
    snap: dict = {"source": BASE, "readonly": True}
    st, b = _get("/api/ide-prompts", tok)
    if st == 200:
        d = json.loads(b)
        snap["ide_prompts"] = {"version": d.get("version"), "flags": len(d.get("flags") or {}),
                               "prompts_inline": bool(d.get("prompts")), "tools_inline": len(d.get("tools") or [])}
    st, b = _get("/api/knowledge/domains", tok)
    if st == 200:
        doms = json.loads(b).get("domains", [])
        mr = next((len(x.get("topics", [])) for x in doms if x.get("domain") == "mrdayone"), 0)
        snap["knowledge"] = {"domains": len(doms), "topics": sum(len(x.get("topics", [])) for x in doms),
                             "mrdayone_topics": mr}
    st, b = _get("/api/tools/catalog", tok)
    if st == 200:
        d = json.loads(b)
        snap["tools_catalog"] = {"count": d.get("count", len(d.get("tools", [])))}
    st, b = _get("/api/docs", tok, auth=False)
    if st == 200:
        snap["docs"] = {"pages": len(json.loads(b).get("pages", []))}
    st, b = _get("/api/changelog", tok, auth=False)
    if st == 200:
        snap["changelog"] = {"entries": len(json.loads(b).get("entries", []))}
    return snap


def main() -> int:
    ap = argparse.ArgumentParser()
    ap.add_argument("--write-baseline", action="store_true")
    args = ap.parse_args()
    if not _token():
        print("!! 无 token（settings 缺 ai-config.apiKey），无法探测", flush=True)
        return 2
    snap = snapshot()
    if "ide_prompts" not in snap:
        print("!! 探测失败（无网络或端点不可达）", flush=True)
        return 2
    if args.write_baseline:
        BASELINE.write_text(json.dumps(snap, ensure_ascii=False, indent=2, sort_keys=True) + "\n", encoding="utf-8")
        print("wrote baseline:", BASELINE)
        print(json.dumps(snap, ensure_ascii=False))
        return 0
    if not BASELINE.is_file():
        print("无基线文件，先 --write-baseline"); return 2
    base = json.loads(BASELINE.read_text(encoding="utf-8"))
    drift = []
    for section in ("ide_prompts", "knowledge", "tools_catalog", "docs", "changelog"):
        if section in base and section in snap and base[section] != snap[section]:
            drift.append((section, base[section], snap[section]))
        elif section in base and section not in snap:
            drift.append((section, base[section], "MISSING(探测不到)"))
    if drift:
        print("!! 云端内容漂移：")
        for s, o, n in drift:
            print(f"  {s}: baseline={o}  now={n}")
        return 1
    print("云端内容与基线一致", json.dumps({k: snap[k] for k in snap if k != "source"}, ensure_ascii=False))
    return 0


if __name__ == "__main__":
    raise SystemExit(main())

#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""mrday_knowledge_harvest.py — 按主题枚举 Mr. Day One 知识检索，抽取模板下载链接并批量下载。

原理：`POST https://code.mrday.one/api/knowledge/search` 返回的正文里，每条模板都带一行
`下载：https://mrdayone-ppt.s3.../xxx.pptx?X-Amz-Signature=...`（签名 12 小时有效）。
该接口**无分页**（一次约 12–20 条），所以按大量主题词反复检索、按文件名去重，尽量覆盖。
抽出的签名链接下载**不需要 SecretKey**——URL 本身就是授权。

凭据（占位符，二选一）：
  - 密钥库（macOS Keychain，service="Mr. Day One 密钥库"，account 默认 MRDAY_KEY）
  - 环境变量 MRDAY_API_KEY
  - 命令行 --key（不推荐）

用法：
  # 0) 离线自检：用本地 office-ppt.md 验证抽取/去重（不需要 key、不联网）
  python3 product/tools/mrday_knowledge_harvest.py --from-file product/server/knowledge/office-ppt/office-ppt.md

  # 1) 入库一把有会员权限的 key（值交互输入、不回显、不进历史）
  security add-generic-password -U -s "Mr. Day One 密钥库" -a MRDAY_KEY -w

  # 2) 只抽不下载，看能覆盖多少
  python3 product/tools/mrday_knowledge_harvest.py --dry-run --out /tmp/harvest.json

  # 3) 抽取 + 立即下载（边抽边下，规避 12h 过期）+ 去重落盘
  python3 product/tools/mrday_knowledge_harvest.py --download --dest product/reference/office-templates

  # 也可复用七牛全量同步器直接吃 harvest.json：
  #   python3 product/tools/office_templates_sync.py --keys-file <(python3 -c "import json;print('\n'.join(x['name'] for x in json.load(open('/tmp/harvest.json'))['items']))")
"""
from __future__ import annotations

import argparse
import json
import os
import re
import subprocess
import sys
import tempfile
import time
import urllib.parse
from concurrent.futures import ThreadPoolExecutor, as_completed

VAULT_SERVICE = "Mr. Day One 密钥库"
DEFAULT_BASE = "https://code.mrday.one"

_DL_RE = re.compile(r"下载：\s*(https://[^\s\"'\\]+)")
_THUMB_RE = re.compile(r"缩略图：\s*(https://[^\s\"'\\]+)")
_FILE_RE = re.compile(r"文件：\s*([^\n\"'\\]+?\.pptx)")


def _strings(obj, out):
    if isinstance(obj, str):
        out.append(obj)
    elif isinstance(obj, dict):
        for v in obj.values():
            _strings(v, out)
    elif isinstance(obj, list):
        for v in obj:
            _strings(v, out)
    return out


def extract(raw: str) -> list[dict]:
    """从一段文本（或 JSON 响应原文）里抽出所有模板下载条目，按文件名去重。"""
    blobs = [raw]
    try:
        blobs = _strings(json.loads(raw), []) + [raw]
    except Exception:
        pass
    items: dict[str, dict] = {}
    for b in blobs:
        files = _FILE_RE.findall(b)
        urls = _DL_RE.findall(b)
        thumbs = _THUMB_RE.findall(b)
        for i, u in enumerate(urls):
            try:
                fn = urllib.parse.unquote(urllib.parse.urlsplit(u).path.split("/")[-1])
            except Exception:
                fn = f"item_{len(items)}.pptx"
            name = None
            # 尽量把“文件：xxx”与下载 URL 配对（同一段落内按顺序）
            if len(files) == len(urls):
                name = files[i]
            items[fn] = {
                "name": name or fn,
                "download": u,
                "thumb": thumbs[i] if len(thumbs) == len(urls) else (thumbs[0] if thumbs else None),
            }
    return list(items.values())


def get_key(args) -> str | None:
    if args.key:
        return args.key
    if os.environ.get("MRDAY_API_KEY"):
        return os.environ["MRDAY_API_KEY"]
    try:
        r = subprocess.run(
            ["security", "find-generic-password", "-s", VAULT_SERVICE, "-a", args.key_name, "-w"],
            capture_output=True, text=True, timeout=15,
        )
        if r.returncode == 0 and r.stdout.strip():
            return r.stdout.rstrip("\n")
    except Exception:
        pass
    return None


def search(base: str, key: str, domain: str, q: str, top_k: int, timeout: int = 30):
    """用 curl 发请求（urllib 指纹会被 Cloudflare 403/1010 拦；curl 正常）。
    key 写进一次性 curl 配置（0600），不进 argv。返回 (status, body)。"""
    body = json.dumps({"domain": domain, "query": q, "top_k": top_k})
    with tempfile.TemporaryDirectory(prefix="mrday-h-") as td:
        bodyf = os.path.join(td, "body.json")
        cfgf = os.path.join(td, "curl.cfg")
        respf = os.path.join(td, "resp.txt")
        open(bodyf, "w", encoding="utf-8").write(body)
        with open(cfgf, "w", encoding="utf-8") as f:
            f.write('header = "content-type: application/json"\n')
            f.write(f'header = "Authorization: Bearer {key}"\n')
            f.write('header = "User-Agent: Mozilla/5.0"\n')
        os.chmod(cfgf, 0o600)
        cmd = ["curl", "--noproxy", "*", "-s", "--max-time", str(timeout),
               "-o", respf, "-w", "%{http_code}", "-X", "POST", "-K", cfgf,
               "--data", "@" + bodyf, base.rstrip("/") + "/api/knowledge/search"]
        r = subprocess.run(cmd, capture_output=True, text=True)
        status = (r.stdout or "").strip() or "000"
        text = open(respf, encoding="utf-8", errors="replace").read() if os.path.exists(respf) else ""
        return status, text


def curl_download(url: str, dest: str, timeout: int = 300) -> tuple[bool, str]:
    os.makedirs(os.path.dirname(dest) or ".", exist_ok=True)
    tmp = dest + ".part"
    cmd = ["curl", "--noproxy", "*", "-sS", "--fail", "--max-time", str(timeout),
           "-C", "-", "-o", tmp, url]
    r = subprocess.run(cmd, capture_output=True, text=True)
    if r.returncode != 0:
        return False, (r.stderr or f"curl exit {r.returncode}").strip()[:160]
    if os.path.exists(tmp):
        os.replace(tmp, dest)
    return True, f"{os.path.getsize(dest)}B"


def _load_topics(path: str | None) -> list[str]:
    if path and os.path.exists(path):
        return [ln.strip() for ln in open(path, encoding="utf-8") if ln.strip()]
    here = os.path.dirname(os.path.abspath(__file__))
    default = os.path.join(here, "ppt_topics.txt")
    if os.path.exists(default):
        return [ln.strip() for ln in open(default, encoding="utf-8") if ln.strip()]
    return ["年终总结", "党政党建", "产品发布", "商务汇报", "个人简历", "医疗护理"]


CATEGORY_RULES = [
    ("党政党建", ["党政", "党建", "党委", "党支部", "红色", "党课", "交党费", "基层党委"]),
    ("年终总结", ["年终", "年度总结", "总结", "述职"]),
    ("商务汇报", ["商务", "汇报", "企业简介", "公司简介", "企业招聘", "招商"]),
    ("产品发布", ["产品发布", "产品介绍", "发布会", "招生", "市场"]),
    ("教育幼儿", ["教育", "幼儿", "儿童", "卡通", "培训", "教师", "学校", "课件", "亲子"]),
    ("医疗护理", ["医疗", "护理", "医学", "医院", "健康"]),
    ("竞聘述职", ["竞聘", "述职"]),
    ("个人简历", ["简历", "自我介绍", "求职", "面试"]),
    ("手绘创意", ["手绘", "创意", "简约", "治愈", "猫咪", "柠檬", "少女", "杂志", "魅黑", "动感", "炫酷", "中国风", "水墨"]),
    ("节日庆典", ["节日", "年会", "庆典", "春节", "中秋", "元旦", "国庆", "生日", "婚礼"]),
    ("房产建筑", ["房地产", "建筑", "制造", "物流", "工程"]),
]


def classify(name: str) -> str:
    for cat, kws in CATEGORY_RULES:
        if any(k in name for k in kws):
            return cat
    return "其他"


def main(argv=None):
    ap = argparse.ArgumentParser(description="Mr. Day One 知识检索枚举 + 模板下载")
    ap.add_argument("--base", default=DEFAULT_BASE)
    ap.add_argument("--key", default="")
    ap.add_argument("--key-name", default="MRDAY_KEY")
    ap.add_argument("--domains", default="office-ppt")
    ap.add_argument("--topics", default="")
    ap.add_argument("--top-k", type=int, default=50)
    ap.add_argument("--from-file", default="", help="离线：从本地 md/json 抽取，不联网")
    ap.add_argument("--out", default="harvest.json")
    ap.add_argument("--download", action="store_true")
    ap.add_argument("--dry-run", action="store_true")
    ap.add_argument("--dest", default="product/reference/office-templates")
    ap.add_argument("--workers", type=int, default=5)
    ap.add_argument("--sleep", type=float, default=0.4)
    args = ap.parse_args(argv)

    # 离线自检
    if args.from_file:
        raw = open(args.from_file, encoding="utf-8", errors="replace").read()
        items = extract(raw)
        print(f"[from-file] 抽出 {len(items)} 个模板（按文件名去重）")
        for it in items[:40]:
            print(f"  {it['name']}  ->  {it['download'][:70]}...")
        json.dump({"source": args.from_file, "count": len(items), "items": items},
                  open(args.out, "w", encoding="utf-8"), ensure_ascii=False, indent=1)
        print(f"[from-file] 写入 {args.out}")
        return 0

    key = get_key(args)
    if not key:
        print("缺少凭据：把有会员权限的 MRDAY key 存进密钥库（名 MRDAY_KEY），或设 MRDAY_API_KEY。\n"
              '  security add-generic-password -U -s "Mr. Day One 密钥库" -a MRDAY_KEY -w', file=sys.stderr)
        return 2

    topics = _load_topics(args.topics)
    domains = [d.strip() for d in args.domains.split(",") if d.strip()]
    print(f"[harvest] {len(topics)} 主题 × {len(domains)} 域，top_k={args.top_k}")

    found: dict[str, dict] = {}
    http_seen = {}
    for domain in domains:
        for q in topics:
            st, body = search(args.base, key, domain, q, args.top_k)
            http_seen[st] = http_seen.get(st, 0) + 1
            if st == "200":
                for it in extract(body):
                    found[it["name"]] = it  # 后到覆盖，取最新签名
            elif st in ("401", "403"):
                print(f"  ! {domain}/{q} -> HTTP {st}（凭据无效/无会员）: {body[:120]}", file=sys.stderr)
            time.sleep(args.sleep)
        print(f"  域 {domain} 完成，累计 {len(found)} 个模板", file=sys.stderr)

    items = list(found.values())
    json.dump({"base": args.base, "domains": domains, "http": http_seen,
               "count": len(items), "items": items},
              open(args.out, "w", encoding="utf-8"), ensure_ascii=False, indent=1)
    print(f"[harvest] 共 {len(items)} 个唯一模板，写入 {args.out}  HTTP分布={http_seen}")

    if args.dry_run or not args.download:
        return 0

    # 下载（签名 URL 直接 GET，无需 SK）
    existing = set()
    for dp, _, fs in os.walk(args.dest):
        for f in fs:
            if f.endswith(".pptx"):
                existing.add(f)
    todo = [it for it in items if it["name"] not in existing]
    print(f"[download] 待下 {len(todo)}（已存在跳过 {len(items)-len(todo)}）")

    ok = fail = 0
    def work(it):
        dest = os.path.join(args.dest, classify(it["name"]), it["name"])
        good, info = curl_download(it["download"], dest)
        return it["name"], good, info
    with ThreadPoolExecutor(max_workers=args.workers) as ex:
        futs = [ex.submit(work, it) for it in todo]
        for fu in as_completed(futs):
            name, good, info = fu.result()
            if good:
                ok += 1
            else:
                fail += 1
                print(f"  FAIL {name}: {info}", file=sys.stderr)
    print(f"[download] 成功 {ok}  失败 {fail}  -> {args.dest}")
    return 0 if fail == 0 else 1


if __name__ == "__main__":
    sys.exit(main())

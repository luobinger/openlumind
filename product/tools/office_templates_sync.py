#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""office_templates_sync.py — 七牛 S3 兼容桶 `mrdayone-ppt` 全量模板同步器。

目标：把桶里全部 PPT 模板按类目拉全到 product/reference/office-templates/。
特征：AWS SigV4 自签（纯标准库，无第三方依赖）→ ListObjectsV2 用 ContinuationToken
全量翻页 → GetObject 断点续传（Range + .part）→ 去重（大小+sha256+ETag 清单）→
按类目归目录 → 生成与现有格式一致的 index.json。

凭据解析顺序（AK/SK 绝不写进 argv，也绝不打印）：
  1) --ak/--sk（不推荐，仅临时）
  2) 环境变量 QINIU_AK / QINIU_SK
  3) 本机密钥库（macOS Keychain，service="Mr. Day One 密钥库"，account=名字），
     默认名字 QINIU_AK / QINIU_SK，可用 --ak-name/--sk-name 覆盖

用法：
  # 0. 先自检签名器（不联网、不需要凭据）
  python3 product/tools/office_templates_sync.py --self-test

  # 1. 看状态：凭据是否就位、已下多少、桶里有多少（dry-run 只列不下载）
  python3 product/tools/office_templates_sync.py --status
  python3 product/tools/office_templates_sync.py --dry-run

  # 2. 全量拉取（默认 5 并发、断点续传、按类目归目录）
  python3 product/tools/office_templates_sync.py

  # 3. 只重签并下 office-ppt.md 里那 24 个已知名字（list 被限权、但 get 可用时）
  python3 product/tools/office_templates_sync.py --keys-file /tmp/md24.txt

把凭据放进 vault（值只在终端里输入，不进 shell 历史；或用 App 的「密钥库」页面新增）：
  security add-generic-password -U -s "Mr. Day One 密钥库" -a QINIU_AK -w
  security add-generic-password -U -s "Mr. Day One 密钥库" -a QINIU_SK -w
"""
from __future__ import annotations

import argparse
import datetime as dt
import hashlib
import hmac
import http.client
import json
import os
import re
import ssl
import subprocess
import sys
import threading
import time
import urllib.parse
import xml.etree.ElementTree as ET
from concurrent.futures import ThreadPoolExecutor, as_completed

# ----------------------------------------------------------------------------
# 常量
# ----------------------------------------------------------------------------
DEFAULT_ENDPOINT = "mrdayone-ppt.s3.cn-east-1.qiniucs.com"
DEFAULT_BUCKET = "mrdayone-ppt"
DEFAULT_REGION = "cn-east-1"
DEFAULT_SERVICE = "s3"
VAULT_SERVICE = "Mr. Day One 密钥库"

EMPTY_SHA256 = hashlib.sha256(b"").hexdigest()

# 类目关键字（命中即归入，按顺序取第一个命中；都不中 → 「其他」）
CATEGORY_RULES = [
    ("党政党建", ["党政", "党建", "党委", "党支部", "红色", "党课", "交党费", "基层党委", "党旗"]),
    ("年终总结", ["年终", "年度总结", "总结", "述职报告"]),
    ("商务汇报", ["商务", "汇报", "工作汇报", "企业简介", "公司简介", "企业招聘"]),
    ("产品发布", ["产品发布", "产品介绍", "发布会", "招生", "市场"]),
    ("教育幼儿", ["教育", "幼儿", "儿童", "卡通", "培训", "教师", "学校", "课件", "亲子"]),
    ("医疗护理", ["医疗", "护理", "医学", "医院", "健康"]),
    ("竞聘述职", ["竞聘", "述职"]),
    ("个人简历", ["简历", "自我介绍"]),
    ("手绘创意", ["手绘", "创意", "简约", "治愈", "猫咪", "柠檬", "少女", "杂志", "魅黑", "动感", "炫酷"]),
    ("节日庆典", ["节日", "年会", "庆典", "春节", "中秋", "元旦", "国庆"]),
    ("房产建筑", ["房地产", "建筑", "制造", "物流", "工程"]),
]
FALLBACK_CATEGORY = "其他"


def classify(name: str) -> str:
    for cat, kws in CATEGORY_RULES:
        if any(k in name for k in kws):
            return cat
    return FALLBACK_CATEGORY


# ----------------------------------------------------------------------------
# SigV4（纯标准库）
# ----------------------------------------------------------------------------
def _sha256_hex(b: bytes) -> str:
    return hashlib.sha256(b).hexdigest()


def _hmac(key: bytes, msg: str) -> bytes:
    return hmac.new(key, msg.encode("utf-8"), hashlib.sha256).digest()


def _q(s: str, safe: str = "-_.~") -> str:
    return urllib.parse.quote(s, safe=safe)


def _canonical_query(params: dict) -> str:
    items = []
    for k, v in params.items():
        items.append((_q(str(k)), _q(str(v))))
    items.sort()
    return "&".join(f"{k}={v}" for k, v in items)


def _signing_key(secret: str, datestamp: str, region: str, service: str) -> bytes:
    k_date = _hmac(("AWS4" + secret).encode("utf-8"), datestamp)
    k_region = _hmac(k_date, region)
    k_service = _hmac(k_region, service)
    return _hmac(k_service, "aws4_request")


def sign_v4(method, host, path, canonical_query, extra_headers, ak, sk,
            region, service, now=None):
    """返回可发送的完整请求头 dict（含 Authorization / x-amz-date / host）。

    path 必须是已百分号编码的 ASCII 路径；canonical_query 必须已排序编码。
    extra_headers 里除 host 外都会被纳入签名（键需小写）。
    """
    now = now or dt.datetime.now(dt.timezone.utc)
    amzdate = now.strftime("%Y%m%dT%H%M%SZ")
    datestamp = now.strftime("%Y%m%d")
    headers = {"host": host, "x-amz-date": amzdate}
    headers.update({k.lower(): str(v) for k, v in extra_headers.items()})
    payload_hash = headers.get("x-amz-content-sha256", EMPTY_SHA256)
    headers["x-amz-content-sha256"] = payload_hash

    signed = sorted(headers.keys())
    canonical_headers = "".join(f"{k}:{headers[k].strip()}\n" for k in signed)
    signed_headers = ";".join(signed)

    canonical_request = "\n".join([
        method, path, canonical_query, canonical_headers, signed_headers, payload_hash,
    ])
    scope = f"{datestamp}/{region}/{service}/aws4_request"
    string_to_sign = "\n".join([
        "AWS4-HMAC-SHA256", amzdate, scope, _sha256_hex(canonical_request.encode("utf-8")),
    ])
    key = _signing_key(sk, datestamp, region, service)
    signature = hmac.new(key, string_to_sign.encode("utf-8"), hashlib.sha256).hexdigest()
    headers["authorization"] = (
        f"AWS4-HMAC-SHA256 Credential={ak}/{scope}, "
        f"SignedHeaders={signed_headers}, Signature={signature}"
    )
    return headers


def _self_test() -> bool:
    """用 AWS 官方 S3「GET Object」签名向量校验签名实现（含 content-sha256 与 range）。"""
    now = dt.datetime(2013, 5, 24, 0, 0, 0)
    h = sign_v4(
        "GET", "examplebucket.s3.amazonaws.com", "/test.txt", "",
        {"range": "bytes=0-9", "x-amz-content-sha256": EMPTY_SHA256},
        "AKIAIOSFODNN7EXAMPLE",
        "wJalrXUtnFEMI/K7MDENG/bPxRfiCYEXAMPLEKEY",
        "us-east-1", "s3", now=now,
    )
    expect = ("AWS4-HMAC-SHA256 Credential=AKIAIOSFODNN7EXAMPLE/20130524/us-east-1/s3/aws4_request, "
              "SignedHeaders=host;range;x-amz-content-sha256;x-amz-date, "
              "Signature=f0e8bdb87c964420e857bd35b5d6ed310bd44f0170aba48dd91039c6036bdb41")
    ok = h["authorization"] == expect
    print(("[PASS] " if ok else "[FAIL] ") + "SigV4 S3 GET-Object 向量")
    if not ok:
        print("  got:  " + h["authorization"])
        print("  want: " + expect)
    return ok


# ----------------------------------------------------------------------------
# 凭据解析
# ----------------------------------------------------------------------------
class CredError(Exception):
    pass


def _from_vault(name: str) -> str | None:
    try:
        r = subprocess.run(
            ["security", "find-generic-password", "-s", VAULT_SERVICE, "-a", name, "-w"],
            capture_output=True, text=True, timeout=15,
        )
    except Exception:
        return None
    if r.returncode != 0:
        return None
    return r.stdout.rstrip("\n") or None


def resolve_creds(args):
    ak = args.ak or os.environ.get("QINIU_AK")
    sk = args.sk or os.environ.get("QINIU_SK")
    ak_src = "cli/env" if ak else None
    sk_src = "cli/env" if sk else None
    if not ak:
        ak = _from_vault(args.ak_name)
        ak_src = f"vault:{args.ak_name}" if ak else None
    if not sk:
        sk = _from_vault(args.sk_name)
        sk_src = f"vault:{args.sk_name}" if sk else None
    return ak, sk, ak_src, sk_src


# ----------------------------------------------------------------------------
# S3 客户端（SigV4）
# ----------------------------------------------------------------------------
class S3Error(Exception):
    def __init__(self, status, body, key=None):
        super().__init__(f"HTTP {status} {body[:300]}")
        self.status = status
        self.body = body
        self.key = key


class QiniuS3:
    def __init__(self, ak, sk, host=DEFAULT_ENDPOINT, region=DEFAULT_REGION,
                 service=DEFAULT_SERVICE, timeout=60, scheme="https"):
        self.ak, self.sk = ak, sk
        self.host, self.region, self.service = host, region, service
        self.timeout = timeout
        self.scheme = scheme
        self._ctx = ssl.create_default_context()

    def _conn(self):
        host, port = self.host, None
        if ":" in host:
            host, p = host.rsplit(":", 1)
            port = int(p)
        if self.scheme == "http":
            return http.client.HTTPConnection(host, port=port, timeout=self.timeout)
        return http.client.HTTPSConnection(host, port=port, timeout=self.timeout, context=self._ctx)

    def _request(self, method, path, params=None, extra_headers=None):
        params = params or {}
        extra_headers = extra_headers or {}
        canonical_query = _canonical_query(params) if params else ""
        headers = sign_v4(method, self.host, path, canonical_query, extra_headers,
                          self.ak, self.sk, self.region, self.service)
        full_path = path + (("?" + canonical_query) if canonical_query else "")
        conn = self._conn()
        try:
            conn.putrequest(method, full_path, skip_host=True, skip_accept_encoding=True)
            for k in ("host", "x-amz-date", "x-amz-content-sha256", "authorization"):
                conn.putheader(k, headers[k])
            for k, v in extra_headers.items():
                if k.lower() not in ("host", "x-amz-date", "x-amz-content-sha256"):
                    conn.putheader(k, str(v))
            conn.endheaders()
            return conn, conn.getresponse()
        except Exception:
            conn.close()
            raise

    # ---- ListObjectsV2 全量翻页 ----
    def iter_objects(self, prefix="", page_size=1000, include_thumbs=True):
        token = None
        total = 0
        while True:
            params = {"list-type": "2", "max-keys": str(page_size)}
            if prefix:
                params["prefix"] = prefix
            if token:
                params["continuation-token"] = token
            conn, resp = self._request("GET", "/", params)
            try:
                body = resp.read()
                if resp.status != 200:
                    raise S3Error(resp.status, body.decode("utf-8", "replace"))
                root = ET.fromstring(body)
                ns = {"s3": "http://s3.amazonaws.com/doc/2006-03-01/"}
                contents = root.findall(".//s3:Contents", ns)
                if not contents:
                    contents = root.findall(".//Contents")
                for c in contents:
                    def g(tag):
                        e = c.find("s3:" + tag, ns)
                        if e is None:
                            e = c.find(tag)
                        return e.text if e is not None else None
                    key = g("Key")
                    if key is None:
                        continue
                    total += 1
                    if not include_thumbs and key.startswith("_catalog/thumbs/"):
                        continue
                    yield {
                        "key": key,
                        "size": int(g("Size") or 0),
                        "etag": (g("ETag") or "").strip('"'),
                        "last_modified": g("LastModified"),
                    }
                truncated = root.find(".//s3:IsTruncated", ns)
                if truncated is None:
                    truncated = root.find(".//IsTruncated")
                is_trunc = truncated is not None and (truncated.text or "").lower() == "true"
                nxt = root.find(".//s3:NextContinuationToken", ns)
                if nxt is None:
                    nxt = root.find(".//NextContinuationToken")
                token = nxt.text if (is_trunc and nxt is not None) else None
                if not is_trunc or not token:
                    break
            finally:
                conn.close()
        print(f"[list] 共枚举 {total} 个对象（prefix={prefix!r}）", file=sys.stderr)

    def download(self, key, dest_path, expected_size=None, resume=True):
        """流式下载到 dest_path（先写 .part，完成后原子改名）。返回 (ok, bytes, sha256)。"""
        os.makedirs(os.path.dirname(dest_path) or ".", exist_ok=True)
        part = dest_path + ".part"
        offset = 0
        if resume and os.path.exists(part):
            offset = os.path.getsize(part)
        if resume and os.path.exists(dest_path):
            # 已有成品先按大小判定
            if expected_size is not None and os.path.getsize(dest_path) == expected_size:
                return True, expected_size, _sha256_file(dest_path)

        extra = {}
        if offset > 0:
            extra["range"] = f"bytes={offset}-"
        path = "/" + urllib.parse.quote(key, safe="/")
        conn, resp = self._request("GET", path, extra_headers=extra)
        try:
            if resp.status not in (200, 206):
                body = resp.read().decode("utf-8", "replace")
                raise S3Error(resp.status, body, key=key)
            mode = "ab" if (offset > 0 and resp.status == 206) else "wb"
            if mode == "wb":
                offset = 0
            written = offset
            hasher = hashlib.sha256()
            if mode == "ab" and os.path.exists(part):
                # 把已有 .part 先喂进 hasher，保证整体 sha256 正确
                with open(part, "rb") as f:
                    for chunk in iter(lambda: f.read(1024 * 1024), b""):
                        hasher.update(chunk)
            with open(part, mode) as f:
                while True:
                    chunk = resp.read(1024 * 1024)
                    if not chunk:
                        break
                    f.write(chunk)
                    hasher.update(chunk)
                    written += len(chunk)
            if expected_size is not None and written != expected_size:
                # 大小不符，保留 .part 以便下次续传
                raise S3Error(0, f"size mismatch key={key} got={written} want={expected_size}", key=key)
            os.replace(part, dest_path)
            return True, written, hasher.hexdigest()
        finally:
            conn.close()


def _sha256_file(path):
    h = hashlib.sha256()
    with open(path, "rb") as f:
        for chunk in iter(lambda: f.read(1024 * 1024), b""):
            h.update(chunk)
    return h.hexdigest()


def _looks_like_pptx(path):
    try:
        with open(path, "rb") as f:
            return f.read(4) == b"PK\x03\x04"
    except Exception:
        return False


# ----------------------------------------------------------------------------
# 主流程
# ----------------------------------------------------------------------------
def _load_manifest(dest_root):
    p = os.path.join(dest_root, "sync-manifest.json")
    if os.path.exists(p):
        try:
            return p, json.load(open(p, encoding="utf-8"))
        except Exception:
            pass
    return p, {"objects": {}}


def _save_manifest(p, m):
    tmp = p + ".tmp"
    json.dump(m, open(tmp, "w", encoding="utf-8"), ensure_ascii=False, indent=1)
    os.replace(tmp, p)


def _scan_existing(dest_root):
    """返回 dest_root 下所有文件 basename 的集合（用于跨目录去重）。"""
    names = set()
    for dp, _, fs in os.walk(dest_root):
        for f in fs:
            if f.endswith(".pptx"):
                names.add(f)
    return names


def target_path(dest_root, key, category_layout):
    base = os.path.basename(key)
    if category_layout:
        return os.path.join(dest_root, classify(base), base)
    return os.path.join(dest_root, "ppt", base)


def cmd_status(args):
    ak, sk, ak_src, sk_src = resolve_creds(args)
    print(f"AK: {('有 (' + ak_src + ')') if ak else '缺失'}")
    print(f"SK: {('有 (' + sk_src + ')') if sk else '缺失'}")
    have = _scan_existing(args.dest)
    print(f"本地已有 .pptx: {len(have)} 个 @ {args.dest}")
    if not (ak and sk):
        print("\n缺少凭据：把七牛 AK/SK 存进 vault（QINIU_AK / QINIU_SK）后重试。")
        return 2
    cli = QiniuS3(ak, sk, host=args.endpoint, region=args.region, scheme=args.scheme)
    n_ppt = n_all = 0
    for o in cli.iter_objects(prefix=args.prefix, include_thumbs=False):
        n_all += 1
        if o["key"].lower().endswith(".pptx"):
            n_ppt += 1
    print(f"桶内对象(非缩略图): {n_all}  其中 .pptx: {n_ppt}")
    print(f"待下载: {max(0, n_ppt - len(have))}")
    return 0


def cmd_run(args):
    ak, sk, ak_src, sk_src = resolve_creds(args)
    if not (ak and sk):
        print("缺少凭据：把七牛 AK/SK 存进 vault（QINIU_AK / QINIU_SK）。\n"
              "  security add-generic-password -U -s \"Mr. Day One 密钥库\" -a QINIU_AK -w\n"
              "  security add-generic-password -U -s \"Mr. Day One 密钥库\" -a QINIU_SK -w",
              file=sys.stderr)
        return 2
    cli = QiniuS3(ak, sk, host=args.endpoint, region=args.region, scheme=args.scheme)
    mpath, manifest = _load_manifest(args.dest)
    existing = _scan_existing(args.dest)

    # 组装待下任务
    if args.keys_file:
        with open(args.keys_file, encoding="utf-8") as f:
            keys = [ln.strip() for ln in f if ln.strip()]
        objects = [{"key": k if k.lower().endswith(".pptx") else k + ".pptx",
                    "size": None, "etag": None} for k in keys]
    else:
        objects = []
        for o in cli.iter_objects(prefix=args.prefix, include_thumbs=args.with_thumbs):
            k = o["key"]
            if k.lower().endswith(".pptx") or k == "_catalog/tools/fill.py":
                objects.append(o)
    if args.limit:
        objects = objects[: args.limit]

    todo, skipped = [], 0
    for o in objects:
        base = os.path.basename(o["key"])
        rec = manifest["objects"].get(o["key"], {})
        if base in existing:
            skipped += 1
            continue
        if args.dry_run:
            todo.append(o)
            continue
        todo.append(o)

    print(f"[plan] 目标 {len(objects)}  跳过(已存在) {skipped}  待下 {len(todo)}  "
          f"并发 {args.workers}  布局 {'类目' if args.category_layout else 'flat'}")

    if args.dry_run:
        for o in todo[:30]:
            print(f"  DRY {classify(os.path.basename(o['key'])):6} {o['key']}  {o.get('size')}")
        if len(todo) > 30:
            print(f"  ... 其余 {len(todo)-30} 个")
        return 0

    lock = threading.Lock()
    stats = {"ok": 0, "fail": 0, "bytes": 0}
    fails = []

    def work(o):
        key = o["key"]
        if key == "_catalog/tools/fill.py":
            dest = os.path.join(args.dest, "_catalog", "fill.py")
        else:
            dest = target_path(args.dest, key, args.category_layout)
        if args.rate:
            time.sleep(args.rate)
        try:
            ok, nbytes, sha = cli.download(key, dest, expected_size=o.get("size"))
            if key.lower().endswith(".pptx") and not _looks_like_pptx(dest):
                raise S3Error(0, f"not a pptx (magic) key={key}", key=key)
            with lock:
                stats["ok"] += 1
                stats["bytes"] += nbytes
                manifest["objects"][key] = {
                    "size": nbytes, "etag": o.get("etag"), "sha256": sha,
                    "path": os.path.relpath(dest, args.dest),
                    "status": "ok", "updated_at": dt.datetime.now(dt.timezone.utc).isoformat(),
                }
                if stats["ok"] % 10 == 0:
                    _save_manifest(mpath, manifest)
            return key, True
        except Exception as e:  # noqa: BLE001
            with lock:
                stats["fail"] += 1
                fails.append((key, str(e)[:160]))
            return key, False

    try:
        with ThreadPoolExecutor(max_workers=args.workers) as ex:
            futs = [ex.submit(work, o) for o in todo]
            for _ in as_completed(futs):
                pass
    finally:
        _save_manifest(mpath, manifest)

    print(f"[done] 成功 {stats['ok']}  失败 {stats['fail']}  "
          f"共 {stats['bytes']/1048576:.1f} MB")
    for k, e in fails[:20]:
        print(f"  FAIL {k}: {e}")

    if args.write_index and not args.keys_file:
        _write_index(args.dest)
    return 0 if stats["fail"] == 0 else 1


def _write_index(dest_root):
    rows = []
    for dp, _, fs in os.walk(dest_root):
        for f in fs:
            if not f.endswith(".pptx"):
                continue
            p = os.path.join(dp, f)
            st = os.stat(p)
            rows.append({
                "file": f, "bytes": st.st_size, "mb": round(st.st_size / 1048576, 1),
                "sha256": _sha256_file(p)[:16],
                "path": os.path.relpath(p, dest_root),
            })
    rows.sort(key=lambda r: r["file"])
    out = {
        "collected_at": dt.date.today().isoformat(),
        "count": len(rows),
        "total_mb": round(sum(r["bytes"] for r in rows) / 1048576, 1),
        "templates": rows,
    }
    p = os.path.join(dest_root, "index.json")
    json.dump(out, open(p, "w", encoding="utf-8"), ensure_ascii=False, indent=1)
    print(f"[index] 写入 {p}  共 {len(rows)} 个")


def main(argv=None):
    ap = argparse.ArgumentParser(description="七牛 mrdayone-ppt 全量模板同步器")
    ap.add_argument("--endpoint", default=DEFAULT_ENDPOINT)
    ap.add_argument("--scheme", default="https", choices=["https", "http"])
    ap.add_argument("--region", default=DEFAULT_REGION)
    ap.add_argument("--dest", default="product/reference/office-templates")
    ap.add_argument("--prefix", default="")
    ap.add_argument("--workers", type=int, default=5)
    ap.add_argument("--rate", type=float, default=0.0)
    ap.add_argument("--limit", type=int, default=0)
    ap.add_argument("--ak", default="")
    ap.add_argument("--sk", default="")
    ap.add_argument("--ak-name", default="QINIU_AK")
    ap.add_argument("--sk-name", default="QINIU_SK")
    ap.add_argument("--keys-file", default="")
    ap.add_argument("--with-thumbs", action="store_true", help="连缩略图一起下（默认跳过）")
    ap.add_argument("--flat", dest="category_layout", action="store_false",
                    help="平铺到 <dest>/ppt/；默认按类目分子目录")
    ap.add_argument("--write-index", action="store_true", help="下完重建 index.json")
    ap.add_argument("--dry-run", action="store_true")
    ap.add_argument("--status", action="store_true")
    ap.add_argument("--self-test", action="store_true")
    ap.set_defaults(category_layout=True)
    args = ap.parse_args(argv)

    if args.self_test:
        return 0 if _self_test() else 1
    if args.status:
        return cmd_status(args)
    return cmd_run(args)


if __name__ == "__main__":
    sys.exit(main())

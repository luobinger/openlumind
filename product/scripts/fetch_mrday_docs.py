#!/usr/bin/env python3
"""Pull the Mr. Day One public docs (the product manual = cloud `mrdayone` knowledge domain).

Why: the cloud knowledge base's `mrdayone` domain (120 topics, en+zh) is the only
substantial content the replica is missing, and `/api/knowledge/search` only returns
20 chunks/query and is language-mixed. The docs site `https://mrday.one` is the same
manual, SSR-rendered, fully enumerable via `sitemap.xml` — a clean direct export.

Output: design/casebook/cloud_content/docs/<lang>/<slug>.md (+ index.json).
Only the requested languages (default: en, zh-CN). Read-only public pages.

Usage: python3 product/scripts/fetch_mrday_docs.py [--langs en,zh-CN] [--out DIR]
"""
from __future__ import annotations
import argparse, html, json, os, re, sys, time, urllib.request

SITEMAP = "https://mrday.one/sitemap.xml"

def fetch(url, retries=4, timeout=25):
    for i in range(retries):
        try:
            req = urllib.request.Request(url, headers={"User-Agent": "curl/8", "Accept": "text/html"})
            with urllib.request.urlopen(req, timeout=timeout) as r:
                return r.status, r.read()
        except urllib.error.HTTPError as e:
            if e.code in (429, 503):
                time.sleep(2 * (i + 1)); continue
            return e.code, b""
        except Exception:
            time.sleep(1.5 * (i + 1))
    return None, b""

def extract_md(h: str) -> str:
    am = re.search(r"<article[\s\S]*?</article>", h)
    if am:
        seg = am.group(0)
    else:
        mm = re.search(r"<main[\s\S]*?</main>", h)
        seg = mm.group(0) if mm else h
    seg = re.sub(r"<(script|style|nav|svg|aside)[\s\S]*?</\1>", " ", seg)
    seg = re.sub(r"<pre[^>]*>\s*<code[^>]*>([\s\S]*?)</code>\s*</pre>",
                 lambda m: "\n```\n" + html.unescape(re.sub(r"<[^>]+>", "", m.group(1))).strip() + "\n```\n", seg)
    seg = re.sub(r"<pre[^>]*>([\s\S]*?)</pre>",
                 lambda m: "\n```\n" + html.unescape(re.sub(r"<[^>]+>", "", m.group(1))).strip() + "\n```\n", seg)
    for n in range(6, 0, -1):
        seg = re.sub(r"<h%d[^>]*>([\s\S]*?)</h%d>" % (n, n),
                     lambda m: "\n" + "#" * n + " " + re.sub(r"<[^>]+>", "", m.group(1)).strip() + "\n", seg)
    seg = re.sub(r"<li[^>]*>([\s\S]*?)</li>", lambda m: "- " + re.sub(r"<[^>]+>", "", m.group(1)).strip() + "\n", seg)
    seg = re.sub(r'<a [^>]*href="([^"]+)"[^>]*>([\s\S]*?)</a>',
                 lambda m: "[" + re.sub(r"<[^>]+>", "", m.group(2)).strip() + "](" + m.group(1) + ")", seg)
    seg = re.sub(r'<img [^>]*src="([^"]+)"[^>]*>', lambda m: "![](" + m.group(1) + ")", seg)
    seg = re.sub(r"<strong[^>]*>([\s\S]*?)</strong>", lambda m: "**" + re.sub(r"<[^>]+>", "", m.group(1)).strip() + "**", seg)
    seg = re.sub(r"<code[^>]*>([\s\S]*?)</code>", lambda m: "`" + html.unescape(re.sub(r"<[^>]+>", "", m.group(1))).strip() + "`", seg)
    seg = re.sub(r"</p>", "\n\n", seg)
    seg = re.sub(r"<br\s*/?>", "\n", seg)
    txt = html.unescape(re.sub(r"<[^>]+>", "", seg))
    txt = re.sub(r"[ \t]+\n", "\n", txt)
    txt = re.sub(r"\n{3,}", "\n\n", txt).strip()
    return txt

def docs_urls(langs):
    st, body = fetch(SITEMAP)
    locs = re.findall(r"<loc>([^<]+)</loc>", body.decode("utf-8", "ignore"))
    out = []
    for u in locs:
        m = re.search(r"https://mrday\.one/([^/]+)/docs/([^/?#]+)$", u)
        if m and m.group(1) in langs:
            out.append((m.group(1), m.group(2), u))
    return out

def main(argv=None):
    ap = argparse.ArgumentParser()
    ap.add_argument("--langs", default="en,zh-CN")
    ap.add_argument("--out", default=os.path.join(os.path.dirname(os.path.abspath(__file__)), "..", "..", "design", "casebook", "cloud_content", "docs"))
    args = ap.parse_args(argv)
    langs = [x.strip() for x in args.langs.split(",") if x.strip()]
    outdir = os.path.abspath(args.out)
    urls = docs_urls(langs)
    print(f"docs urls for {langs}: {len(urls)}")
    index = []
    for lang, slug, url in sorted(urls):
        st, body = fetch(url)
        h = body.decode("utf-8", "ignore")
        md = extract_md(h) if st == 200 else ""
        d = os.path.join(outdir, lang)
        os.makedirs(d, exist_ok=True)
        if md:
            open(os.path.join(d, slug + ".md"), "w", encoding="utf-8").write(md + "\n")
        index.append({"lang": lang, "slug": slug, "url": url, "http": st, "md_bytes": len(md.encode())})
        print(f"  {st} {lang:6} {slug:24} {len(md.encode()):>6}B")
        time.sleep(0.2)
    os.makedirs(outdir, exist_ok=True)
    json.dump(index, open(os.path.join(outdir, "index.json"), "w", encoding="utf-8"), ensure_ascii=False, indent=1)
    ok = sum(1 for r in index if r["md_bytes"] > 0)
    total = sum(r["md_bytes"] for r in index)
    print(f"\n{ok}/{len(index)} pages, total {total/1024:.1f} KiB -> {outdir}")
    return 0 if ok else 1

if __name__ == "__main__":
    raise SystemExit(main())

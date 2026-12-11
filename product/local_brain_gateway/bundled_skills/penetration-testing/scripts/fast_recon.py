#!/usr/bin/env python3
"""
fast_recon.py — 15-second concurrent surface & API reconnaissance for penetration-testing.

Zero third-party hard dependencies (runs on bare Python 3.9+ stdlib immediately, even while
skill-runtime background pip packages are still installing).

Capabilities:
  1. HTTP/TLS header & CORS preflight inspection (exposes custom auth headers like X-Admin-Key).
  2. CT log (crt.sh) + high-value subdomain DNS/HTTP liveness probing (skipped automatically on IPs/localhost).
  3. SPA & OSS gateway fingerprinting (Vite, Next.js, Nuxt, Webpack, New-API/One-API, Grafana, Keycloak, etc.).
  4. First-screen JS bundle entry pulling (up to 6 chunks concurrently) to extract hardcoded baseURLs,
     API prefixes, privilege keys, and verified SourceMap v3 leaks (filters SPA HTML 200 fallbacks).
  5. High-signal metadata endpoint probing (/api/status, /openapi.json, /actuator/health, /graphql, /.env)
     with strict SPA fallback deduplication.
  6. Emits structured JSON + an immediate `attack_surfaces` split plan for `run_subagent(role="security")`.
"""
from __future__ import annotations

import argparse
import concurrent.futures
import ipaddress
import json
import os
import re
import socket
import ssl
import sys
import time
import urllib.error
import urllib.parse
import urllib.request
from typing import Any

UA = (
    "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) "
    "AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36"
)

COMMON_SUBDOMAINS = [
    "api", "admin", "console", "manage", "panel", "dashboard",
    "aggregation", "gateway", "relay", "auth", "sso", "id",
    "dev", "staging", "test", "beta", "internal", "docs",
]

METADATA_PROBES = [
    ("/api/status", "json"),
    ("/api/config", "json"),
    ("/openapi.json", "json"),
    ("/v3/api-docs", "json"),
    ("/actuator/health", "json"),
    ("/.well-known/openid-configuration", "json"),
    ("/.env", "env"),
]

SCRIPT_SRC_RE = re.compile(
    r"""<(?:script[^>]+src|link[^>]+rel=["']modulepreload["'][^>]+href)=["']([^"']+\.m?js(?:\?[^"']*)?)["']""",
    re.IGNORECASE,
)
TITLE_RE = re.compile(r"<title[^>]*>(.*?)</title>", re.IGNORECASE | re.DOTALL)
FULL_URL_RE = re.compile(r"""https?://[a-zA-Z0-9._-]+(?::\d+)?(?:/[a-zA-Z0-9._~:/?#\[\]@!$&'()*+,;=-]*)?""")
API_PATH_RE = re.compile(
    r"""["'`](\/(?:api|v1|v2|v3|admin|manage|internal|auth|oauth|graphql|rpc|console|system|user|role)\/[a-zA-Z0-9_./:-]{2,96})["'`]"""
)
BASE_URL_ASSIGN_RE = re.compile(
    r"""(?:baseURL|API_BASE|API_URL|VITE_API|NEXT_PUBLIC_API|SERVER_URL|BACKEND_URL|axios\.defaults\.baseURL)\s*[:=]\s*["'`]([^"'`]{3,160})["'`]""",
    re.IGNORECASE,
)
CUSTOM_HEADER_RE = re.compile(
    r"""["'`](X-[A-Za-z0-9-]{2,40}|Authorization|[A-Za-z0-9-]+-Token|[A-Za-z0-9-]+-Key|[A-Za-z0-9-]+-Sign)["'`]"""
)

NOISE_HOSTS = {
    "www.w3.org", "w3.org", "reactjs.org", "vuejs.org", "vitejs.dev",
    "nextjs.org", "mozilla.org", "developer.mozilla.org", "github.com",
    "npmjs.com", "npmjs.org", "unpkg.com", "jsdelivr.net", "cdn.jsdelivr.net",
    "cdnjs.cloudflare.com", "fonts.googleapis.com", "fonts.gstatic.com",
    "example.com", "iana.org", "openssl.org",
}


def make_ssl_ctx() -> ssl.SSLContext:
    ctx = ssl.create_default_context()
    ctx.check_hostname = False
    ctx.verify_mode = ssl.CERT_NONE
    return ctx


SSL_CTX = make_ssl_ctx()


class NoRedirectHandler(urllib.request.HTTPRedirectHandler):
    def redirect_request(self, req, fp, code, msg, headers, newurl):
        return None


def safe_urlparse(raw_url: str) -> urllib.parse.ParseResult | None:
    try:
        return urllib.parse.urlparse(raw_url)
    except ValueError:
        return None


def normalize_target(raw: str) -> str:
    s = raw.strip()
    if re.match(r"^https?://", s, re.IGNORECASE):
        return s
    bare = s.split("/")[0]
    if not bare.startswith("[") and bare.count(":") >= 2:
        try:
            ipaddress.ip_address(bare)
            s = f"[{bare}]" + s[len(bare):]
        except ValueError:
            pass
    try:
        split = urllib.parse.urlsplit(f"//{s}")
        host_part = split.hostname or ""
    except ValueError:
        host_part = s.split("/")[0].split(":")[0]
    scheme = "http" if (host_part and is_local_or_ip(host_part)) else "https"
    return f"{scheme}://{s}"


def is_local_or_ip(host: str) -> bool:
    h = host.strip().lower().strip("[]")
    if h in ("localhost", "127.0.0.1", "::1", "0.0.0.0") or h.endswith(".localhost") or h.endswith(".local"):
        return True
    try:
        ipaddress.ip_address(h)
        return True
    except ValueError:
        return False


def registrable_root(host: str) -> str:
    h = host.strip().lower().rstrip(".")
    if is_local_or_ip(h):
        return h
    parts = h.split(".")
    if len(parts) <= 2:
        return h
    two_part_tlds = {"co.uk", "org.uk", "com.cn", "net.cn", "org.cn", "gov.cn", "com.hk", "co.jp", "com.au"}
    if ".".join(parts[-2:]) in two_part_tlds and len(parts) >= 3:
        return ".".join(parts[-3:])
    return ".".join(parts[-2:])


def fetch_http(
    url: str,
    method: str = "GET",
    headers: dict[str, str] | None = None,
    timeout: float = 6.0,
    max_bytes: int = 350_000,
    follow_redirects: bool = True,
) -> dict[str, Any]:
    req_headers = {"User-Agent": UA, "Accept": "*/*"}
    if headers:
        req_headers.update(headers)
    parsed_u = safe_urlparse(url)
    if not parsed_u or not parsed_u.scheme or not parsed_u.netloc:
        return {"ok": False, "url": url, "status": 0, "headers": {}, "body": "", "error": "invalid_url", "elapsed_ms": 0}
    req = urllib.request.Request(url, method=method, headers=req_headers)
    target_host = (parsed_u.hostname or "").lower()
    handlers: list[Any] = [urllib.request.HTTPSHandler(context=SSL_CTX)]
    if target_host in ("127.0.0.1", "localhost", "::1"):
        handlers.insert(0, urllib.request.ProxyHandler({}))
    if not follow_redirects:
        handlers.append(NoRedirectHandler())
    opener = urllib.request.build_opener(*handlers)
    t0 = time.monotonic()
    try:
        with opener.open(req, timeout=timeout) as resp:
            raw = resp.read(max_bytes)
            hdrs = {k.lower(): v for k, v in resp.headers.items()}
            return {
                "ok": True,
                "url": resp.geturl(),
                "status": resp.status,
                "headers": hdrs,
                "body": raw.decode("utf-8", errors="replace"),
                "elapsed_ms": round((time.monotonic() - t0) * 1000),
            }
    except urllib.error.HTTPError as e:
        try:
            raw = e.read(min(max_bytes, 65536))
        except Exception:
            raw = b""
        hdrs = {k.lower(): v for k, v in (e.headers.items() if e.headers else [])}
        return {
            "ok": True,
            "url": e.geturl() or url,
            "status": e.code,
            "headers": hdrs,
            "body": raw.decode("utf-8", errors="replace"),
            "elapsed_ms": round((time.monotonic() - t0) * 1000),
        }
    except Exception as e:
        return {
            "ok": False,
            "url": url,
            "status": 0,
            "headers": {},
            "body": "",
            "error": str(e)[:180],
            "elapsed_ms": round((time.monotonic() - t0) * 1000),
        }


def looks_like_html(headers: dict[str, str], body: str) -> bool:
    ct = headers.get("content-type", "").lower()
    if "text/html" in ct:
        return True
    head = body.lstrip()[:200].lower()
    return head.startswith("<!doctype html") or head.startswith("<html")


def extract_title(body: str) -> str:
    m = TITLE_RE.search(body[:16384])
    if not m:
        return ""
    return re.sub(r"\s+", " ", m.group(1)).strip()[:120]


def fingerprint_surface(
    headers: dict[str, str],
    body: str,
    status_json: dict[str, Any] | None,
    title: str = "",
    js_info: dict[str, Any] | None = None,
) -> list[str]:
    tags: list[str] = []
    srv = headers.get("server", "")
    pwr = headers.get("x-powered-by", "")
    if srv:
        tags.append(f"server:{srv[:40]}")
    if pwr:
        tags.append(f"powered:{pwr[:40]}")
    if "cf-ray" in headers:
        tags.append("cdn:cloudflare")
    low = body[:60000]
    if "__NEXT_DATA__" in low or "/_next/static/" in low or "__next_f" in low:
        tags.append("spa:nextjs")
    if "__NUXT__" in low or "/_nuxt/" in low:
        tags.append("spa:nuxt")
    if 'type="module"' in low and "/assets/index-" in low:
        tags.append("spa:vite")
    elif "webpackJsonp" in low or "webpackChunk" in low:
        tags.append("spa:webpack")
    if status_json and isinstance(status_json, dict):
        data_obj = status_json.get("data") if isinstance(status_json.get("data"), dict) else status_json
        if any(k in data_obj for k in ("system_name", " turnstile_check", "turnstile_check", "github_oauth", "quota_per_unit", "NewAPI", "OneAPI")):
            sys_name = str(data_obj.get("system_name") or "New-API/One-API")
            ver = str(data_obj.get("version") or "unknown")
            tags.append(f"oss:new-api-family({sys_name}@{ver})")
    js_headers = set((js_info or {}).get("custom_headers") or [])
    js_paths = (js_info or {}).get("api_paths") or []
    if not any(t.startswith("oss:") for t in tags):
        if re.search(r"\b(?:AI\s+API\s+Gateway|New\s*API|One\s*API|Sub2API)\b", title, re.IGNORECASE) or (
            "X-Admin-UI-Request" in js_headers and any(p.startswith("/admin/accounts") for p in js_paths)
        ):
            label = title.strip()[:40] or "AI-API-Gateway"
            tags.append(f"oss:ai-api-gateway({label})")
    if "swagger-ui" in low.lower() or '"openapi"' in low.lower():
        tags.append("api:openapi-docs")
    if "grafana" in low.lower() and "window.grafanabootdata" in low.lower():
        tags.append("oss:grafana")
    return tags


def probe_cors_headers(origin_url: str, timeout: float) -> list[str]:
    parsed = safe_urlparse(origin_url)
    if not parsed or not parsed.scheme or not parsed.netloc:
        return []
    base = f"{parsed.scheme}://{parsed.netloc}"
    found: set[str] = set()
    paths = ("/api", "/api/admin", "/api/auth/login")

    def probe_one(path: str) -> list[str]:
        r = fetch_http(
            base + path,
            method="OPTIONS",
            headers={
                "Origin": base,
                "Access-Control-Request-Method": "POST",
                "Access-Control-Request-Headers": "Authorization,Content-Type,X-Admin-Key,X-Api-Key",
            },
            timeout=min(timeout, 2.5),
            max_bytes=4096,
            follow_redirects=False,
        )
        allow_h = r["headers"].get("access-control-allow-headers", "")
        out: list[str] = []
        for item in allow_h.split(","):
            clean = item.strip()
            if clean and clean.lower() not in {"accept", "content-type", "origin", "cache-control", "pragma", "expires"}:
                out.append(clean)
        return out

    with concurrent.futures.ThreadPoolExecutor(max_workers=len(paths)) as ex:
        for items in ex.map(probe_one, paths):
            found.update(items)
    return sorted(found)


def inspect_js_chunks(base_url: str, html_body: str, timeout: float) -> dict[str, Any]:
    srcs = []
    for m in SCRIPT_SRC_RE.finditer(html_body):
        try:
            full = urllib.parse.urljoin(base_url, m.group(1))
        except ValueError:
            continue
        if full not in srcs:
            srcs.append(full)
    srcs = srcs[:6]
    api_paths: set[str] = set()
    base_urls: set[str] = set()
    external_hosts: set[str] = set()
    auth_headers: set[str] = set()
    sourcemaps: list[str] = []

    parsed_self = safe_urlparse(base_url)
    self_host = (parsed_self.hostname or "") if parsed_self else ""
    self_netloc = (parsed_self.netloc or "").lower() if parsed_self else ""

    def pull_one(js_url: str) -> None:
        r = fetch_http(js_url, timeout=timeout, max_bytes=1_200_000)
        if not r["ok"] or r["status"] != 200 or looks_like_html(r["headers"], r["body"]):
            return
        txt = r["body"]
        for m in API_PATH_RE.finditer(txt):
            p = m.group(1)
            if not p.endswith((".png", ".svg", ".css", ".jpg", ".woff", ".ttf")):
                api_paths.add(p)
        for m in BASE_URL_ASSIGN_RE.finditer(txt):
            val = m.group(1).strip()
            if val and not val.startswith("$"):
                base_urls.add(val)
        for m in CUSTOM_HEADER_RE.finditer(txt):
            h = m.group(1)
            if h.lower() not in {"x-requested-with", "x-forwarded-for", "x-real-ip", "x-frame-options", "x-ua-compatible"}:
                auth_headers.add(h)
        self_is_local = is_local_or_ip(self_host) if self_host else False
        for m in FULL_URL_RE.finditer(txt):
            u = m.group(0).rstrip(".,;)'\"`")
            pu = safe_urlparse(u)
            if not pu:
                continue
            host = (pu.hostname or "").lower()
            if not host or pu.netloc.lower() == self_netloc or host in NOISE_HOSTS:
                continue
            if not self_is_local and host in ("localhost", "127.0.0.1", "0.0.0.0"):
                continue
            if not any(host.endswith("." + nh) for nh in NOISE_HOSTS):
                external_hosts.add(f"{pu.scheme}://{pu.netloc}")
        # Check SourceMap exposure without trusting SPA HTML 200 fallbacks
        map_url = js_url.split("?")[0] + ".map"
        mr = fetch_http(map_url, timeout=min(timeout, 3.0), max_bytes=4096)
        if mr["ok"] and mr["status"] == 200 and not looks_like_html(mr["headers"], mr["body"]):
            if '"version"' in mr["body"] and '"sources"' in mr["body"]:
                sourcemaps.append(map_url)

    if srcs:
        with concurrent.futures.ThreadPoolExecutor(max_workers=min(6, len(srcs))) as ex:
            list(ex.map(pull_one, srcs))

    return {
        "chunks_scanned": len(srcs),
        "base_urls": sorted(base_urls)[:15],
        "api_paths": sorted(api_paths)[:40],
        "custom_headers": sorted(auth_headers)[:20],
        "related_origins": sorted(external_hosts)[:20],
        "exposed_sourcemaps": sourcemaps,
    }


def probe_metadata_endpoints(origin: str, timeout: float) -> tuple[list[dict[str, Any]], dict[str, Any] | None]:
    hits: list[dict[str, Any]] = []
    status_json: dict[str, Any] | None = None

    def check_one(item: tuple[str, str]) -> None:
        nonlocal status_json
        path, kind = item
        url = origin.rstrip("/") + path
        r = fetch_http(url, timeout=min(timeout, 3.5), max_bytes=32768, follow_redirects=False)
        if not r["ok"] or r["status"] != 200:
            return
        body = r["body"].strip()
        if not body or looks_like_html(r["headers"], body):
            return
        if kind == "json":
            try:
                parsed = json.loads(body)
            except Exception:
                return
            if not isinstance(parsed, dict):
                return
            if path == "/api/status":
                status_json = parsed
            hits.append({
                "path": path,
                "status": r["status"],
                "keys": list(parsed.keys())[:12],
                "preview": body[:240],
            })
        elif kind == "env":
            if re.search(r"^[A-Z][A-Z0-9_]{2,}\s*=", body, re.MULTILINE) and "<" not in body[:120]:
                hits.append({"path": path, "status": r["status"], "preview": body[:200]})

    with concurrent.futures.ThreadPoolExecutor(max_workers=len(METADATA_PROBES)) as ex:
        list(ex.map(check_one, METADATA_PROBES))

    return hits, status_json


def discover_subdomains(root_domain: str, timeout: float, enable_ct: bool = True) -> list[str]:
    if is_local_or_ip(root_domain):
        return []
    candidates: set[str] = {root_domain, f"www.{root_domain}"}
    for sub in COMMON_SUBDOMAINS:
        candidates.add(f"{sub}.{root_domain}")
    brand = root_domain.split(".")[0].strip().lower()
    if len(brand) >= 2 and brand not in ("www", "api", "app"):
        for sub in (
            f"{brand}admin",
            f"{brand}-admin",
            f"admin-{brand}",
            f"{brand}api",
            f"{brand}-api",
            f"{brand}console",
        ):
            candidates.add(f"{sub}.{root_domain}")

    if enable_ct:
        ct_url = f"https://crt.sh/?q=%25.{urllib.parse.quote(root_domain)}&output=json"
        r = fetch_http(ct_url, timeout=min(timeout, 3.0), max_bytes=600_000)
        if r["ok"] and r["status"] == 200 and r["body"].lstrip().startswith("["):
            try:
                entries = json.loads(r["body"])
                for item in entries[:400]:
                    names = str(item.get("name_value") or "").splitlines()
                    for n in names:
                        clean = n.strip().lower().lstrip("*.")
                        if clean and (clean == root_domain or clean.endswith("." + root_domain)):
                            candidates.add(clean)
            except Exception:
                pass

    # Wildcard / bogus IP filter + DNS resolution check
    wildcard_ips: set[str] = set()
    try:
        bogus = f"nonexistent-probe-94817.{root_domain}"
        for res in socket.getaddrinfo(bogus, 443, type=socket.SOCKS_STREAM if hasattr(socket, "SOCKS_STREAM") else socket.SOCK_STREAM):
            wildcard_ips.add(res[4][0])
    except Exception:
        pass

    live_hosts: list[tuple[str, str]] = []

    def resolve_one(host: str) -> tuple[str, str] | None:
        try:
            infos = socket.getaddrinfo(host, None, type=socket.SOCK_STREAM)
            ips = sorted({x[4][0] for x in infos if x[4]})
            if not ips:
                return None
            if wildcard_ips and set(ips).issubset(wildcard_ips) and host not in (root_domain, f"www.{root_domain}"):
                return None
            return (host, ips[0])
        except Exception:
            return None

    ordered = sorted(candidates)[:44]
    with concurrent.futures.ThreadPoolExecutor(max_workers=20) as ex:
        for res in ex.map(resolve_one, ordered):
            if res:
                live_hosts.append(res)

    return [h for h, _ in live_hosts]


def classify_surface_role(url: str, title: str, tags: list[str], js_info: dict[str, Any]) -> str:
    host = (urllib.parse.urlparse(url).hostname or "").lower()
    joined = " ".join(tags).lower()
    if "oss:" in joined:
        return "oss_gateway_or_panel"
    if any(k in host for k in ("admin", "manage", "console", "panel")) or "admin" in title.lower():
        return "admin_panel"
    if host.startswith("api.") or (not js_info.get("chunks_scanned") and any("server:" in t for t in tags)):
        return "api_backend"
    return "main_web_app"


def inspect_single_origin(origin_url: str, timeout: float) -> dict[str, Any] | None:
    r = fetch_http(origin_url, timeout=timeout)
    if not r["ok"] or r["status"] == 0:
        # Fallback from https to http if needed
        if origin_url.startswith("https://"):
            alt = "http://" + origin_url[len("https://"):]
            r = fetch_http(alt, timeout=min(timeout, 3.5))
        if not r["ok"] or r["status"] == 0:
            return None

    final_url = r["url"] or origin_url
    parsed = urllib.parse.urlparse(final_url)
    origin = f"{parsed.scheme}://{parsed.netloc}"
    title = extract_title(r["body"]) if looks_like_html(r["headers"], r["body"]) else ""

    with concurrent.futures.ThreadPoolExecutor(max_workers=3) as ex:
        f_meta = ex.submit(probe_metadata_endpoints, origin, timeout)
        f_cors = ex.submit(probe_cors_headers, origin, timeout)
        f_js = ex.submit(
            inspect_js_chunks,
            final_url,
            r["body"] if looks_like_html(r["headers"], r["body"]) else "",
            timeout,
        )
        meta_hits, status_json = f_meta.result()
        cors_headers = f_cors.result()
        js_info = f_js.result()

    tags = fingerprint_surface(r["headers"], r["body"], status_json, title=title, js_info=js_info)
    role = classify_surface_role(origin, title, tags, js_info)

    recommended_action = (
        "Check public /api/status version against upstream GitHub advisories/commits (`lookup(source='cve'|'osv')`) and test default/OAuth/webhook auth boundaries."
        if role == "oss_gateway_or_panel"
        else "Open in `browser` + `capture(mode='isolated_browser')` or run `browser(action='api', op='chunk_recon')` to capture live login XHR baseURL & headers in 3s (DO NOT static-grep minified bundles)."
        if role == "admin_panel"
        else "Register/acquire low-privilege user slots (`slot:user_a`, `slot:user_b`) and run `capture(action='auth_matrix')` + cross-endpoint JWT/mass-assignment checks."
    )

    return {
        "origin": origin,
        "final_url": final_url,
        "status": r["status"],
        "title": title,
        "role": role,
        "fingerprints": tags,
        "cors_allowed_headers": cors_headers,
        "metadata_exposures": meta_hits,
        "js_recon": js_info,
        "recommended_next_step": recommended_action,
    }


def run_fast_recon(target: str, extra_urls: list[str], timeout: float = 6.0, enable_ct: bool = True) -> dict[str, Any]:
    t0 = time.monotonic()
    primary_url = normalize_target(target)
    parsed = safe_urlparse(primary_url)
    host = (parsed.hostname or "").lower() if parsed else ""
    scheme = (parsed.scheme or "https") if parsed else "https"
    root_domain = registrable_root(host) if host else ""

    origins_to_check: list[str] = [primary_url]
    for eu in extra_urls:
        nu = normalize_target(eu)
        if nu not in origins_to_check:
            origins_to_check.append(nu)

    discovered_hosts = discover_subdomains(root_domain, timeout=timeout, enable_ct=enable_ct) if root_domain else []
    for dh in discovered_hosts:
        cand = f"{scheme}://{dh}"
        if cand not in origins_to_check and dh != host:
            origins_to_check.append(cand)

    origins_to_check = origins_to_check[:14]
    surfaces: list[dict[str, Any]] = []
    seen_origins: set[str] = set()

    with concurrent.futures.ThreadPoolExecutor(max_workers=min(10, max(1, len(origins_to_check)))) as ex:
        for res in ex.map(lambda u: inspect_single_origin(u, timeout), origins_to_check):
            if res and res["origin"] not in seen_origins:
                seen_origins.add(res["origin"])
                surfaces.append(res)

    # Only actively probe in-scope sibling origins (same registrable domain, or loopback ports when target is local)
    primary_is_local = bool(host and is_local_or_ip(host))
    extra_discovered: list[str] = []
    for surf in list(surfaces):
        for rel in surf.get("js_recon", {}).get("related_origins", []):
            rel_parsed = safe_urlparse(rel)
            rel_host = (rel_parsed.hostname or "").lower() if rel_parsed else ""
            if not rel_host or rel in seen_origins:
                continue
            in_scope = (
                (primary_is_local and is_local_or_ip(rel_host))
                or (bool(root_domain) and not is_local_or_ip(root_domain) and (rel_host == root_domain or rel_host.endswith("." + root_domain)))
            )
            if in_scope:
                extra_discovered.append(rel)
    extra_discovered = list(dict.fromkeys(extra_discovered))[:4]
    if extra_discovered:
        with concurrent.futures.ThreadPoolExecutor(max_workers=len(extra_discovered)) as ex:
            for res in ex.map(lambda u: inspect_single_origin(u, min(timeout, 4.0)), extra_discovered):
                if res and res["origin"] not in seen_origins:
                    seen_origins.add(res["origin"])
                    surfaces.append(res)

    return {
        "target": primary_url,
        "root_domain": root_domain,
        "elapsed_sec": round(time.monotonic() - t0, 2),
        "surface_count": len(surfaces),
        "fanout_recommended": len(surfaces) >= 2,
        "attack_surfaces": surfaces,
    }


def main() -> int:
    ap = argparse.ArgumentParser(description="15-second concurrent surface & API reconnaissance")
    ap.add_argument("target", help="Target URL or domain (e.g. https://target.example or http://127.0.0.1:8080)")
    ap.add_argument("--extra-url", action="append", default=[], help="Additional known origin/URL to include")
    ap.add_argument("--out", default="", help="Optional path to save full JSON report")
    ap.add_argument("--timeout", type=float, default=5.5, help="Per-request timeout in seconds (default: 5.5)")
    ap.add_argument("--no-ct", action="store_true", help="Skip crt.sh certificate transparency query")
    args = ap.parse_args()

    report = run_fast_recon(
        args.target,
        extra_urls=args.extra_url,
        timeout=max(1.5, min(args.timeout, 12.0)),
        enable_ct=not args.no_ct,
    )
    if args.out:
        out_dir = os.path.dirname(os.path.abspath(args.out))
        if out_dir:
            os.makedirs(out_dir, exist_ok=True)
        with open(args.out, "w", encoding="utf-8") as f:
            json.dump(report, f, ensure_ascii=False, indent=2)

    print(f"FAST_RECON_SUMMARY ({report['elapsed_sec']}s · {report['surface_count']} live surfaces):")
    print(json.dumps(report, ensure_ascii=False, indent=2))
    return 0


if __name__ == "__main__":
    sys.exit(main())

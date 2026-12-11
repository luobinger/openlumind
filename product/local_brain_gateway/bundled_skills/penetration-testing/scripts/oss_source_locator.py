#!/usr/bin/env python3
"""
oss_source_locator.py — Black-box to White-box Open-Source / Rebranded Fork Locator & Auditor.

Why this exists:
  Many production targets (like rebranded AI gateways, admin panels, or SaaS portals) are forks
  of open-source projects on GitHub (New-API, One-API, Sub2API, Casdoor, Dify, LiteLLM, FastGPT,
  Directus, Grafana, etc.). Querying CVE databases for a rebranded title ("Ana - AI API Gateway")
  returns zero hits, whereas searching GitHub for high-entropy custom routes extracted from JS
  bundles (e.g. `/admin/accounts/antigravity/oauth/auth-url`, `/admin/affiliates/transfers`,
  `X-Admin-UI-Request`) pinpoints the exact upstream repository or fork within seconds.

Capabilities (zero third-party dependencies, stdlib Python 3.9+):
  1. Extracts high-entropy, non-generic route & header signatures from `fast_recon.json` or CLI args.
  2. Matches known OSS family heuristics AND queries GitHub Code / Repository Search APIs
     (automatically reusing `GITHUB_TOKEN` / `GH_TOKEN` or `gh auth token` when available).
  3. Pulls targeted route/auth/middleware source files via GitHub API (disk-safe: <200 KB, works even
     when free disk is <2 GB) or optional `--shallow-clone`, then runs `business_logic_audit.mjs`
     to output concrete white-box auth bypass, IDOR, TOCTOU race, and webhook verification leads.
"""
from __future__ import annotations

import argparse
import json
import os
import re
import shutil
import subprocess
import sys
import urllib.error
import urllib.parse
import urllib.request
from typing import Any

UA = "OpenLumind-Security-Auditor/1.0"

GENERIC_SEGMENTS = {
    "api", "v1", "v2", "v3", "admin", "user", "users", "auth", "login", "logout",
    "register", "signup", "signin", "status", "config", "health", "healthz", "info",
    "list", "detail", "create", "update", "delete", "remove", "edit", "get", "set",
    "post", "put", "data", "items", "page", "search", "query", "public", "private",
    "common", "system", "settings", "profile", "account", "password", "reset", "token",
    "refresh", "verify", "code", "callback", "oauth", "sso", "upload", "download",
    "file", "files", "image", "images", "index", "home", "dashboard", "console",
}

GENERIC_HEADERS = {
    "authorization", "content-type", "accept", "x-requested-with", "x-csrf-token",
    "x-xsrf-token", "x-api-key", "x-auth-token", "x-access-token", "x-forwarded-for",
    "x-real-ip", "idempotency-key", "x-idempotency-key",
}

KNOWN_OSS_FAMILIES: list[dict[str, Any]] = [
    {
        "family": "new-api / one-api / sub2api (AI Relay & Quota Gateway)",
        "canonical_repos": ["Calcium-Ion/new-api", "songquanpeng/one-api", "MartialBE/one-hub"],
        "route_markers": [
            "/admin/accounts/antigravity", "/admin/accounts/upstream-billing",
            "/admin/affiliates/rebates", "/api/ratio_config", "/api/topup",
            "/api/token", "/api/channel", "/api/redemption", "/api/user/aff",
        ],
        "header_markers": ["X-Admin-UI-Request", "X-User-UI-Request", "New-Api-User"],
        "title_markers": ["ai api gateway", "new api", "new-api", "one api", "one-api", "sub2api"],
        "high_value_audit_targets": [
            "Check router/api-router.go or backend admin route groups for endpoints mounted under UserAuth() instead of AdminAuth().",
            "Check OAuth / LinuxDO / GitHub bind callbacks for unverified email account-takeover collisions or missing state validation.",
            "Check topup/payment webhook callbacks & redemption/affiliate transfer handlers for non-atomic quota double-spend (`capture(action='replay', repeat=10, barrier=true)`).",
            "Check upstream channel test / model sync endpoints (`/admin/accounts/.../test` or `/api/channel/test`) for SSRF via custom base_url (`capture(action='oob')`).",
        ],
    },
    {
        "family": "casdoor (IAM / SSO)",
        "canonical_repos": ["casdoor/casdoor"],
        "route_markers": ["/api/get-account", "/api/get-organizations", "/api/get-applications"],
        "header_markers": [],
        "title_markers": ["casdoor"],
        "high_value_audit_targets": [
            "Check `/api/get-users`, `/api/get-applications`, and OIDC redirect_uri validation for cross-org leak or token leakage.",
        ],
    },
    {
        "family": "dify (LLM App Platform)",
        "canonical_repos": ["langgenius/dify"],
        "route_markers": ["/console/api/workspaces", "/console/api/datasets", "/v1/workflows/run"],
        "header_markers": [],
        "title_markers": ["dify"],
        "high_value_audit_targets": [
            "Check workflow sandbox code-execution / SSRF tool nodes, setup status endpoints, and workspace role boundaries.",
        ],
    },
]

ROUTE_AUTH_FILE_RE = re.compile(
    r"(?:^|/)(?:router|routes|api[-_]?router|admin[-_]?router|auth|middleware|permission|guard| webhook|topup|pay|billing|affiliate|oauth)[^/]*\.(?:go|ts|js|mjs|py|rs)$",
    re.IGNORECASE,
)


def resolve_github_token() -> str:
    for env_key in ("GITHUB_TOKEN", "GH_TOKEN"):
        val = os.environ.get(env_key, "").strip()
        if val and not val.startswith("["):
            return val
    gh_bin = shutil.which("gh")
    if gh_bin:
        try:
            proc = subprocess.run(
                [gh_bin, "auth", "token"],
                capture_output=True,
                text=True,
                timeout=3.0,
                check=False,
            )
            tok = (proc.stdout or "").strip()
            if proc.returncode == 0 and tok and " " not in tok:
                return tok
        except Exception:
            pass
    return ""


def score_route_entropy(route: str) -> tuple[int, str]:
    clean = route.split("?")[0].strip()
    if not clean.startswith("/"):
        return (0, "")
    segs = [s for s in clean.strip("/").split("/") if s and not s.startswith(":")]
    if not segs:
        return (0, "")
    rare_segs = [s for s in segs if s.lower() not in GENERIC_SEGMENTS and len(s) >= 4]
    if not rare_segs and len(segs) < 3:
        return (0, "")
    score = len(segs) * 3 + sum(min(18, len(s)) for s in rare_segs)
    for s in rare_segs:
        if "-" in s or "_" in s:
            score += 8
    # Build a distinctive literal subpath for code search
    literal = "/" + "/".join(segs[-min(3, len(segs)):])
    return (score, literal)


def extract_signatures(recon: dict[str, Any], extra_routes: list[str], extra_headers: list[str]) -> dict[str, Any]:
    scored_routes: dict[str, int] = {}
    all_raw_routes: list[str] = []
    rare_headers: set[str] = set()
    titles: list[str] = []
    fingerprints: list[str] = []

    for r in extra_routes:
        if r.strip():
            all_raw_routes.append(r.strip())
        sc, lit = score_route_entropy(r)
        if sc >= 12 and lit:
            scored_routes[lit] = max(scored_routes.get(lit, 0), sc)

    for h in extra_headers:
        if h.strip() and h.strip().lower() not in GENERIC_HEADERS:
            rare_headers.add(h.strip())

    for surf in recon.get("attack_surfaces", []) if isinstance(recon, dict) else []:
        t = str(surf.get("title") or "").strip()
        if t:
            titles.append(t)
        for fp in surf.get("fingerprints") or []:
            fingerprints.append(str(fp))
        for ch in (surf.get("cors_allowed_headers") or []) + (surf.get("js_recon", {}).get("custom_headers") or []):
            ch_s = str(ch).strip()
            if ch_s and ch_s.lower() not in GENERIC_HEADERS:
                rare_headers.add(ch_s)
        for p in surf.get("js_recon", {}).get("api_paths") or []:
            ps = str(p).strip()
            if ps:
                all_raw_routes.append(ps)
            sc, lit = score_route_entropy(ps)
            if sc >= 14 and lit:
                scored_routes[lit] = max(scored_routes.get(lit, 0), sc)

    top_routes = [k for k, _ in sorted(scored_routes.items(), key=lambda kv: (-kv[1], kv[0]))[:8]]
    return {
        "distinctive_routes": top_routes,
        "all_routes_sample": all_raw_routes[:60],
        "distinctive_headers": sorted(rare_headers)[:10],
        "titles": titles,
        "fingerprints": fingerprints,
    }


def match_known_families(sigs: dict[str, Any]) -> list[dict[str, Any]]:
    routes_joined = "\n".join(sigs["distinctive_routes"] + sigs.get("all_routes_sample", [])).lower()
    headers_set = {h.lower() for h in sigs["distinctive_headers"]}
    titles_joined = " | ".join(sigs["titles"] + sigs["fingerprints"]).lower()

    matched: list[dict[str, Any]] = []
    for fam in KNOWN_OSS_FAMILIES:
        evidence: list[str] = []
        for rm in fam["route_markers"]:
            if rm.lower() in routes_joined:
                evidence.append(f"route:{rm}")
        for hm in fam["header_markers"]:
            if hm.lower() in headers_set:
                evidence.append(f"header:{hm}")
        for tm in fam["title_markers"]:
            if tm.lower() in titles_joined:
                evidence.append(f"title_or_fp:{tm}")
        if evidence:
            matched.append({
                "family": fam["family"],
                "canonical_repos": fam["canonical_repos"],
                "matched_on": evidence,
                "whitebox_audit_checklist": fam["high_value_audit_targets"],
            })
    return matched


def github_api_get(url: str, token: str = "", timeout: float = 6.0) -> dict[str, Any] | None:
    headers = {
        "User-Agent": UA,
        "Accept": "application/vnd.github+json",
    }
    if token:
        headers["Authorization"] = f"Bearer {token}"
    req = urllib.request.Request(url, headers=headers)
    try:
        with urllib.request.urlopen(req, timeout=timeout) as resp:
            return json.loads(resp.read(800_000).decode("utf-8", errors="replace"))
    except Exception:
        return None


def search_github_upstream(sigs: dict[str, Any], token: str, max_queries: int = 3) -> list[dict[str, Any]]:
    candidates: dict[str, dict[str, Any]] = {}
    queries: list[str] = []
    for r in sigs["distinctive_routes"][:max_queries]:
        queries.append(f'"{r}"')
    for h in sigs["distinctive_headers"][:2]:
        if len(queries) < max_queries + 1:
            queries.append(f'"{h}"')

    # GitHub Code Search requires authentication; use it when token is present
    if token and queries:
        for q in queries[:max_queries]:
            url = f"https://api.github.com/search/code?q={urllib.parse.quote(q)}&per_page=5"
            data = github_api_get(url, token=token)
            for item in (data or {}).get("items") or []:
                repo_obj = item.get("repository") or {}
                full = str(repo_obj.get("full_name") or "")
                if not full:
                    continue
                ent = candidates.setdefault(full, {
                    "repo": full,
                    "html_url": repo_obj.get("html_url") or f"https://github.com/{full}",
                    "matched_queries": [],
                    "matched_files": [],
                })
                if q not in ent["matched_queries"]:
                    ent["matched_queries"].append(q)
                path = str(item.get("path") or "")
                if path and path not in ent["matched_files"]:
                    ent["matched_files"].append(path)

    # Also query public Repository search using distinctive keywords (works without auth)
    rare_tokens: list[str] = []
    for r in sigs["distinctive_routes"][:3]:
        for seg in r.strip("/").split("/"):
            if seg.lower() not in GENERIC_SEGMENTS and len(seg) >= 5 and seg not in rare_tokens:
                rare_tokens.append(seg)
    if rare_tokens and len(candidates) < 3:
        rq = " ".join(rare_tokens[:2])
        url = f"https://api.github.com/search/repositories?q={urllib.parse.quote(rq)}&per_page=5"
        data = github_api_get(url, token=token)
        for item in (data or {}).get("items") or []:
            full = str(item.get("full_name") or "")
            if not full or full in candidates:
                continue
            candidates[full] = {
                "repo": full,
                "html_url": item.get("html_url") or f"https://github.com/{full}",
                "stars": item.get("stargazers_count", 0),
                "matched_queries": [f"repo:{rq}"],
                "matched_files": [],
            }

    return sorted(
        candidates.values(),
        key=lambda x: (-len(x.get("matched_queries") or []), -int(x.get("stars") or 0)),
    )[:6]


def fetch_repo_auth_slices(repo_full: str, dest_dir: str, token: str, matched_files: list[str]) -> list[str]:
    """Fetch only route/auth/middleware source files (<250 KB total) via GitHub API to protect low disk space."""
    info = github_api_get(f"https://api.github.com/repos/{repo_full}", token=token)
    if not info:
        return []
    branch = str(info.get("default_branch") or "main")
    tree_data = github_api_get(
        f"https://api.github.com/repos/{repo_full}/git/trees/{urllib.parse.quote(branch)}?recursive=1",
        token=token,
        timeout=8.0,
    )
    tree = (tree_data or {}).get("tree") or []
    picked: list[str] = []
    for mf in matched_files:
        if mf not in picked:
            picked.append(mf)
    for node in tree:
        if node.get("type") != "blob":
            continue
        p = str(node.get("path") or "")
        size = int(node.get("size") or 0)
        if 0 < size <= 90_000 and ROUTE_AUTH_FILE_RE.search(p) and p not in picked:
            picked.append(p)
        if len(picked) >= 14:
            break

    saved: list[str] = []
    for rel_path in picked[:14]:
        raw_url = f"https://raw.githubusercontent.com/{repo_full}/{urllib.parse.quote(branch)}/{rel_path}"
        req = urllib.request.Request(raw_url, headers={"User-Agent": UA})
        try:
            with urllib.request.urlopen(req, timeout=6.0) as resp:
                content = resp.read(100_000)
            full_out = os.path.join(dest_dir, rel_path)
            os.makedirs(os.path.dirname(full_out), exist_ok=True)
            with open(full_out, "wb") as f:
                f.write(content)
            saved.append(rel_path)
        except Exception:
            continue
    return saved


def find_business_logic_auditor() -> str:
    here = os.path.dirname(os.path.abspath(__file__))
    candidates = [
        os.path.abspath(os.path.join(here, "..", "..", "security-review", "scripts", "business_logic_audit.mjs")),
        os.path.abspath(os.path.join(here, "..", "..", "..", "bundled-skills", "security-review", "scripts", "business_logic_audit.mjs")),
        os.path.expanduser("~/.openlumind/skills/security-review/scripts/business_logic_audit.mjs"),
    ]
    for c in candidates:
        if os.path.isfile(c):
            return c
    return ""


def run_static_whitebox_audit(source_dir: str) -> dict[str, Any]:
    auditor = find_business_logic_auditor()
    node_bin = shutil.which("node")
    if not auditor or not node_bin or not os.path.isdir(source_dir):
        return {"ran": False, "reason": "auditor_or_node_or_dir_missing", "findings": []}
    try:
        proc = subprocess.run(
            [node_bin, auditor, source_dir],
            capture_output=True,
            text=True,
            timeout=20.0,
            check=False,
        )
        out = (proc.stdout or "").strip()
        idx = out.find("{")
        if idx >= 0:
            parsed = json.loads(out[idx:])
            findings = parsed.get("findings") or []
            return {
                "ran": True,
                "files_scanned": parsed.get("filesScanned") or parsed.get("scannedFiles") or len({f.get("file") for f in findings if f.get("file")}),
                "finding_count": len(findings),
                "findings": findings[:25],
            }
    except Exception as e:
        return {"ran": False, "reason": str(e)[:160], "findings": []}
    return {"ran": False, "reason": "no_json_output", "findings": []}


def main() -> int:
    ap = argparse.ArgumentParser(description="Locate upstream OSS/fork source from black-box signatures & run white-box auth audit")
    ap.add_argument("--recon", default="", help="Path to fast_recon.json")
    ap.add_argument("--route", action="append", default=[], help="Additional observed API route path")
    ap.add_argument("--header", action="append", default=[], help="Additional observed custom HTTP header")
    ap.add_argument("--title", action="append", default=[], help="Observed page/system title")
    ap.add_argument("--audit-dir", default="", help="Existing local source directory to run white-box business_logic_audit.mjs on")
    ap.add_argument("--pull-slices-to", default="", help="Scratch directory to pull <250KB route/auth slices from top matched GitHub repo and audit")
    ap.add_argument("--no-network", action="store_true", help="Offline signature & local audit mode (skip GitHub API calls)")
    ap.add_argument("--out", default="", help="Optional path to write JSON report")
    args = ap.parse_args()

    recon_data: dict[str, Any] = {}
    if args.recon and os.path.isfile(args.recon):
        with open(args.recon, "r", encoding="utf-8") as f:
            recon_data = json.load(f)
    if args.title:
        recon_data.setdefault("attack_surfaces", [])
        for t in args.title:
            recon_data["attack_surfaces"].append({"title": t})

    sigs = extract_signatures(recon_data, args.route, args.header)
    known_hits = match_known_families(sigs)

    token = "" if args.no_network else resolve_github_token()
    gh_candidates = [] if args.no_network else search_github_upstream(sigs, token=token)

    pulled_repo = ""
    pulled_files: list[str] = []
    audit_target_dir = args.audit_dir

    if not audit_target_dir and args.pull_slices_to and not args.no_network:
        # Pick top GitHub hit or top canonical repo from matched OSS family
        if gh_candidates:
            pulled_repo = gh_candidates[0]["repo"]
            matched_files = gh_candidates[0].get("matched_files") or []
        elif known_hits and known_hits[0]["canonical_repos"]:
            pulled_repo = known_hits[0]["canonical_repos"][0]
            matched_files = []
        else:
            matched_files = []

        if pulled_repo:
            free_bytes = shutil.disk_usage(os.path.dirname(os.path.abspath(args.pull_slices_to)) or ".").free
            if free_bytes > 50 * 1024 * 1024:  # Require only 50 MB since slices are <250 KB
                os.makedirs(args.pull_slices_to, exist_ok=True)
                pulled_files = fetch_repo_auth_slices(pulled_repo, args.pull_slices_to, token, matched_files)
                if pulled_files:
                    audit_target_dir = args.pull_slices_to

    whitebox_audit = run_static_whitebox_audit(audit_target_dir) if audit_target_dir else {
        "ran": False,
        "reason": "no_audit_dir_requested",
        "findings": [],
    }

    mcp_search_hints = [
        f'mcp__grep__searchGitHub(query="{r}")' for r in sigs["distinctive_routes"][:4]
    ]

    report = {
        "signatures": sigs,
        "known_oss_families": known_hits,
        "github_token_detected": bool(token),
        "github_upstream_candidates": gh_candidates,
        "mcp_exact_code_search_queries": mcp_search_hints,
        "pulled_slice_repo": pulled_repo,
        "pulled_slice_files": pulled_files,
        "whitebox_static_audit": whitebox_audit,
    }

    if args.out:
        out_dir = os.path.dirname(os.path.abspath(args.out))
        if out_dir:
            os.makedirs(out_dir, exist_ok=True)
        with open(args.out, "w", encoding="utf-8") as f:
            json.dump(report, f, ensure_ascii=False, indent=2)

    print(json.dumps(report, ensure_ascii=False, indent=2))
    return 0


if __name__ == "__main__":
    sys.exit(main())

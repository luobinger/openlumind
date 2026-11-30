"""Port of mdo v0.14.7 `src-tauri/src/repos.rs` (list GitHub/GitLab repos).

Token is used locally against the provider (never the gateway). Pure mapping +
request shape; network is injected so it is testable offline.

Verify: python test_repos.py
"""
from __future__ import annotations

GH_URL = ("https://api.github.com/user/repos?per_page=100&sort=updated"
          "&affiliation=owner,collaborator,organization_member")
GL_URL = ("https://gitlab.com/api/v4/projects?membership=true&per_page=100"
          "&order_by=last_activity_at")
USER_AGENT = "Michael-IDE"


class RepoError(Exception):
    pass


def _map_github(r: dict) -> dict:
    return {"full_name": r.get("full_name", ""),
            "private": bool(r.get("private", False)),
            "default_branch": r.get("default_branch", ""),
            "url": r.get("html_url", "")}


def _map_gitlab(p: dict) -> dict:
    return {"full_name": p.get("path_with_namespace", ""),
            "private": p.get("visibility", "") != "public",
            "default_branch": p.get("default_branch", ""),
            "url": p.get("web_url", "")}


def list_repositories(kind: str, token: str, http=None):
    """http(url, headers) -> (status:int, json_payload). Default refuses (offline)."""
    token = (token or "").strip()
    if not token:
        raise RepoError("尚未连接账号")
    if http is None:
        raise RepoError("offline: no http transport injected")
    if kind == "github":
        status, payload = http(GH_URL, {"Authorization": f"Bearer {token}",
                                        "Accept": "application/vnd.github+json",
                                        "User-Agent": USER_AGENT})
        if not (200 <= status < 300):
            raise RepoError(f"GitHub 返回 {status}")
        return [_map_github(r) for r in payload]
    if kind == "gitlab":
        status, payload = http(GL_URL, {"PRIVATE-TOKEN": token, "User-Agent": USER_AGENT})
        if not (200 <= status < 300):
            raise RepoError(f"GitLab 返回 {status}")
        return [_map_gitlab(p) for p in payload]
    raise RepoError(f"不支持的代码托管平台：{kind}")

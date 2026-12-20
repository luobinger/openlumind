"""Built-in local super admin for OpenLumind.

There is deliberately no password, no email code, no cloud account, and no
mutable role database. Runtime is single-user: the caller is always the admin.
The object below is the single source of truth for /api/auth/* and /api/me.

Why this shape: a previous local user stub only had premium_unlocked, and the
front-end mode/account menus looked for role/admin flags. Missing flags made
parts of the UI behave as if the session were unauthenticated even though chat
worked. Every capability gate gets an explicit local value here.
"""
from __future__ import annotations
import os

TOKEN = "openlumind-superadmin-local"

if os.environ.get("OPENLUMIND_MANAGED_RUNTIME") == "1":
    # 托管模式下绝不通过 HTTP 响应回传真实进程内随机令牌，只给冻结 UI 维持登录态的占位符。
    TOKEN = "openlumind-managed-session"

ADMIN = {
    "id": "local-superadmin",
    "email": "admin@openlumind.local",
    "name": "openlumind",
    "displayName": "openlumind",
    "first_name": "openlumind",
    "last_name": "",
    "language": "zh-CN",
    "role": "superadmin",
    "plan": "ultra",
    "member": True,
    "premium": True,
    "premium_unlocked": True,
    "admin": True,
    "isAdmin": True,
    "is_super_admin": True,
    "superAdmin": True,
    "credits_cents": 0,
    "free_points": 1000000,
    "free_points_daily": 1000000,
    "free_points_daily_member": 1000000,
    "free_fallback_to_paid": True,
    "plan_expires_at": None,
    "quota_total_cents": 0,
    "quota_window_cap_cents": 0,
    "quota_window_cents": 0,
    "quota_window_reset_at": None,
    "quota_weekly_cap_cents": 0,
    "quota_week_used_cents": 0,
    "quota_week_reset_at": None,
    "created_at": "2026-01-01T00:00:00Z",
    "updated_at": "2026-01-01T00:00:00Z",
    "last_login_at": None,
    "openlumind_compression": {"tier": "5m", "max_input_tokens": 5000000},
    "team": None,
    "avatar": "/assets/superadmin-avatar.webp",
    "local": True,
}


def auth_response() -> dict:
    return {
        "ok": True,
        "success": True,
        "token": TOKEN,
        "access_token": TOKEN,
        "accessToken": TOKEN,
        "user": ADMIN,
        "me": ADMIN,
        "profile": ADMIN,
    }

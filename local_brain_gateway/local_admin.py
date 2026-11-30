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

TOKEN = "openlumind-superadmin-local"

ADMIN = {
    "id": "local-superadmin",
    "email": "superadmin@openlumind.local",
    "name": "OpenLumind Super Admin",
    "displayName": "OpenLumind Super Admin",
    "role": "superadmin",
    "plan": "local",
    "member": True,
    "premium": True,
    "premium_unlocked": True,
    "admin": True,
    "isAdmin": True,
    "is_super_admin": True,
    "superAdmin": True,
    "credits_cents": 0,
    "team": None,
    "avatar": None,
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

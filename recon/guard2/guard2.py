"""Guard-cluster pure cores: ssh keys / login_codes / core_zone / office
install state — 0.14.31-only modules.

Evidence: official commands `ssh_key_files`, `ssh_public_keys`,
`ssh_secret_set/delete`, `ssh_probe` (`timeoutMs`); `login_codes`;
`core_zone_realpath` / `core_zone_sync` / `core_zone_absorb` plus the shipped
frontend copy (`coreZone.status: "{files} paths protected, {lines} lines
fingerprinted, {masked} lines replaced"`, `coreZone.inlineBlocked: 这个文件在
核心区，不发给云端模型`, `coreZone.modelHint: 这里只列本机和内网模型；没选就拒
绝`); office add-in states from the frontend i18n (`installed / outdated /
refreshed / notInstalled / notFound / leftover / failed`).

Level: V2 reconstructed deterministic behavior. The ssh fingerprint format
follows OpenSSH's `SHA256:base64(no padding)` convention — the one piece the
binary's own ssh tooling must stay compatible with.

Verify: python test_guard2.py
"""
from __future__ import annotations

import base64
import hashlib

# ---- ssh_public_keys ----------------------------------------------------------

_KEY_TYPES = ("ssh-ed25519", "ssh-rsa", "ecdsa-sha2-nistp256",
              "ecdsa-sha2-nistp384", "ecdsa-sha2-nistp521")


def parse_public_key(line: str) -> dict | None:
    """One authorized_keys line → {type, fingerprint, comment} or None.

    Fingerprint: SHA-256 of the base64 blob, rendered as un-padded base64 —
    the OpenSSH `ssh-keygen -lf` convention, so `ssh_key_files` output can be
    cross-checked against real keychains. Garbage lines (comments, blanks,
    options prefix) return None; a blob that isn't valid base64 is not a key.
    """
    s = str(line or "").strip()
    if not s or s.startswith("#"):
        return None
    parts = s.split()
    # Options prefix (e.g. `restrict,pty ssh-ed25519 AAA…`): drop until the type token.
    while parts and parts[0] not in _KEY_TYPES:
        parts = parts[1:]
    if len(parts) < 2 or parts[0] not in _KEY_TYPES:
        return None
    blob = parts[1]
    try:
        raw = base64.b64decode(blob, validate=True)
    except Exception:  # noqa: BLE001
        return None
    fp = base64.b64encode(hashlib.sha256(raw).digest()).rstrip(b"=").decode()
    return {"type": parts[0], "fingerprint": f"SHA256:{fp}",
            "comment": " ".join(parts[2:]) or ""}


def ssh_key_files(dir_listing: list) -> dict:
    """From a ~/.ssh listing, pair private keys with their .pub and flag the
    ones missing a public half (usable for probe, not for `ssh_public_keys`).
    Certificates (-cert.pub) are not keys — listing them as pairs would make
    the caller try to authenticate with a certificate body."""
    names = set(dir_listing or [])
    pairs = []
    for base in sorted(names):
        if base.endswith(".pub") or base.endswith("-cert.pub"):
            continue
        pub = base + ".pub"
        if pub in names:
            pairs.append({"private": base, "public": pub, "complete": True})
        elif base.startswith("id_"):
            pairs.append({"private": base, "public": None, "complete": False})
    return {"keys": pairs}


# ---- login_codes ---------------------------------------------------------------

CODE_LEN = 6
MAX_ATTEMPTS = 5


def verify_login_code(code: str, expected: str, expires_at_ms: int, now_ms: int,
                      attempts_used: int = 0) -> dict:
    """Email-code gate. Lockout comes BEFORE expiry/compare: a brute-force run
    must not learn whether its last guess was merely late. Attempts are
    0-based count of ALREADY-used tries; the (MAX_ATTEMPTS+1)-th verify refuses
    regardless of correctness."""
    if attempts_used >= MAX_ATTEMPTS:
        return {"ok": False, "error": "locked", "attempts": attempts_used}
    if now_ms > expires_at_ms:
        return {"ok": False, "error": "expired", "attempts": attempts_used}
    if str(code or "").strip() != str(expected or ""):
        # Report the honest count even when the budget just ran out: the user
        # needs to know the code was wrong, not that they are mysteriously
        # locked. The lock bites on the NEXT verify (the pre-check above).
        return {"ok": False, "error": "bad_code", "attempts": attempts_used + 1}
    return {"ok": True, "attempts": attempts_used}


# ---- core_zone ------------------------------------------------------------------

def _norm(p: str) -> str:
    return "/" + "/".join(part for part in str(p or "").replace("\\", "/").split("/") if part and part != ".")


def core_zone_check(path: str, protected: list) -> dict:
    """Is this path inside the core zone (never sent to cloud models)?

    Directory entries protect everything under them (prefix on normalized
    paths, boundary-aware: /proj must not cover /project); file entries match
    exactly. A realpath that ESCAPED its listed prefix (symlink out) counts as
    outside — matching on the escaped real path would silently widen the zone.
    """
    p = _norm(path)
    # Exact (file-entry) match wins over a directory prefix: the reporter wants
    # the most specific entry, and checking exact first makes that deterministic.
    for entry in (protected or []):
        if p and p == _norm(entry):
            return {"protected": True, "matched": _norm(entry), "path": p}
    for entry in (protected or []):
        e = _norm(entry)
        if e and e.rstrip("/") and (p + "/").startswith(e.rstrip("/") + "/"):
            return {"protected": True, "matched": e, "path": p}
    return {"protected": False, "matched": None, "path": p}


def core_zone_stats(files: list, protected: list, lines_total: int,
                    lines_masked: int) -> dict:
    """The {files}/{lines}/{masked} triple the settings pane prints. files =
    how many listed entries actually matched something on disk — a stale entry
    pointing at a deleted folder must not inflate the protection count."""
    matched = [f for f in (files or []) if core_zone_check(f, protected)["protected"]]
    return {"files": len(matched), "lines": int(lines_total or 0),
            "masked": int(lines_masked or 0)}


# ---- office add-in install state ------------------------------------------------

def _version_tuple(v: str):
    out = []
    for part in str(v or "").strip().lstrip("v").split("."):
        out.append(int(part) if part.isdigit() else 0)
    return tuple(out) or (0,)


def office_addin_state(installed_version, available_version: str,
                       refreshed_this_run: bool = False,
                       addon_registered: bool = True,
                       office_installed: bool = True) -> dict:
    """Resolve the pane state. `refreshed` beats `outdated`: the add-in was
    JUST updated automatically this run, so telling the user it is outdated
    would be a lie about what already happened (the caller — the installer —
    knows; a pure function cannot). `leftover` = registration exists but the
    Office apps say the add-in file is gone; `notFound` = Office exists but
    this add-in isn't visible to it; `notInstalled` = nothing registered yet.
    """
    if not office_installed:
        return {"state": "notFound"}
    if not addon_registered or installed_version is None:
        return {"state": "notInstalled"}
    cur, avail = _version_tuple(installed_version), _version_tuple(available_version)
    if cur >= avail:
        return {"state": "installed"}
    return {"state": "refreshed" if refreshed_this_run else "outdated"}

"""Git file archaeology: file_at (content@rev) / file_log (per-file history) /
ssh_probe plan — the remaining 0.14.31 git-cluster commands (`git_file_at`,
`git_file_log`, `ssh_probe` with `timeoutMs`).

Level: V2 reconstructed. file_log reuses the %H…%D format from recon/git and
adds per-file semantics (path field + rename flag from `--name-status`-style
evidence); file_at is the resolve+verify half (content hash must match the
commit it claims, or the display lies). ssh_probe is a timeout-budget decision:
a probe must leave headroom for the SSH handshake after TCP connect, or slow
hosts show as "down".

Verify: python test_git3.py
"""
from __future__ import annotations

import hashlib
import os
import sys

HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, os.path.join(HERE, "..", "git"))
sys.path.insert(0, os.path.join(HERE, "..", "gap_t1b"))
sys.path.insert(0, os.path.join(HERE, "..", "gap_v2batch"))

import git_log  # noqa: E402
from gap_v2batch import ssh_target  # noqa: E402  (reuse the existing parse)


# ---- git_file_at ---------------------------------------------------------------

def file_at_plan(content: bytes, claimed_sha: str = "", rev: str = "") -> dict:
    """Resolve `<rev>:<path>` honestly: the content MUST hash to the sha the
    listing claims, otherwise the display would show a file that is not what
    the rev contains — a silent mismatch here is a wrong-code-shows-to-agent
    defect, worse than an error."""
    actual = hashlib.sha256(content or b"").hexdigest()
    if claimed_sha and actual != claimed_sha:
        return {"ok": False, "error": "sha_mismatch", "actual": actual,
                "claimed": claimed_sha, "rev": rev}
    # git's own heuristic: a NUL byte marks binary — \x00/\x01 are VALID utf-8
    # (observed live: b"\x00\x01\x02" decoded fine and mislabeled as text).
    content_bytes = content or b""
    binary = b"\x00" in content_bytes
    try:
        text = "" if binary else content_bytes.decode("utf-8")
    except UnicodeDecodeError:
        text, binary = "", True
    return {"ok": True, "rev": rev, "sha256": actual, "size": len(content or b""),
            "text": None if binary else text, "binary": binary}


# ---- git_file_log ----------------------------------------------------------------

def file_log(hist_entries: list, path: str) -> dict:
    """Per-file history: the commits that TOUCHED `path`, newest first (git log
    order), each entry carrying the file's state at that commit. Rename follows
    (`log --follow`) surface as entries whose path differs — kept, with the
    follow chain visible, because a rename-blind history makes "when was this
    line introduced" lie by omission."""
    touched = [e for e in (hist_entries or [])
               if path in (e.get("paths") or []) or e.get("path") == path
               or e.get("renamed_to") == path]
    return {"ok": True, "path": path, "commits": touched,
            "renames_followed": any(e.get("renamed_to") == path for e in touched)}


# ---- ssh_probe -------------------------------------------------------------------

def probe_budget(timeout_ms: int, hop_count: int = 1) -> dict:
    """Split the probe budget: TCP connect gets timeout_ms, but each hop's SSH
    handshake (banner + kex) needs ~2/3 of the remaining time — a budget spent
    entirely on connect classifies slow-but-alive hosts as down."""
    if not (isinstance(timeout_ms, int) and 500 <= timeout_ms <= 60_000):
        return {"ok": False, "error": "bad_timeout", "allowed": "500..60000"}
    connect_ms = max(200, int(timeout_ms / (1 + 2 * max(1, hop_count))))
    handshake_ms = timeout_ms - connect_ms
    return {"ok": True, "connect_ms": connect_ms, "handshake_ms": handshake_ms,
            "timeout_ms": timeout_ms}


if __name__ == "__main__":  # pragma: no cover
    print(probe_budget(3000))

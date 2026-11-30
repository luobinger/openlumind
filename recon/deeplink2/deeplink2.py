"""Deep-link / i18n / document-reader pure cores — 0.14.31-only modules.

Evidence (official binary strings): commands `deep_link_focus` / `deep_link_take`
(scheme `openlumind` from tauri.conf), `ui_language_read` / `ui_language_save`,
`read_document` (doc_text family). Locale set observed in-binary: en-US, de-DE,
es, zh-CN, ja-JP, ko-KR, pt-br, ru (i18n chunk carries the same set).

Level: V2 reconstructed deterministic behavior. deep_link action set is the two
observed commands; unknown actions are refused at parse time (a deeplink is an
IPC entry point from ANY local app — the parser is the security boundary, so
it fails closed).

Verify: python test_deeplink2.py
"""
from __future__ import annotations

import os

from urllib.parse import parse_qsl, urlsplit

# ---- deep_links ---------------------------------------------------------------

SCHEME = "openlumind"
KNOWN_ACTIONS = {"focus", "take"}          # deep_link_focus / deep_link_take
MAX_DEEPLINK_LEN = 2048                    # anything longer is not a UI action, it is payload smuggling


def parse_deeplink(url: str) -> dict:
    """openlumind://<action>?<params> → validated {action, params}.

    Fails closed: foreign scheme, unknown action, oversized URL, non-ASCII
    action, or duplicate params are all refusals — the caller (OS) hands this
    to the app from any process, so nothing here may be trusted implicitly.
    """
    u = str(url or "")
    if len(u) > MAX_DEEPLINK_LEN:
        return {"ok": False, "error": "too_long"}
    parts = urlsplit(u)
    if parts.scheme.lower() != SCHEME:
        return {"ok": False, "error": "bad_scheme"}
    action = (parts.netloc or "").strip().lower()
    if not action or not action.isascii() or action not in KNOWN_ACTIONS:
        return {"ok": False, "error": "unknown_action", "action": action}
    pairs = parse_qsl(parts.query, keep_blank_values=True)
    seen = set()
    params = {}
    for k, v in pairs:
        if k in seen:
            return {"ok": False, "error": "duplicate_param", "param": k}
        seen.add(k)
        params[k] = v
    return {"ok": True, "action": action, "params": params}


def build_deeplink(action: str, params: dict = None) -> str:
    from urllib.parse import urlencode
    a = str(action or "").strip().lower()
    if a not in KNOWN_ACTIONS:
        raise ValueError(f"unknown action {a!r}")
    q = urlencode(params or {})
    return f"{SCHEME}://{a}" + (f"?{q}" if q else "")


# ---- ui_language --------------------------------------------------------------

SUPPORTED = ["zh-CN", "en-US", "ja-JP", "ko-KR", "de-DE", "es", "pt-br", "ru"]
DEFAULT = "en-US"


def resolve_locale(saved: str, system: str) -> str:
    """Saved preference wins verbatim (ui_language_save wrote it, so it is
    already vetted); otherwise match the system locale by exact tag, then by
    language prefix (zh-CN ↔ zh), else the default. A saved value that later
    left the supported set falls back through the same path rather than
    poisoning the UI with an unsupported tag."""
    for cand in (saved, system):
        c = str(cand or "").strip()
        if not c:
            continue
        if c in SUPPORTED:
            return c
        lang = c.split("-")[0].lower()
        for s in SUPPORTED:
            if s.lower().split("-")[0] == lang:
                return s
    return DEFAULT


# ---- doc_text / read_document -------------------------------------------------

EXTRACTOR_BY_EXT = {
    ".pdf": "pdf", ".docx": "docx", ".xlsx": "xlsx", ".xlsm": "xlsx",
    ".pptx": "pptx", ".odt": "odf", ".ods": "odf", ".odp": "odf",
    ".html": "html", ".htm": "html", ".rtf": "rtf", ".epub": "epub",
}
TEXT_EXTS = {".txt", ".md", ".markdown", ".json", ".csv", ".log", ".yml", ".yaml"}
MAX_READ_BYTES = 8 * 1024 * 1024   # matches the indexer's big-file cutoff


def read_document_plan(path: str, want_chars: int = 0) -> dict:
    """Decide HOW to read a document before doing any IO: extractor, size gate,
    and truncation plan. The gate exists because the 8MB class of files has no
    fingerprint and the indexer refuses them — read_document refusing up front
    (with the size) beats a half-extracted 80MB PDF stalling the agent loop."""
    ext = ("." + path.rsplit(".", 1)[-1].lower()) if "." in str(path) and "." in str(path) else ""
    if ext in EXTRACTOR_BY_EXT:
        extractor = EXTRACTOR_BY_EXT[ext]
    elif ext in TEXT_EXTS:
        extractor = "text"
    else:
        return {"ok": False, "error": "unknown_type", "ext": ext}
    try:
        size = os.path.getsize(path)
    except OSError as e:
        return {"ok": False, "error": "unreadable", "detail": str(e)}
    if size > MAX_READ_BYTES:
        return {"ok": False, "error": "too_big", "size": size, "cap": MAX_READ_BYTES}
    plan = {"ok": True, "extractor": extractor, "size": size}
    if want_chars and want_chars > 0:
        plan["truncate_at"] = want_chars
    return plan

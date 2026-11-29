"""Port of pure URL helpers from mdo v0.14.7 `db.rs`.

- percent_decode: form-style decode (+ -> space, %XX -> byte, utf-8 lossy).
- elastic_base_and_tls: extract & REMOVE a TLS opt-out query param
  (insecure_tls/tls_insecure/insecure=1|true|yes|on, sslmode=no-verify), keep
  unrelated params; return (base, insecure).

Verify: python test_db_urls.py
"""
from urllib.parse import parse_qsl, unquote_plus, urlsplit, urlunsplit, urlencode

_OPT_OUT_TRUE = ("1", "true", "yes", "on")


def percent_decode(s: str) -> str:
    return unquote_plus(s)


def elastic_base_and_tls(url: str):
    trimmed = url.strip().rstrip("/")
    try:
        parts = urlsplit(trimmed)
    except ValueError:
        return (trimmed, False)
    if not parts.query:
        return (trimmed, False)
    insecure = False
    kept = []
    for k, v in parse_qsl(parts.query, keep_blank_values=True):
        opt = ((k in ("insecure_tls", "tls_insecure", "insecure") and v in _OPT_OUT_TRUE)
               or (k == "sslmode" and v == "no-verify"))
        insecure = insecure or opt
        if not opt:
            kept.append((k, v))
    base = urlunsplit((parts.scheme, parts.netloc, parts.path,
                       urlencode(kept) if kept else "", parts.fragment))
    return (base.rstrip("/"), insecure)

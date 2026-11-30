"""Port of pure helpers from mdo v0.14.7 `sysctl.rs` (system control).

Only the platform-agnostic, offline-testable pieces: PowerShell quoting and the
macOS Apple-Events-denial detector (so a permission denial isn't mistaken for a
bad app/menu name).

Verify: python test_ps_util.py
"""


def ps_quote(s: str) -> str:
    """PowerShell single-quote a value (' -> ''), so names inject safely."""
    return "'" + s.replace("'", "''") + "'"


def ps_array(items) -> str:
    return "@(" + ",".join(ps_quote(s) for s in items) + ")"


def looks_like_apple_events_denial(text: str) -> bool:
    has_error_context = ("Error" in text) or ("error" in text)
    if has_error_context and ("-1743" in text or "-25211" in text):
        return True
    return ("Not authorized to send Apple events" in text
            or "not allowed assistive access" in text
            or "is not allowed assistive access" in text)

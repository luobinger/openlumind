"""Port of pure helpers from mdo v0.14.7 `git.rs`:
- unquote_git_path: decode git's C-style/octal quoted paths ("\\344\\270\\255..." -> 中文).
- label_for: porcelain 2-letter code -> friendly label.

Verify: python test_git_status.py
"""


def unquote_git_path(raw: str) -> str:
    if not (len(raw) >= 2 and raw.startswith('"') and raw.endswith('"')):
        return raw
    body = raw[1:-1].encode("utf-8")
    out = bytearray()
    i = 0
    esc = {ord("a"): 0x07, ord("b"): 0x08, ord("f"): 0x0C, ord("n"): 0x0A,
           ord("r"): 0x0D, ord("t"): 0x09, ord("v"): 0x0B, ord('"'): 0x22, ord("\\"): 0x5C}
    while i < len(body):
        c = body[i]
        if c != 0x5C:  # '\\'
            out.append(c); i += 1; continue
        i += 1
        if i >= len(body):
            break
        b = body[i]
        if b in esc:
            out.append(esc[b]); i += 1
        elif 0x30 <= b <= 0x37:  # octal 0..7
            v = 0; n = 0
            while n < 3 and i < len(body) and 0x30 <= body[i] <= 0x37:
                v = v * 8 + (body[i] - 0x30); i += 1; n += 1
            out.append(v & 0xFF)
        else:
            out.append(b); i += 1
    return bytes(out).decode("utf-8", "replace")


def label_for(code: str) -> str:
    if code == "??":
        return "Untracked"
    if code == "!!":
        return "Ignored"
    b = code.encode()
    c = b[0] if (len(b) >= 1 and b[0] not in (0x20, 0x3F)) else (b[1] if len(b) > 1 else 0)
    return {ord("M"): "Modified", ord("A"): "Added", ord("D"): "Deleted",
            ord("R"): "Renamed", ord("C"): "Copied", ord("U"): "Conflict",
            ord("T"): "Type changed"}.get(c, "Changed")

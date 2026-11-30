"""Port of pure address/number parsing from mdo v0.14.7 `office_xlsx.rs`.

- column_name_to_number: "A"->0, "Z"->25, "AA"->26 (0-based).
- parse_cell("B3")->(row0,col0); parse_range("Sheet 1!A1:C5")->(sheet?,r0,c0,r1,c1) normalized.
- parse_col/parse_row (1-based input -> 0-based); parse_number (handles , $ ¥ € £ % _ decorations).

Verify: python test_office_xlsx_refs.py
"""
from __future__ import annotations


def column_name_to_number(letters: str) -> int:
    n = 0
    for ch in letters.upper():
        n = n * 26 + (ord(ch) - ord("A") + 1)
    return n - 1


def parse_cell(a1: str):
    s = "".join(c for c in a1.strip() if c != "$").upper()
    i = 0
    while i < len(s) and s[i].isalpha() and s[i].isascii():
        i += 1
    letters, digits = s[:i], s[i:]
    if not letters or len(letters) > 3 or not digits or not digits.isdigit():
        return None
    row = int(digits)
    if row == 0 or row > 1_048_576:
        return None
    col = column_name_to_number(letters)
    if col > 16_383:
        return None
    return (row - 1, col)


def parse_range(r: str):
    rt = r.strip()
    if "!" in rt:
        sheet, rest = rt.rsplit("!", 1)
        sheet = sheet.strip().strip("'")
    else:
        sheet, rest = None, rt
    if ":" in rest:
        a, b = rest.split(":", 1)
    else:
        a = b = rest
    ca, cb = parse_cell(a), parse_cell(b)
    if ca is None or cb is None:
        return None
    r0, c0 = ca
    r1, c1 = cb
    return (sheet, min(r0, r1), min(c0, c1), max(r0, r1), max(c0, c1))


def parse_col(v):
    if isinstance(v, int) and not isinstance(v, bool):
        return v - 1 if 1 <= v <= 16384 else None
    if isinstance(v, str):
        t = v.strip().upper()
        if t.isdigit():
            i = int(t)
            return i - 1 if 1 <= i <= 16384 else None
        if t and len(t) <= 3 and t.isalpha():
            return column_name_to_number(t)
    return None


def parse_row(v):
    if isinstance(v, int) and not isinstance(v, bool):
        i = v
    elif isinstance(v, str):
        try:
            i = int(v.strip())
        except ValueError:
            return None
    else:
        return None
    return i - 1 if 1 <= i <= 1_048_576 else None


def parse_number(t: str):
    s = t.strip()
    if not s:
        return None
    cleaned = "".join(c for c in s if c not in ",¥$€£% _")
    try:
        v = float(cleaned)
    except ValueError:
        return None
    return v / 100.0 if s.endswith("%") else v

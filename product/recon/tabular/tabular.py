"""Port of mdo v0.14.7 `src-tauri/src/tabular.rs` (delimited-text table reader).

Handles encoding (BOM then UTF-8/GB18030 fallback), delimiter sniffing (by
consistency, not raw frequency), quoting, column typing, header detection,
ragged-row padding, bounded preview with exact total count, and the 64KiB
char-boundary clamp that prevents panics on Chinese CSVs.

Verify: python test_tabular.py  (replays the Rust #[test] vectors).
"""
from __future__ import annotations

import csv
import io
import os

PREVIEW_ROWS = 5000
READ_LIMIT = 64 * 1024 * 1024

Number, Date, Text = "number", "date", "text"


def decode(data: bytes):
    if data[:3] == b"\xef\xbb\xbf":
        return data[3:].decode("utf-8", "replace"), "UTF-8"
    if data[:2] in (b"\xff\xfe", b"\xfe\xff"):
        return data.decode("utf-16"), "UTF-16"
    try:
        return data.decode("utf-8"), "UTF-8"
    except UnicodeDecodeError:
        pass
    try:
        return data.decode("gb18030"), "GBK"
    except UnicodeDecodeError:
        return data.decode("latin-1"), "windows-1252"


def clamp_char_boundary(text: str, max_bytes: int) -> int:
    """Largest byte length <= max_bytes that does not split a UTF-8 char."""
    b = text.encode("utf-8")
    n = min(max_bytes, len(b))
    while n > 0:
        try:
            b[:n].decode("utf-8")
            return n
        except UnicodeDecodeError:
            n -= 1
    return 0


def sniff_delimiter(sample: str, path: str) -> str:
    ext = os.path.splitext(path)[1].lower().lstrip(".")
    if ext in ("tsv", "tab"):
        return "\t"
    lines = [ln for ln in sample.splitlines() if ln.strip()][:20]
    if not lines:
        return ","
    best = (",", 0.0, 0)
    for cand in (",", "\t", ";", "|"):
        counts = []
        for line in lines:
            n, inq = 0, False
            for ch in line:
                if ch == '"':
                    inq = not inq
                elif ch == cand and not inq:
                    n += 1
            counts.append(n)
        first = counts[0]
        if first == 0:
            continue
        consistent = sum(1 for c in counts if c == first)
        score = consistent / len(counts)
        if score > best[1] or (score == best[1] and first > best[2]):
            best = (cand, score, first)
    return best[0]


def looks_numeric(value: str) -> bool:
    v = value.strip().replace(",", "").replace(" ", "").replace("%", "")
    if not v:
        return False
    if v[:1] in ("$", "¥", "€", "£"):
        v = v[1:]
    try:
        float(v)
        return True
    except ValueError:
        return False


def looks_like_date(value: str) -> bool:
    v = value.strip()
    if len(v) < 6 or len(v) > 32:
        return False
    digits = sum(1 for c in v if c.isdigit())
    seps = sum(1 for c in v if c in "-/:")
    return digits >= 4 and seps >= 2


def classify(samples):
    considered = [s for s in samples if s.strip()][:50]
    if not considered:
        return Text
    numeric = sum(1 for s in considered if looks_numeric(s))
    if numeric * 10 >= len(considered) * 9:
        return Number
    dates = sum(1 for s in considered if looks_like_date(s))
    if dates * 10 >= len(considered) * 9:
        return Date
    return Text


def detect_header(first) -> bool:
    if not first or any(not c.strip() for c in first):
        return False
    seen = set()
    for c in first:
        k = c.strip().lower()
        if k in seen:
            return False
        seen.add(k)
    if any(looks_numeric(c) for c in first):
        return False
    return True


def column_letter(index: int) -> str:
    out = ""
    while True:
        out = chr(ord("A") + index % 26) + out
        if index < 26:
            break
        index = index // 26 - 1
    return out


def read_table(path: str, max_rows=None) -> dict:
    preview_rows = max_rows or PREVIEW_ROWS
    size = os.path.getsize(path)
    read_len = min(size, READ_LIMIT)
    partial_read = size > READ_LIMIT
    with open(path, "rb") as f:
        data = f.read(read_len)
    text, encoding = decode(data)
    sample = text.encode("utf-8")[:clamp_char_boundary(text, 64 * 1024)].decode("utf-8", "ignore")
    delimiter = sniff_delimiter(sample, path)

    rows = []
    total = 0
    malformed = 0
    reader = csv.reader(io.StringIO(text, newline=""), delimiter=delimiter)
    try:
        for record in reader:
            total += 1
            if len(rows) < preview_rows + 1:
                rows.append([str(x) for x in record])
    except csv.Error:
        malformed += 1
    if not rows:
        raise ValueError("这个文件里没有可解析的表格行。")

    has_header = detect_header(rows[0])
    header = rows.pop(0) if has_header else []
    if has_header:
        total = max(0, total - 1)

    width = max([len(r) for r in rows] + [len(header)])
    columns = []
    for i in range(width):
        samples = [r[i] for r in rows if i < len(r)]
        name = header[i].strip() if i < len(header) and header[i].strip() else column_letter(i)
        columns.append({"name": name, "kind": classify(samples)})

    for r in rows:
        if len(r) < width:
            r.extend([""] * (width - len(r)))
    truncated = total > preview_rows
    rows = rows[:preview_rows]

    notes = []
    if partial_read:
        notes.append(f"文件超过 {READ_LIMIT // 1024 // 1024}MB，只读取了前面一段，行数是「至少这么多」")
    if malformed > 0:
        notes.append(f"有 {malformed} 行无法解析，已跳过")

    delim_label = {"\t": "Tab", ";": ";", "|": "|"}.get(delimiter, ",")
    return {
        "columns": columns,
        "rows": rows,
        "total_rows": total,
        "truncated": truncated or partial_read,
        "count_is_partial": partial_read,
        "delimiter": delim_label,
        "encoding": encoding,
        "has_header": has_header,
        "note": "；".join(notes) if notes else None,
    }

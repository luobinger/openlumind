"""Port of mdo v0.14.7 `src-tauri/src/stream_draft.rs` (crash-safe streaming draft).

Per-session append-only NDJSON delta log (`<sid>.ndjson`, one JSON per line
`{g,t,r}`) + an atomic DOM snapshot (`<sid>.snap.json`, tmp+rename). Pure logic
(`safe_name`/`reconstruct`/`combine`) plus file IO. Faithful to the Rust source.

Verify: python test_stream_draft.py  (replays the Rust #[test] vectors).
"""
from __future__ import annotations

import json
import os
import re

_SAFE = re.compile(r"[^A-Za-z0-9_-]")


def safe_name(session_id: str) -> str:
    return _SAFE.sub("", session_id)[:64]


def reconstruct(content: str):
    gen = 0
    text, reasoning = "", ""
    seen = False
    for line in content.splitlines():
        line = line.strip()
        if not line:
            continue
        try:
            v = json.loads(line)
        except Exception:  # half-written line (killed mid-write) -> skip, keep the rest
            continue
        g = int(v.get("g", 0) or 0)
        if (not seen) or g > gen:
            gen, text, reasoning, seen = g, "", "", True
        if g == gen:
            if isinstance(v.get("t"), str):
                text += v["t"]
            if isinstance(v.get("r"), str):
                reasoning += v["r"]
    return gen, text, reasoning


def combine(sid, gen, text, reasoning, snap):
    snap_gen = snap[0] if snap else 0
    latest = max(gen, snap_gen)
    if gen == latest:
        t, r = text, reasoning
    else:
        t, r = "", ""
    html = html_at = None
    if snap and snap[0] == latest and snap[2]:
        html, html_at = snap[2], snap[1]
    if not t.strip() and not r.strip() and html is None:
        return None
    return {"sessionId": sid, "gen": latest, "text": t, "reasoning": r,
            "html": html, "htmlAt": html_at}


def append(drafts_dir, session_id, gen, text, reasoning):
    if not text and not reasoning:
        return
    sid = safe_name(session_id)
    if not sid:
        return
    os.makedirs(drafts_dir, exist_ok=True)
    rec = json.dumps({"g": gen, "t": text, "r": reasoning}, ensure_ascii=False)
    with open(os.path.join(drafts_dir, sid + ".ndjson"), "ab") as f:
        f.write(rec.encode("utf-8"))
        f.write(b"\n")
        f.flush()


def snapshot(drafts_dir, session_id, gen, at, html):
    sid = safe_name(session_id)
    if not sid or not html:
        return
    os.makedirs(drafts_dir, exist_ok=True)
    tmp = os.path.join(drafts_dir, sid + ".snap.json.tmp")
    path = os.path.join(drafts_dir, sid + ".snap.json")
    body = json.dumps({"gen": gen, "at": at, "html": html}, ensure_ascii=False)
    with open(tmp, "wb") as f:
        f.write(body.encode("utf-8"))
        f.flush()
    os.replace(tmp, path)


def read_all(drafts_dir):
    out = []
    if not os.path.isdir(drafts_dir):
        return out
    sids = []
    for name in os.listdir(drafts_dir):
        stem = None
        if name.endswith(".ndjson"):
            stem = name[:-7]
        elif name.endswith(".snap.json"):
            stem = name[:-10]
        if stem and stem not in sids:
            sids.append(stem)
    for sid in sids:
        try:
            content = open(os.path.join(drafts_dir, sid + ".ndjson"), "r", encoding="utf-8").read()
            gen, text, reasoning = reconstruct(content)
        except FileNotFoundError:
            gen, text, reasoning = 0, "", ""
        snap = None
        try:
            v = json.loads(open(os.path.join(drafts_dir, sid + ".snap.json"), "r", encoding="utf-8").read())
            if isinstance(v.get("html"), str):
                snap = (int(v.get("gen", 0) or 0), int(v.get("at", 0) or 0), v["html"])
        except Exception:
            snap = None
        entry = combine(sid, gen, text, reasoning, snap)
        if entry:
            out.append(entry)
    return out


def clear(drafts_dir, session_id):
    sid = safe_name(session_id)
    if not sid:
        return
    for suffix in (".ndjson", ".snap.json", ".snap.json.tmp"):
        try:
            os.remove(os.path.join(drafts_dir, sid + suffix))
        except OSError:
            pass

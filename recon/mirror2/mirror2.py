"""Session/browser-assist pure cores: appearance / browser_watch / chat_replay
window / browser_mirror console — 0.14.31-only modules.

Evidence (official binary strings): appearance values `light / mediumLight /
ultraDark` + `appearanceBased` selection; `chat_replay` with the conversation
store commands `conversation_rendered_load/put`, `fromSequence`,
`transcript_window` / `transcript_truncate` / `content_slice`;
`browser_mirror_console / available / input / start / window`; `fs_watch_since`
/ `fs_unwatch`.

Level: V2 reconstructed deterministic behavior; rules inferred from role are
documented at each function. Ring/cursor semantics are the parts tests can pin
offline — the OS/browser halves (real Chrome, real fs events) stay V3-bound.

Verify: python test_mirror2.py
"""
from __future__ import annotations

# ---- appearance ---------------------------------------------------------------
# Three UI densities beyond plain light/dark: the "appearanceBased" setting
# follows the system theme, and the dark side has two depths (mediumLight is a
# semi-dark hybrid — its exact palette lives in CSS tokens, which tests cannot
# pin; what CAN be pinned is the resolution order and the valid value set).

APPEARANCES = {"light", "mediumLight", "ultraDark"}


def resolve_appearance(pref: str, system_dark: bool) -> dict:
    p = str(pref or "").strip()
    if p == "appearanceBased":
        value = "ultraDark" if system_dark else "light"
        return {"ok": True, "value": value, "follows_system": True}
    if p in APPEARANCES:
        return {"ok": True, "value": p, "follows_system": False}
    return {"ok": False, "error": "bad_pref", "allowed": sorted(APPEARANCES | {"appearanceBased"})}


# ---- fs_watch (browser_watch) -------------------------------------------------
# Incremental directory scan: everything newer than the `since` token is
# reported; the token is the max mtime seen, so the next scan is O(changed).
# Deleted files surface via the caller diffing its own index — the watcher only
# guarantees "everything with mtime > token is in the result".

def fs_watch_since(entries: list, since: float = 0.0) -> dict:
    """entries: [{path, mtime}]. Returns changed paths + the next token.
    Token monotonicity matters: two files with the same mtime must BOTH survive
    a scan (token = max mtime, inclusive compare on the next round would re-
    report them — acceptable; dropping one is not)."""
    hit = sorted((e["path"] for e in entries if float(e.get("mtime", 0)) > since),
                 key=lambda p: (p,))
    token = max([float(e.get("mtime", 0)) for e in entries] + [since])
    return {"changed": hit, "since": token}


# ---- chat_replay: rendered-window paging --------------------------------------

def render_window(events: list, from_seq: int, max_items: int = 50) -> dict:
    """One page of the rendered conversation, cursor-based.

    Evidence: conversation_rendered_load carries fromSequence; the store keeps
    a bounded window (transcript_truncate), so a replay must page forward.
    from_seq is EXCLUSIVE (the id of the last event the client already has, 0
    = from the start) — inclusive cursors double-render the boundary item on
    refresh, which was the classic duplicate-message defect shape.
    """
    if not (isinstance(from_seq, int) and from_seq >= 0):
        return {"ok": False, "error": "bad_from_seq"}
    if not (isinstance(max_items, int) and 1 <= max_items <= 500):
        return {"ok": False, "error": "bad_max_items"}
    page = [e for e in (events or [])
            if isinstance(e, dict) and isinstance(e.get("seq"), int)
            and e["seq"] > from_seq]
    page.sort(key=lambda e: e["seq"])
    take = page[:max_items]
    next_seq = from_seq
    if take:
        next_seq = take[-1]["seq"]
    more = len(page) > len(take)
    return {"ok": True, "items": take, "next_seq": next_seq, "has_more": more}


def truncate_events(events: list, cap: int) -> dict:
    """transcript_truncate: keep the newest `cap` events, return how many were
    dropped so the store can report it. Older-first drop, never reorder."""
    if cap <= 0:
        return {"events": [], "dropped": len(events or [])}
    evs = list(events or [])
    dropped = max(0, len(evs) - cap)
    return {"events": evs[dropped:], "dropped": dropped}


# ---- browser_mirror: console ring ---------------------------------------------

def mirror_console(entries: list, cap: int = 500, last_seq: int = 0) -> dict:
    """Console lines for the mirror pane: newest-first page after last_seq
    (exclusive cursor, same rationale as render_window), capped ring so a
    chatty page cannot grow the mirror without bound. Malformed entries are
    skipped, not fatal — a page throwing console garbage must not break the
    mirror."""
    clean = []
    for e in (entries or []):
        if not isinstance(e, dict):
            continue
        seq = e.get("seq")
        if not (isinstance(seq, int) and seq > last_seq):
            continue
        clean.append({"seq": seq, "level": str(e.get("level") or "log"),
                      "text": str(e.get("text") or "")})
    clean.sort(key=lambda x: x["seq"])
    kept = clean[-cap:]
    next_seq = kept[-1]["seq"] if kept else last_seq
    return {"ok": True, "lines": list(reversed(kept)), "next_seq": next_seq,
            "dropped": len(clean) - len(kept)}

#!/usr/bin/env python3
"""Produce human-readable per-session transcripts from an lc1-encrypted DB.

    python make_readable.py --key <64hex> --out ./lc1_readable
"""
from __future__ import annotations

import argparse
import json
import os
import sys

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import lc1  # noqa: E402
from lc1tool import open_db_readonly, DEFAULT_DB  # noqa: E402


def dec(value, key, context):
    raw = value.encode() if isinstance(value, str) else bytes(value)
    if raw.startswith(b"lc1:"):
        _, _, pt = lc1.open_sealed(raw, key, alg="aes-256-gcm", aad=lc1.CONTEXTS[context])
        return json.loads(pt.decode("utf-8"))
    return None


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--db", default=DEFAULT_DB)
    ap.add_argument("--key", required=True)
    ap.add_argument("--out", default="./lc1_readable")
    a = ap.parse_args()
    key = lc1.key_from_arg(a.key)
    con = open_db_readonly(a.db)
    cur = con.cursor()
    os.makedirs(os.path.join(a.out, "sessions"), exist_ok=True)

    sessions = {}
    for sid, sj in cur.execute("select session_id, session_json from conversation_sessions"):
        try:
            sessions[sid] = dec(sj, key, "sessions") or {}
        except Exception:
            sessions[sid] = {}

    # events ordered
    events = {}
    for sid, seq, payload in cur.execute(
            "select session_id, sequence, payload from conversation_transcript_events order by session_id, sequence"):
        try:
            events.setdefault(sid, []).append((seq, dec(payload, key, "events")))
        except Exception:
            pass

    index = []
    total_msgs = 0
    for sid, meta in sessions.items():
        evs = [p for _, p in events.get(sid, []) if isinstance(p, dict)]
        md = []
        title = meta.get("name") or sid
        md.append(f"# {title}\n")
        md.append(f"- session_id: `{sid}`")
        md.append(f"- mode: {meta.get('mode')}  model: {meta.get('model')}")
        md.append(f"- project: {meta.get('project')}")
        md.append(f"- messages: {len(evs)}\n")
        for p in evs:
            role = p.get("role", "?")
            content = p.get("content", "")
            if isinstance(content, list):
                content = json.dumps(content, ensure_ascii=False)
            md.append(f"## {role}\n\n{content}\n")
        fn = os.path.join(a.out, "sessions", f"{sid}.md")
        with open(fn, "w", encoding="utf-8") as f:
            f.write("\n".join(md))
        total_msgs += len(evs)
        index.append((sid, title, meta.get("mode"), meta.get("model"),
                      meta.get("project"), len(evs)))

    with open(os.path.join(a.out, "INDEX.md"), "w", encoding="utf-8") as f:
        f.write("# Mr. Day One 会话导出\n\n")
        f.write(f"共 {len(index)} 个会话，{total_msgs} 条消息。\n\n")
        f.write("| session_id | 名称 | 模式 | 模型 | 项目 | 消息数 |\n|---|---|---|---|---|---|\n")
        for sid, title, mode, model, proj, n in sorted(index, key=lambda x: -x[5]):
            f.write(f"| {sid} | {title} | {mode} | {model} | {proj} | {n} |\n")
    print(f"wrote {len(index)} sessions, {total_msgs} messages -> {a.out}")
    print(f"index: {os.path.join(a.out, 'INDEX.md')}")


if __name__ == "__main__":
    raise SystemExit(main())

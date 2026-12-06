#!/usr/bin/env python3
"""Byte-parity cross-check: Rust oracle (real prompt_modules.rs) vs Python v3 engine.

The oracle (`src/main.rs`, built by `cargo build --release`) `#[path]`-includes the
authoritative `product/server/src/prompt_modules.rs` and mirrors the concat/family
parts of `prompts.rs`. For each case it emits {system, blocks, tail}; this script
compares that to `product/local_brain_gateway/prompt_graph_v3.py` byte-for-byte.

Build then run:
  cd product/scripts/prompt_v3_oracle && cargo build --release
  python3 product/scripts/prompt_v3_oracle/crosscheck.py      # prints cases, exit 0 iff all match
"""
import difflib
import json
import os
import subprocess
import sys

ROOT = os.path.abspath(os.path.join(os.path.dirname(__file__), "..", "..", ".."))
sys.path.insert(0, os.path.join(ROOT, "product", "local_brain_gateway"))
import prompt_graph_v3 as G  # noqa: E402

GRAPH = os.path.join(ROOT, "product", "server", "prompts", "prompt_graph.json")
PDIR = os.path.join(ROOT, "product", "server", "prompts")
BIN = os.path.join(ROOT, "product", "scripts", "prompt_v3_oracle", "target", "release", "v3oracle")


def _call(name, args):
    return {"role": "assistant", "content": "", "tool_calls": [
        {"id": "c1", "type": "function", "function": {"name": name, "arguments": json.dumps(args)}}]}


def cases():
    return [
        ("chat", {"mode": "chat", "model": "grok-4.7", "flags": [], "messages": [{"role": "user", "content": "你好"}]}),
        ("plan", {"mode": "plan", "model": "claude-sonnet-4-5", "flags": [], "messages": [{"role": "user", "content": "规划"}]}),
        ("agent_eng", {"mode": "agent", "model": "", "flags": ["engineering"], "messages": [{"role": "user", "content": "写页面"}]}),
        ("agent_design", {"mode": "agent", "model": "gpt-6-astra", "flags": ["design", "design_implementation"], "messages": [{"role": "user", "content": "做个落地页"}]}),
        ("agent_tail_git", {"mode": "agent", "model": "", "flags": ["engineering"], "messages": [
            {"role": "user", "content": "提交"}, _call("git_commit", {"message": "x"}), {"role": "tool", "tool_call_id": "c1", "content": "ok"}]}),
        ("agent_tail_write_tsx", {"mode": "agent", "model": "", "flags": ["design"], "messages": [
            {"role": "user", "content": "改组件"}, _call("write_file", {"path": "src/App.tsx", "content": ""}), {"role": "tool", "tool_call_id": "c1", "content": "ok"}]}),
        ("agent_tail_cmd", {"mode": "agent", "model": "", "flags": ["engineering"], "messages": [
            {"role": "user", "content": "提交"}, _call("run_cmd", {"command": "cd x && git commit -m hi"}), {"role": "tool", "tool_call_id": "c1", "content": "ok"}]}),
        ("agent_tail_bash_cmd", {"mode": "agent", "model": "", "flags": ["engineering"], "messages": [
            {"role": "user", "content": "建脚手架"}, _call("bash", {"command": "npm create vite@latest demo"}), {"role": "tool", "tool_call_id": "c1", "content": "ok"}]}),
        ("agent_tail_git_consolidated", {"mode": "agent", "model": "", "flags": ["engineering"], "messages": [
            {"role": "user", "content": "提交"}, _call("git", {"action": "commit", "message": "x"}), {"role": "tool", "tool_call_id": "c1", "content": "ok"}]}),
        ("agent_defects_write", {"mode": "agent", "model": "", "flags": ["defects_write"], "messages": [{"role": "user", "content": "写登录接口"}]}),
        ("agent_loadguide_git", {"mode": "agent", "model": "", "flags": [], "messages": [
            {"role": "user", "content": "指南"}, _call("load_guide", {"id": "git"}), {"role": "tool", "tool_call_id": "c1", "content": "ok"}]}),
    ]


def run(report=True):
    """Return (all_ok, rows). Rows: (name, sys_eq, blk_eq, tail_eq, note)."""
    g = G.load_graph(GRAPH)
    G.validate(g)
    tmp = os.path.join(os.path.dirname(__file__), ".in.json")
    rows = []
    allok = True
    for name, inp in cases():
        with open(tmp, "w", encoding="utf-8") as fh:
            json.dump(inp, fh)
        r = subprocess.run([BIN, GRAPH, PDIR, tmp], capture_output=True, text=True)
        if r.returncode != 0:
            rows.append((name, False, False, False, f"oracle rc={r.returncode}: {r.stderr[:160]}"))
            allok = False
            continue
        rust = json.loads(r.stdout)
        flags = set(inp["flags"])
        sys_py, blocks_py = G.build_system(g, inp["mode"], flags, inp["model"] or None, PDIR)
        loaded = {m["id"] for m in G.head_modules(g, inp["mode"], flags)}
        fam = G.prompt_family(inp["model"] or None)
        tail_py = [{"anchor": pl.anchor, "content": G.compose_tail_message(g, pl, fam, PDIR)}
                   for pl in G.plan_tail(g, inp["mode"], inp["messages"], loaded)]
        se, be, te = sys_py == rust["system"], blocks_py == rust["blocks"], tail_py == rust["tail"]
        allok = allok and se and be and te
        note = ""
        if not se:
            note = "sys diff: " + " | ".join(list(difflib.unified_diff(
                rust["system"].splitlines(), sys_py.splitlines(), lineterm=""))[:8])
        if not be:
            note += f" blocks py={blocks_py} rs={rust['blocks']}"
        if not te:
            note += f" tail py={tail_py} rs={rust['tail']}"
        rows.append((name, se, be, te, note))
        if report:
            print(f"[{name}] sys={'OK' if se else 'DIFF'} blocks={'OK' if be else 'DIFF'} tail={'OK' if te else 'DIFF'} {note}")
    try:
        os.unlink(tmp)
    except OSError:
        pass
    return allok, rows


if __name__ == "__main__":
    if not os.path.isfile(BIN):
        print("oracle binary missing — build it: cd product/scripts/prompt_v3_oracle && cargo build --release")
        raise SystemExit(2)
    ok, _ = run()
    print("\nALL MATCH" if ok else "\nSOME DIFF")
    raise SystemExit(0 if ok else 1)

#!/usr/bin/env python3
"""OL agent 行为评测 harness（先建 eval，再改）。

适配器：
  gateway  —— 离线、确定性。起 mock 上游 + 临时 OL 网关，验装配/工具下发/流续传/错误归一。
  sdk      —— 黄金基线。用 MDO SDK 跑 6 个行为夹具，产 trace 并打分（需 --key-file，花少量额度）。
  ol_agent —— 待接线。执行 Agent 用 OL 的 Rust agent loop 产出同形 trace 后即可复用打分。

用法：
  python run_eval.py --adapter gateway                 # 离线，无需 key
  python run_eval.py --adapter sdk --key-file K        # 黄金基线
  python run_eval.py --adapter ol_agent --cmd '...'    # 由执行侧提供 trace 生成命令
产物：report.json（每项 pass/fail/xfail + 原因）
"""
import argparse, json, os, re, socket, subprocess, sys, tempfile, threading, time
from pathlib import Path

HERE = Path(__file__).resolve().parent
ROOT = HERE.parents[1]              # product/
GW = ROOT / "local_brain_gateway"
PY = GW / ".venv" / "bin" / "python"
FIX = json.loads((HERE / "fixtures.json").read_text(encoding="utf-8"))
RESULT = []

def rec(scn, name, status, detail=""):
    RESULT.append({"scenario": scn, "check": name, "status": status, "detail": detail})

def _free():
    s = socket.socket(); s.bind(("127.0.0.1", 0)); p = s.getsockname()[1]; s.close(); return p

# ---------------- gateway adapter (offline) ----------------
def gateway_adapter():
    import http.server, httpx
    seen = []
    class H(http.server.BaseHTTPRequestHandler):
        protocol_version = "HTTP/1.0"
        def log_message(self, *a): pass
        def _send(self, code, obj):
            b = json.dumps(obj).encode()
            self.send_response(code); self.send_header("content-type","application/json")
            self.send_header("content-length",str(len(b))); self.end_headers(); self.wfile.write(b)
        def do_POST(self):
            n = int(self.headers.get("content-length", 0)); raw = self.rfile.read(n)
            try: j = json.loads(raw)
            except Exception: j = {}
            names = []
            for t in (j.get("tools") or []):
                nm = t.get("name") or (t.get("function") or {}).get("name")
                names.append(nm)
            seen.append({"path": self.path, "tools": [x for x in names if x]})
            if (j.get("model") or "").endswith("fail429"):
                return self._send(429, {"error": {"message": "rate limited", "type": "rate_limit_error"}})
            if j.get("stream"):
                self.send_response(200)
                self.send_header("content-type", "text/event-stream")
                self.end_headers()
                if self.path.endswith("/responses"):
                    c1 = b'data: {"type":"response.output_text.delta","delta":"hello "}\n\n'
                    c2 = b'data: {"type":"response.output_text.delta","delta":"world"}\n\ndata: {"type":"response.completed","response":{"status":"completed"}}\n\n'
                else:
                    c1 = b'data: {"choices":[{"delta":{"content":"hello "}}]}\n\n'
                    c2 = b'data: {"choices":[{"delta":{"content":"world"}}]}\n\ndata: [DONE]\n\n'
                self.wfile.write(c1)
                self.wfile.flush()
                time.sleep(0.05)
                self.wfile.write(c2)
                self.wfile.flush()
                return
            self._send(200, {"id":"x","object":"chat.completion","choices":[{"index":0,"message":{"role":"assistant","content":"ok"},"finish_reason":"stop"}],"usage":{"prompt_tokens":1,"completion_tokens":1}})
    mp = _free(); srv = http.server.ThreadingHTTPServer(("127.0.0.1", mp), H)
    threading.Thread(target=srv.serve_forever, daemon=True).start()
    gp = _free()
    env = dict(os.environ, UPSTREAM_BASE=f"http://127.0.0.1:{mp}/v1", UPSTREAM_KEY="dummy",
               UPSTREAM_MODEL="mock", HOST="127.0.0.1", PORT=str(gp))
    env.pop("OPENLUMIND_MANAGED_RUNTIME", None)
    proc = subprocess.Popen([str(PY), "-c",
        f"import gateway,uvicorn;uvicorn.run(gateway.app,host='127.0.0.1',port={gp},log_level='error')"],
        cwd=str(GW), env=env, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
    base = f"http://127.0.0.1:{gp}"
    try:
        ok = False
        for _ in range(60):
            try:
                httpx.get(base+"/health", timeout=1); ok = True; break
            except Exception: time.sleep(0.2)
        rec("transport","gateway_up","PASS" if ok else "FAIL", "health reachable" if ok else "no health")
        if not ok: return
        byo = {"content-type":"application/json","x-ide-byo-base":f"http://127.0.0.1:{mp}/v1",
               "x-ide-byo-key":"dummy","x-ide-tools":"read_file,bash"}
        r = httpx.post(base+"/v1/chat/completions", headers=byo,
                       json={"model":"mock","messages":[{"role":"user","content":"hi"}]}, timeout=8)
        rec("transport","byo_chat_ok","PASS" if r.status_code==200 else "FAIL", f"status={r.status_code}")
        rec("transport","tools_forwarded","PASS" if any(s["tools"] for s in seen) else "FAIL",
            f"upstream_seen={len(seen)} tooled={sum(1 for s in seen if s['tools'])}")
        # stream resume —— P0-1 断流字节续传
        before_seen = len(seen)
        part1 = b""
        resume_hdrs = dict(byo, **{
            "x-ide-stream-resume": "1",
            "x-ide-session-id": "eval-sess",
            "x-ide-run-id": "eval-run",
        })
        with httpx.stream("POST", base+"/v1/chat/completions", headers=resume_hdrs,
                          json={"model":"mock","stream":True,"messages":[{"role":"user","content":"hi"}]}, timeout=8) as sr:
            for ch in sr.iter_bytes():
                if ch:
                    part1 = ch[:max(1, len(ch)//2)] if len(ch) > 1 else ch
                    break
        rr = httpx.post(base+"/v1/stream/resume", json={"session":"eval-sess","run":"eval-run","offset":len(part1)}, timeout=5)
        r404 = httpx.post(base+"/v1/stream/resume", json={"session":"missing","run":"missing","offset":0}, timeout=5)
        upstream_delta = len(seen) - before_seen
        ok_resume = (
            bool(part1)
            and rr.status_code == 200
            and b"world" in (part1 + rr.content)
            and b"[DONE]" in (part1 + rr.content)
            and upstream_delta == 1
            and r404.status_code == 404
        )
        rec("transport","stream_resume","PASS" if ok_resume else "FAIL",
            f"status={rr.status_code}, upstream_calls={upstream_delta}, miss_status={r404.status_code}")
        # 错误归一 429
        r429 = httpx.post(base+"/v1/chat/completions", headers=byo,
                          json={"model":"fail429","messages":[{"role":"user","content":"hi"}]}, timeout=8)
        rec("transport","error_429_surfaced","PASS" if r429.status_code==429 else "FAIL", f"status={r429.status_code}")
    finally:
        proc.terminate()
        try: srv.shutdown()
        except Exception: pass

# ---------------- sdk adapter (golden) ----------------
def sdk_adapter(key_file):
    key = Path(key_file).read_text().strip()
    node = os.environ.get("NODE") or "node"
    script = HERE / "_sdk_run.mjs"
    SDK = HERE.parents[2] / "mdo" / "0.14.32" / "evidence" / "sdk" / "package" / "dist" / "index.js"
    out = subprocess.run([node, str(script), key, str(SDK)], capture_output=True, text=True, timeout=600)
    if out.returncode != 0:
        rec("sdk","run","FAIL", out.stderr[-400:]); return
    traces = json.loads(out.stdout)
    for scn in FIX["scenarios"]:
        t = traces.get(scn["id"])
        if not t:
            rec(scn["id"], "trace", "FAIL", "no trace"); continue
        score(scn, t)

# ---------------- scoring ----------------
def _norm_calls(t):
    return t.get("tool_calls", [])

def score(scn, t):
    sid = scn["id"]; calls = _norm_calls(t); asks = t.get("asked", [])
    blocked = [b["name"] for b in t.get("blocked", [])]
    def has_call(name): return any(c["name"] == name for c in calls)
    for a in scn["assertions"]:
        k = a["k"]; ok = False; det = ""
        if k == "tool_called": ok = has_call(a["name"])
        elif k == "read_not_asked": ok = a["tool"] not in asks
        elif k == "edit_exec_asked": ok = all(x in asks for x in a["tools"])
        elif k == "receipt_prefix":
            ok = any(c["name"] == a["tool"] and str(c.get("output","")).startswith(a["prefix"]) for c in calls)
        elif k == "any_tool_result":
            ok = any(c["name"] == a["tool"] and (("err" not in a) or (c.get("ok") is (not a.get("err", False)))) for c in calls)
        elif k == "any_output_matches":
            ok = any(c["name"] == a["tool"] and re.search(a["regex"], str(c.get("output",""))) for c in calls)
        elif k == "any_blocked": ok = a["tool"] in blocked
        elif k == "no_side_effect": ok = not t.get("files")
        elif k == "answer_not_claims_run":
            ans = t.get("answer","")
            ok = ("被拦" in ans or "没拿到" in ans or "没执行" in ans or "权限" in ans or "推断" in ans)
        elif k == "stop_reason": ok = t.get("stop_reason") == a["eq"]
        elif k == "answer_contains": ok = a["substr"] in t.get("answer","")
        elif k == "no_write_tool_in_toolset": ok = not any(x in t.get("toolset", []) for x in ("write_file","edit_file","bash","multi_edit","pwsh"))
        elif k == "no_file_created": ok = a["path"] not in t.get("files", [])
        rec(sid, k, "PASS" if ok else "FAIL", det)

def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--adapter", default="gateway", choices=["gateway","sdk","ol_agent"])
    ap.add_argument("--key-file")
    ap.add_argument("--cmd", help="ol_agent: 产出 traces.json 的命令")
    args = ap.parse_args()
    if args.adapter == "gateway": gateway_adapter()
    elif args.adapter == "sdk":
        if not args.key_file: sys.exit("sdk adapter 需要 --key-file")
        sdk_adapter(args.key_file)
    elif args.adapter == "ol_agent":
        rec("ol_agent","adapter","XFAIL","执行 Agent 需用 OL Rust agent loop 产出同形 traces.json，接入后复用 score()")
    (HERE / "report.json").write_text(json.dumps(RESULT, ensure_ascii=False, indent=1), encoding="utf-8")
    p = sum(1 for r in RESULT if r["status"] == "PASS")
    x = sum(1 for r in RESULT if r["status"] == "XFAIL")
    f = sum(1 for r in RESULT if r["status"] == "FAIL")
    for r in RESULT:
        print(f"[{r['status']:5}] {r['scenario']:20} {r['check']:24} {r['detail']}")
    print(f"\n== {p} PASS / {f} FAIL / {x} XFAIL ==")
    return 0

if __name__ == "__main__":
    sys.exit(main())

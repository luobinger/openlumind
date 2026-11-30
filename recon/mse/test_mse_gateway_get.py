"""GET requests seal envelope in x-mse-q; ensure gateway handles that path."""
import json, os, sys, time
import httpx
HERE = os.path.dirname(os.path.abspath(__file__)); sys.path.insert(0, os.path.join(HERE, "..", "..", "recon", "mse"))
import mse_establish as E, mse_envelope as M
BASE = os.environ.get("OPENLUMIND_GATEWAY", "http://127.0.0.1:8787")

def _headers(sess, pk, seq, ts, q, method="GET"):
    return {"Authorization": "Bearer openlumind-superadmin-local", "x-mse-v": "1",
            "x-mse-kid": pk["kid"], "x-mse-epk": sess["epk_b64u"], "x-mse-sid": sess["sid"],
            "x-mse-seq": str(seq), "x-mse-ts": str(ts), "x-mse-q": q}

def _get(path):
    pk = E.fetch_pubkey(BASE); sess, _ = E.establish_from_pubkey(pk)
    seq, ts = 1, int(time.time()*1000)
    inner = {"q": path.split("?",1)[1] if "?" in path else "", "b": None, "h": {}}
    env = M.seal(sess["k_c2s"], M.aad_req(sess["sid"], seq, ts, "GET", path.split("?",1)[0]),
                 json.dumps(inner).encode())
    with httpx.Client(timeout=30, trust_env=False) as c:
        return c.get(BASE + path, headers=_headers(sess, pk, seq, ts, E.b64u(env))), sess, seq, path.split("?",1)[0]

def test_me_get_sealed():
    r, sess, seq, path = _get("/api/me?_=1")
    assert r.status_code == 200, (r.status_code, r.text[:200])
    plain = M.open_(sess["k_s2c"], M.aad_res(sess["sid"], seq, path), r.content)
    assert json.loads(plain)["b"]["role"] == "superadmin"

def test_ide_prompts_get_sealed():
    r, sess, seq, path = _get("/api/ide-prompts")
    assert r.status_code == 200, (r.status_code, r.text[:200])
    plain = M.open_(sess["k_s2c"], M.aad_res(sess["sid"], seq, path), r.content)
    d = json.loads(plain)["b"]
    assert len(d["prompts"]) >= 20 and len(d["tools"]) >= 100

def test_assemble_sealed():
    pk = E.fetch_pubkey(BASE); sess, _ = E.establish_from_pubkey(pk)
    seq, ts = 1, int(time.time()*1000)
    path = "/api/ide/assemble"
    payload = {"model":"grok/grok-4.7@500k","stream":False,
               "messages":[{"role":"user","content":"只回复 OK","x_ide_k":0}]}
    env = M.seal(sess["k_c2s"], M.aad_req(sess["sid"], seq, ts, "POST", path),
                 json.dumps({"q":"","b":payload,"h":{}}).encode())
    headers = {"Authorization":"Bearer openlumind-superadmin-local","Content-Type":"application/mse-sealed",
               "x-mse-v":"1","x-mse-kid":pk["kid"],"x-mse-epk":sess["epk_b64u"],
               "x-mse-sid":sess["sid"],"x-mse-seq":str(seq),"x-mse-ts":str(ts)}
    with httpx.Client(timeout=30, trust_env=False) as c:
        r = c.post(BASE + path, content=env, headers=headers)
    assert r.status_code == 200, (r.status_code, r.text[:200])
    d = json.loads(M.open_(sess["k_s2c"], M.aad_res(sess["sid"], seq, path), r.content))["b"]
    assert isinstance(d.get("messages"), list) and len(d["messages"]) >= 2
    assert any(m.get("x_ide_k") == 0 for m in d["messages"])


def test_assemble_ignores_false_gzip_header():
    """MSE inner headers may carry gzip while the body is plain JSON."""
    with httpx.Client(timeout=10, trust_env=False) as c:
        r = c.post(BASE + "/api/ide/assemble", content=b"{}",
                   headers={"Content-Type": "application/json", "Content-Encoding": "gzip"})
    assert r.status_code == 400, (r.status_code, r.text[:200])
    assert "messages must be an array" in r.text


if __name__ == "__main__":
    test_me_get_sealed(); print("PASS sealed GET /api/me")
    test_ide_prompts_get_sealed(); print("PASS sealed GET /api/ide-prompts")
    test_assemble_sealed(); print("PASS sealed POST /api/ide/assemble")
    test_assemble_ignores_false_gzip_header(); print("PASS false gzip header")


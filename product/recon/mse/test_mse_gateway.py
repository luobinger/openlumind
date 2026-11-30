"""MSE server end-to-end test against the running local gateway.

Simulates the 0.14.7 desktop client: pubkey -> ECDH derive -> sealed request ->
open sealed JSON response / sealed SSE frames.
"""
import os
import sys
import json
import time
import urllib.request

import httpx

HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, os.path.join(HERE, "..", "recon", "mse"))
import mse_establish as E
import mse_envelope as M

BASE = os.environ.get("OPENLUMIND_GATEWAY", "http://127.0.0.1:8787")
MODEL = os.environ.get("UPSTREAM_MODEL", "grok/grok-4.7@500k")
KEY = os.environ.get("UPSTREAM_KEY", "magpie")


def _derive_client():
    pk = E.fetch_pubkey(BASE)
    sess, _priv = E.establish_from_pubkey(pk)
    return pk, sess


def _sealed_post(sess, pk, payload, stream=False):
    seq = 1
    ts = int(time.time() * 1000)
    path = "/v1/chat/completions"
    inner = {"q": "", "b": payload, "h": {}}
    plain = json.dumps(inner, ensure_ascii=False).encode()
    env = M.seal(sess["k_c2s"], M.aad_req(sess["sid"], seq, ts, "POST", path), plain)
    headers = {
        "Content-Type": "application/mse-sealed",
        "Authorization": f"Bearer {KEY}",
        "x-mse-v": "1",
        "x-mse-kid": pk["kid"],
        "x-mse-epk": sess["epk_b64u"],
        "x-mse-sid": sess["sid"],
        "x-mse-seq": str(seq),
        "x-mse-ts": str(ts),
        "x-mse-stream": "1",
    }
    with httpx.Client(timeout=120, trust_env=False) as c:
        r = c.post(BASE + path, content=env, headers=headers)
    return seq, path, r


def test_mse_json_roundtrip():
    pk, sess = _derive_client()
    payload = {"model": MODEL, "messages": [{"role": "user", "content": "只回复 OK"}],
               "max_tokens": 20, "stream": False}
    seq, path, r = _sealed_post(sess, pk, payload)
    assert r.status_code in (200, 201), (r.status_code, r.text[:200])
    plain = M.open_(sess["k_s2c"], M.aad_res(sess["sid"], seq, path), r.content)
    inner = json.loads(plain)
    content = inner["b"]["choices"][0]["message"]["content"]
    assert content.strip(), inner


def test_mse_stream_frames():
    pk, sess = _derive_client()
    payload = {"model": MODEL, "messages": [{"role": "user", "content": "数到 3"}],
               "max_tokens": 40, "stream": True}
    seq, path, r = _sealed_post(sess, pk, payload)
    assert r.status_code == 200, (r.status_code, r.text[:200])
    assert r.headers.get("x-mse-stream") == "1"
    assert r.headers.get("x-mse-sid") == sess["sid"]
    got = []
    eos = False
    frame = 0
    for line in r.text.splitlines():
        data = line.strip()
        if not data.startswith("data:"):
            continue
        data = data[5:].strip()
        if not data:
            continue
        try:
            plain = M.open_(sess["k_s2c"], M.aad_sse(sess["sid"], seq, frame),
                            E.b64u_d(data))
        except Exception:
            continue
        frame += 1
        if plain == b'{"__mse_eos":true}':
            eos = True
            break
        for inner_line in plain.decode("utf-8", "replace").splitlines():
            if inner_line.startswith("data:"):
                got.append(inner_line[5:].strip())
    assert got, "no SSE frames"
    assert eos, "missing sealed EOS frame"


if __name__ == "__main__":
    test_mse_json_roundtrip(); print("PASS mse json")
    test_mse_stream_frames(); print("PASS mse sse")
    print("2/2 passed")

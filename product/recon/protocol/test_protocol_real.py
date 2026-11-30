"""protocol V3 against a REAL OpenAI-compatible upstream (opt-in).

Enable: MDO_REAL_TEST=1  (default SKIP so offline `run_all.sh` stays green)
Config via env: MDO_TEST_BASE (default http://127.0.0.1:3425/v1),
MDO_TEST_MODEL (default grok/grok-4.7@500k), MDO_TEST_KEY (default magpie).
"""
import json, os, sys, urllib.request
HERE = os.path.dirname(os.path.abspath(__file__)); sys.path.insert(0, HERE)
import protocol_wire as P

BASE = os.environ.get("MDO_TEST_BASE", "http://127.0.0.1:3425/v1")
MODEL = os.environ.get("MDO_TEST_MODEL", "grok/grok-4.7@500k")
KEY = os.environ.get("MDO_TEST_KEY", "magpie")

def _post(url, body, stream=False):
    req = urllib.request.Request(url, data=json.dumps(body).encode(),
        headers={"Content-Type": "application/json", "Authorization": f"Bearer {KEY}"}, method="POST")
    with urllib.request.urlopen(req, timeout=60) as r:
        return r.read()

def test_openai_real_nonstream():
    body = P.translate_request(P.OPENAI, {"model": MODEL,
        "messages": [{"role": "user", "content": "reply with the single word OK"}], "max_tokens": 16})
    url = P.endpoint_url(P.OPENAI, BASE)
    assert url.endswith("/chat/completions") and url.startswith(BASE)
    raw = _post(url, body)
    v = json.loads(raw)
    assert v["choices"][0]["message"]["content"].strip(), v

def test_openai_real_stream():
    body = P.translate_request(P.OPENAI, {"model": MODEL,
        "messages": [{"role": "user", "content": "count: 1 2 3"}], "max_tokens": 16, "stream": True})
    url = P.endpoint_url(P.OPENAI, BASE)
    raw = _post(url, body).decode("utf-8", "replace")
    saw = 0
    for line in raw.splitlines():
        s = line.strip()
        if s.startswith("data:") and s[5:].strip() and s[5:].strip() != "[DONE]":
            try:
                ev = json.loads(s[5:].strip()); saw += 1
            except Exception: pass
    assert saw >= 1, raw[:200]

if __name__ == "__main__":
    if os.environ.get("MDO_REAL_TEST") != "1":
        print("SKIP real upstream (set MDO_REAL_TEST=1)"); sys.exit(0)
    test_openai_real_nonstream(); print("PASS openai real non-stream")
    test_openai_real_stream(); print("PASS openai real stream")
    print("\n2/2 passed (real upstream)")

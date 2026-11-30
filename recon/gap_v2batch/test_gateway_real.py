"""Real-wire e2e: gateway translation against a REAL anthropic/xai upstream.

Opt-in like test_protocol_real.py: MDO_REAL_E2E=1 (default SKIP so offline
run_all stays green). Requires the local gateway on :8787 (container or host)
and a registry entry per wire whose upstream serves the same model over both
wires — magpie (127.0.0.1:3425) does exactly that for grok:
/v1/chat/completions + /v1/messages + /v1/responses.

Verify (live): MDO_REAL_E2E=1 python test_gateway_real.py
"""
import json, os, sys
import urllib.request

BASE = os.environ.get("OPENLUMIND_GATEWAY", "http://127.0.0.1:8787")
TOKEN = "openlumind-superadmin-local"
ANTH_MODEL = os.environ.get("MDO_E2E_ANTH_MODEL", "grok/grok-4.7@500k-anthropic")
XAI_MODEL = os.environ.get("MDO_E2E_XAI_MODEL", "grok/grok-4.7@500k-xai")


def _post(body, timeout=60):
    req = urllib.request.Request(BASE + "/v1/chat/completions",
                                 data=json.dumps(body).encode(),
                                 headers={"Content-Type": "application/json",
                                          "Authorization": "Bearer " + TOKEN},
                                 method="POST")
    with urllib.request.urlopen(req, timeout=timeout) as r:
        return r.read()


def test_anthropic_wire_nonstream():
    v = json.loads(_post({"model": ANTH_MODEL, "stream": False, "max_tokens": 32,
                          "messages": [{"role": "user", "content": "reply with the single word OK"}]}))
    ch = v["choices"][0]
    assert v["object"] == "chat.completion" and ch["finish_reason"] == "stop"
    assert "OK" in ch["message"]["content"], v
    # magpie's usage accounting splits the prompt: prompt_tokens counts only
    # the UNCACHED delta; the full brain assembly lands in cache_read. The
    # assembly-rides-along check must sum both (observed live: 26 + 54656).
    assert v["usage"]["prompt_tokens"] + v["usage"].get("cache_read_input_tokens", 0) > 50000, \
        "full brain assembly must ride along"
    assert not ch["message"].get("tool_calls")


def test_anthropic_wire_stream():
    raw = _post({"model": ANTH_MODEL, "stream": True, "max_tokens": 64,
                 "messages": [{"role": "user", "content": "数到3"}]}).decode()
    chunks = []
    for line in raw.splitlines():
        s = line.strip()
        if s.startswith("data:") and s[5:].strip() and s[5:].strip() != "[DONE]":
            chunks.append(json.loads(s[5:].strip()))
    assert chunks, "decoded OpenAI chunks must arrive"
    content = "".join(c["choices"][0]["delta"].get("content", "")
                      for c in chunks if c.get("choices"))
    assert "3" in content, content
    # Terminal state must exist: a finish_reason somewhere in the stream.
    assert any(c.get("choices") and c["choices"][0].get("finish_reason") for c in chunks), raw[-300:]


def test_xai_wire_nonstream():
    v = json.loads(_post({"model": XAI_MODEL, "stream": False, "max_tokens": 32,
                          "messages": [{"role": "user", "content": "reply with the single word OK"}]}))
    ch = v["choices"][0]
    assert ch["finish_reason"] == "stop" and "OK" in ch["message"]["content"], v


if __name__ == "__main__":
    if os.environ.get("MDO_REAL_E2E") != "1":
        print("SKIP real-wire e2e (set MDO_REAL_E2E=1)")
        sys.exit(0)
    test_anthropic_wire_nonstream(); print("PASS anthropic wire non-stream")
    test_anthropic_wire_stream(); print("PASS anthropic wire stream")
    test_xai_wire_nonstream(); print("PASS xai wire non-stream")
    print("\n3/3 passed (real upstream)")

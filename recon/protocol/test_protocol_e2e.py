"""protocol V3 (logic end-to-end): translate request -> POST to a local mock
upstream that streams a real SSE fixture -> decode -> assemble. Offline, safe.
Covers Anthropic and xAI wires (request translation + HTTP + streaming decode).
"""
import json, os, sys, threading, urllib.request
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer

HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, HERE)
import protocol_wire as P
from protocol_anthropic_decoder import AnthropicDecoder
from protocol_xai_decoder import XaiResponsesDecoder

def _fixture(name):
    return open(os.path.join(HERE, "testdata", name), "rb").read()

def _serve(bytes_body):
    class H(BaseHTTPRequestHandler):
        def log_message(self, *a): pass
        def do_POST(self):
            n = int(self.headers.get("Content-Length", 0) or 0)
            if n: self.rfile.read(n)
            self.send_response(200)
            self.send_header("Content-Type", "text/event-stream")
            self.send_header("Content-Length", str(len(bytes_body)))
            self.end_headers()
            self.wfile.write(bytes_body)
    srv = ThreadingHTTPServer(("127.0.0.1", 0), H)
    threading.Thread(target=srv.serve_forever, daemon=True).start()
    return srv, srv.server_address[1]

def _post(url, body):
    req = urllib.request.Request(url, data=json.dumps(body).encode(),
                                 headers={"Content-Type": "application/json"}, method="POST")
    with urllib.request.urlopen(req, timeout=5) as r:
        return r.read()

def _assemble(chunks):
    a = {"content": "", "reasoning": "", "tools": [], "finish": [], "usage": None}
    for v in chunks:
        ch = v.get("choices") or []
        d = ch[0].get("delta", {}) if ch else {}
        if isinstance(d.get("content"), str): a["content"] += d["content"]
        if isinstance(d.get("reasoning_content"), str): a["reasoning"] += d["reasoning_content"]
        for c in d.get("tool_calls") or []:
            idx = c["index"]; slot = next((i for i,t in enumerate(a["tools"]) if t[0]==idx), None)
            if slot is None: a["tools"].append([idx,"","",""]); slot=len(a["tools"])-1
            if isinstance(c.get("id"),str) and c["id"]: a["tools"][slot][1]=c["id"]
            fn=c.get("function") or {}
            if isinstance(fn.get("name"),str) and fn["name"]: a["tools"][slot][2]=fn["name"]
            if isinstance(fn.get("arguments"),str): a["tools"][slot][3]+=fn["arguments"]
        if ch:
            fr=ch[0].get("finish_reason")
            if isinstance(fr,str) and fr: a["finish"].append(fr)
        if isinstance(v.get("usage"),dict): a["usage"]=v["usage"]
    return a

def _replay(decoder, sse_bytes):
    out=[]
    for line in sse_bytes.decode("utf-8","replace").splitlines():
        s=line.strip()
        if not s.startswith("data:"): continue
        data=s[5:].strip()
        if not data or data=="[DONE]": continue
        out.extend(decoder.push_event(json.loads(data)))
    return out

BODY = {"model":"m","messages":[{"role":"user","content":"hi"}],"max_tokens":100,"stream":True}

def test_anthropic_e2e():
    srv, port = _serve(_fixture("anthropic_tool_call.sse"))
    try:
        url = P.endpoint_url(P.ANTHROPIC, f"http://127.0.0.1:{port}")
        upstream_body = P.translate_request(P.ANTHROPIC, BODY)  # real translation
        assert "messages" in upstream_body and upstream_body["max_tokens"] == 100
        raw = _post(url, upstream_body)
        a = _assemble(_replay(AnthropicDecoder(), raw))
        assert a["reasoning"].startswith("用户问东京时间")
        assert a["content"] == "我查一下。"
        assert a["tools"][0][2] == "get_time" and a["tools"][0][3] == '{"tz": "Asia/Tokyo"}'
        assert a["finish"] == ["tool_use"]
    finally:
        srv.shutdown(); srv.server_close()

def test_xai_e2e():
    srv, port = _serve(_fixture("xai_responses_tool_call.sse"))
    try:
        url = P.endpoint_url(P.XAI, f"http://127.0.0.1:{port}")
        upstream_body = P.translate_request(P.XAI, BODY)
        assert "input" in upstream_body
        raw = _post(url, upstream_body)
        a = _assemble(_replay(XaiResponsesDecoder(), raw))
        assert a["tools"][0][2] == "get_weather"
        assert a["finish"] == ["tool_calls"]
    finally:
        srv.shutdown(); srv.server_close()

if __name__ == "__main__":
    test_anthropic_e2e(); print("PASS anthropic e2e")
    test_xai_e2e(); print("PASS xai e2e")
    print("\n2/2 passed")

#!/usr/bin/env python3
import os, json, threading, time, socket, pathlib, sys
os.environ.pop("PROMPTS_DIR", None)
os.environ.pop("KNOWLEDGE_DIR", None)
os.environ["UPSTREAM_BASE"] = "http://127.0.0.1:9911/v1"
os.environ["UPSTREAM_KEY"] = "testkey"
os.environ["UPSTREAM_MODEL"] = "mock-model"
os.environ["GATEWAY_TRUST_ENV"]="0"
# Isolate the model registry: a real active model here outranks UPSTREAM_BASE and
# would send the test request to a live upstream instead of the mock.
os.environ["OPENLUMIND_MODELS_JSON"] = "/tmp/e2e_models_empty.json"
open("/tmp/e2e_models_empty.json","w").write('{"items": [], "active": null}')
for _k in ["HTTP_PROXY","HTTPS_PROXY","ALL_PROXY","http_proxy","https_proxy","all_proxy","NO_PROXY","no_proxy"]:
    os.environ.pop(_k,None)

import uvicorn
from fastapi import FastAPI, Request
from fastapi.responses import JSONResponse

CAPT = "/tmp/e2e_upstream.json"
mock = FastAPI()
CAPT_ANT = "/tmp/e2e_upstream_ant.json"
@mock.post("/v1/messages")
async def up_messages(request: Request):
    b = await request.json(); open(CAPT_ANT,"w").write(json.dumps(b,ensure_ascii=False))
    return JSONResponse({"id":"msg","type":"message","role":"assistant","content":[{"type":"text","text":"MOCK_ANT"}]})

@mock.post("/v1/chat/completions")
async def up(request: Request):
    b = await request.json(); open(CAPT, "w").write(json.dumps(b, ensure_ascii=False))
    return JSONResponse({"id":"x","object":"chat.completion","choices":[{"index":0,"message":{"role":"assistant","content":"MOCK_OK"},"finish_reason":"stop"}],"usage":{}})

import gateway  # reads env at import

def serve(app, port):
    srv = uvicorn.Server(uvicorn.Config(app, host="127.0.0.1", port=port, log_level="error"))
    threading.Thread(target=srv.run, daemon=True).start()
    for _ in range(120):
        try: socket.create_connection(("127.0.0.1", port), 0.2).close(); return srv
        except Exception: time.sleep(0.05)
    raise SystemExit(f"port {port} not up")

serve(mock, 9911); serve(gateway.app, 8787)
import httpx
P=F=0
def ok(c,m):
    global P,F
    if c: P+=1; print("  PASS ",m)
    else: F+=1; print("  FAIL ",m)

# --- agent 端到端 ---
body={"model":"mock","stream":False,
      "messages":[{"role":"user","content":"database selection postgres vs mysql"}],
      "tools":[{"type":"function","function":{"name":"read_file","description":""}}]}
r=httpx.post("http://127.0.0.1:8787/v1/chat/completions", json=body, trust_env=False,
   headers={"x-ide-mode":"agent","x-ide-semantic":"engineering","x-ide-tools":"read_file,list_dir"}, timeout=30)
recv=json.load(open(CAPT))
sysc=recv["messages"][0].get("content","") if recv["messages"] and recv["messages"][0].get("role")=="system" else ""
tnames=[(t.get('function',t)).get('name') for t in recv.get("tools",[])]
rf=[t for t in recv["tools"] if (t.get('function',t)).get('name')=='read_file']
print("== ① agent 端到端 ==")
ok(r.status_code==200 and r.json()["choices"][0]["message"]["content"]=="MOCK_OK","网关→上游→回包 通(MOCK_OK)")
ok(len(sysc)>10000,"上游收到 system(len=%d) 即注入生效"%len(sysc))
ok("平台知识库" in sysc and "database/" in sysc,"system 含自动知识块(database)")
ok("read_file" in tnames and "list_dir" in tnames,"x-ide-tools 注入 read_file/list_dir")
ok(bool(rf) and len((rf[0].get('function',rf[0]).get('description') or ''))>50,"read_file 完整描述已回填")

# --- subagent 端到端 ---
body2={"model":"mock","stream":False,"messages":[{"role":"user","content":"investigate"}],"tools":[]}
r2=httpx.post("http://127.0.0.1:8787/v1/chat/completions", json=body2, trust_env=False,
   headers={"x-ide-mode":"subagent","x-ide-tools":"read_file,deploy_site,git_push"}, timeout=30)
recv2=json.load(open(CAPT))
sysc2=recv2["messages"][0].get("content","")
tn2=[(t.get('function',t)).get('name') for t in recv2.get("tools",[])]
print("== ① subagent 端到端 ==")
ok("read-only research sub-agent" in sysc2,"子代理人格注入(上游 system 命中)")
ok("read_file" in tn2 and "deploy_site" not in tn2 and "git_push" not in tn2,"工具拒绝清单生效")

print("== ①b /v1/messages (Anthropic) 端到端 ==")
ab={"model":"mock","stream":False,"messages":[{"role":"user","content":"database selection postgres vs mysql"}],"system":"(client)","max_tokens":64}
r3=httpx.post("http://127.0.0.1:8787/v1/messages", json=ab, trust_env=False,
   headers={"x-ide-mode":"agent","x-ide-semantic":"engineering","x-ide-tools":"read_file"}, timeout=30)
recv3=json.load(open(CAPT_ANT))
ok(r3.status_code==200 and r3.json().get("content",[{}])[0].get("text")=="MOCK_ANT","/v1/messages 网关→上游→回包 通")
ok("平台知识库" in (recv3.get("system") or "") and "(client)" in (recv3.get("system") or ""),"上游收到 system 注入知识块+保留原有")
ok(any(t.get("name")=="read_file" for t in recv3.get("tools",[])),"上游收到 anthropic 工具(read_file)")

print(f"\n==== E2E RESULT: {P} passed, {F} failed ====")
sys.exit(0 if F==0 else 1)

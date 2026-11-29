import os,json,httpx,pathlib
OUT=pathlib.Path(".reverse/mrdayone/cloud2"); OUT.mkdir(parents=True,exist_ok=True)
tok=json.load(open(os.path.expanduser("~/Library/Application Support/ai.devin.ide/settings.json")))["ai-config"]["apiKey"]
O="https://code.mrday.one"
c=httpx.Client(trust_env=False,verify=False,follow_redirects=True,timeout=12)
def shape(b):
    try:
        d=json.loads(b)
        if isinstance(d,list): return f"list[{len(d)}]"+(" keys="+str(list(d[0])[:6]) if d and isinstance(d[0],dict) else "")
        if isinstance(d,dict): return "dict keys="+str(list(d)[:8])
    except Exception: return "bytes"
    return "?"
def get(path,auth=False,save=None,binv=False):
    h={"Authorization":f"Bearer {tok}"} if auth else {}
    try:
        r=c.get(O+path,headers=h)
        b=r.content
        if save:
            (OUT/save).write_bytes(b)
        tag="OK" if r.status_code==200 else "X"
        print(f"  [{tag}] GET  {path:34} {r.status_code} {len(b):7}B  {shape(b) if not binv and r.status_code==200 else ('image' if binv else '')}")
        return r
    except Exception as e:
        print(f"  [ERR] GET  {path:34} {e}"); return None
def post(path,body,auth=True,save=None):
    h={"Authorization":f"Bearer {tok}","content-type":"application/json"} if auth else {"content-type":"application/json"}
    try:
        r=c.post(O+path,headers=h,json=body)
        b=r.content
        if save: (OUT/save).write_bytes(b)
        tag="OK" if r.status_code==200 else "X"
        print(f"  [{tag}] POST {path:34} {r.status_code} {len(b):7}B  {shape(b) if r.status_code==200 else b[:60]}")
        return r
    except Exception as e:
        print(f"  [ERR] POST {path:34} {e}"); return None

print("== 公开静态/内容 ==")
get("/api/logo.png",save="logo.png",binv=True)
get("/api/tools/catalog",save="tools_catalog.json")
get("/api/changelog",save="changelog.json")
get("/api/rankings",save="rankings.json")
get("/api/models",save="models.json")
get("/api/prices",save="prices.json")
get("/api/ide/update",save="ide_update.json")
get("/api/ide/releases",save="ide_releases.json")
get("/api/ide/downloads",save="ide_downloads.json")
get("/api/crypto/pubkey",save="crypto_pubkey.json")
docs=get("/api/docs",save="docs_list.json")
if docs and docs.status_code==200:
    try:
        lst=docs.json(); items=lst if isinstance(lst,list) else lst.get("docs") or lst.get("items") or []
        for d in items[:40]:
            slug=d.get("slug") if isinstance(d,dict) else str(d)
            if slug: get(f"/api/docs/{slug}", save=f"docs__{slug}.json")
    except Exception as e: print("  docs parse:",e)

print("== 用户鉴权 ==")
get("/api/skills",auth=True,save="user_skills.json")
get("/api/authz",auth=True,save="authz.json")
get("/api/knowledge/domains",auth=True,save="knowledge_domains.json")
get("/api/agent-traces",auth=True,save="agent_traces.json")
get("/api/sessions",auth=True,save="sessions.json")
get("/api/desktop/status",auth=True,save="desktop_status.json")
get("/api/models/status",auth=True,save="models_status.json")
post("/api/knowledge/search",{"query":"godot physics game loop","limit":1},save="knowledge_search.json")
print("== 权限探针（看是否 admin）==")
get("/api/ide-prompts?full=1",auth=True)
get("/api/admin/skills",auth=True)
get("/api/admin/stats",auth=True)
print("\n== 保存清单 ==")
for f in sorted(OUT.iterdir()): print("  ",f.stat().st_size, f.name)

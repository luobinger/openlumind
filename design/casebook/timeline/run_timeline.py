import json,os,re,sys,subprocess
T="/Users/luobinger/projects/10.openlumind/.reverse/mrdayone/timeline"
inv=json.load(open("/Users/luobinger/projects/10.openlumind/.reverse/mrdayone/cloud2/builds_inventory.json"))
def tup(v): return tuple(int(x) for x in v.split("."))
vers=[d["tag"].lstrip("v") for d in inv["downloadable"] if (0,4,14)<=tup(d["tag"].lstrip("v"))<=(0,14,31)]
vers=sorted(set(vers),key=tup)
print("VERSIONS",len(vers),vers,flush=True)
snapmod=__import__("snap_build") if False else None
import importlib.util
spec=importlib.util.spec_from_file_location("snap_build",T+"/snap_build.py"); m=importlib.util.module_from_spec(spec); spec.loader.exec_module(m)
results=[]
for i,v in enumerate(vers):
    fp=f"{T}/snap-v{v}.json"
    if os.path.exists(fp):
        r=json.load(open(fp)); print(f"[{i+1}/{len(vers)}] v{v} cached mods={r.get('module_count')}",flush=True)
    else:
        print(f"[{i+1}/{len(vers)}] v{v} downloading+mounting...",flush=True)
        r=m.snap(v)
        json.dump(r,open(fp,"w"),indent=1)
        print(f"    -> mods={r.get('module_count')} err={r.get('error')}",flush=True)
    results.append(r)
# aggregate
ok=[r for r in results if r.get("module_count") is not None]
ok.sort(key=lambda r:tup(r["version"]))
first={}
prev=set()
curve=[]
for r in ok:
    mods=set(r["modules"]); added=sorted(mods-prev)
    for x in mods:
        if x not in first: first[x]=r["version"]
    curve.append({"version":r["version"],"module_count":len(mods),"added":added,"sha":r.get("binary_sha256")})
    prev=mods
json.dump({"curve":curve,"first_seen":first},open(T+"/timeline.json","w"),indent=2)
KEY=["local_crypto","gateway_route","secret_vault","agent_wallet","agent_mail","agent_pay","agent_github","browser_ext","browser_bridge","browser_user_cdp","session_registry","store_heal","web_process","mobile","bundled_skills","office_addin_install","mse","music","fd_limit","tee","login_vault","mcp_oauth","model_records","chat_mirror","project_sync","update_prepare","ui_language","deck_pdf","office_preview","vision_shrink","computer_lock","ui_clone","handoff","conversation_store","auth","marketplace"]
lines=["# v0.4.14 → v0.14.31 版本时间线（二进制模块面）","","## 版本曲线（每版模块数 / 新增模块）","","| 版本 | 模块数 | 新增模块 |","|---|---|---|"]
for c in curve: lines.append(f"| v{c['version']} | {c['module_count']} | {', '.join(c['added']) if c['added'] else '—'} |")
lines+=["","## 关键模块首次出现版本","","| 模块 | 首次出现 |","|---|---|"]
for k in KEY:
    lines.append(f"| {k} | {first.get(k,'（区间内未见）')} |")
open(T+"/timeline.md","w").write("\n".join(lines))
print("DONE curve=",len(curve),"first_seen=",len(first),flush=True)

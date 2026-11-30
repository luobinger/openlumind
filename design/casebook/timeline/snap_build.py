#!/usr/bin/env python3
import sys,os,re,json,subprocess,plistlib,glob,hashlib
CACHE="/Users/luobinger/projects/10.openlumind/.reverse/mrdayone/timeline/dmg"
OUT="/Users/luobinger/projects/10.openlumind/.reverse/mrdayone/timeline"
def run(a,**k): return subprocess.run(a,capture_output=True,text=True,**k)
def snap(ver):
    tag=f"v{ver}"; fn=f"Mr.Day.One_{ver}_aarch64.dmg"; path=os.path.join(CACHE,fn)
    url=f"https://code.mrday.one/api/ide/update/download/{tag}/{fn}"
    if not os.path.exists(path) or os.path.getsize(path)<5_000_000:
        r=run(["curl","-fL","--retry","2","-o",path,url])
        if r.returncode!=0: return {"version":ver,"error":"download","stderr":r.stderr[-200:]}
    # attach
    a=run(["hdiutil","attach","-nobrowse","-readonly","-noverify","-plist",path])
    if a.returncode!=0: return {"version":ver,"error":"attach","stderr":a.stderr[-200:]}
    try: info=plistlib.loads(a.stdout.encode())
    except Exception: return {"version":ver,"error":"plist"}
    mnt=None
    for e in info.get("system-entities",[]):
        if e.get("mount-point"): mnt=e["mount-point"]
    if not mnt: return {"version":ver,"error":"no-mount"}
    res={"version":ver,"mount":mnt}
    try:
        apps=glob.glob(mnt+"/*.app")
        if not apps: return {"version":ver,"error":"no-app","mnt":mnt}
        exe=glob.glob(apps[0]+"/Contents/MacOS/*")
        exe=[x for x in exe if os.access(x,os.X_OK) and os.path.isfile(x)]
        # main binary = largest
        exe=sorted(exe,key=lambda p:os.path.getsize(p),reverse=True)
        main=exe[0]
        raw=run(["strings","-a",main]).stdout
        mods=sorted(set(re.findall(r'src-tauri/src/([a-zA-Z0-9_]+)\.rs',raw)))
        toks=sorted(set(re.findall(r'(?:local_crypto|gateway_route|secret_vault|agent_wallet|agent_mail|agent_pay|agent_github|browser_ext|browser_bridge|browser_user_cdp|session_registry|store_heal|web_process|mobile|bundled_skills|office_addin_install|mse|music|fd_limit|tee|login_vault|mcp_oauth|model_records|chat_mirror|project_sync|update_prepare|ui_language|deck_pdf|office_preview|vision_shrink|computer_lock|ui_clone)',raw)))
        res.update({"main_binary":os.path.basename(main),"binary_sha256":hashlib.sha256(open(main,'rb').read()).hexdigest()[:16],
                    "module_count":len(mods),"modules":mods,"flags":toks})
    finally:
        run(["hdiutil","detach",mnt,"-force"])
        try: os.remove(path)
        except Exception: pass
    return res
if __name__=="__main__":
    v=sys.argv[1]; r=snap(v)
    os.makedirs(OUT,exist_ok=True)
    json.dump(r,open(f"{OUT}/snap-v{v}.json","w"),indent=1)
    if "error" in r: print("ERR",v,r); sys.exit(1)
    print(f"v{v}: modules={r['module_count']} flags={r['flags']} sha={r['binary_sha256']}")

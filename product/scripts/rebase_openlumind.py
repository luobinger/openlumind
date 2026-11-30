#!/usr/bin/env python3
"""Rebrand + isolate + decloud the 0.14.7 client source in app/.
DEFAULT dry-run; --apply writes (backs up .openlumind-bak)."""
import json,os,re,sys,time
ROOT=os.path.dirname(os.path.dirname(os.path.abspath(__file__))); APP=os.path.join(ROOT,'app')
CONF=os.path.join(APP,'src-tauri','tauri.conf.json')
SUBS=[("https://code.mrday.one","http://127.0.0.1:8787"),
      ("https://cn.mrday.one","http://127.0.0.1:8787"),
      ("ai.devin.ide","ai.openlumind"),
      ("ai.mrdayone.browser","ai.openlumind.browser"),
      ("Mr. Day One 密钥库","OpenLumind 密钥库"),
      ("mrday://","openlumind://"),
      ("47621","48621"),("47821","48821"),("47822","48822"),("47823","48823"),
      ("55528","56528"),("55522","56522"),
      ("Mr. Day One","OpenLumind")]
EXTS=('.js','.jsx','.ts','.tsx','.css','.json','.rs','.plist','.html','.mjs')
def conf_edit(d):
    d['productName']='OpenLumind'
    d['identifier']='ai.openlumind'
    d['version']='0.14.7'
    for w in d.get('app',{}).get('windows',[]):
        if w.get('label')=='main': w['title']='OpenLumind'
    b=d.setdefault('bundle',{})
    b['publisher']='OpenLumind'; b['homepage']='https://openlumind.local'
    b['copyright']='Copyright (c) 2026 OpenLumind'
    b['shortDescription']='OpenLumind — a local, fully self-hosted AI code editor.'
    b['longDescription']='OpenLumind: a local replica of Mr. Day One — same UX, local brain, custom model.'
    b.setdefault('macOS',{})['signingIdentity']='-'
    b['createUpdaterArtifacts']=False
    pl=d.setdefault('plugins',{})
    if 'updater' in pl: pl['updater']['endpoints']=['https://openlumind.local/update']
    if 'deep-link' in pl: pl['deep-link']={'desktop':{'schemes':['openlumind']}}
    return d
def iter_files():
    for base in (os.path.join(APP,'src'),os.path.join(APP,'src-tauri','src')):
        for dp,_,fs in os.walk(base):
            for f in fs:
                if f.endswith(EXTS): yield os.path.join(dp,f)
    for rel in ('src-tauri/Info.plist','src-tauri/tauri.conf.json'):
        p=os.path.join(APP,rel)
        if os.path.exists(p): yield p
def main():
    apply='--apply' in sys.argv
    # conf
    d=json.load(open(CONF)); d2=conf_edit(json.loads(json.dumps(d))); conf_changed=(d2!=d)
    text_changed=0; files_changed=0
    for p in iter_files():
        if p==CONF: continue
        try: s=open(p,encoding='utf-8').read()
        except: continue
        ns=s
        for a,b in SUBS: ns=ns.replace(a,b)
        if ns!=s: files_changed+=1
    print(('APPLY' if apply else 'DRY-RUN')+f": conf_changed={conf_changed} text_files_changed={files_changed}")
    if not apply:
        print('(pass --apply)'); return 0
    ts=int(time.time())
    if conf_changed:
        import shutil; shutil.copy2(CONF,f'{CONF}.openlumind-bak-{ts}')
        json.dump(d2,open(CONF+'.tmp','w'),ensure_ascii=False,indent=2); os.replace(CONF+'.tmp',CONF)
    for p in iter_files():
        if p==CONF: continue
        try: s=open(p,encoding='utf-8').read()
        except: continue
        ns=s
        for a,b in SUBS: ns=ns.replace(a,b)
        if ns!=s:
            open(p,'w',encoding='utf-8').write(ns)
    print('applied.')
    return 0
if __name__=='__main__': sys.exit(main())

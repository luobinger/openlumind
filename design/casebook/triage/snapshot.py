#!/usr/bin/env python3
"""Snapshot a Mr. Day One .app build into a JSON fingerprint for per-release diffing.
Usage: python3 snapshot.py "/Applications/Mr. Day One.app" snapshots/
"""
import sys, os, re, json, hashlib, plistlib, subprocess

def sh(*a):
    try: return subprocess.run(a, capture_output=True, text=True, timeout=120).stdout
    except Exception as e: return ""

def sha256(p):
    h=hashlib.sha256()
    with open(p,'rb') as f:
        for b in iter(lambda:f.read(1<<20),b''): h.update(b)
    return h.hexdigest()

def main(app, outdir):
    app=os.path.abspath(app)
    info=plistlib.load(open(os.path.join(app,'Contents','Info.plist'),'rb'))
    ver=info.get('CFBundleShortVersionString') or info.get('CFBundleVersion')
    exe=os.path.join(app,'Contents','MacOS',info.get('CFBundleExecutable','Mr. Day One'))
    bins=[exe]
    macdir=os.path.join(app,'Contents','MacOS')
    for n in os.listdir(macdir):
        p=os.path.join(macdir,n)
        if os.path.isfile(p) and os.access(p,os.X_OK): bins.append(p)
    raw=sh('strings','-a',exe).encode('utf-8','ignore')
    def uniq(pat):
        return sorted(set(m.decode() for m in re.findall(pat, raw)))
    snap={
      "app":app,"version":ver,"bundle_id":info.get('CFBundleIdentifier'),
      "min_system":info.get('LSMinimumSystemVersion'),
      "binaries":{os.path.basename(b):{"sha256":sha256(b),"size":os.path.getsize(b)} for b in sorted(set(bins))},
      "arch":sh('file',exe).strip(),
      "codesign":sh('codesign','-dvvv',app).strip()[:2000],
      "modules":uniq(rb'src-tauri/src/([a-zA-Z0-9_]+)\.rs'),
      "crates":uniq(rb'(tauri-[0-9]+\.[0-9]+\.[0-9]+|tauri-plugin-updater/[0-9.]+|chromiumoxide-[0-9.]+|tauri-plugin-store|tauri_plugin_updater)'),
      "product_hosts":uniq(rb'https?://((?:[a-z0-9-]+\.)*(?:mrday\.one|devin|westack)[a-z0-9./-]*)'),
      "update_endpoints":sorted(set(u for u in uniq(rb'https?://[a-zA-Z0-9._/-]*(?:api/ide/update|latest\.json|releases/latest)[a-zA-Z0-9._/?=&-]*') if re.search(r'mrday|devin|westack',u))),
      "command_tokens":uniq(rb'\b((?:browser|agent|secret|session|mcp|webview|mobile|conversation|stream|git|term|ui|local|project|model|office|login|image|chat|desktop|app|window|task|system|media|music|doc|code|skill|upstream|static|headless|computer|machine|mobile)_[a-z0-9_]{2,})'),
      "minisign_pubkeys":uniq(rb'untrusted comment: minisign public key[^\n]{0,120}')[:5],
      "skill_md_refs":len(uniq(rb'references/[a-zA-Z0-9_./-]+/SKILL\.md')),
      "commands":uniq(rb'invoke\(\s*[\'"]([a-z_][a-z0-9_]{2,})[\'"]'),
      "all_unique_hosts_count":len(set(re.findall(rb'https?://([a-zA-Z0-9.-]+)', raw))),
    }
    os.makedirs(outdir,exist_ok=True)
    safe=re.sub(r'[^A-Za-z0-9._-]','_',str(ver))
    out=os.path.join(outdir,f"snap-{safe}.json")
    json.dump(snap,open(out,'w'),indent=2,ensure_ascii=False)
    print("wrote",out)
    print(" version",ver,"| modules",len(snap['modules']),"| commands",len(snap['commands']),
          "| skills",snap['skill_md_refs'],"| update_endpoints",len(snap['update_endpoints']))

if __name__=='__main__':
    if len(sys.argv)<3: print(__doc__); sys.exit(1)
    main(sys.argv[1],sys.argv[2])

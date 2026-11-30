#!/usr/bin/env python3
"""Diff two snapshots from snapshot.py -> release delta report.
Usage: python3 diff.py snap-OLD.json snap-NEW.json
"""
import sys, json

def load(p): return json.load(open(p))

def setdiff(a,b): return sorted(set(a)-set(b))

def main(a,b):
    A,B=load(a),load(b)
    print(f"# Release delta: {A.get('version')} -> {B.get('version')}\n")
    for k in ('version','bundle_id'):
        if A.get(k)!=B.get(k): print(f"- {k}: {A.get(k)} -> {B.get(k)}")
    # binaries
    for name in sorted(set(A['binaries'])|set(B['binaries'])):
        ha=A['binaries'].get(name,{}).get('sha256','-'); hb=B['binaries'].get(name,{}).get('sha256','-')
        if ha!=hb: print(f"- binary changed: {name}  {ha[:12]} -> {hb[:12]}")
    def rep(label,key):
        add=setdiff(B[key],A[key]); rem=setdiff(A[key],B[key])
        if add or rem:
            print(f"\n## {label}: +{len(add)} / -{len(rem)}")
            if add: print("  ADDED:", ", ".join(add))
            if rem: print("  REMOVED:", ", ".join(rem))
    rep("Modules (src-tauri)", "modules")
    rep("Commands (invoke)", "commands")
    rep("Update endpoints", "update_endpoints")
    rep("Product hosts", "product_hosts")
    if A.get('minisign_pubkeys')!=B.get('minisign_pubkeys'):
        print("\n## !! UPDATE SIGNING KEY CHANGED (minisign pubkey diff)")
        print("  OLD:",A.get('minisign_pubkeys'))
        print("  NEW:",B.get('minisign_pubkeys'))
    for k in ('skill_md_refs','all_unique_hosts_count'):
        if A.get(k)!=B.get(k): print(f"- {k}: {A.get(k)} -> {B.get(k)}")
    print("\nDone. Review ADDED modules/commands as the feature backlog for this release.")

if __name__=='__main__':
    if len(sys.argv)<3: print(__doc__); sys.exit(1)
    main(sys.argv[1],sys.argv[2])

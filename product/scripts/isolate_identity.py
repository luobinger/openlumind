#!/usr/bin/env python3
"""Make OpenLumind a fully-isolated app: distinct bundle id, ports, origins,
deep-link scheme, updater + data dir — so it never shares anything with mdo
(ai.devin.ide). DEFAULT dry-run. --apply writes (backs up each file first).

Isolation matrix applied:
- tauri.conf: identifier ai.devin.ide -> ai.openlumind ; productName -> OpenLumind;
  window title/publisher/descriptions; deep-link scheme mrday -> openlumind;
  updater endpoint -> https://openlumind.local/update ; signingIdentity -> OpenLumind Local Signing.
- handoff.rs: PORTS 47821/2/3 -> 48821/2/3 ; origin code.mrday.one -> openlumind.local.
- ai.rs: gateway health url -> http://127.0.0.1:8787/health (local brain).
- cleanup.rs: BUNDLE_ID ai.devin.ide -> ai.openlumind ; Mr. Day One -> OpenLumind.
- tasks.rs: .mrdayone/.michael tasks.json -> .openlumind/tasks.json.
- lib.rs: build error string -> OpenLumind.
- Info.plist: Mr. Day One -> OpenLumind.

Because Tauri derives the data dir from `identifier`, changing it puts all
OpenLumind state under ~/Library/Application Support/ai.openlumind — disjoint
from mdo's ai.devin.ide. mdo's files/keychain are never touched.
"""
import json, os, shutil, sys, time

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
APP = os.path.join(ROOT, "app")
TAURI = os.path.join(APP, "src-tauri", "tauri.conf.json")

TEXT_EDITS = {
    "src-tauri/src/handoff.rs": [("47821, 47822, 47823", "48821, 48822, 48823"),
                                  ("https://code.mrday.one", "https://openlumind.local")],
    "src-tauri/src/ai.rs": [("https://code.mrday.one/health", "http://127.0.0.1:8787/health")],
    "src-tauri/src/cleanup.rs": [('"ai.devin.ide"', '"ai.openlumind"'),
                                  ("ai.devin.ide", "ai.openlumind"),
                                  ("Mr. Day One", "OpenLumind")],
    "src-tauri/src/tasks.rs": [(".mrdayone/tasks.json", ".openlumind/tasks.json"),
                                (".michael/tasks.json", ".openlumind/tasks.json")],
    "src-tauri/src/lib.rs": [("error while building Mr. Day One", "error while building OpenLumind")],
    "src-tauri/Info.plist": [("Mr. Day One", "OpenLumind")],
}


def conf_edits(d):
    d["productName"] = "OpenLumind"
    d["identifier"] = "ai.openlumind"
    for w in d.get("app", {}).get("windows", []):
        if w.get("label") == "main":
            w["title"] = "OpenLumind"
    b = d.setdefault("bundle", {})
    b["publisher"] = "OpenLumind"
    b["homepage"] = "https://openlumind.local"
    b["copyright"] = "Copyright (c) 2026 OpenLumind"
    b["shortDescription"] = "OpenLumind — a local, fully self-hosted AI code editor."
    b["longDescription"] = "OpenLumind is a local replica of Mr. Day One: same UX, local brain, custom model."
    b.setdefault("macOS", {})["signingIdentity"] = "OpenLumind Local Signing"
    pl = d.setdefault("plugins", {})
    if "updater" in pl:
        pl["updater"]["endpoints"] = ["https://openlumind.local/update"]
    if "deep-link" in pl:
        pl["deep-link"] = {"desktop": {"schemes": ["openlumind"]}}
    return d


def main():
    apply = "--apply" in sys.argv
    changed = []
    # tauri.conf.json
    d = json.load(open(TAURI))
    d2 = conf_edits(json.loads(json.dumps(d)))
    if d2 != d:
        changed.append(("src-tauri/tauri.conf.json", "json"))
    # text files
    for rel, edits in TEXT_EDITS.items():
        p = os.path.join(APP, rel)
        if not os.path.exists(p):
            continue
        s = open(p, encoding="utf-8").read()
        ns = s
        for old, new in edits:
            ns = ns.replace(old, new)
        if ns != s:
            changed.append((rel, "text"))
    print(("APPLY" if apply else "DRY-RUN") + f": {len(changed)} file(s) to change")
    for rel, kind in changed:
        print("  ", rel)
    if not apply:
        print("\n(pass --apply to write; each file backed up as <file>.openlumind-bak)")
        return 0
    ts = int(time.time())
    # apply conf
    d = json.load(open(TAURI))
    d2 = conf_edits(d)
    json.dump(d2, open(TAURI + ".tmp", "w"), ensure_ascii=False, indent=2)
    shutil.copy2(TAURI, f"{TAURI}.openlumind-bak-{ts}")
    os.replace(TAURI + ".tmp", TAURI)
    for rel, edits in TEXT_EDITS.items():
        p = os.path.join(APP, rel)
        if not os.path.exists(p):
            continue
        s = open(p, encoding="utf-8").read(); ns = s
        for old, new in edits:
            ns = ns.replace(old, new)
        if ns != s:
            shutil.copy2(p, f"{p}.openlumind-bak-{ts}")
            open(p, "w", encoding="utf-8").write(ns)
    print("applied. backups suffixed .openlumind-bak-%d" % ts)
    return 0


if __name__ == "__main__":
    sys.exit(main())

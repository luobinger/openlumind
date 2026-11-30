#!/usr/bin/env python3
"""Point mdo custom-models at the local brain gateway (OpenLumind local run).

Rewrites each custom-models item's baseUrl to the local gateway so the client
goes through the local brain (prompt assembly/tools/knowledge) then the upstream
custom model. DEFAULT = dry-run. Use --apply to write (backs up first).

    python scripts/point_app_to_local.py                 # preview
    python scripts/point_app_to_local.py --apply         # write (backup -> settings.json.bak-localbrain-<ts>)
    python scripts/point_app_to_local.py --revert <bak>  # restore a backup

Settings path: ~/Library/Application Support/ai.devin.ide/settings.json
Gateway URL default: http://127.0.0.1:8787/v1
"""
import argparse, json, os, shutil, sys, time

DEFAULT_SETTINGS = os.path.expanduser("~/Library/Application Support/ai.devin.ide/settings.json")
DEFAULT_GATEWAY = "http://127.0.0.1:8787/v1"


def load(path):
    with open(path, encoding="utf-8") as f:
        return json.load(f)


def items_of(d):
    cm = d.get("custom-models")
    if isinstance(cm, dict):
        return cm.get("items") or []
    return []


def plan(d, gateway, only_group=None, only_id=None):
    changes = []
    for it in items_of(d):
        if only_group and it.get("group") != only_group:
            continue
        if only_id and it.get("id") != only_id:
            continue
        old = it.get("baseUrl")
        if old != gateway:
            changes.append((it.get("id"), it.get("name"), old, gateway))
    return changes


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--settings", default=DEFAULT_SETTINGS)
    ap.add_argument("--gateway-url", default=DEFAULT_GATEWAY)
    ap.add_argument("--only-group")
    ap.add_argument("--only-id")
    ap.add_argument("--apply", action="store_true")
    ap.add_argument("--revert")
    a = ap.parse_args()

    if a.revert:
        shutil.copy2(a.revert, a.settings)
        print(f"reverted {a.settings} from {a.revert}")
        return 0

    d = load(a.settings)
    changes = plan(d, a.gateway_url, a.only_group, a.only_id)
    if not changes:
        print("no changes needed (already pointed, or no matching custom-models).")
        return 0
    print(f"{'APPLY' if a.apply else 'DRY-RUN'}: {len(changes)} custom-model(s) -> {a.gateway_url}")
    for cid, name, old, new in changes:
        print(f"  {cid}  {name}\n     {old}  ->  {new}")
    if not a.apply:
        print("\n(pass --apply to write; a timestamped backup is made first)")
        return 0
    bak = f"{a.settings}.bak-localbrain-{int(time.time())}"
    shutil.copy2(a.settings, bak)
    for it in items_of(d):
        if a.only_group and it.get("group") != a.only_group:
            continue
        if a.only_id and it.get("id") != a.only_id:
            continue
        it["baseUrl"] = a.gateway_url
    tmp = a.settings + ".tmp"
    with open(tmp, "w", encoding="utf-8") as f:
        json.dump(d, f, ensure_ascii=False, indent=2)
    os.replace(tmp, a.settings)
    print(f"\nwritten. backup: {bak}")
    return 0


if __name__ == "__main__":
    sys.exit(main())

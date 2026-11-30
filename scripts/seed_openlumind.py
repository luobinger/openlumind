#!/usr/bin/env python3
"""Seed OpenLumind bottom-layer config so a custom model works WITHOUT login.

Writes:
- ~/Library/Application Support/ai.openlumind/settings.json  ai-config (baseUrl=local gateway, providerMode=gateway, model)
- WKWebView localStorage (localstorage.sqlite3):
    michael_custom_models_v1  -> [{id:"custom:magpie-local", group, name, baseUrl, apiKey, protocol}]
    michael_token             -> openlumind-superadmin-local (built-in local super admin)

Run once with the app closed. Idempotent. Args: --model, --gateway, --group, --key, --upstream-direct.
"""
import argparse, glob, json, os, sqlite3, sys

APPDATA = os.path.expanduser("~/Library/Application Support/ai.openlumind")


def find_localstorage():
    pats = [os.path.expanduser("~/Library/WebKit/ai.openlumind/**/LocalStorage/localstorage.sqlite3")]
    for pat in pats:
        hits = glob.glob(pat, recursive=True)
        if hits:
            return hits[0]
    return None


ADMIN_TOKEN = "openlumind-superadmin-local"


def seed_settings(gateway, model=None, group="magpie"):
    p = os.path.join(APPDATA, "settings.json")
    d = json.load(open(p)) if os.path.exists(p) else {}
    ai = d.setdefault("ai-config", {})
    ai.update({"baseUrl": gateway, "providerMode": "gateway",
               "apiKey": ADMIN_TOKEN, "gatewayApiKey": ADMIN_TOKEN})
    # model/gatewayModel selection is the user's; the script no longer forces a
    # seeded model — whatever the UI last picked stays authoritative.
    if model:
        ai.update({"model": "custom:" + model, "gatewayModel": "custom:" + model,
                   "modelGroup": group})
    os.makedirs(APPDATA, exist_ok=True)
    json.dump(d, open(p, "w"), ensure_ascii=False, indent=2)
    return p, ai


def seed_localstorage(db, group="magpie", model=None, gateway=None, key=""):
    """Auth/localStorage seeding only. Custom-model entries belong to the UI
    dialog now — writing a forced magpie entry here kept resurrecting a model
    the user had already removed, so this function no longer touches
    michael_custom_models_v1."""
    con = sqlite3.connect(db)
    con.execute("CREATE TABLE IF NOT EXISTS ItemTable (key TEXT UNIQUE ON CONFLICT REPLACE, value BLOB NOT NULL ON CONFLICT FAIL)")
    def put(k, v): con.execute("INSERT OR REPLACE INTO ItemTable(key,value) VALUES(?,?)", (k, v.encode("utf-16-le")))
    put("michael_token", ADMIN_TOKEN)
    if gateway:
        put("michael_api", gateway)
    try:
        cfg = json.loads(con.execute("select value from ItemTable where key='michael-ide.config-mirror'").fetchone()[0].decode("utf-16-le"))
    except Exception:
        cfg = {}
    cfg.update({"baseUrl": gateway or cfg.get("baseUrl", "http://127.0.0.1:8787"),
                "apiKey": ADMIN_TOKEN, "gatewayApiKey": ADMIN_TOKEN,
                "providerMode": "gateway"})
    put("michael-ide.config-mirror", json.dumps(cfg, ensure_ascii=False))
    con.commit(); con.close()


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--gateway", default="http://127.0.0.1:8787")
    ap.add_argument("--model", default="",
                    help="optional custom-model id to select; empty = keep current selection")
    ap.add_argument("--group", default="magpie")
    ap.add_argument("--key", default="")
    a = ap.parse_args()
    sp, ai = seed_settings(a.gateway, a.model or None, a.group)
    print("settings:", sp, "ai-config:", ai)
    db = find_localstorage()
    if not db:
        print("!! localstorage.sqlite3 not found — 先启动一次 OpenLumind.app 生成它，再运行本脚本。")
        return 1
    seed_localstorage(db, a.group, a.model or None, a.gateway, a.key)
    print("localStorage seeded:", db)
    return 0


if __name__ == "__main__":
    sys.exit(main())

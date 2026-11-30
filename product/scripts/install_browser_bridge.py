#!/usr/bin/env python3
"""Install the independent OpenLumind native messaging host manifest.

Does not touch ai.mrdayone.browser.json. The allowed origin is derived from
the generated extension's manifest key, so this stays in sync when re-run.
"""
import base64, hashlib, json, os, sys

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
EXT = os.path.join(ROOT, "openlumind_browser", "extension", "manifest.json")
HOST = os.path.join(ROOT, "openlumind_browser", "native_host_wrapper.sh")
NAME = "ai.openlumind.browser"
TARGETS = [
    os.path.expanduser("~/Library/Application Support/Google/Chrome/NativeMessagingHosts"),
    os.path.expanduser("~/Library/Application Support/Chromium/NativeMessagingHosts"),
    os.path.expanduser("~/Library/Application Support/Google/Chrome for Testing/NativeMessagingHosts"),
    os.path.expanduser("~/Library/Application Support/Google/ChromeForTesting/NativeMessagingHosts"),
]


def ext_id(key_b64):
    h = hashlib.sha256(base64.b64decode(key_b64)).digest()[:16]
    return "".join(chr(ord('a') + ((b >> 4) & 15)) + chr(ord('a') + (b & 15)) for b in h)


def main():
    key = json.load(open(EXT)).get("key")
    if not key:
        print("extension key missing"); return 1
    eid = ext_id(key)
    manifest = {
        "name": NAME,
        "description": "OpenLumind: lets the local AI act in this browser through the OpenLumind extension",
        "path": HOST,
        "type": "stdio",
        "allowed_origins": [f"chrome-extension://{eid}/"],
    }
    os.chmod(HOST, 0o755)
    for d in TARGETS:
        os.makedirs(d, exist_ok=True)
        p = os.path.join(d, NAME + ".json")
        json.dump(manifest, open(p, "w"), ensure_ascii=False, indent=2)
        print("wrote", p)
    print(json.dumps({"extension_id": eid, "host": NAME, "control_port": 48630}, ensure_ascii=False))
    return 0


if __name__ == "__main__":
    sys.exit(main())

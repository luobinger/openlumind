#!/usr/bin/env python3
"""Generate the OpenLumind Chrome extension from the reconstructed mdo MV3 extension.

The generated extension is independent:
- new RSA key -> new extension ID (never collides with mdo)
- HOST = ai.openlumind.browser
- GROUP_TITLE = OpenLumind
- no Chrome Web Store update_url
"""
from __future__ import annotations
import base64
import hashlib
import json
import os
import re
import shutil

SRC = os.path.expanduser("~/Library/Application Support/Google/Chrome/Profile 6/Extensions/"
                         "nkikgplegbaljbdemdickeadfioopmmb/1.0.0_0")
OUT = os.path.join(os.path.dirname(os.path.dirname(os.path.abspath(__file__))),
                   "openlumind_browser", "extension")


def ext_id_from_key_b64(key_b64: str) -> str:
    der = base64.b64decode(key_b64)
    h = hashlib.sha256(der).digest()[:16]
    return "".join(chr(ord('a') + ((b >> 4) & 15)) + chr(ord('a') + (b & 15)) for b in h)


def new_key_b64():
    from cryptography.hazmat.primitives.asymmetric import rsa
    from cryptography.hazmat.primitives.serialization import Encoding, PublicFormat
    key = rsa.generate_private_key(public_exponent=65537, key_size=2048)
    der = key.public_key().public_bytes(Encoding.DER, PublicFormat.SubjectPublicKeyInfo)
    return base64.b64encode(der).decode()


def main():
    manifest_path = os.path.join(OUT, "manifest.json")
    if os.path.exists(manifest_path):
        key_b64 = json.load(open(manifest_path, encoding="utf-8")).get("key") or new_key_b64()
    else:
        key_b64 = new_key_b64()
    ext_id = ext_id_from_key_b64(key_b64)
    os.makedirs(OUT, exist_ok=True)
    for name in ("background.js", "popup.html", "popup.js"):
        s = open(os.path.join(SRC, name), encoding="utf-8").read()
        s = s.replace("ai.mrdayone.browser", "ai.openlumind.browser")
        s = s.replace("Mr. Day One", "OpenLumind")
        s = s.replace("mdo-reconnect", "openlumind-reconnect")
        open(os.path.join(OUT, name), "w", encoding="utf-8").write(s)
    icons = os.path.join(OUT, "icons")
    shutil.rmtree(icons, ignore_errors=True)
    shutil.copytree(os.path.join(SRC, "icons"), icons)
    manifest = json.load(open(os.path.join(SRC, "manifest.json"), encoding="utf-8"))
    manifest["name"] = "OpenLumind Browser"
    manifest["description"] = "OpenLumind: let the local AI act in your own browser."
    manifest["key"] = key_b64
    manifest.pop("update_url", None)
    json.dump(manifest, open(os.path.join(OUT, "manifest.json"), "w"), ensure_ascii=False, indent=2)
    print(json.dumps({"extension_id": ext_id, "host": "ai.openlumind.browser", "dir": OUT},
                     ensure_ascii=False, indent=2))


if __name__ == "__main__":
    main()

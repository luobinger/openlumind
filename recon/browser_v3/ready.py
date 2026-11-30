"""Browser V3 readiness: the whole native-messaging chain, verified offline.

The V3 联调 for the browser cluster is blocked on runtime (Chrome with the
extension loaded), but every PRECONDITION is checkable right now:

  extension manifest (MV3, debugger+nativeMessaging)                     [static]
  → extension id derived from the manifest key                          [static]
  → id matches the registered NativeMessagingHosts allowed_origins      [static]
  → native host path exists + wrapper executable                        [static]
  → wrapper's python interpreter exists                                 [static]
  → Chrome running / control bridge listening                           [runtime]

The id derivation implements Chrome's unpacked-extension algorithm (SHA-256
over the DER SubjectPublicKeyInfo from the manifest `key`, first 32 hex chars,
each nibble mapped 0-f → a-p) — pinned against the REAL registered id, so a
key rotation or manifest edit that silently breaks the pairing turns red.

LIVE FINDING (2026-11-30 联调, Chrome 158): with a custom --user-data-dir,
Chrome reads user-level NativeMessagingHosts manifests from
`<user-data-dir>/NativeMessagingHosts/` (profile-scoped) — the classic
`~/Library/Application Support/Google/Chrome/NativeMessagingHosts` copy is
IGNORED and connectNative fails with "Specified native messaging host not
found" while every static check stays green. Preflight here checks the classic
location; a profile-scoped联调 must copy the manifest into the profile dir
(observed working: /tmp/ol_b3_profile/NativeMessagingHosts/).

Verify: python test_browser_v3.py     (offline preflight, live runtime links reported)
"""
from __future__ import annotations

import base64
import hashlib
import json
import os


def extension_id_from_key(key_b64: str) -> str:
    der = base64.b64decode(str(key_b64 or ""))
    digest = hashlib.sha256(der).hexdigest()
    return "".join(chr(ord("a") + int(c, 16)) for c in digest[:32])


def preflight(manifest_path: str, nm_manifest_path: str,
              chrome_running: bool = None, bridge_listening: bool = None) -> dict:
    """Walk the chain. chrome/bridge are RUNTIME links: pass their live state
    for a full report or leave None to check preconditions only — readiness
    never depends on them, otherwise the checker would be red exactly when
    the services it is supposed to greet are off."""
    links = []

    def add(name, ok, detail=""):
        links.append({"link": name, "ok": bool(ok), "detail": detail})
        return bool(ok)

    # 1) extension manifest: MV3 + the two permissions the whole design rides on
    try:
        m = json.load(open(manifest_path, encoding="utf-8"))
        perms = set(m.get("permissions") or [])
        ok = (m.get("manifest_version") == 3
              and "debugger" in perms and "nativeMessaging" in perms
              and isinstance(m.get("key"), str) and m["key"])
        add("extension_manifest", ok,
            "" if ok else "manifest_version!=3 or missing debugger/nativeMessaging/key")
        ext_id = extension_id_from_key(m.get("key", "")) if ok else None
    except Exception as e:  # noqa: BLE001
        add("extension_manifest", False, str(e))
        ext_id = None

    # 2) registered native host: name, path, and the id pairing
    nm = None
    try:
        nm = json.load(open(nm_manifest_path, encoding="utf-8"))
        host_path = nm.get("path", "")
        add("nm_manifest", bool(nm.get("name")) and os.path.isfile(host_path),
            f"host={host_path}" + ("" if os.path.isfile(host_path) else " (missing)"))
        add("id_pairing", ext_id is not None and
            f"chrome-extension://{ext_id}/" in (nm.get("allowed_origins") or []),
            f"derived={ext_id}")
        wrapper_ok = os.access(host_path, os.X_OK)
        add("wrapper_executable", wrapper_ok, host_path)
        if wrapper_ok:
            # Wrapper is a tiny exec script with line continuations — token-scan
            # the whole file for the interpreter (ends with /python) instead of
            # trusting line positions.
            py = ""
            for tok in open(host_path, encoding="utf-8").read().split():
                if tok.endswith("/python") or tok.endswith("/python3"):
                    py = tok; break
            add("wrapper_python", bool(py) and os.path.isfile(py), py or "(interpreter not found)")
    except Exception as e:  # noqa: BLE001
        add("nm_manifest", False, str(e))

    # runtime links — reported, never gating
    if chrome_running is not None:
        add("chrome_running", bool(chrome_running), "runtime link")
    if bridge_listening is not None:
        add("control_bridge", bool(bridge_listening), "runtime link (port 48630)")

    static_links = [l for l in links if "runtime" not in l["detail"]]
    return {"ready_for_v3": all(l["ok"] for l in static_links), "links": links,
            "extension_id": ext_id}

#!/usr/bin/env python3
"""Browser-cluster V3 evidence runner — the second session after the attach
milestone. Drives the REAL extension→native-host→OPS stack against REAL Chrome
for the four modules whose V2 was reconstruction-only:

  browser_upload     DOM.setFileInputFiles on a real page with a real file
  browser_mirror     real consoleAPICalled events flowing through the bridge
  browser_human      key-by-key Input.dispatchKeyEvent (human pacing), final
                     input value asserted — synthetic events that macOS drops
                     on lock screens do NOT apply here (real Chrome target)
  webview_snapshot   Page.captureScreenshot → PNG magic verified

Requires: scripts/browser_v3_roundtrip.py preconditions (Chrome with the
extension loaded via CDP, bridge 48630 up, NM manifest in the profile dir —
see ready.py LIVE FINDING). Starts nothing itself.

Exit codes: 0 all evidence collected; 2 preconditions missing; 3 evidence failure.
"""
import json
import sys
import time
import importlib.util

_os = __import__("os")
spec = importlib.util.spec_from_file_location(
    "rt", _os.path.join(_os.path.dirname(_os.path.abspath(__file__)),
                        "browser_v3_roundtrip.py"))
rt = importlib.util.module_from_spec(spec)
spec.loader.exec_module(rt)

PAGE = "file:///tmp/ol_evidence_page.html"
UPLOAD = "/tmp/ol_upload_target.txt"


def main():
    try:
        st = rt.rpc("status")
    except OSError as e:
        print(f"[2] bridge not listening ({e}) — open the service window first")
        return 2
    print(f"[0] bridge: {json.dumps(st, ensure_ascii=False)[:160]}")

    c = rt.rpc("tabs.create", {"url": PAGE})
    if not c.get("ok"):
        print(f"[3] tabs.create failed: {json.dumps(c)[:200]}")
        return 3
    tab_id = c["result"]["id"]
    time.sleep(1)
    a = rt.rpc("dbg.attach", {"tabId": tab_id})
    if not a.get("ok"):
        print(f"[3] attach failed: {json.dumps(a)[:200]}")
        return 3
    print(f"[1] attach OK: {json.dumps(a['result'], ensure_ascii=False)[:120]}")

    def ev(expr):
        r = rt.rpc("dbg.send", {"tabId": tab_id, "method": "Runtime.evaluate",
                                "params": {"expression": expr, "returnByValue": True}})
        if not r.get("ok"):
            raise RuntimeError(json.dumps(r)[:200])
        return (r["result"].get("result") or {}).get("value")

    # ---- browser_upload: real DOM.setFileInputFiles ----
    rt.rpc("dbg.send", {"tabId": tab_id, "method": "DOM.enable"})
    doc = rt.rpc("dbg.send", {"tabId": tab_id, "method": "DOM.getDocument"})
    node = rt.rpc("dbg.send", {"tabId": tab_id, "method": "DOM.querySelector",
                               "params": {"nodeId": doc["result"]["root"]["nodeId"],
                                          "selector": "#f"}})
    u = rt.rpc("dbg.send", {"tabId": tab_id, "method": "DOM.setFileInputFiles",
                            "params": {"files": [UPLOAD],
                                       "nodeId": node["result"]["nodeId"]}})
    picked = ev("document.getElementById('f').files.length + ':' + document.getElementById('f').files[0].name")
    if not u.get("ok") or picked != "1:ol_upload_target.txt":
        print(f"[3] browser_upload evidence failed: set={u.get('ok')} picked={picked!r}")
        return 3
    print(f"[2] browser_upload V3: setFileInputFiles → input.files == {picked!r}")

    # ---- browser_mirror: real console events through the bridge ----
    rt.rpc("dbg.send", {"tabId": tab_id, "method": "Runtime.enable"})
    ev("console.log('mirror-me-12345')")
    time.sleep(1)
    events = rt.rpc("events").get("events") or []
    cdp_hits = [e for e in events if e.get("kind") == "cdp"
                and "mirror-me-12345" in json.dumps(e, ensure_ascii=False)]
    if not cdp_hits:
        print(f"[3] browser_mirror evidence failed: {len(events)} events, no consoleAPICalled hit")
        return 3
    print(f"[3] browser_mirror V3: {len(events)} bridge events, console event seen "
          f"({json.dumps(cdp_hits[0], ensure_ascii=False)[:140]})")

    # ---- browser_human: key-by-key typing with human pacing ----
    rt.rpc("dbg.send", {"tabId": tab_id, "method": "DOM.enable"})
    doc = rt.rpc("dbg.send", {"tabId": tab_id, "method": "DOM.getDocument"})
    node = rt.rpc("dbg.send", {"tabId": tab_id, "method": "DOM.querySelector",
                               "params": {"nodeId": doc["result"]["root"]["nodeId"],
                                          "selector": "#t"}})
    rt.rpc("dbg.send", {"tabId": tab_id, "method": "DOM.focus",
                        "params": {"nodeId": node["result"]["nodeId"]}})
    ev("document.getElementById('t').focus()")
    for ch in "hi":
        rt.rpc("dbg.send", {"tabId": tab_id, "method": "Input.dispatchKeyEvent",
                            "params": {"type": "keyDown", "text": ch}})
        rt.rpc("dbg.send", {"tabId": tab_id, "method": "Input.dispatchKeyEvent",
                            "params": {"type": "keyUp", "key": ch}})
        time.sleep(0.12)   # human pacing: the module's whole point
    typed = ev("document.getElementById('t').value")
    if typed != "hi":
        print(f"[3] browser_human evidence failed: input value {typed!r}")
        return 3
    print("[4] browser_human V3: key-by-key Input.dispatchKeyEvent → value 'hi'")

    # ---- webview_snapshot: real screenshot ----
    shot = rt.rpc("dbg.send", {"tabId": tab_id, "method": "Page.captureScreenshot",
                               "params": {"format": "png"}})
    import base64
    data = base64.b64decode(shot["result"]["data"])
    if data[:8] != b"\x89PNG\r\n\x1a\n" or len(data) < 1000:
        print(f"[3] webview_snapshot evidence failed: {len(data)} bytes, magic={data[:8]!r}")
        return 3
    print(f"[5] webview_snapshot V3: PNG {len(data)} bytes captured")

    rt.rpc("dbg.detach", {"tabId": tab_id})
    print("BROWSER CLUSTER V3 EVIDENCE COMPLETE (4/4)")
    return 0


if __name__ == "__main__":
    sys.exit(main())

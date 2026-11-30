"""keep_awake reconstruction (mdo 0.14.17): prevent idle sleep via `caffeinate`.

- KeepAwake.start()/stop(): hold a caffeinate child (asserts PreventUserIdleSystemSleep).
- owners()/sleep_prevented_by(): parse `pmset -g assertions` to see who holds sleep assertions.

Verify: python test_keep_awake.py  (spawns caffeinate, sees its assertion, stops, sees it gone)
"""
from __future__ import annotations
import re
import subprocess


def parse_assertions(text: str):
    out = []
    for line in text.splitlines():
        m = re.search(r"pid (\d+)\(([^)]*)\):.*?([A-Za-z]+) named:", line)
        if m:
            out.append({"pid": int(m.group(1)), "owner": m.group(2), "assertion": m.group(3)})
    return out


def owners():
    try:
        r = subprocess.run(["pmset", "-g", "assertions"], capture_output=True, text=True, timeout=5)
        return parse_assertions(r.stdout)
    except Exception:  # noqa: BLE001
        return []


def sleep_prevented_by():
    names = []
    for o in owners():
        if o["assertion"] in ("PreventUserIdleSystemSleep", "PreventSystemSleep"):
            if o["owner"] not in names:
                names.append(o["owner"])
    return names


class KeepAwake:
    def __init__(self):
        self.proc = None

    def start(self):
        self.proc = subprocess.Popen(["caffeinate", "-i", "-d", "-s"],
                                     stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
        return self.proc.pid

    @property
    def pid(self):
        return self.proc.pid if self.proc else None

    def stop(self):
        if self.proc and self.proc.poll() is None:
            self.proc.terminate()
            try:
                self.proc.wait(timeout=3)
            except Exception:  # noqa: BLE001
                self.proc.kill()
        self.proc = None

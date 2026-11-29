"""machine_status reconstruction (macOS filler) for mdo 0.14.x.

Fills the recovered MachineStatus schema from local macOS sources (sw_vers,
sysctl, vm_stat, df, pmset). Robust: any failed probe degrades to None/[].
Conforms to machine_status_schema.TOP/COLLECTIONS.

Verify: python test_machine_status.py  (asserts structure on the running host)
"""
from __future__ import annotations
import os
import re
import subprocess

import machine_status_schema as SCHEMA


def _sh(cmd):
    try:
        r = subprocess.run(cmd, capture_output=True, text=True, timeout=5)
        return r.stdout.strip()
    except Exception:  # noqa: BLE001
        return ""


def _int(s):
    try:
        return int(str(s).strip())
    except Exception:  # noqa: BLE001
        return None


def _parse_size(tok):
    # "123.45M", "1.2G", "512K", "0B"
    m = re.match(r"^([0-9.]+)([KMGTP]?)", tok.strip())
    if not m:
        return 0
    v = float(m.group(1)); u = m.group(2)
    mult = {"": 1, "K": 1024, "M": 1024**2, "G": 1024**3, "T": 1024**4, "P": 1024**5}[u]
    return int(v * mult)


def _disks():
    out = _sh(["df", "-k"])
    disks = []
    for line in out.splitlines()[1:]:
        f = line.split()
        if len(f) < 6:
            continue
        fs = f[0]; mount = f[-1]
        if not mount.startswith("/"):
            continue
        if mount == "/dev" or mount.startswith("/System/Volumes/") or mount.startswith("/private/var/vm"):
            continue
        if fs == "devfs":
            continue
        t = _int(f[1]); a = _int(f[3])
        if t is None or a is None:
            continue
        disks.append({"total_bytes": t * 1024, "avail_bytes": a * 1024,
                      "system": mount in ("/", "/System/Volumes/Data"),
                      "removable": mount.startswith("/Volumes/"),
                      "laptop": False, "plugged": True})
    return disks[:8]


def _mem_used_bytes():
    out = _sh(["vm_stat"])
    if not out:
        return None
    ps = 4096
    m = re.search(r"page size of (\d+) bytes", out)
    if m:
        ps = int(m.group(1))
    pages = {}
    for line in out.splitlines():
        mm = re.match(r'"?([A-Za-z ]+)"?:\s+(\d+)', line)
        if mm:
            key = mm.group(1).strip().lower()
            if key.startswith("pages "):
                key = key[6:]
            pages[key] = int(mm.group(2))
    used_pages = sum(pages.get(k, 0) for k in ("active", "inactive", "wired down", "wired", "occupied by compressor"))
    return used_pages * ps if used_pages else None


def _uptime_secs():
    out = _sh(["sysctl", "-n", "kern.boottime"])
    m = re.search(r"sec = (\d+)", out)
    if not m:
        return None
    import time
    return max(0, int(time.time()) - int(m.group(1)))


def _battery():
    out = _sh(["pmset", "-g", "batt"])
    m = re.search(r"(\d+)%", out)
    if not m:
        return None
    pct = int(m.group(1))
    source = "AC" if "AC Power" in out else ("Battery" if "Battery Power" in out else None)
    return {"percent": pct, "charging": ("charging" in out),
            "discharging": ("discharging" in out), "source": source}


def _thermal():
    out = _sh(["pmset", "-g", "therm"])
    m = re.search(r"CPU_Scheduler_Limit\s*=\s*(\d+)", out)
    return {"cpu_scheduler_limit": int(m.group(1))} if m else None


def parse_scutil(text: str):
    m = re.search(r"Network interfaces:\s*(.+)", text)
    iface = None
    if m:
        toks = m.group(1).split()
        iface = toks[0] if toks else None
    online = "(Reachable)" in text  # excludes "(Not Reachable)"
    return {"online": online, "interface": iface}


def _online():
    return parse_scutil(_sh(["scutil", "--nwi"]))["online"]


def _osascript(script):
    try:
        r = subprocess.run(["osascript", "-e", script], capture_output=True, text=True, timeout=6)
        return r.stdout.strip() if r.returncode == 0 else ""
    except Exception:  # noqa: BLE001
        return ""


def _frontmost():
    v = _osascript('tell application "System Events" to get name of first application process whose frontmost is true')
    return v or None


def _running_apps():
    v = _osascript('tell application "System Events" to get name of every application process whose background only is false')
    return [x.strip() for x in v.split(",") if x.strip()] if v else []


def collect():
    d = {k: None for k in SCHEMA.TOP}
    d["os_version"] = _sh(["sw_vers", "-productVersion"]) or None
    d["machine"] = _sh(["sysctl", "-n", "hw.model"]) or None
    d["translated"] = (_sh(["sysctl", "-n", "sysctl.proc_translated"]) == "1")
    d["cores_logical"] = _int(_sh(["sysctl", "-n", "hw.logicalcpu"]))
    d["cores_physical"] = _int(_sh(["sysctl", "-n", "hw.physicalcpu"]))
    mem = _int(_sh(["sysctl", "-n", "hw.memsize"]))
    d["memory_bytes"] = mem
    d["memory_total_bytes"] = mem
    try:
        d["load1"] = os.getloadavg()[0]
    except Exception:  # noqa: BLE001
        pass
    d["memory_used_bytes"] = _mem_used_bytes()
    swap = _sh(["sysctl", "-n", "vm.swapusage"])
    m = re.search(r"used = ([0-9.]+[KMGTP]?)", swap)
    if m:
        d["swap_used_bytes"] = _parse_size(m.group(1))
    d["uptime_secs"] = _uptime_secs()
    d["online"] = _online()
    d["frontmost_app"] = _frontmost()
    d["running_apps"] = _running_apps()
    d["battery"] = _battery()
    d["thermal"] = _thermal()
    d["disks"] = _disks()
    return SCHEMA.normalize(d)

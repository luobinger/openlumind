"""disk_space reconstruction (mdo 0.14.30, command `disk_free`).

Lists mounted volumes with total/avail/used bytes + system/removable flags, from
`df -k`. Verify cross-checks the root volume against shutil.disk_usage("/").

Verify: python test_disk_space.py
"""
from __future__ import annotations
import shutil
import subprocess


def _int(s):
    try:
        return int(str(s).strip())
    except Exception:  # noqa: BLE001
        return None


def free():
    out = subprocess.run(["df", "-k"], capture_output=True, text=True, timeout=5).stdout
    vols = []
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
        t = _int(f[1]); used = _int(f[2]); avail = _int(f[3])
        if t is None or avail is None:
            continue
        vols.append({
            "mount": mount,
            "total_bytes": t * 1024,
            "avail_bytes": avail * 1024,
            "used_bytes": (used or 0) * 1024,
            "system": mount in ("/", "/System/Volumes/Data"),
            "removable": mount.startswith("/Volumes/"),
        })
    return {"volumes": vols[:16]}

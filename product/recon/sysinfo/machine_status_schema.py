"""machine_status schema reconstruction (mdo 0.14.30 gap, ai.devin.ide 0.14.31).

Fields recovered from the 0.14.31 binary string table (serialized MachineStatus).
normalize(raw) keeps only canonical fields — a pure structural reconstruction.

Verify: python test_machine_status_schema.py
"""
TOP = [
    "os_version", "machine", "translated",
    "cores_logical", "cores_physical", "cores_performance", "memory_bytes",
    "load1", "cpu_percent", "memory_total_bytes", "memory_used_bytes",
    "memory_pressure", "swap_used_bytes", "commit_percent",
    "battery", "thermal", "cpu_speed_limit", "low_power",
    "uptime_secs", "idle_secs", "screen_locked",
    "sleep_prevented_by", "sleep_after_minutes",
    "online", "default_browser", "ide_browser_ready", "office",
    "running_apps", "frontmost_app", "docker_running", "automation", "vram_bytes",
]
DISK_FIELDS = ["total_bytes", "avail_bytes", "system", "removable", "laptop", "plugged", "minutes_left"]
COLLECTIONS = ["disks", "phones", "external_displays", "external_disks"]


def normalize(raw: dict) -> dict:
    out = {k: raw[k] for k in TOP if k in raw}
    for c in COLLECTIONS:
        if c in raw:
            out[c] = raw[c]
    return out

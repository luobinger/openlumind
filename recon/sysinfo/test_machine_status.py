import os, sys
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import machine_status as MS
import machine_status_schema as S

def test_collect_structure_on_host():
    d = MS.collect()
    # only canonical keys
    assert set(d.keys()) <= set(S.TOP) | set(S.COLLECTIONS), set(d.keys()) - (set(S.TOP)|set(S.COLLECTIONS))
    assert d["os_version"] and str(d["os_version"]).split(".")[0].isdigit(), d["os_version"]
    assert isinstance(d["cores_logical"], int) and d["cores_logical"] >= 1
    assert isinstance(d["memory_bytes"], int) and d["memory_bytes"] > 0
    assert isinstance(d["uptime_secs"], int) and d["uptime_secs"] > 0
    assert isinstance(d["disks"], list) and d["disks"], "disks should be non-empty"
    for dk in d["disks"]:
        assert dk["total_bytes"] > 0 and dk["avail_bytes"] >= 0
    if d.get("swap_used_bytes") is not None:
        assert d["swap_used_bytes"] >= 0
    if d.get("battery") is not None:
        assert 0 <= d["battery"]["percent"] <= 100
    if d.get("thermal") is not None and "cpu_scheduler_limit" in d["thermal"]:
        assert d["thermal"]["cpu_scheduler_limit"] >= 0
    if d.get("frontmost_app"):
        assert isinstance(d["frontmost_app"], str)
    if d.get("running_apps"):
        assert isinstance(d["running_apps"], list)

if __name__ == "__main__":
    test_collect_structure_on_host(); print("PASS collect on host"); print("1/1 passed")

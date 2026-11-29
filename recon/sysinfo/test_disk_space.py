import os, shutil, sys
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import disk_space as D

def test_free_on_host_and_crosscheck_root():
    r = D.free()
    vols = r["volumes"]
    assert vols, "should list at least the root volume"
    root = next((v for v in vols if v["mount"] == "/"), None)
    assert root is not None, "root volume must be present"
    assert root["total_bytes"] > 0 and root["avail_bytes"] >= 0
    # cross-check total with shutil.disk_usage on the same mount
    du = shutil.disk_usage("/")
    # df 1024-blocks total should be within a small margin of disk_usage total
    assert abs(root["total_bytes"] - du.total) <= max(du.total * 0.02, 50 * 1024 * 1024), (root["total_bytes"], du.total)
    for v in vols:
        assert v["total_bytes"] > 0 and v["avail_bytes"] >= 0

if __name__ == "__main__":
    test_free_on_host_and_crosscheck_root(); print("PASS disk_space free on host"); print("1/1 passed")

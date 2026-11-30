import os, sys
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import machine_status_schema as S

def test_schema_has_canonical_fields():
    for f in ["cores_logical","memory_pressure","swap_used_bytes","sleep_prevented_by","vram_bytes","frontmost_app","docker_running"]:
        assert f in S.TOP, f
    assert set(["total_bytes","avail_bytes","removable","system"]).issubset(set(S.DISK_FIELDS))

def test_normalize_keeps_known_drops_unknown():
    raw = {"os_version":"macOS 27","cores_logical":8,"vram_bytes":123,"junk":1,"disks":[{"avail_bytes":5}]}
    n = S.normalize(raw)
    assert n == {"os_version":"macOS 27","cores_logical":8,"vram_bytes":123,"disks":[{"avail_bytes":5}]}
    assert "junk" not in n

if __name__ == "__main__":
    fs=[v for k,v in sorted(globals().items()) if k.startswith("test_")]
    for f in fs: f(); print("PASS", f.__name__)
    print(f"\n{len(fs)}/{len(fs)} passed")

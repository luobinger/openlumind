"""Bridge the independent native host test into recon/run_all.sh."""
import os, runpy, sys
HERE = os.path.dirname(os.path.abspath(__file__))
TARGET = os.path.join(HERE, "..", "..", "openlumind_browser", "test_native_host.py")

def test_openlumind_native_host():
    sys.argv = [TARGET]
    runpy.run_path(TARGET, run_name="__main__")

if __name__ == "__main__":
    test_openlumind_native_host(); print("PASS openlumind native host"); print("1/1 passed")

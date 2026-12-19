"""Bridge the isolated Next browser bridge contract test into recon/run_all.sh."""
import os
import subprocess
import sys

HERE = os.path.dirname(os.path.abspath(__file__))
TARGET = os.path.join(HERE, "..", "..", "openlumind_browser", "test_next_bridge.py")


if __name__ == "__main__":
    raise SystemExit(subprocess.run([sys.executable, TARGET]).returncode)

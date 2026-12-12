#!/usr/bin/env python3
"""0.14.32 skill delta guard for OL's bundled_skills."""
from pathlib import Path
import sys

ROOT = Path("product/local_brain_gateway/bundled_skills")
REQUIRED = [
    "reverse-engineering/scripts/decompile_slice.py",
    "reverse-engineering/scripts/native_rpc_bridge.py",
    "app-protection/SKILL.md",
    "code-map/SKILL.md",
    "cyber-defense/SKILL.md",
    "market-hunter/SKILL.md",
]
def main() -> int:
    missing = [p for p in REQUIRED if not (ROOT / p).exists()]
    if missing:
        print("FAIL: 0.14.32 skill delta incomplete")
        for p in missing: print(" -", p)
        return 1
    print("PASS: 0.14.32 skill delta")
    return 0
if __name__ == "__main__":
    sys.exit(main())

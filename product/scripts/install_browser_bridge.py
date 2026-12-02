#!/usr/bin/env python3
"""Repair the native host registration after placing OpenLumind.app in Applications."""
import argparse
from pathlib import Path
import subprocess


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--app", type=Path, default=Path.home() / "Applications" / "OpenLumind.app")
    args = parser.parse_args()
    host = args.app / "Contents" / "MacOS" / "openlumind-browser-host"
    if not host.is_file():
        parser.error(f"This OpenLumind bundle does not contain a browser host: {args.app}")
    return subprocess.run([str(host.resolve()), "--register"], check=False).returncode


if __name__ == "__main__":
    raise SystemExit(main())

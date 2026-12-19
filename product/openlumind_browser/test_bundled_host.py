#!/usr/bin/env python3
"""Drive the packaged host by its registered path without touching a real Chrome profile."""
import argparse
import json
import os
from pathlib import Path
import secrets
import shutil
import subprocess
import tempfile

from test_native_host import run_roundtrip


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("bundle", type=Path)
    contents = parser.parse_args().bundle / "Contents"
    executable = contents / "MacOS" / "openlumind-browser-host"
    if not executable.is_file():
        parser.error(f"missing packaged browser host: {executable}")
    with tempfile.TemporaryDirectory(prefix="openlumind-bridge-release-") as tmp:
        home = Path(tmp).resolve()
        detached = home / "Applications" / "OpenLumind Test.app" / "Contents"
        host = detached / "MacOS" / executable.name
        host.parent.mkdir(parents=True)
        shutil.copy2(executable, host)
        # Frozen hosts resolve their profile from the bundle's Info.plist; a
        # fixture without it is not a usable app bundle (and must fail closed).
        shutil.copy2(contents / "Info.plist", detached / "Info.plist")
        shutil.copytree(contents / "Resources" / "browser-extension",
                        detached / "Resources" / "browser-extension")
        env = dict(os.environ, HOME=str(home), CFFIXED_USER_HOME=str(home))
        directory = home / "Library/Application Support/Google/Chrome/NativeMessagingHosts"
        directory.mkdir(parents=True)
        other = directory / "ai.mrdayone.browser.json"
        other.write_bytes(b"untouched other application")
        subprocess.run([str(host), "--register"], cwd=home, env=env, check=True, timeout=30)
        assert other.read_bytes() == b"untouched other application"
        config = json.loads((directory / "ai.openlumind.browser.json").read_text(encoding="utf-8"))
        assert config["type"] == "stdio" and Path(config["path"]) == host, config
        (origin,) = config["allowed_origins"]
        assert origin.startswith("chrome-extension://") and origin.endswith("/"), origin
        refused = subprocess.run([str(host), "chrome-extension://" + "a" * 32 + "/"],
                                 cwd=home, env=env, capture_output=True, timeout=30)
        assert refused.returncode == 2 and b"unexpected extension origin" in refused.stderr, refused
        token = secrets.token_hex(32)
        token_path = home / ".openlumind" / "browser-bridge.token"
        token_path.parent.mkdir(mode=0o700)
        token_path.write_text(token + "\n", encoding="utf-8")
        token_path.chmod(0o600)
        run_roundtrip(None, token, home=str(home), command=[config["path"], origin])
    print("Packaged browser host registration, origin check and stdio protocol: 3/3 passed")


if __name__ == "__main__":
    main()

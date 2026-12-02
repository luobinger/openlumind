#!/usr/bin/env python3
"""Run the bundled Chrome extension and native host in a disposable profile."""
import argparse
import json
import os
from pathlib import Path
import secrets
import socket
import subprocess
import tempfile
import time

PROJECT = Path(__file__).resolve().parents[2]
BUNDLE = PROJECT / "product/app/target/release/bundle/macos/OpenLumind.app"
CHROME = (PROJECT / "product/app/target/browser-host-build/chrome-for-testing-verified/chrome-mac-arm64"
          / "Google Chrome for Testing.app/Contents/MacOS/Google Chrome for Testing")
PAGE = "about:blank#openlumind-bridge-smoke"


def read_test_tabs(port, token):
    """Read labels from the test browser only; no browser actions are needed."""
    request = {"op": "tabs.list", "token": token, "timeout": 3}
    with socket.create_connection(("127.0.0.1", port), timeout=4) as conn, conn.makefile("rb") as replies:
        conn.sendall(json.dumps(request).encode() + b"\n")
        for line in replies:
            reply = json.loads(line)
            if reply.get("t") != "ev":
                return reply
    raise OSError("bridge closed before its reply")


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--bundle", type=Path, default=BUNDLE)
    parser.add_argument("--chrome", type=Path, default=CHROME)
    args = parser.parse_args()
    executable = args.chrome.resolve(strict=True)
    contents = (args.bundle / "Contents").resolve(strict=True)
    host = contents / "MacOS/openlumind-browser-host"
    extension = contents / "Resources/browser-extension"
    with tempfile.TemporaryDirectory(prefix="openlumind-chrome-check-") as scratch:
        home = Path(scratch).resolve()
        token = secrets.token_hex(32)
        token_dir = home / ".openlumind"
        token_dir.mkdir(mode=0o700)
        token_file = token_dir / "browser-bridge.token"
        token_file.write_text(token + "\n", encoding="utf-8")
        token_file.chmod(0o600)
        with socket.socket() as probe:
            probe.bind(("127.0.0.1", 0))
            port = probe.getsockname()[1]
        env = dict(os.environ, HOME=str(home), CFFIXED_USER_HOME=str(home),
                   OPENLUMIND_NM_CONTROL_PORT=str(port), CHROME_LOG_FILE=str(home / "chrome.log"))
        env.pop("OPENLUMIND_NM_TOKEN_FILE", None)
        subprocess.run([str(host), "--register"], env=env, check=True, timeout=30)
        profile = home / "profile"
        manifests = profile / "NativeMessagingHosts"
        manifests.mkdir(parents=True)
        name = "ai.openlumind.browser.json"
        registered = home / "Library/Application Support/Google/Chrome for Testing/NativeMessagingHosts" / name
        (manifests / name).write_bytes(registered.read_bytes())
        command = [str(executable), f"--user-data-dir={profile}", f"--load-extension={extension}",
                   "--headless=new", "--no-first-run", "--no-default-browser-check", "--disable-background-networking",
                   "--enable-logging=stderr", PAGE]
        log_path = home / "chrome.stderr"
        with log_path.open("wb") as log:
            chrome = subprocess.Popen(command, env=env, cwd=home, stdout=log, stderr=log)
            try:
                deadline = time.monotonic() + 20
                last = None
                while time.monotonic() < deadline and chrome.poll() is None:
                    try:
                        last = read_test_tabs(port, token)
                        if last.get("ok"):
                            tabs = last["result"]["tabs"]
                            if len(tabs) == 1 and tabs[0].get("url") in (PAGE, "chrome://newtab/"):
                                print(f"PASS Chrome launched the bundled host and returned the isolated tab: {tabs[0]['url']}")
                                break
                    except OSError as error:
                        last = str(error)
                    time.sleep(0.2)
                else:
                    lines = log_path.read_text(errors="replace").splitlines()
                    relevant = [line for line in lines if "/crashpad/" not in line]
                    raise SystemExit(f"Chrome bridge did not report the test tab (Chrome exit {chrome.poll()}): {last}\n"
                                     + "\n".join((relevant or lines)[:18]))
            finally:
                if chrome.poll() is None:
                    chrome.terminate()
                    try:
                        chrome.wait(timeout=10)
                    except subprocess.TimeoutExpired:
                        chrome.kill()
                        chrome.wait(timeout=5)


if __name__ == "__main__":
    main()

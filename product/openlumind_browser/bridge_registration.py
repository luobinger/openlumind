"""Register the native messaging host using the extension shipped beside it."""
import base64
import hashlib
import json
import os
from pathlib import Path
import tempfile

HOST_NAME = "ai.openlumind.browser"
MAC_BROWSER_DIRS = (
    "Google/Chrome", "Chromium", "Google/Chrome for Testing", "Google/ChromeForTesting",
)


def extension_origin(executable=None):
    """Use the packaged extension key; the source entry uses its sibling manifest."""
    extension = (Path(executable).resolve().parents[1] / "Resources" / "browser-extension"
                 if executable else Path(__file__).with_name("extension"))
    with (extension / "manifest.json").open(encoding="utf-8") as file:
        key = json.load(file).get("key")
    if not isinstance(key, str) or not key:
        raise ValueError("OpenLumind browser extension key is missing")
    digest = hashlib.sha256(base64.b64decode(key, validate=True)).hexdigest()[:32]
    return "chrome-extension://" + digest.translate(str.maketrans("0123456789abcdef", "abcdefghijklmnop")) + "/"


def register_bundled_host(executable):
    """Replace only OpenLumind's per-user Chrome manifests, atomically per browser."""
    host = Path(executable).resolve(strict=True)
    manifest = dict(name=HOST_NAME, description="OpenLumind browser bridge", path=str(host),
                    type="stdio", allowed_origins=[extension_origin(host)])
    for browser in MAC_BROWSER_DIRS:
        directory = Path.home() / "Library" / "Application Support" / browser / "NativeMessagingHosts"
        directory.mkdir(parents=True, exist_ok=True)
        target = directory / (HOST_NAME + ".json")
        # Chrome may read the manifest while registration runs; it must see a complete file.
        with tempfile.NamedTemporaryFile(mode="w", encoding="utf-8", dir=directory, delete=False) as file:
            staged = Path(file.name)
            try:
                json.dump(manifest, file, indent=2)
                file.write("\n")
                file.close()
                os.replace(staged, target)
            finally:
                staged.unlink(missing_ok=True)
        print(f"registered {target}")

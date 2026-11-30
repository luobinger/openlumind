"""Reconstruction of mdo `secret_vault` (0.14.27, T3).

Named secret store backed by the macOS Keychain under service
`Mr. Day One 密钥库` (account = name), plus an index file for notes/metadata.
Binary evidence: SECRET_VAULT_KEYCHAIN/INDEX/BAD_NAME/MISSING/TOO_SHORT/NOTE_HAS_VALUE,
commands secret_vault_{set,note,delete}.

NOTE: names/values live in the real Keychain; tests only touch temporary names
and clean up. The `note` vs `value` exclusivity (NOTE_HAS_VALUE) is inferred.
"""
from __future__ import annotations

import json
import os
import re
import subprocess

SERVICE = "Mr. Day One 密钥库"
DEFAULT_INDEX = os.path.expanduser(
    "~/Library/Application Support/ai.devin.ide/secret_vault_index.json")
_NAME = re.compile(r"^[A-Za-z0-9._:-]{1,64}$")


class VaultError(Exception):
    def __init__(self, code, msg=""):
        super().__init__(msg or code)
        self.code = code


def _sec(args, timeout=10):
    return subprocess.run(["security", *args], capture_output=True, text=True, timeout=timeout)


def set_secret(name, value, service=SERVICE):
    if not _NAME.match(name or ""):
        raise VaultError("BAD_NAME", f"非法名字: {name!r}")
    if value is None or len(value) == 0:
        raise VaultError("TOO_SHORT", "值太短")
    r = _sec(["add-generic-password", "-U", "-s", service, "-a", name, "-w", value])
    if r.returncode != 0:
        raise VaultError("FAILED", r.stderr.strip())
    return True


def get_secret(name, service=SERVICE):
    r = _sec(["find-generic-password", "-s", service, "-a", name, "-w"])
    if r.returncode != 0:
        raise VaultError("MISSING", f"没有名为 {name!r} 的机密")
    return r.stdout.rstrip("\n")


def delete_secret(name, service=SERVICE):
    r = _sec(["delete-generic-password", "-s", service, "-a", name])
    if r.returncode != 0:
        raise VaultError("MISSING", f"没有名为 {name!r} 的机密")
    return True


def _unescape(s):
    return re.sub(r"\\([0-7]{3})", lambda m: chr(int(m.group(1), 8)), s)


def _blob_field(block, field):
    m = re.search(r'"%s"<blob>=(0x[0-9A-Fa-f]+)' % field, block)
    if m:
        try:
            return bytes.fromhex(m.group(1)[2:]).decode("utf-8", "replace")
        except ValueError:
            return None
    m = re.search(r'"%s"<blob>="(.*?)"' % field, block)
    return _unescape(m.group(1)) if m else None


def list_names(service=SERVICE):
    """Enumerate account names under the service via `security dump-keychain`."""
    r = _sec(["dump-keychain"])
    names = set()
    for b in re.split(r"(?m)^keychain:", r.stdout):
        if _blob_field(b, "svce") != service:
            continue
        acct = _blob_field(b, "acct")
        if acct:
            names.add(acct)
    return sorted(names)


def _load_index(path):
    try:
        return json.load(open(path, encoding="utf-8"))
    except Exception:  # noqa: BLE001
        return {}


def _save_index(path, idx):
    os.makedirs(os.path.dirname(os.path.abspath(path)), exist_ok=True)
    tmp = path + ".tmp"
    json.dump(idx, open(tmp, "w", encoding="utf-8"), ensure_ascii=False, indent=2)
    os.replace(tmp, path)


def note(name, text, service=SERVICE, index_path=DEFAULT_INDEX):
    """Attach a note to a name. If the name already holds a secret value, refuse
    (inferred NOTE_HAS_VALUE semantics)."""
    if not _NAME.match(name or ""):
        raise VaultError("BAD_NAME", f"非法名字: {name!r}")
    idx = _load_index(index_path)
    try:
        get_secret(name, service)
    except VaultError:
        pass
    else:
        raise VaultError("NOTE_HAS_VALUE", f"{name!r} 已有值，不能再加备注")
    idx.setdefault(name, {})["note"] = text
    _save_index(index_path, idx)
    return True

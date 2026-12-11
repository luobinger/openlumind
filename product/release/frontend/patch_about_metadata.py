#!/usr/bin/env python3
r"""Sync About-dialog version & developer metadata in materialized release dist (idempotent).

Why:
- The pinned 0.14.32 frontend bundle hardcodes `version:\`0.14.32\`` in `package-*.js`,
  `'appVersion':_0x...(0x68e)` (decoded `'0.14.32'`) in `main-*.js`, and
  `</span><strong>Michael</strong></div>` inside the obfuscated string table of `main-*.js`.
- Reading the live version from `product/app/package.json` keeps the About dialog version
  automatically aligned on every release without manual string edits.

Usage:
    OPENLUMIND_DIST=/path/to/dist python3 product/release/frontend/patch_about_metadata.py
    OPENLUMIND_DIST=/path/to/dist python3 product/release/frontend/patch_about_metadata.py --check
"""
from __future__ import annotations

import glob
import json
import os
import re
import sys

HERE = os.path.dirname(os.path.abspath(__file__))
if HERE not in sys.path:
    sys.path.insert(0, HERE)
import patch_brand_table as pbt  # noqa: E402

ROOT = os.path.abspath(os.path.join(HERE, "..", ".."))  # product/
DIST = os.environ.get("OPENLUMIND_DIST") or os.path.join(ROOT, "app", "dist")
PKG_JSON = os.path.join(ROOT, "app", "package.json")

OLD_DEV_FRAG = "</span><strong>Michael</strong></div>"
NEW_DEV_FRAG = "</span><strong>luobinger</strong></div>"

_PKG_VER_RE = re.compile(
    r"(var\s+\w+=\{name:`michael-ide-ui`,private:!0,version:`)([^`]+)(`)"
)
_PKG_FALLBACK_RE = re.compile(r"(\b\w+=\w+\?\?`)(\d+\.\d+\.\d+)(`)")
_MAIN_APP_VER_RE = re.compile(
    r"('appVersion':)(?:'(\d+\.\d+\.\d+)'|_0x[0-9a-f]+\(0x68e\))"
)


def app_version() -> str:
    with open(PKG_JSON, encoding="utf-8") as fh:
        data = json.load(fh)
    ver = str(data.get("version") or "").strip()
    if not re.match(r"^\d+\.\d+\.\d+(?:[-+][A-Za-z0-9.-]+)?$", ver):
        raise SystemExit(f"invalid version in {PKG_JSON}: {ver!r}")
    return ver


def _patch_package_chunk(path: str, version: str, check_only: bool) -> list[str]:
    errors: list[str] = []
    with open(path, encoding="utf-8") as fh:
        src = fh.read()
    m_ver = _PKG_VER_RE.search(src)
    if not m_ver:
        return [f"{os.path.basename(path)}: missing package version anchor"]
    m_fb = _PKG_FALLBACK_RE.search(src)
    if check_only:
        if m_ver.group(2) != version:
            errors.append(
                f"{os.path.basename(path)}: mo.version is {m_ver.group(2)!r} (want {version!r})"
            )
        if m_fb and m_fb.group(2) != version:
            errors.append(
                f"{os.path.basename(path)}: fallback version is {m_fb.group(2)!r} (want {version!r})"
            )
        return errors

    new_src = _PKG_VER_RE.sub(lambda m: m.group(1) + version + m.group(3), src, count=1)
    if m_fb:
        new_src = _PKG_FALLBACK_RE.sub(
            lambda m: m.group(1) + version + m.group(3), new_src, count=1
        )
    if new_src != src:
        with open(path, "w", encoding="utf-8") as fh:
            fh.write(new_src)
        print(f"patched {os.path.basename(path)}: version -> {version}")
    return []


def _patch_main_chunk(path: str, version: str, check_only: bool) -> list[str]:
    errors: list[str] = []
    with open(path, encoding="utf-8") as fh:
        src = fh.read()

    # 1) appVersion literals/entries (2 places in 0.14.32 main bundle)
    app_matches = list(_MAIN_APP_VER_RE.finditer(src))
    if not app_matches:
        errors.append(f"{os.path.basename(path)}: missing 'appVersion' anchor")
    elif check_only:
        bad = [m.group(2) or m.group(0) for m in app_matches if m.group(2) != version]
        if bad:
            errors.append(
                f"{os.path.basename(path)}: appVersion entries {bad!r} (want {version!r})"
            )

    # 2) Obfuscated string table developer entry
    old_hits: list[tuple[int, int, str]] = []
    new_hits = 0
    for m in re.finditer(r"'([A-Za-z0-9+/=]{16,})'", src):
        tok = m.group(1)
        try:
            text = pbt.decode(tok)
        except Exception:
            continue
        if OLD_DEV_FRAG in text:
            repl = "'" + pbt.encode(text.replace(OLD_DEV_FRAG, NEW_DEV_FRAG)) + "'"
            old_hits.append((m.start(), m.end(), repl))
        elif NEW_DEV_FRAG in text:
            new_hits += 1

    if check_only:
        if old_hits:
            errors.append(
                f"{os.path.basename(path)}: About developer still shows Michael ({len(old_hits)} entry)"
            )
        if new_hits == 0:
            errors.append(
                f"{os.path.basename(path)}: About developer luobinger entry not found"
            )
        return errors

    if not old_hits and new_hits == 0:
        return [f"{os.path.basename(path)}: About developer anchor not found in string table"]

    new_src = src
    for start, end, repl in reversed(old_hits):
        new_src = new_src[:start] + repl + new_src[end:]
    if app_matches:
        new_src = _MAIN_APP_VER_RE.sub(
            lambda m: f"{m.group(1)}'{version}'", new_src
        )
    if new_src != src:
        with open(path, "w", encoding="utf-8") as fh:
            fh.write(new_src)
        print(
            f"patched {os.path.basename(path)}: appVersion -> {version}, "
            f"developer -> luobinger ({len(old_hits)} table entr{'y' if len(old_hits) == 1 else 'ies'})"
        )
    return errors


def main(argv=None) -> int:
    check_only = "--check" in (argv if argv is not None else sys.argv[1:])
    version = app_version()
    pkg_files = sorted(glob.glob(os.path.join(DIST, "assets", "package-*.js")))
    main_files = sorted(
        glob.glob(os.path.join(DIST, "assets", "main-*.js")),
        key=os.path.getsize,
        reverse=True,
    )
    if not pkg_files:
        print("no package-*.js in dist/assets", file=sys.stderr)
        return 2
    if not main_files:
        print("no main-*.js in dist/assets", file=sys.stderr)
        return 2

    errors: list[str] = []
    errors.extend(_patch_package_chunk(pkg_files[0], version, check_only))
    errors.extend(_patch_main_chunk(main_files[0], version, check_only))
    if errors:
        for e in errors:
            print(f"ERROR: {e}", file=sys.stderr)
        return 1
    if check_only:
        print(f"about metadata OK: version={version}, developer=luobinger")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())

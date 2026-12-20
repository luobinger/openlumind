# -*- mode: python ; coding: utf-8 -*-
"""Onefile Next gateway sidecar; packages only staged standalone Next resources."""
import os
from pathlib import Path
from PyInstaller.utils.hooks import collect_submodules

product = Path(SPECPATH).parent
stage = Path(os.environ["OPENLUMIND_BRAIN_STAGE"])
resources = stage / "resources"

a = Analysis(
    [str(product / "local_brain_gateway" / "frozen_entry_next.py")],
    pathex=[
        str(product / "local_brain_gateway"),
        str(stage),
    ],
    binaries=[],
    datas=[
        (str(p), str(p.relative_to(resources).parent))
        for p in sorted(resources.rglob("*"))
        if p.is_file()
    ],
    # Uvicorn resolves protocol/loop/lifespan classes from dotted strings.
    hiddenimports=collect_submodules("uvicorn") + [
        "resource_pin",
        "next_transport",
        "next_transport.envelope",
        "next_transport.wire",
        "next_transport.nonstream",
        "next_transport.anthropic",
        "next_transport.anthropic_decoder",
        "next_transport.xai",
        "next_transport.xai_decoder",
    ],
    hookspath=[],
    hooksconfig={},
    runtime_hooks=[],
    excludes=[],
    noarchive=False,
)
pyz = PYZ(a.pure)
exe = EXE(
    pyz,
    a.scripts,
    a.binaries,
    a.datas,
    [],
    name="openlumind-brain-aarch64-apple-darwin",
    debug=False,
    bootloader_ignore_signals=False,
    strip=False,
    upx=False,
    console=True,
    target_arch="arm64",
    codesign_identity=None,
)

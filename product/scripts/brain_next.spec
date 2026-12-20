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
        str(product / "recon" / "mse"),
        str(product / "recon" / "protocol"),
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
        "protocol_wire",
        "protocol_nonstream",
        "protocol_anthropic",
        "protocol_anthropic_decoder",
        "protocol_xai",
        "protocol_xai_decoder",
        "mse_envelope",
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

#!/usr/bin/env python3
"""Bootstrap OpenLumind releases from a pinned frontend while source takes over."""
import argparse
import hashlib
import os
from pathlib import Path, PurePosixPath
import re
import shutil
import stat
import tempfile
import zipfile

ROOT = Path(__file__).resolve().parent
ARCHIVE = ROOT / "frontend-baseline.zip"
CHECKSUM = ROOT / "frontend-baseline.sha256"
DEFAULT_DIST = ROOT.parent / "app" / "dist"
PROVENANCE = ".openlumind-extracted"


def digest(path):
    """Read incrementally so verification does not load the entire release into RAM."""
    with path.open("rb") as stream:
        return hashlib.file_digest(stream, "sha256").hexdigest()


def freeze(directory):
    """Pin only current release files; machine markers and emergency backups are not inputs."""
    if not (directory / "index.html").is_file() or not (directory / "assets").is_dir():
        raise ValueError(f"not a built OpenLumind frontend: {directory}")
    # Do not truncate the active release input before all source files are read.
    with tempfile.TemporaryDirectory(prefix=".snapshot-", dir=ROOT) as temporary:
        staged = Path(temporary) / ARCHIVE.name
        staged_checksum = Path(temporary) / CHECKSUM.name
        with zipfile.ZipFile(staged, "w", compression=zipfile.ZIP_DEFLATED) as archive:
            for path in sorted(directory.rglob("*")):
                relative = path.relative_to(directory)
                if any(part.startswith(".") or ".openlumind-bak-" in part for part in relative.parts):
                    continue
                if path.is_symlink():
                    raise ValueError(f"unexpected symbolic link in frontend: {relative}")
                if path.is_file():
                    info = zipfile.ZipInfo(relative.as_posix())
                    info.compress_type = zipfile.ZIP_DEFLATED
                    info.external_attr = (stat.S_IFREG | 0o644) << 16
                    archive.writestr(info, path.read_bytes())
        staged_checksum.write_text(f"{digest(staged)}  {ARCHIVE.name}\n", encoding="ascii")
        os.replace(staged, ARCHIVE)
        os.replace(staged_checksum, CHECKSUM)


def materialize(destination):
    """Refuse unpublished bytes and stage extraction before replacing generated output."""
    if CHECKSUM.read_text(encoding="ascii").split() != [digest(ARCHIVE), ARCHIVE.name]:
        raise ValueError("OpenLumind frontend snapshot SHA-256 mismatch")
    if destination.is_symlink() or (destination.exists() and not destination.is_dir()):
        raise ValueError(f"invalid frontend output path: {destination}")
    if destination.exists() and any(destination.iterdir()):
        marker = destination / PROVENANCE
        previously_generated = (marker.is_file() and not marker.is_symlink()
                                and re.fullmatch(r"[0-9a-f]{64}  frontend-baseline\.zip\n",
                                                 marker.read_text(encoding="ascii")))
        # The canonical build dir can also contain a pre-migration Vite output.
        # A custom path may be a user's data folder, so require our own marker there.
        if not previously_generated and destination.resolve() != DEFAULT_DIST:
            raise ValueError(f"refusing to replace nonempty unowned directory: {destination}")
    destination.parent.mkdir(parents=True, exist_ok=True)
    with tempfile.TemporaryDirectory(prefix=".frontend-", dir=destination.parent) as temporary:
        staging = Path(temporary) / "release"
        staging.mkdir()
        with zipfile.ZipFile(ARCHIVE) as archive:
            seen = set()
            for info in archive.infolist():
                path = PurePosixPath(info.filename)
                if (path.is_absolute() or ".." in path.parts or "\\" in info.filename
                        or str(path) != info.filename or path in seen
                        or not stat.S_ISREG(info.external_attr >> 16)):
                    raise ValueError(f"invalid frontend snapshot member: {info.filename}")
                seen.add(path)
                target = staging.joinpath(*path.parts)
                target.parent.mkdir(parents=True, exist_ok=True)
                with archive.open(info) as source, target.open("xb") as output:
                    shutil.copyfileobj(source, output)
        if not (staging / "index.html").is_file() or not (staging / "assets").is_dir():
            raise ValueError("OpenLumind frontend snapshot lacks its entry or assets")
        # The legacy Vite string-table scanner cannot read the pinned frontend's format.
        # Generate provenance here, after hash validation, rather than trusting a marker on disk.
        (staging / PROVENANCE).write_text(CHECKSUM.read_text(encoding="ascii"), encoding="ascii")
        previous = Path(temporary) / "previous"
        if destination.exists():
            destination.rename(previous)
        try:
            os.replace(staging, destination)
        except OSError:
            if previous.exists():
                previous.rename(destination)
            raise


def verify(destination):
    """Verify the baseline archive matches its SHA-256 and destination carries its provenance marker."""
    expected = CHECKSUM.read_text(encoding="ascii")
    if expected.split() != [digest(ARCHIVE), ARCHIVE.name]:
        raise ValueError("OpenLumind frontend snapshot SHA-256 mismatch")
    marker = destination / PROVENANCE
    if not marker.is_file() or marker.is_symlink():
        raise ValueError(f"missing provenance marker {marker} (run prepare_dist.sh without --check)")
    if marker.read_text(encoding="ascii") != expected:
        raise ValueError(f"dist provenance mismatch in {marker} (dist came from a different snapshot)")


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("operation", choices=("freeze", "materialize", "verify"))
    parser.add_argument("directory", type=Path)
    args = parser.parse_args()
    try:
        ops = {"freeze": freeze, "materialize": materialize, "verify": verify}
        ops[args.operation](args.directory)
    except (ValueError, OSError, zipfile.BadZipFile) as error:
        parser.exit(1, f"frontend snapshot: {error}\n")


if __name__ == "__main__":
    main()

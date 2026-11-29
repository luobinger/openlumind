"""Port of pure format detection from mdo v0.14.7 `archive.rs`.

sniff(name, head): magic bytes first, extension as tie-breaker.
wraps_a_tar(name): filename says the compressed stream is a tarball.
looks_like_compressed_tar(name, head): wraps_a_tar OR sniff in {tar,zip,7z,rar}.

Verify: python test_archive_sniff.py
"""
import os


def _ext(name):
    return os.path.splitext(name)[1].lower().lstrip(".")


def sniff(name: str, head: bytes) -> str:
    if head[:4] in (b"PK\x03\x04", b"PK\x05\x06", b"PK\x07\x08"):
        return "zip"
    if head[:6] == b"7z\xbc\xaf\x27\x1c":
        return "7z"
    if head[:6] == b"Rar!\x1a\x07":
        return "rar"
    if head[:2] == b"\x1f\x8b":
        return "gzip"
    if head[:3] == b"BZh":
        return "bzip2"
    if head[:6] == b"\xfd7zXZ\x00":
        return "xz"
    if head[:4] == b"\x28\xb5\x2f\xfd":
        return "zstd"
    if len(head) >= 265 and head[257:262] == b"ustar":
        return "tar"
    e = _ext(name)
    if e == "tar":
        return "tar"
    if e in ("zip", "jar", "war", "apk", "aar", "ipa", "whl", "egg", "nupkg", "docx",
             "pptx", "xlsx", "odt", "ods", "odp", "epub", "crx", "vsix", "xpi"):
        return "zip"
    if e == "7z":
        return "7z"
    if e == "rar":
        return "rar"
    return "unknown"


def wraps_a_tar(name: str) -> bool:
    n = os.path.basename(name).lower()
    return any(n.endswith(s) for s in (".tar.gz", ".tar.bz2", ".tar.xz", ".tar.zst", ".tar.zstd",
                                       ".tgz", ".tbz", ".tbz2", ".txz", ".tzst"))


def looks_like_compressed_tar(name: str, head: bytes) -> bool:
    if wraps_a_tar(name):
        return True
    return sniff(name, head) in ("tar", "zip", "7z", "rar")

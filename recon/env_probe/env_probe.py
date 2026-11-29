"""Port of pure logic from mdo v0.14.7 `env_probe.rs`.

- first_line: clean a tool's `--version` output to one trimmed line, capped 80 chars.
- probe_result: classify a probe (found/version/note) from captured stdout/stderr
  and exit success — including the "file exists but not installed" stub detection
  (macOS /usr/bin/java, Xcode CLT stubs): nonzero exit AND output says missing.

Verify: python test_env_probe.py
"""


def first_line(s: str) -> str:
    for line in s.splitlines():
        line = line.strip()
        if line:
            return line[:80]
    return ""


_ABSENT_MARKERS = ("unable to locate", "not found", "no such file",
                   "is not installed", "no developer tools")


def probe_result(stdout: str, stderr: str, success: bool, resolved: str = "", name: str = ""):
    v = first_line(stdout)
    version = v if v else first_line(stderr)
    low = (stdout + stderr).lower()
    looks_absent = (not success) and any(m in low for m in _ABSENT_MARKERS)
    if looks_absent:
        return {"found": False, "version": "", "path": "",
                "note": first_line(stdout if stdout.strip() else stderr)}
    return {"found": True, "version": version,
            "path": resolved if (resolved and resolved != name) else "", "note": ""}

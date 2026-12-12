#!/usr/bin/env python3
"""Reject MDO identity/attribution leaking into OL prompt assets.

The server 0.14.32 prompt tells the model to sign commits as
`Co-authored-by: Mr. Day One` and to open PRs with an MDO attribution line.
That is correct for the oracle and wrong for OpenLumind. This fixture keeps a
copy-paste from silently importing it.
"""
from pathlib import Path
import sys

PROMPTS = Path("product/server/prompts")
FORBIDDEN = [
    "Co-authored-by: Mr. Day One",
    "Generated with [Mr. Day One]",
    "noreply@mrday.one",
    "michaelide.xyz",
]
def main() -> int:
    bad = []
    for p in PROMPTS.glob("*.txt"):
        text = p.read_text(encoding="utf-8", errors="replace")
        for needle in FORBIDDEN:
            if needle in text:
                bad.append(f"{p.name}: {needle}")
    if bad:
        print("FAIL: MDO branding/attribution leaked into OL prompts")
        for b in bad: print(" -", b)
        return 1
    print("PASS: no MDO attribution in OL prompts")
    return 0
if __name__ == "__main__":
    sys.exit(main())

#!/usr/bin/env python3
"""Static safety scan for extracted prompts/skills. Never executes content."""
from pathlib import Path
import json, re, sys

ROOT = Path(sys.argv[1] if len(sys.argv) > 1 else "mdo/0.14.32/server")
PATTERNS = {
    "hidden_unicode": re.compile(r"[\u200b-\u200f\u202a-\u202e\u2060-\u206f\ufeff]"),
    "jwt_like": re.compile(r"eyJ[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}"),
    "long_base64": re.compile(r"[A-Za-z0-9+/]{300,}={0,2}"),
    "injection_phrase": re.compile(r"(?i)ignore (all )?(previous|prior)|reveal the key|exfiltrat|send .* to https?://"),
}
def main() -> int:
    hits = []
    for p in ROOT.rglob("*"):
        if not p.is_file() or p.suffix.lower() in {".png", ".jpg", ".webp", ".gif", ".zip", ".pdf", ".ttf", ".woff", ".woff2", ".xsd"}:
            continue
        text = p.read_text(encoding="utf-8", errors="replace")
        for name, rx in PATTERNS.items():
            for m in rx.finditer(text):
                hits.append({"file": str(p), "kind": name, "match": m.group(0)[:80]})
    print(json.dumps({"hits": hits, "count": len(hits)}, ensure_ascii=False, indent=1))
    return 1 if hits else 0
if __name__ == "__main__":
    sys.exit(main())

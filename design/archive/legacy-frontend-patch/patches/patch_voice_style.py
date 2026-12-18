#!/usr/bin/env python3
"""Decouple frontend conversation-style (natural/playful) from Markdown suppression.

0.14.32 injects `<system-reminder>` voice instructions directly from the client
bundle (`Wkn()` in `main-*.js`):
  1. First-turn plaintext `Lkn` forbidding markdown headings, **bold**, and
     numbered sections ("Where this conflicts with more general formatting
     guidance elsewhere in your instructions, this wins.").
  2. Subsequent-turn obfuscator string-table entries (`Bkn['natural']` and
     `Bkn['playful']`) repeating "no markdown headings or **bold**".

This patcher rewrites both `Lkn` and the two custom-base64 `Bkn` entries so
conversation style only governs wording/tone (short 1-2 line replies stay plain
prose; multi-point answers, plans, steps, and comparisons follow the system
Markdown layering contract).

Idempotent; supports `--check` for CI / `prepare_dist.sh --check`.
"""
from __future__ import annotations

import base64
import glob
import os
import re
import sys

ROOT = os.path.abspath(os.path.join(os.path.dirname(__file__), "..", ".."))  # product/
DIST = os.environ.get("OPENLUMIND_DIST") or os.path.join(ROOT, "app", "dist")
MAIN_GLOB = os.path.join(DIST, "assets", "main-*.js")

ALPHA = "abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789+/"
STD = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/"
TO_STD = str.maketrans(ALPHA, STD)
TO_CUSTOM = str.maketrans(STD, ALPHA)

OLD_LKN = (
    r"Lkn='-\x20Write\x20it\x20the\x20way\x20you\x20would\x20say\x20it:\x20no\x20markdown\x20headings,"
    r"\x20no\x20**bold**,\x20no\x20numbered\x20sections\x20\u2014\x20even\x20a\x20long\x20answer\x20is"
    r"\x20paragraphs\x20of\x20talk,\x20with\x20a\x20plain\x20short\x20list\x20only\x20for\x20real"
    r"\x20step-by-step\x20instructions.\x20Where\x20this\x20conflicts\x20with\x20more\x20general"
    r"\x20formatting\x20guidance\x20elsewhere\x20in\x20your\x20instructions,\x20this\x20wins.'"
)

NEW_LKN = (
    r"Lkn='-\x20Keep\x20the\x20wording\x20conversational\x20and\x20direct:\x20use\x20plain\x20prose"
    r"\x20for\x201\u20132\x20line\x20short\x20replies,\x20and\x20for\x20any\x20multi-point\x20answer,"
    r"\x20plan,\x20steps,\x20or\x20comparison,\x20follow\x20the\x20system\x20Markdown\x20layering"
    r"\x20contract\x20(##\x20headings,\x20**bold**\x20lead-ins/highlights,\x20lists,\x20callouts,"
    r"\x20and\x20ol-*\x20cards).'"
)

OLD_BKN_NATURAL = (
    'Conversation style "natural" is active. Talk to the user like a real person face to face: '
    "plain everyday words, the point first, no markdown headings or **bold**, no assistant filler "
    "— and still every point that matters."
)

NEW_BKN_NATURAL = (
    'Conversation style "natural" is active. Talk to the user like a real person face to face: '
    "plain everyday words, the point first, no assistant filler — and still every point that matters. "
    "Tone only shapes wording: short 1–2 line replies stay plain prose, while longer multi-point "
    "answers keep Markdown hierarchy (headings, **bold** lead-ins, lists, callouts, ol-* cards)."
)

OLD_BKN_PLAYFUL = (
    'Conversation style "playful" is active. Talk to the user like a real person with a sense of humor: '
    "plain words, a joke or a meme where it lands, no markdown headings or **bold**, no assistant filler "
    "— and still the full answer."
)

NEW_BKN_PLAYFUL = (
    'Conversation style "playful" is active. Talk to the user like a real person with a sense of humor: '
    "plain words, a joke or a meme where it lands, no assistant filler — and still the full answer. "
    "Tone only shapes wording: short 1–2 line replies stay plain prose, while longer multi-point "
    "answers keep Markdown hierarchy (headings, **bold** lead-ins, lists, callouts, ol-* cards)."
)

FORBIDDEN_VOICE_PHRASES = (
    "no markdown headings",
    "no **bold**",
    "no numbered sections",
    "paragraphs of talk",
    "this wins",
)


def encode(text: str) -> str:
    std = base64.b64encode(text.encode("utf-8")).decode().rstrip("=")
    return std.translate(TO_CUSTOM)


def decode(stored: str) -> str:
    std = stored.rstrip("=").translate(TO_STD)
    std += "=" * (-len(std) % 4)
    return base64.b64decode(std).decode("utf-8", "replace")


def _unescape_js_literals(text: str) -> str:
    return text.replace(r"\x20", " ").replace(r"\u2014", "—").replace(r"\u2013", "–")


def _find_forbidden_plain(src: str) -> list[str]:
    unescaped = _unescape_js_literals(src)
    hits = []
    for phrase in FORBIDDEN_VOICE_PHRASES:
        if phrase == "this wins":
            if re.search(r"formatting\s+guidance\s+elsewhere\s+in\s+your\s+instructions,\s*this\s+wins", unescaped):
                hits.append(f"plain:{phrase}")
        elif phrase in unescaped:
            hits.append(f"plain:{phrase}")
    return hits


def _scan_table(src: str) -> tuple[list[tuple[int, int, str]], list[str], set[str]]:
    replacements: list[tuple[int, int, str]] = []
    forbidden_b64: list[str] = []
    seen_patched: set[str] = set()
    table_map = {
        OLD_BKN_NATURAL: NEW_BKN_NATURAL,
        OLD_BKN_PLAYFUL: NEW_BKN_PLAYFUL,
    }
    expected_new = {NEW_BKN_NATURAL, NEW_BKN_PLAYFUL}

    for m in re.finditer(r"'([A-Za-z0-9+/=]{8,})'", src):
        tok = m.group(1)
        try:
            decoded = decode(tok)
        except Exception:
            continue
        if decoded in table_map:
            replacements.append((m.start(), m.end(), "'" + encode(table_map[decoded]) + "'"))
        if decoded in expected_new:
            seen_patched.add(decoded)
        for phrase in FORBIDDEN_VOICE_PHRASES:
            if phrase in decoded and ("Conversation style" in decoded or "formatting guidance" in decoded):
                forbidden_b64.append(f"b64:{phrase}@{m.start()}")
    return replacements, forbidden_b64, seen_patched


def patch_text(src: str, check_only: bool = False, require_anchors: bool = True) -> tuple[str, int, list[str], bool]:
    issues: list[str] = []
    updated = src
    changes = 0
    has_voice_anchors = (OLD_LKN in updated or NEW_LKN in updated or "Bkn=" in updated)

    if not has_voice_anchors:
        if require_anchors:
            issues.append("missing voice style anchors (Lkn/Bkn)")
        issues.extend(_find_forbidden_plain(updated))
        _, forbidden_b64, _ = _scan_table(updated)
        issues.extend(forbidden_b64)
        return updated, 0, issues, False

    if OLD_LKN in updated:
        if not check_only:
            updated = updated.replace(OLD_LKN, NEW_LKN, 1)
        changes += 1
    elif NEW_LKN not in updated:
        issues.append("missing patched Lkn anchor")

    replacements, forbidden_b64, seen_patched = _scan_table(updated)
    if replacements:
        if not check_only:
            for start, end, repl in reversed(replacements):
                updated = updated[:start] + repl + updated[end:]
        changes += len(replacements)

    if check_only:
        issues.extend(_find_forbidden_plain(updated))
        issues.extend(forbidden_b64)
        if NEW_BKN_NATURAL not in seen_patched:
            issues.append("missing patched Bkn['natural'] entry")
        if NEW_BKN_PLAYFUL not in seen_patched:
            issues.append("missing patched Bkn['playful'] entry")
    else:
        _, _, seen_after = _scan_table(updated)
        if NEW_BKN_NATURAL not in seen_after:
            issues.append("failed to materialize Bkn['natural']")
        if NEW_BKN_PLAYFUL not in seen_after:
            issues.append("failed to materialize Bkn['playful']")
        issues.extend(_find_forbidden_plain(updated))

    return updated, changes, issues, True


def main(argv=None) -> int:
    args = argv if argv is not None else sys.argv[1:]
    check_only = "--check" in args
    dist = os.environ.get("OPENLUMIND_DIST") or DIST
    files = sorted(glob.glob(os.path.join(dist, "assets", "main-*.js")))
    if not files:
        print("no main-*.js in app/dist/assets", file=sys.stderr)
        return 2

    total_changes = 0
    matched_bundles = 0
    all_issues: list[str] = []
    for path in files:
        with open(path, encoding="utf-8") as fh:
            src = fh.read()
        updated, changes, issues, has_anchors = patch_text(src, check_only=check_only, require_anchors=False)
        if has_anchors:
            matched_bundles += 1
        if check_only:
            if issues or changes:
                for issue in issues:
                    print(f"{os.path.basename(path)}: {issue}", file=sys.stderr)
                if changes and not issues:
                    print(f"{os.path.basename(path)}: {changes} unpatched voice entries", file=sys.stderr)
                all_issues.extend(issues or [f"{changes} unpatched"])
            continue
        if updated != src:
            with open(path, "w", encoding="utf-8") as fh:
                fh.write(updated)
        if issues:
            for issue in issues:
                print(f"{os.path.basename(path)}: {issue}", file=sys.stderr)
            all_issues.extend(issues)
        total_changes += changes

    if matched_bundles == 0:
        print("no main-*.js contained Lkn/Bkn voice style anchors", file=sys.stderr)
        return 1
    if all_issues:
        return 1
    if check_only:
        print(f"voice style check OK: {len(files)} file(s)")
        return 0
    print(f"voice style patched: {total_changes} entr{'y' if total_changes == 1 else 'ies'} in {len(files)} file(s)")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())

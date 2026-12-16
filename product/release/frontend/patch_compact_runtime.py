#!/usr/bin/env python3
"""Make conversation compaction a lightweight, bounded auxiliary request.

U5n() is the summary path for auto-compaction.  The 0.14.32 bundle passed the
full agent tool catalog, skills block, mode, and reasoning settings into G4(),
so a summary could carry 92 tools and spend the entire first-byte budget on
reasoning.  Its G4()->X7n() call also inherited the normal chat retry ladder,
turning one slow compaction into a multi-minute timeout storm.

This patch keeps the normal chat path untouched.  Only compact calls are
stripped to config-only text, and only compact retries use the bounded ladder
with explicit 3s/15s backoff bounds.
"""
from __future__ import annotations

import argparse
import glob
import os
from pathlib import Path

MARK = "/*openlumind-compact-runtime-v1*/"
RETRY_MARK = "/*openlumind-compact-retry-v1*/"

HELPERS = MARK + r"""
function __olCompactConfig(_olConfig){
  const _olOut={...(_olConfig||{})};
  for(const _olKey of ['reasoning_effort','reasoningEffort','thinking','thinking_config','thinkingConfig','thinking_effort','thinkingEffort','thinking_budget','thinkingBudget','thinking_level','thinkingLevel']){
    delete _olOut[_olKey];
  }
  _olOut['ideAux']='compact';
  return _olOut;
}
function __olCompactRetryOptions(_olStepKind,_olConfig){
  if(_olStepKind!=='compact'&&_olConfig?.['ideAux']!=='compact')return {};
  return {'retryLimit':1,'resumeLimit':0,'stallRetryLimit':0,'quietRetries':0,'retryBaseMs':3000,'retryMaxMs':15000};
}
"""

REPLACEMENTS = (
    (
        "async function U5n(",
        HELPERS + "async function U5n(",
    ),
    (
        "'config':Zrn(_0x140524,_0x286221),",
        "'config':__olCompactConfig(Zrn(_0x140524,_0x286221)),",
    ),
    (
        "'toolSchemas':Array['isArray'](_0x1df70d)?_0x1df70d:[],",
        "'toolSchemas':[],",
    ),
    (
        "'toolRegistry':_0x407221?.[_0x14394a(0x1581)]||null,",
        "'toolRegistry':null,",
    ),
    (
        "'ideMode':_0x407221?.[_0x14394a(0x69a8)],",
        "'ideMode':void 0,",
    ),
    (
        "'skillsBlock':_0x407221?.[_0x14394a(0x5308)]||'',",
        "'skillsBlock':'',",
    ),
    (
        "aX({...Zrn(_0x140524,_0x286221),'ideAux':_0x14394a(0x1d5b)},_0x39a11a,_rn)",
        "aX(__olCompactConfig(Zrn(_0x140524,_0x286221)),_0x39a11a,_rn)",
    ),
    (
        "'isLive':_0x218dbb,'onContextOverflow':",
        f"'isLive':_0x218dbb,{RETRY_MARK}...__olCompactRetryOptions(_0x69ccee,_0x35be0b),'onContextOverflow':",
    ),
    (
        "quietMs:_0x250eb0=0x4fa9+0x1e*0x990+0x5bf*-0x17}={})",
        "quietMs:_0x250eb0=0x4fa9+0x1e*0x990+0x5bf*-0x17,"
        "retryBaseMs:_0xolRetryBaseMs=tHn,retryMaxMs:_0xolRetryMaxMs=nHn}={})",
    ),
    (
        "let _0x2fbcde=Math[_0x198b05(0x2b7f)](nHn,tHn*"
        "(0x1*0xe19+0x19d0*-0x1+-0x1*-0xbb9)**_0x5dcc5e);",
        "let _0x2fbcde=Math[_0x198b05(0x2b7f)]"
        "(_0xolRetryMaxMs,_0xolRetryBaseMs*(2**_0x5dcc5e));",
    ),
)


def verify_patched(source: str) -> None:
    """Fail closed when any lightweight-compact or bounded-retry link is missing."""
    if source.count(MARK) != 1 or source.count(RETRY_MARK) != 1:
        raise ValueError("compact runtime patch marker missing or duplicated")
    for old, new in REPLACEMENTS:
        if source.count(new) != 1 or (old not in new and source.count(old) != 0):
            raise ValueError(f"compact runtime anchor mismatch: {new[:100]}")
    for required in (
        "__olCompactConfig",
        "__olCompactRetryOptions",
        "'toolSchemas':[]",
        "'toolRegistry':null",
        "'ideMode':void 0",
        "'skillsBlock':''",
        "_0xolRetryBaseMs*(2**_0x5dcc5e)",
    ):
        if required not in source:
            raise ValueError(f"compact runtime missing anchor: {required}")


def patch(source: str) -> str:
    """Apply all compact-runtime edits once; a re-apply only verifies the result."""
    if MARK in source:
        verify_patched(source)
        return source
    for old, new in REPLACEMENTS:
        if source.count(old) != 1:
            raise ValueError(f"compact runtime anchor count != 1: {old[:100]}")
        source = source.replace(old, new, 1)
    verify_patched(source)
    return source


def find_bundle(dist: Path) -> Path:
    paths = [
        Path(path)
        for path in glob.glob(str(dist / "assets" / "main-*.js"))
        if "async function U5n(" in Path(path).read_text(encoding="utf-8")
        and "async function X7n(" in Path(path).read_text(encoding="utf-8")
    ]
    if len(paths) != 1:
        raise ValueError(f"expected one 0.14.32 main bundle, found {len(paths)}")
    return paths[0]


def main() -> int:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--check", action="store_true")
    args = parser.parse_args()
    raw = os.environ.get("OPENLUMIND_DIST", "").strip()
    if not raw:
        print("OPENLUMIND_DIST is required", flush=True)
        return 2
    dist = Path(raw).resolve()
    try:
        path = find_bundle(dist)
    except (OSError, ValueError) as exc:
        print(str(exc), flush=True)
        return 2
    source = path.read_text(encoding="utf-8")
    try:
        result = patch(source)
    except ValueError as exc:
        print(f"{path.name}: {exc}", flush=True)
        return 1
    if args.check:
        if source != result or MARK not in source:
            print(f"{path.name}: compact runtime patch missing (run prepare_dist.sh)", flush=True)
            return 1
    elif result != source:
        path.write_text(result, encoding="utf-8")
    print(f"compact runtime patch OK: {path.name}", flush=True)
    return 0


if __name__ == "__main__":
    raise SystemExit(main())

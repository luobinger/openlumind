#!/usr/bin/env python3
"""Make conversation compaction a lightweight, bounded auxiliary request.

U5n() is the summary path for auto-compaction.  The 0.14.32 bundle passed the
full agent tool catalog, skills block, mode, and reasoning settings into G4(),
so a summary could carry 92 tools and spend the entire first-byte budget on
reasoning.  Its G4()->X7n() call also inherited the normal chat retry ladder,
turning one slow compaction into a multi-minute timeout storm.

This patch keeps the normal chat path untouched.  Only compact calls are
stripped to config-only text, and only compact retries use the bounded ladder
with explicit 3s/15s backoff bounds.  The gateway-busy and 429 ladders are
capped too: otherwise a compact call could still spin through 92 busy retries
or the independent two-retry rate-limit branch and bypass retryLimit.
"""
from __future__ import annotations

import argparse
import glob
import os
from pathlib import Path

MARK = "/*openlumind-compact-runtime-v4*/"
RETRY_MARK = "/*openlumind-compact-retry-v2*/"
CONTEXT_MARK = "/*openlumind-context-window-v2*/"
STALE_MARKS = (
    "/*openlumind-compact-runtime-v3*/",
    "/*openlumind-compact-runtime-v2*/",
    "/*openlumind-compact-runtime-v1*/",
    "/*openlumind-compact-retry-v1*/",
    "/*openlumind-context-window-v1*/",
)

HELPERS = MARK + r"""
function __olPositiveContextWindow(_olVal){
  const _olNum=Math.round(Number(_olVal));
  return Number.isFinite(_olNum)&&_olNum>=1000&&_olNum<=20000000?_olNum:0;
}
function __olResolveCustomModelContext(_olId){
  const _olKey=String(_olId||'').trim();
  if(!_olKey)return 0;
  try{
    let _olEntry=typeof iH==='function'?iH(_olKey):null;
    if(!_olEntry&&typeof rH==='function'){
      const _olList=rH();
      if(Array.isArray(_olList)){
        const _olLower=_olKey.toLowerCase();
        _olEntry=_olList.find(_olItem=>_olItem&&(_olItem['id']===_olKey||_olItem['name']===_olKey||_olItem['upstreamModel']===_olKey||String(_olItem['name']||'').toLowerCase()===_olLower||String(_olItem['upstreamModel']||'').toLowerCase()===_olLower))||null;
      }
    }
    if(_olEntry&&typeof _olEntry==='object'){
      for(const _olField of ['context','reportedContext','contextWindow']){
        const _olWin=__olPositiveContextWindow(_olEntry[_olField]);
        if(_olWin>0)return _olWin;
      }
    }
  }catch{}
  return 0;
}
function __olCustomModelWindow(_olModel,_olGroup){
  try{
    if(typeof $X==='function'&&Number($X(_olModel,_olGroup))>0)return 0;
  }catch{}
  const _olWin=__olResolveCustomModelContext(_olModel);
  if(!_olWin)return 0;
  try{
    const _olCap=typeof rZ==='function'?Number(rZ(_olModel))||0:0;
    if(_olCap>0)return Math.min(_olWin,_olCap);
  }catch{}
  return _olWin;
}
function __olRequestContextWindow(_olConfig,_olSession){
  const _olCfg=_olConfig&&typeof _olConfig==='object'?_olConfig:{};
  const _olExplicit=__olPositiveContextWindow(_olCfg['ideContextWindow'])
    ||__olPositiveContextWindow(_olCfg['context'])
    ||__olPositiveContextWindow(_olCfg['reportedContext'])
    ||__olPositiveContextWindow(_olCfg['contextWindow'])
    ||__olPositiveContextWindow(_olSession?.['context'])
    ||__olPositiveContextWindow(_olSession?.['reportedContext'])
    ||__olPositiveContextWindow(_olSession?.['contextWindow']);
  if(_olExplicit>0)return _olExplicit;
  const _olId=String(_olCfg['customModelId']||_olCfg['openlumindModelId']||_olCfg['platformDirectVia']?.['model']||_olCfg['model']||'').trim();
  if(!_olId)return 0;
  try{
    const _olWindow=typeof oZ==='function'?Math.round(Number(oZ(_olId,_olSession||null))):0;
    return __olPositiveContextWindow(_olWindow);
  }catch{return 0;}
}
function __olApplyContextWindow(_olConfig,_olSession){
  if(!_olConfig||typeof _olConfig!=='object')return _olConfig;
  const _olWindow=__olRequestContextWindow(_olConfig,_olSession);
  if(_olWindow>0)_olConfig['ideContextWindow']=_olWindow;
  return _olConfig;
}
function __olAddContextWindowHeader(_olHeaders,_olConfig,_olSession){
  const _olWindow=__olRequestContextWindow(_olConfig,_olSession);
  if(_olWindow>0)_olHeaders['x-ide-context-window']=String(_olWindow);
  return _olHeaders;
}
""" + CONTEXT_MARK + r"""
function __olCompactConfig(_olConfig,_olSession){
  const _olOut={...(_olConfig||{})};
  for(const _olKey of ['reasoning_effort','reasoningEffort','thinking','thinking_config','thinkingConfig','thinking_effort','thinkingEffort','thinking_budget','thinkingBudget','thinking_level','thinkingLevel']){
    delete _olOut[_olKey];
  }
  const _olWindow=__olRequestContextWindow(_olOut,_olSession||null);
  if(_olWindow>0)_olOut['ideContextWindow']=_olWindow;
  _olOut['ideAux']='compact';
  return _olOut;
}
function __olCompactRetryOptions(_olStepKind,_olConfig){
  const _olKind=String(_olStepKind||'').trim().toLowerCase();
  const _olAux=String(_olConfig?.['ideAux']||'').trim().toLowerCase();
  if(_olKind!=='compact'&&_olAux!=='compact'&&!/^compact-c\d+$/.test(_olAux))return {};
  return {'retryLimit':1,'resumeLimit':0,'stallRetryLimit':0,'quietRetries':0,'retryBaseMs':3000,'retryMaxMs':15000,'gatewayBusyLimit':1,'rateLimitLimit':1};
}
"""

RETRY_SIGNATURE_OLD = (
    "quietMs:_0x250eb0=0x4fa9+0x1e*0x990+0x5bf*-0x17}={})"
)
RETRY_SIGNATURE_NEW = (
    "quietMs:_0x250eb0=0x4fa9+0x1e*0x990+0x5bf*-0x17,"
    "retryBaseMs:_0xolRetryBaseMs=tHn,retryMaxMs:_0xolRetryMaxMs=nHn,"
    "gatewayBusyLimit:_0xolGatewayBusyLimit=0x5c,"
    "rateLimitLimit:_0xolRateLimitLimit=rHn}={})"
)
GATEWAY_BUSY_GUARD_OLD = (
    "let _0x21f78a=!_0x2ba7de&&!_0x55b28e&&typeof _0x439562=='function'&&"
    "typeof _0x48d8b1==_0x8501a2(0x5e05)&&"
    "_0x439562(_0x3702b9,_0x165ed1)==='gateway_busy'?"
    "_0x48d8b1(_0x328b95):-0x7ae+0x267b*-0x1+0x2e29;"
)
GATEWAY_BUSY_GUARD_NEW = (
    "let _0xolGatewayBusy=!_0x2ba7de&&!_0x55b28e&&"
    "typeof _0x439562=='function'&&"
    "_0x439562(_0x3702b9,_0x165ed1)==='gateway_busy',"
    "_0x21f78a=_0xolGatewayBusy&&_0x328b95<_0xolGatewayBusyLimit&&"
    "typeof _0x48d8b1==_0x8501a2(0x5e05)?"
    "_0x48d8b1(_0x328b95):-0x7ae+0x267b*-0x1+0x2e29;"
)
GATEWAY_BUSY_RETRY_OLD = (
    "'retryLimit':0x0,'nextAttempt':"
    "_0x6333ba+(0x8c2*-0x4+-0x311+0x261a*0x1),"
    "'error':_0x3702b9,'delayMs':_0x21f78a"
)
GATEWAY_BUSY_RETRY_NEW = GATEWAY_BUSY_RETRY_OLD.replace(
    "'retryLimit':0x0", "'retryLimit':_0xolGatewayBusyLimit", 1
)
NORMAL_RETRY_GUARD_OLD = (
    "if(!_0x2ba7de&&!_0x55b28e&&_0x464787<_0x8eaac8&&"
    "!(_0x464787>=_0x5ab28c"
)
NORMAL_RETRY_GUARD_NEW = NORMAL_RETRY_GUARD_OLD.replace(
    "&&_0x464787<_0x8eaac8", "&&!_0xolGatewayBusy&&_0x464787<_0x8eaac8", 1
)
RATE_LIMIT_GUARD_OLD = "_0x9a670<rHn&&_0x41d257(_0x3702b9,_0x165ed1)"
RATE_LIMIT_GUARD_NEW = "_0x9a670<_0xolRateLimitLimit&&_0x41d257(_0x3702b9,_0x165ed1)"
RATE_LIMIT_RETRY_OLD = "'retryLimit':rHn,'nextAttempt'"
RATE_LIMIT_RETRY_NEW = "'retryLimit':_0xolRateLimitLimit,'nextAttempt'"
AX_WRAPPER = (
    "function aX(_olConfig,..._olArgs){"
    "__olApplyContextWindow(_olConfig,null);"
    "return __olLegacyAX(_olConfig,..._olArgs);}"
)
AZ_WRAPPER = (
    "function AZ(_olConfig,..._olArgs){"
    "const _olResult=__olLegacyAZ(_olConfig,..._olArgs);"
    "__olApplyContextWindow(_olResult,null);"
    "return _olResult;}"
)
G4_WRAPPER = (
    "async function G4(_olOptions,..._olArgs){"
    "if(_olOptions&&typeof _olOptions==='object')"
    "__olApplyContextWindow(_olOptions['config'],_olOptions['session']||null);"
    "return __olLegacyG4(_olOptions,..._olArgs);}"
)
OZ_WRAPPER = (
    "function oZ(_olModel,_olGroup,..._olArgs){"
    "const _olCustom=__olCustomModelWindow(_olModel,_olGroup);"
    "if(_olCustom>0)return _olCustom;"
    "return __olLegacyOZ(_olModel,_olGroup,..._olArgs);}"
)
EDOLLAR_WRAPPER = (
    "function E$(_olModel,_olGroup,..._olArgs){"
    "const _olCustom=__olCustomModelWindow(_olModel,_olGroup);"
    "if(_olCustom>0)return _olCustom;"
    "return __olLegacyEDollar(_olModel,_olGroup,..._olArgs);}"
)
DSE_HEADERS_OLD = (
    "let _0x460393=_0x3134b7||{},_0x160ef9={'Content-Type':_0x41ae60(0x3d7d),"
    "'Authorization':_0x41ae60(0x1429)+String(_0x1734c1||'')};"
)
DSE_HEADERS_NEW = (
    DSE_HEADERS_OLD + "__olAddContextWindowHeader(_0x160ef9,_0x460393);"
)
YHN_HEADERS_OLD = (
    "let _0x1b0eb3={'Content-Type':_0x3200df(0x3d7d),"
    "'Authorization':_0x3200df(0x1429)+(_0x59b25b||'')};"
)
YHN_HEADERS_NEW = (
    YHN_HEADERS_OLD + "__olAddContextWindowHeader(_0x1b0eb3,_0x10e0ec);"
)

REPLACEMENTS = (
    (
        "function oZ(",
        OZ_WRAPPER + "function __olLegacyOZ(",
    ),
    (
        "function E$(",
        EDOLLAR_WRAPPER + "function __olLegacyEDollar(",
    ),
    (
        "function AZ(",
        AZ_WRAPPER + "function __olLegacyAZ(",
    ),
    (
        "function aX(",
        AX_WRAPPER + "function __olLegacyAX(",
    ),
    (
        "async function G4(",
        G4_WRAPPER + "async function __olLegacyG4(",
    ),
    (
        "async function U5n(",
        HELPERS + "async function U5n(",
    ),
    (DSE_HEADERS_OLD, DSE_HEADERS_NEW),
    (YHN_HEADERS_OLD, YHN_HEADERS_NEW),
    (
        "'config':Zrn(_0x140524,_0x286221),",
        "'config':__olCompactConfig(Zrn(_0x140524,_0x286221),_0x28bbd8),",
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
        "aX(__olCompactConfig(Zrn(_0x140524,_0x286221),_0x28bbd8),_0x39a11a,_rn)",
    ),
    (
        "'isLive':_0x218dbb,'onContextOverflow':",
        f"'isLive':_0x218dbb,{RETRY_MARK}...__olCompactRetryOptions(_0x69ccee,_0x35be0b),'onContextOverflow':",
    ),
    (
        RETRY_SIGNATURE_OLD,
        RETRY_SIGNATURE_NEW,
    ),
    (
        "let _0x2fbcde=Math[_0x198b05(0x2b7f)](nHn,tHn*"
        "(0x1*0xe19+0x19d0*-0x1+-0x1*-0xbb9)**_0x5dcc5e);",
        "let _0x2fbcde=Math[_0x198b05(0x2b7f)]"
        "(_0xolRetryMaxMs,_0xolRetryBaseMs*(2**_0x5dcc5e));",
    ),
    (GATEWAY_BUSY_GUARD_OLD, GATEWAY_BUSY_GUARD_NEW),
    (GATEWAY_BUSY_RETRY_OLD, GATEWAY_BUSY_RETRY_NEW),
    (NORMAL_RETRY_GUARD_OLD, NORMAL_RETRY_GUARD_NEW),
    (RATE_LIMIT_GUARD_OLD, RATE_LIMIT_GUARD_NEW),
    (RATE_LIMIT_RETRY_OLD, RATE_LIMIT_RETRY_NEW),
)


def verify_patched(source: str) -> None:
    """Fail closed when any lightweight-compact or bounded-retry link is missing."""
    if (
        source.count(MARK) != 1
        or source.count(RETRY_MARK) != 1
        or source.count(CONTEXT_MARK) != 1
    ):
        raise ValueError("compact runtime patch marker missing or duplicated")
    for old, new in REPLACEMENTS:
        if source.count(new) != 1 or (old not in new and source.count(old) != 0):
            raise ValueError(f"compact runtime anchor mismatch: {new[:100]}")
    for required in (
        "__olCompactConfig",
        "'config':__olCompactConfig(Zrn(_0x140524,_0x286221),_0x28bbd8)",
        "aX(__olCompactConfig(Zrn(_0x140524,_0x286221),_0x28bbd8),_0x39a11a,_rn)",
        "__olCompactRetryOptions",
        "__olPositiveContextWindow",
        "__olResolveCustomModelContext",
        "__olCustomModelWindow",
        "__olRequestContextWindow",
        "__olApplyContextWindow",
        "__olAddContextWindowHeader",
        "function oZ(_olModel,_olGroup,..._olArgs)",
        "return __olLegacyOZ(_olModel,_olGroup,..._olArgs)",
        "function E$(_olModel,_olGroup,..._olArgs)",
        "return __olLegacyEDollar(_olModel,_olGroup,..._olArgs)",
        "_olCfg['openlumindModelId']",
        "function AZ(_olConfig,..._olArgs)",
        "const _olResult=__olLegacyAZ(_olConfig,..._olArgs)",
        "__olApplyContextWindow(_olResult,null)",
        "_olCfg['platformDirectVia']?.['model']",
        "function aX(_olConfig,..._olArgs)",
        "return __olLegacyAX(_olConfig,..._olArgs)",
        "async function G4(_olOptions,..._olArgs)",
        "return __olLegacyG4(_olOptions,..._olArgs)",
        "__olAddContextWindowHeader(_0x160ef9,_0x460393)",
        "__olAddContextWindowHeader(_0x1b0eb3,_0x10e0ec)",
        "'toolSchemas':[]",
        "'toolRegistry':null",
        "'ideMode':void 0",
        "'skillsBlock':''",
        "_0xolRetryBaseMs*(2**_0x5dcc5e)",
        "gatewayBusyLimit:_0xolGatewayBusyLimit=0x5c",
        "rateLimitLimit:_0xolRateLimitLimit=rHn",
        "_0xolGatewayBusy&&_0x328b95<_0xolGatewayBusyLimit",
        "!_0xolGatewayBusy&&_0x464787<_0x8eaac8",
        "_0x9a670<_0xolRateLimitLimit",
        "'retryLimit':_0xolGatewayBusyLimit",
        "'retryLimit':_0xolRateLimitLimit",
    ):
        if required not in source:
            raise ValueError(f"compact runtime missing anchor: {required}")


def patch(source: str) -> str:
    """Apply all compact-runtime edits once; a re-apply only verifies the result."""
    if any(mark in source for mark in STALE_MARKS):
        raise ValueError("stale compact runtime patch must be rebuilt from baseline")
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

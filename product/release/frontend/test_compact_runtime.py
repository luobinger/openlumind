#!/usr/bin/env python3
"""Runtime contracts for compact restore budgets, U5n request slimming, and retry bounds."""
from __future__ import annotations

import json
import os
import re
import subprocess
import sys
import tempfile
import unittest
import zipfile
from pathlib import Path

HERE = Path(__file__).resolve().parent
ROOT = HERE.parents[2]
BASELINE = ROOT / "product" / "release" / "frontend-baseline.zip"
DIST = Path(os.environ.get("OPENLUMIND_DIST") or (ROOT / "product" / "app" / "dist"))

sys.path.insert(0, str(HERE))
sys.path.insert(0, str(ROOT / "product" / "release" / "managed_bootstrap"))
sys.path.insert(0, str(ROOT / "product" / "scripts"))
import decode_client_strings as decoder  # noqa: E402
import patch_compact_runtime as compact  # noqa: E402
import patch_managed_models as managed  # noqa: E402

REASONING_KEYS = (
    "reasoning_effort",
    "reasoningEffort",
    "thinking",
    "thinking_config",
    "thinkingConfig",
    "thinking_effort",
    "thinkingEffort",
    "thinking_budget",
    "thinkingBudget",
    "thinking_level",
    "thinkingLevel",
)
_DECODER_PARTS: tuple[str, str, str] | None = None
_TABLE_CACHE: dict[tuple[int, ...], dict[str, str]] = {}


def baseline_text() -> str:
    with zipfile.ZipFile(BASELINE) as archive:
        for name in archive.namelist():
            if re.fullmatch(r"assets/main-[^/]+\.js", name):
                text = archive.read(name).decode("utf-8")
                if "async function U5n(" in text and "async function X7n(" in text:
                    return text
    raise AssertionError("baseline main bundle with compaction code not found")


def actual_text() -> str:
    paths = [
        path
        for path in (DIST / "assets").glob("main-*.js")
        if "async function U5n(" in path.read_text(encoding="utf-8")
        and "async function X7n(" in path.read_text(encoding="utf-8")
    ]
    if len(paths) != 1:
        raise AssertionError(f"expected one prepared main bundle, found {len(paths)}")
    return paths[0].read_text(encoding="utf-8")


def pipeline_text(source: str) -> str:
    return compact.patch(
        managed.wire_post_compact_budget(managed.wire_compact_ceiling(source))
    )


def _slice(source: str, start: str, end: str) -> str:
    begin = source.index(start)
    finish = source.index(end, begin)
    return source[begin:finish]


def _decode_code(source: str, code: str) -> str:
    global _DECODER_PARTS
    assignments = re.findall(r"(\w+)=(_0x[0-9a-fA-F]+)", code)
    aliases = {"_0x19bce0"}
    changed = True
    while changed:
        changed = False
        for lhs, rhs in assignments:
            if rhs in aliases and lhs not in aliases:
                aliases.add(lhs)
                changed = True
    call_re = re.compile(
        r"\b(?:" + "|".join(map(re.escape, sorted(aliases))) + r")\((0x[0-9a-fA-F]+)\)"
    )
    indices = list(dict.fromkeys(int(match.group(1), 16) for match in call_re.finditer(code)))
    if _DECODER_PARTS is None:
        _DECODER_PARTS = decoder._extract(source)
        if not _DECODER_PARTS:
            raise AssertionError("could not extract obfuscator string decoder")
    key = tuple(sorted(indices))
    table = _TABLE_CACHE.get(key)
    if table is None:
        table = decoder._decode_indices(*_DECODER_PARTS, indices)
        _TABLE_CACHE[key] = table

    def replace(match: re.Match[str]) -> str:
        value = table.get("0x" + match.group(1)[2:].lower())
        return json.dumps(value, ensure_ascii=False) if value is not None else match.group(0)

    return call_re.sub(replace, code)


def _run_node(script_text: str, payload: dict) -> dict:
    with tempfile.TemporaryDirectory(prefix="ol-compact-runtime-") as tmp:
        script = Path(tmp) / "check.cjs"
        script.write_text(
            "(async()=>{\n"
            + script_text
            + "\n})().catch((err)=>{console.error(err);process.exit(1);});\n",
            encoding="utf-8",
        )
        result = subprocess.run(
            ["node", str(script)],
            input=json.dumps(payload),
            text=True,
            capture_output=True,
            timeout=30,
        )
    if result.returncode:
        raise AssertionError(f"node harness failed: {result.stderr[:4000]}")
    return json.loads(result.stdout)


def _context_window_script(source: str) -> str:
    helpers = _slice(source, compact.MARK, "async function U5n(")
    az = _slice(source, "function AZ(", "function __olLegacyAZ(")
    ax = _slice(source, "function aX(", "function __olLegacyAX(")
    g4 = _slice(source, "async function G4(", "async function __olLegacyG4(")
    dse = _slice(source, "function DSe(", "var OSe=")
    web = _slice(source, "let _0x1b0eb3=", "let _0x454a0d=")
    runtime = _decode_code(source, "\n".join((helpers, az, ax, g4, dse)))
    web_block = _decode_code(source, "const _0x3200df=_0x19bce0;" + web)
    return (
        "const fs=require('fs');\n"
        "const payload=JSON.parse(fs.readFileSync(0,'utf8'));\n"
        "const _0x19bce0=()=>'';\n"
        "const qxe=value=>value?Buffer.from(String(value)).toString('base64'):'';\n"
        "const Yxe='x-ide-attribution';\n"
        "const t$n={has:()=>false};\n"
        "const oZCalls=[];\n"
        "function oZ(id,session){\n"
        " if(id==='boom')throw new Error('boom');\n"
        " oZCalls.push({id,session:session&&session.id||null});\n"
        " return ({'m1':1000000,'custom:m1':128000})[id]||0;\n"
        "}\n"
        "function __olLegacyAZ(config){return {...config,normalized:true};}\n"
        "function __olLegacyAX(config,...args){return {config:{...config},args};}\n"
        "async function __olLegacyG4(options,...args){"
        "return {config:{...options.config},session:options.session&&options.session.id||null,args};}\n"
        + runtime
        + "\nfunction buildWebHeaders(_0x10e0ec,_0x59b25b){\n"
        + web_block
        + "\nreturn _0x1b0eb3;}\n"
        "const helper={\n"
        " explicit:__olRequestContextWindow({model:'m1',ideContextWindow:250000.6},null),\n"
        " fallback:__olRequestContextWindow({model:'m1'},null),\n"
        " invalidSmall:__olRequestContextWindow({model:'m1',ideContextWindow:999},null),\n"
        " invalidHuge:__olRequestContextWindow({model:'m1',ideContextWindow:20000001},null),\n"
        " noModel:__olRequestContextWindow({},null),\n"
        " via:__olRequestContextWindow({platformDirectVia:{model:'m1'}},null),\n"
        " thrown:__olRequestContextWindow({model:'boom'},null)\n"
        "};\n"
        "const azStart=oZCalls.length;\n"
        "const az=AZ({platformDirectVia:{model:'m1'}});\n"
        "const azCalls=oZCalls.slice(azStart);\n"
        "const azExplicitStart=oZCalls.length;\n"
        "const azExplicit=AZ({model:'m1',ideContextWindow:300000});\n"
        "const azExplicitCalls=oZCalls.length-azExplicitStart;\n"
        "const azInvalid=AZ({model:'m1',ideContextWindow:999});\n"
        "const axStart=oZCalls.length;\n"
        "const ax=aX({model:'m1',safe:'keep'},'msg',64);\n"
        "const axCalls=oZCalls.slice(axStart);\n"
        "const explicitStart=oZCalls.length;\n"
        "const axExplicit=aX({model:'m1',safe:'keep',ideContextWindow:300000},'msg',64);\n"
        "const explicitCalls=oZCalls.length-explicitStart;\n"
        "const g4=await G4({config:{customModelId:'custom:m1',model:'m1'},"
        "session:{id:'s1'},messages:[]},'arg');\n"
        "const g4Call=oZCalls[oZCalls.length-1];\n"
        "const g4NoModel=await G4({config:{},session:null},'arg');\n"
        "const dseModel=DSe({model:'m1'},{skeleton:true,token:'tok',client:'cli',now:123});\n"
        "const dseExplicit=DSe({model:'m1',ideContextWindow:300000},"
        "{skeleton:true,token:'tok',client:'cli',now:123});\n"
        "const dseUnknown=DSe({model:'unknown'},"
        "{skeleton:true,token:'tok',client:'cli',now:123});\n"
        "const webModel=buildWebHeaders({model:'m1'},'tok');\n"
        "const webExplicit=buildWebHeaders({model:'m1',ideContextWindow:300000},'tok');\n"
        "const webUnknown=buildWebHeaders({model:'unknown'},'tok');\n"
        "console.log(JSON.stringify({\n"
        " helpers:helper,\n"
        " wrappers:{\n"
        "  az:{window:az.ideContextWindow,normalized:az.normalized},\n"
        "  azExplicit:{window:azExplicit.ideContextWindow,normalized:azExplicit.normalized},\n"
        "  azInvalid:{window:azInvalid.ideContextWindow},\n"
        "  ax:{window:ax.config.ideContextWindow,safe:ax.config.safe,args:ax.args},\n"
        "  axExplicit:{window:axExplicit.config.ideContextWindow,safe:axExplicit.config.safe},\n"
        "  g4:{window:g4.config.ideContextWindow,customModelId:g4.config.customModelId,"
        "session:g4.session,args:g4.args},\n"
        "  g4NoModel:{hasWindow:Object.prototype.hasOwnProperty.call("
        "g4NoModel.config,'ideContextWindow')}\n"
        " },\n"
        " calls:{az:azCalls,azExplicit:azExplicitCalls,ax:axCalls,explicit:explicitCalls,g4:g4Call},\n"
        " headers:{\n"
        "  dseModel:dseModel['x-ide-context-window']??null,\n"
        "  dseExplicit:dseExplicit['x-ide-context-window']??null,\n"
        "  dseUnknown:dseUnknown['x-ide-context-window']??null,\n"
        "  webModel:webModel['x-ide-context-window']??null,\n"
        "  webExplicit:webExplicit['x-ide-context-window']??null,\n"
        "  webUnknown:webUnknown['x-ide-context-window']??null\n"
        " }\n"
        "}));\n"
    )


def evaluate_context_window(source: str) -> dict:
    return _run_node(_context_window_script(source), {})


def assert_context_window_contract(result: dict) -> None:
    expected = {
        "helpers": {
            "explicit": 250001,
            "fallback": 1000000,
            "invalidSmall": 1000000,
            "invalidHuge": 1000000,
            "noModel": 0,
            "via": 1000000,
            "thrown": 0,
        },
        "wrappers": {
            "az": {"window": 1000000, "normalized": True},
            "azExplicit": {"window": 300000, "normalized": True},
            "azInvalid": {"window": 1000000},
            "ax": {"window": 1000000, "safe": "keep", "args": ["msg", 64]},
            "axExplicit": {"window": 300000, "safe": "keep"},
            "g4": {
                "window": 128000,
                "customModelId": "custom:m1",
                "session": "s1",
                "args": ["arg"],
            },
            "g4NoModel": {"hasWindow": False},
        },
        "calls": {
            "az": [{"id": "m1", "session": None}],
            "azExplicit": 0,
            "ax": [{"id": "m1", "session": None}],
            "explicit": 0,
            "g4": {"id": "custom:m1", "session": "s1"},
        },
        "headers": {
            "dseModel": "1000000",
            "dseExplicit": "300000",
            "dseUnknown": None,
            "webModel": "1000000",
            "webExplicit": "300000",
            "webUnknown": None,
        },
    }
    if result != expected:
        raise AssertionError(
            f"context-window propagation differs:\n{result}\n!=\n{expected}"
        )


def _post_compact_script(source: str) -> str:
    code = "\n".join(
        (
            _slice(source, "function PSt(", "async function FSt("),
            _slice(source, "async function FSt(", "var ISt="),
            _slice(source, "function MSt(", "function NSt("),
            _slice(source, "function NSt(", "function PSt("),
        )
    )
    code = _decode_code(source, code)
    return (
        "const fs=require('fs');\n"
        "const payload=JSON.parse(fs.readFileSync(0,'utf8'));\n"
        "const _0x19bce0=()=>'';\n"
        "const DSt=5000,OSt=50000,kSt='post_compact_files';\n"
        "const JN=v=>{const n=Number(v);return Number.isFinite(n)&&n>0?Math.round(n):0;};\n"
        "const Xw=()=>false;\n"
        "const jSt=(_paths,selected)=>selected;\n"
        + code
        + "\n"
        "async function one(name,count,tokens,window){\n"
        " const run={}; const paths=Array.from({length:count},(_,i)=>'f'+i+'.txt');\n"
        " PSt(run,[],paths,p=>p,window);\n"
        " const stored=run._postCompactRestore._olWindow;\n"
        " const files=Object.fromEntries(paths.map(p=>[p,'x'.repeat(tokens)]));\n"
        " let reads=0; const placed=[];\n"
        " await FSt(run,[],'/root',{resolve:p=>p,readText:async p=>files[p],redact:t=>t,"
        "estimateTokens:t=>t.length,recordRead:()=>{reads++;},place:(dst,msg)=>{placed.push(msg);dst.push(msg);}});\n"
        " return {name,stored,reads,placed:placed.length};\n"
        "}\n"
        "const out={};\n"
        "out.w128_3000=await one('w128_3000',8,3000,128000);\n"
        "out.w128_4000=await one('w128_4000',5,4000,128000);\n"
        "out.w128_file_exact=await one('w128_file_exact',1,3840,128000);\n"
        "out.w128_file_over=await one('w128_file_over',1,3841,128000);\n"
        "out.w128_total_exact=await one('w128_total_exact',16,1280,128000);\n"
        "out.w128_total_over=await one('w128_total_over',16,1281,128000);\n"
        "out.w320_3000=await one('w320_3000',8,3000,320000);\n"
        "out.w320_4000=await one('w320_4000',8,4000,320000);\n"
        "out.w320_file_exact=await one('w320_file_exact',1,5000,320000);\n"
        "out.w320_file_over=await one('w320_file_over',1,5001,320000);\n"
        "out.w320_total_exact=await one('w320_total_exact',11,4800,320000);\n"
        "out.w320_total_over=await one('w320_total_over',10,4801,320000);\n"
        "console.log(JSON.stringify(out));\n"
    )


def evaluate_post_compact(source: str) -> dict:
    return _run_node(_post_compact_script(source), {})


def assert_post_compact_contract(result: dict) -> None:
    expected = {
        "w128_3000": {"name": "w128_3000", "stored": 128000, "reads": 6, "placed": 1},
        "w128_4000": {"name": "w128_4000", "stored": 128000, "reads": 0, "placed": 1},
        "w128_file_exact": {"name": "w128_file_exact", "stored": 128000, "reads": 1, "placed": 1},
        "w128_file_over": {"name": "w128_file_over", "stored": 128000, "reads": 0, "placed": 1},
        "w128_total_exact": {"name": "w128_total_exact", "stored": 128000, "reads": 15, "placed": 1},
        "w128_total_over": {"name": "w128_total_over", "stored": 128000, "reads": 14, "placed": 1},
        "w320_3000": {"name": "w320_3000", "stored": 320000, "reads": 8, "placed": 1},
        "w320_4000": {"name": "w320_4000", "stored": 320000, "reads": 8, "placed": 1},
        "w320_file_exact": {"name": "w320_file_exact", "stored": 320000, "reads": 1, "placed": 1},
        "w320_file_over": {"name": "w320_file_over", "stored": 320000, "reads": 0, "placed": 1},
        "w320_total_exact": {"name": "w320_total_exact", "stored": 320000, "reads": 10, "placed": 1},
        "w320_total_over": {"name": "w320_total_over", "stored": 320000, "reads": 9, "placed": 1},
    }
    if result != expected:
        raise AssertionError(f"post-compact budgets differ:\n{result}\n!=\n{expected}")


def _u5n_script(source: str) -> str:
    helpers = _slice(source, compact.MARK, "async function U5n(")
    u5n = _slice(source, "async function U5n(", "function W5n(")
    zrn = _slice(source, "function Zrn(", "function Qrn(")
    yrn = _slice(source, "function Yrn(", "var Xrn=")
    code = _decode_code(source, "\n".join((helpers, u5n, zrn, yrn)))
    return (
        "const fs=require('fs');\n"
        "const payload=JSON.parse(fs.readFileSync(0,'utf8'));\n"
        "const _0x19bce0=()=>'';\n"
        "const yU='EVENT_ENVELOPE';\n"
        "var Xrn='compact';\n"
        "const _rn=1024;\n"
        "const document={createElement:()=>({})};\n"
        "const J={cancelAi(){}};\n"
        "function X2(){return {};}\n"
        "function orn(){return 'INSTRUCTIONS';}\n"
        "function oZ(id,session){return id==='workbuddy/deepseek-v4.1-flash'"
        "&&session?.id==='compact-session'?1000000:0;}\n"
        "let captured=null,fallback=null,failG4=false;\n"
        "async function G4(opts){captured=opts;if(failG4)throw new Error('g4');"
        "return {text:'summary',error:'',outputCapped:false,toolCalls:[]};}\n"
        "async function aX(cfg,messages,maxTokens){fallback={cfg,messages,maxTokens};return 'fallback-summary';}\n"
        "async function nin(_a,_b,{complete}){await complete([{role:'user',content:'summarize'}]);return 'fallback-summary';}\n"
        + code
        + "\n"
        "const provider={_toolRegistry:{tools:92},mode:'agent',skillsBlock:'AGENT SKILLS',_billingTasks:[],_runId:'r1'};\n"
        "const config={model:'workbuddy/deepseek-v4.1-flash',safe:'keep',"
        "reasoning_effort:'max',reasoningEffort:'max',thinking:{type:'enabled'},"
        "thinking_config:{type:'enabled'},thinkingConfig:{type:'enabled'},"
        "thinking_effort:'max',thinkingEffort:'max',thinking_budget:20000,thinkingBudget:20000,"
        "thinking_level:'high',thinkingLevel:'high'};\n"
        "const schemas=Array.from({length:92},(_,i)=>({name:'tool_'+i}));\n"
        "const keys=payload.keys;\n"
        "function inspect(cfg){return {ideAux:cfg.ideAux,preserved:cfg.model==='workbuddy/deepseek-v4.1-flash'&&cfg.safe==='keep',"
        "contextWindow:cfg.ideContextWindow||0,"
        "present:keys.filter(k=>Object.prototype.hasOwnProperty.call(cfg,k)),"
        "jsonHas:keys.some(k=>JSON.stringify(cfg).includes('\"'+k+'\"'))};}\n"
        "async function one(fail){\n"
        " failG4=fail;captured=null;fallback=null;\n"
        " const out=await U5n(provider,[{role:'user',content:'earlier'}],{cut:2,update:false},config,"
        "{session:{id:'compact-session'},root:'/tmp',toolSchemas:schemas,stepKind:'main',"
        "window:320000,fit:1,background:false,pre:null});\n"
        " return {out,g4:captured&&{config:inspect(captured.config),toolSchemas:captured.toolSchemas&&captured.toolSchemas.length,"
        "toolRegistry:captured.toolRegistry,ideMode:captured.ideMode===undefined,skillsBlock:captured.skillsBlock,meterScope:captured.meterScope},"
        "fallback:fallback&&{config:inspect(fallback.cfg)}};\n"
        "}\n"
        "console.log(JSON.stringify({main:await one(false),fallback:await one(true)}));\n"
    )


def evaluate_u5n(source: str) -> dict:
    return _run_node(_u5n_script(source), {"keys": REASONING_KEYS})


def assert_u5n_contract(result: dict) -> None:
    clean_config = {
        "ideAux": "compact",
        "preserved": True,
        "contextWindow": 1000000,
        "present": [],
        "jsonHas": False,
    }
    main = result["main"]
    if main["out"] != "summary":
        raise AssertionError(f"main U5n result changed: {main['out']}")
    if main["g4"] != {
        "config": clean_config,
        "toolSchemas": 0,
        "toolRegistry": None,
        "ideMode": True,
        "skillsBlock": "",
        "meterScope": "aux",
    }:
        raise AssertionError(f"main U5n still sends agent payload: {main['g4']}")
    fallback = result["fallback"]
    if fallback["out"] != "fallback-summary" or fallback["fallback"] != {"config": clean_config}:
        raise AssertionError(f"fallback U5n still carries reasoning: {fallback}")


def _x7n_script(source: str) -> str:
    helpers = _slice(source, compact.MARK, "async function U5n(")
    x7n = _slice(source, "async function X7n(", "function Z7n(")
    code = _decode_code(source, helpers + x7n)
    return (
        "const fs=require('fs');\n"
        "const payload=JSON.parse(fs.readFileSync(0,'utf8'));\n"
        "const _0x19bce0=()=>'';\n"
        "var tHn=500,nHn=30000,$Vn=6,eHn=5,rHn=2,aHn=15000;\n"
        "function _0x1b36d0(message,status){return !(/rate limit|429/i.test(String(message||''))||Number(status)===429);}\n"
        "function _0x41d257(message,status){return /rate limit|429/i.test(String(message||''))||Number(status)===429;}\n"
        "function _0x582a20(){return false;}\n"
        "function _0x439562(message,status){"
        "if(/gateway-inflight|gateway_busy/i.test(String(message||'')))return 'gateway_busy';"
        "if(/rate limit|429/i.test(String(message||''))||Number(status)===429)return 'rate_limited';"
        "if(/auth/i.test(String(message||'')))return 'auth';return 'network';}\n"
        "function _0x48d8b1(retry){const table=[2000,3000,5000,8000,10000];"
        "return retry<92?(table[retry]??10000):0;}\n"
        "let virtualNow=1000;\n"
        "Date.now=()=>virtualNow;\n"
        "Math.random=()=>0.5;\n"
        "globalThis.setTimeout=(fn,ms)=>{virtualNow+=Number(ms)||0;fn();return 0;};\n"
        + code
        + "\n"
        "async function run(extra,kind='network'){\n"
        " let attempts=0;const retries=[];\n"
        " const message=kind==='busy'?'gateway-inflight':kind==='rate'?'rate limit':'network reset';\n"
        " const result=await X7n({invoke:async()=>{attempts++;throw new Error(message);},"
        "isLive:()=>true,onRetry:e=>retries.push(e),...extra});\n"
        " return {attempts,retries:retries.map(e=>e.delayMs),resultAttempts:result.attempts,events:retries};\n"
        "}\n"
        "const compactOpts=__olCompactRetryOptions('main',{ideAux:'compact'});\n"
        "const compactCapOpts=__olCompactRetryOptions('main',{ideAux:' Compact-C16000 '});\n"
        "const compactStepOpts=__olCompactRetryOptions(' Compact ',{});\n"
        "const normalOpts=__olCompactRetryOptions('main',{ideAux:'none'});\n"
        "const out={compactOpts,compactCapOpts,compactStepOpts,normalOpts,compact:await run(compactOpts),"
        "normal:await run(normalOpts),"
        "explicit:await run({retryLimit:4,resumeLimit:0,stallRetryLimit:0,quietRetries:0,retryBaseMs:3000,retryMaxMs:15000}),"
        "compactBusy:await run(compactOpts,'busy'),"
        "normalBusy:await run(normalOpts,'busy'),"
        "compactRate:await run(compactOpts,'rate'),"
        "normalRate:await run(normalOpts,'rate'),"
        "busyExcludesNormal:await run({...compactOpts,retryLimit:4,rateLimitLimit:0},'busy')};\n"
        "console.log(JSON.stringify(out));\n"
    )


def evaluate_x7n(source: str) -> dict:
    return _run_node(_x7n_script(source), {})


def assert_x7n_contract(result: dict) -> None:
    expected_compact_opts = {
        "retryLimit": 1,
        "resumeLimit": 0,
        "stallRetryLimit": 0,
        "quietRetries": 0,
        "retryBaseMs": 3000,
        "retryMaxMs": 15000,
        "gatewayBusyLimit": 1,
        "rateLimitLimit": 1,
    }
    if (
        result["compactOpts"] != expected_compact_opts
        or result["compactCapOpts"] != expected_compact_opts
        or result["compactStepOpts"] != expected_compact_opts
        or result["normalOpts"] != {}
    ):
        raise AssertionError(f"compact retry options differ: {result}")
    if (
        result["compact"]["attempts"] != 2
        or result["compact"]["resultAttempts"] != 2
        or result["compact"]["retries"] != [2250]
    ):
        raise AssertionError(f"compact retries are not bounded: {result['compact']}")
    if (
        result["normal"]["attempts"] != 7
        or result["normal"]["resultAttempts"] != 7
        or result["normal"]["retries"] != [375, 750, 1500, 3000, 6000, 12000]
    ):
        raise AssertionError(f"normal retry defaults changed: {result['normal']}")
    if (
        result["explicit"]["attempts"] != 5
        or result["explicit"]["resultAttempts"] != 5
        or result["explicit"]["retries"] != [2250, 4500, 9000, 11250]
    ):
        raise AssertionError(f"retryBaseMs/retryMaxMs are not honored: {result['explicit']}")
    if (
        result["compactBusy"]["attempts"] != 2
        or result["compactBusy"]["resultAttempts"] != 2
        or result["compactBusy"]["retries"] != [2000]
        or result["compactBusy"]["events"][0].get("retryLimit") != 1
    ):
        raise AssertionError(f"compact gateway_busy retries are not bounded: {result['compactBusy']}")
    if (
        result["normalBusy"]["attempts"] != 93
        or len(result["normalBusy"]["retries"]) != 92
        or result["normalBusy"]["retries"][:3] != [2000, 3000, 5000]
        or result["normalBusy"]["retries"][-1] != 10000
    ):
        raise AssertionError(f"normal gateway_busy retry defaults changed: {result['normalBusy']}")
    if (
        result["compactRate"]["attempts"] != 2
        or result["compactRate"]["resultAttempts"] != 2
        or result["compactRate"]["retries"] != [15000]
        or result["compactRate"]["events"][0].get("retryLimit") != 1
    ):
        raise AssertionError(f"compact 429 retries are not bounded: {result['compactRate']}")
    if (
        result["normalRate"]["attempts"] != 3
        or result["normalRate"]["resultAttempts"] != 3
        or result["normalRate"]["retries"] != [15000, 30000]
    ):
        raise AssertionError(f"normal 429 retry defaults changed: {result['normalRate']}")
    if result["busyExcludesNormal"]["attempts"] != 2:
        raise AssertionError(
            "gateway_busy exhaustion must not fall through to the normal retry ladder: "
            f"{result['busyExcludesNormal']}"
        )


def assert_source_contract(source: str) -> None:
    compact.verify_patched(source)
    managed.verify_post_compact_budget(source)


class CompactRuntimeTests(unittest.TestCase):
    def setUp(self) -> None:
        self.baseline = baseline_text()
        self.patched = pipeline_text(self.baseline)

    def test_patch_source_contracts_and_idempotence(self) -> None:
        self.assertEqual(pipeline_text(self.patched), self.patched)
        assert_source_contract(self.patched)
        self.assertIn(managed.BEFORE_APPLY_CALL_NEW, self.patched)
        self.assertIn(managed.L4_BEFORE_APPLY_NEW, self.patched)
        self.assertIn(managed.PST_CALL_NEW, self.patched)
        self.assertNotIn(managed.PST_STATE_OLD, self.patched)
        self.assertIn("'toolSchemas':[]", self.patched)
        self.assertIn("'skillsBlock':''", self.patched)
        self.assertIn("...__olCompactRetryOptions(_0x69ccee,_0x35be0b)", self.patched)

    def test_context_window_propagation_runtime_and_mutations(self) -> None:
        assert_context_window_contract(evaluate_context_window(self.patched))

        fixed_window = self.patched.replace(
            "const _olWindow=typeof oZ==='function'?Math.round(Number(oZ(_olId,_olSession||null))):0;",
            "const _olWindow=320000;",
            1,
        )
        self.assertNotEqual(fixed_window, self.patched)
        with self.assertRaises(AssertionError):
            assert_context_window_contract(evaluate_context_window(fixed_window))

        no_az_apply = self.patched.replace(
            "__olApplyContextWindow(_olResult,null);",
            "void 0;",
            1,
        )
        self.assertNotEqual(no_az_apply, self.patched)
        with self.assertRaises(ValueError):
            compact.verify_patched(no_az_apply)
        with self.assertRaises(AssertionError):
            assert_context_window_contract(evaluate_context_window(no_az_apply))

        wrong_via_key = self.patched.replace(
            "_olCfg['platformDirectVia']?.['model']||",
            "",
            1,
        )
        self.assertNotEqual(wrong_via_key, self.patched)
        with self.assertRaises(ValueError):
            compact.verify_patched(wrong_via_key)
        with self.assertRaises(AssertionError):
            assert_context_window_contract(evaluate_context_window(wrong_via_key))

        no_ax_apply = self.patched.replace(
            "__olApplyContextWindow(_olConfig,null);",
            "void 0;",
            1,
        )
        self.assertNotEqual(no_ax_apply, self.patched)
        with self.assertRaises(AssertionError):
            assert_context_window_contract(evaluate_context_window(no_ax_apply))

        no_g4_apply = self.patched.replace(
            "__olApplyContextWindow(_olOptions['config'],_olOptions['session']||null);",
            "void 0;",
            1,
        )
        self.assertNotEqual(no_g4_apply, self.patched)
        with self.assertRaises(AssertionError):
            assert_context_window_contract(evaluate_context_window(no_g4_apply))

        missing_dse_header = self.patched.replace(
            compact.DSE_HEADERS_NEW,
            compact.DSE_HEADERS_OLD,
            1,
        )
        self.assertNotEqual(missing_dse_header, self.patched)
        with self.assertRaises(ValueError):
            compact.verify_patched(missing_dse_header)
        with self.assertRaises(AssertionError):
            assert_context_window_contract(evaluate_context_window(missing_dse_header))

        missing_web_header = self.patched.replace(
            compact.YHN_HEADERS_NEW,
            compact.YHN_HEADERS_OLD,
            1,
        )
        self.assertNotEqual(missing_web_header, self.patched)
        with self.assertRaises(ValueError):
            compact.verify_patched(missing_web_header)
        with self.assertRaises(AssertionError):
            assert_context_window_contract(evaluate_context_window(missing_web_header))

    def test_post_compact_window_budget_runtime_and_mutations(self) -> None:
        result = evaluate_post_compact(self.patched)
        assert_post_compact_contract(result)

        fixed_budget = self.patched.replace(managed.MST_SIG_NEW, managed.MST_SIG_OLD, 1)
        self.assertNotEqual(fixed_budget, self.patched)
        with self.assertRaises(AssertionError):
            assert_post_compact_contract(evaluate_post_compact(fixed_budget))

        missing_pst_window = self.patched.replace(
            managed.PST_STATE_NEW, managed.PST_STATE_OLD, 1
        )
        self.assertNotEqual(missing_pst_window, self.patched)
        with self.assertRaises(AssertionError):
            assert_post_compact_contract(evaluate_post_compact(missing_pst_window))

        disconnected_win = self.patched.replace(
            managed.BEFORE_APPLY_CALL_NEW, managed.BEFORE_APPLY_CALL_OLD, 1
        )
        with self.assertRaises(ValueError):
            managed.verify_post_compact_budget(disconnected_win)

    def test_u5n_lightweight_request_runtime_and_mutations(self) -> None:
        assert_u5n_contract(evaluate_u5n(self.patched))

        with_tools = self.patched.replace(
            "'toolSchemas':[],", "'toolSchemas':Array['isArray'](_0x1df70d)?_0x1df70d:[],", 1
        )
        self.assertNotEqual(with_tools, self.patched)
        with self.assertRaises(AssertionError):
            assert_u5n_contract(evaluate_u5n(with_tools))

        with_reasoning = self.patched.replace(
            "delete _olOut[_olKey];", "void _olOut[_olKey];", 1
        )
        self.assertNotEqual(with_reasoning, self.patched)
        with self.assertRaises(AssertionError):
            assert_u5n_contract(evaluate_u5n(with_reasoning))

        with_skills = self.patched.replace("'skillsBlock':'',", "'skillsBlock':'AGENT',", 1)
        with self.assertRaises(ValueError):
            compact.verify_patched(with_skills)

        no_compact_window = self.patched.replace(
            "_olOut['ideContextWindow']=_olWindow;",
            "void 0;",
            1,
        )
        self.assertNotEqual(no_compact_window, self.patched)
        with self.assertRaises(AssertionError):
            assert_u5n_contract(evaluate_u5n(no_compact_window))

        without_compact_session = self.patched.replace(
            "'config':__olCompactConfig(Zrn(_0x140524,_0x286221),_0x28bbd8),",
            "'config':__olCompactConfig(Zrn(_0x140524,_0x286221)),",
            1,
        )
        self.assertNotEqual(without_compact_session, self.patched)
        with self.assertRaises(AssertionError):
            assert_u5n_contract(evaluate_u5n(without_compact_session))

    def test_x7n_compact_retry_and_backoff_runtime_and_mutations(self) -> None:
        result = evaluate_x7n(self.patched)
        assert_x7n_contract(result)

        loose_retries = self.patched.replace("'retryLimit':1", "'retryLimit':8", 1)
        self.assertNotEqual(loose_retries, self.patched)
        with self.assertRaises(AssertionError):
            assert_x7n_contract(evaluate_x7n(loose_retries))

        default_backoff = self.patched.replace(
            "_0xolRetryMaxMs,_0xolRetryBaseMs*(2**_0x5dcc5e)",
            "nHn,tHn*(2**_0x5dcc5e)",
            1,
        )
        self.assertNotEqual(default_backoff, self.patched)
        with self.assertRaises(AssertionError):
            assert_x7n_contract(evaluate_x7n(default_backoff))

        missing_retry_spread = self.patched.replace(
            f"{compact.RETRY_MARK}...__olCompactRetryOptions(_0x69ccee,_0x35be0b),", "", 1
        )
        with self.assertRaises(ValueError):
            compact.verify_patched(missing_retry_spread)

        unbounded_busy = self.patched.replace(
            "&&_0x328b95<_0xolGatewayBusyLimit&&",
            "&&_0x328b95<0x5c&&",
            1,
        )
        self.assertNotEqual(unbounded_busy, self.patched)
        with self.assertRaises(AssertionError):
            assert_x7n_contract(evaluate_x7n(unbounded_busy))

        unbounded_rate = self.patched.replace(
            "_0x9a670<_0xolRateLimitLimit&&_0x41d257",
            "_0x9a670<rHn&&_0x41d257",
            1,
        )
        self.assertNotEqual(unbounded_rate, self.patched)
        with self.assertRaises(AssertionError):
            assert_x7n_contract(evaluate_x7n(unbounded_rate))

        busy_falls_through = self.patched.replace(
            "&&!_0xolGatewayBusy&&_0x464787<_0x8eaac8",
            "&&_0x464787<_0x8eaac8",
            1,
        )
        self.assertNotEqual(busy_falls_through, self.patched)
        with self.assertRaises(AssertionError):
            assert_x7n_contract(evaluate_x7n(busy_falls_through))

        missing_compact_cap = self.patched.replace(
            "&&!/^compact-c\\d+$/.test(_olAux)",
            "",
            1,
        )
        self.assertNotEqual(missing_compact_cap, self.patched)
        with self.assertRaises(AssertionError):
            assert_x7n_contract(evaluate_x7n(missing_compact_cap))

    def test_partial_or_stale_patch_is_rejected(self) -> None:
        unpatched = managed.wire_post_compact_budget(
            managed.wire_compact_ceiling(self.baseline)
        )
        with self.assertRaises(ValueError):
            compact.verify_patched(unpatched)
        stale = self.patched.replace(
            managed.COMPACT_CEILING_NEW, managed.COMPACT_CEILING_V1, 1
        )
        with self.assertRaisesRegex(ValueError, "stale"):
            managed.wire_compact_ceiling(stale)
        stale_runtime = self.patched.replace(
            compact.MARK, "/*openlumind-compact-runtime-v1*/", 1
        )
        self.assertNotEqual(stale_runtime, self.patched)
        with self.assertRaisesRegex(ValueError, "stale"):
            compact.patch(stale_runtime)

    def test_prepared_dist_contains_all_compact_runtime_patches(self) -> None:
        source = actual_text()
        assert_source_contract(source)
        self.assertEqual(compact.patch(source), source)
        self.assertEqual(
            managed.wire_post_compact_budget(managed.wire_compact_ceiling(source)), source
        )
        assert_post_compact_contract(evaluate_post_compact(source))
        assert_u5n_contract(evaluate_u5n(source))
        assert_context_window_contract(evaluate_context_window(source))
        assert_x7n_contract(evaluate_x7n(source))

    def test_custom_model_reported_context_resolution(self) -> None:
        source = actual_text()
        helpers_start = source.index(compact.MARK)
        helpers_end = source.index("async function U5n(", helpers_start)
        helpers_code = source[helpers_start:helpers_end]
        script = (
            "const customModels = [{ id: 'custom:hy4flash', name: 'workbuddy/hy4flash-free', upstreamModel: 'workbuddy/hy4flash-free', reportedContext: 960000 }];\n"
            "function rH() { return customModels; }\n"
            "function iH(id) { return typeof id === 'string' && id.startsWith('custom:') ? (customModels.find(m => m.id === id) || null) : null; }\n"
            "function $X() { return 0; }\n"
            "function rZ() { return 0; }\n"
            "function __olLegacyOZ() { return 128000; }\n"
            "function __olLegacyEDollar() { return 128000; }\n"
            "function oZ(_olModel,_olGroup,..._olArgs){const _olCustom=__olCustomModelWindow(_olModel,_olGroup);if(_olCustom>0)return _olCustom;return __olLegacyOZ(_olModel,_olGroup,..._olArgs);}\n"
            "function E$(_olModel,_olGroup,..._olArgs){const _olCustom=__olCustomModelWindow(_olModel,_olGroup);if(_olCustom>0)return _olCustom;return __olLegacyEDollar(_olModel,_olGroup,..._olArgs);}\n"
            + helpers_code
            + "\nconst assert = require('node:assert/strict');\n"
            "assert.equal(oZ('custom:hy4flash', null), 960000);\n"
            "assert.equal(E$('workbuddy/hy4flash-free', null), 960000);\n"
            "assert.equal(__olRequestContextWindow({ model: 'workbuddy/hy4flash-free', openlumindModelId: 'custom:hy4flash' }, null), 960000);\n"
            "assert.equal(__olRequestContextWindow({ model: 'workbuddy/hy4flash-free', reportedContext: 960000 }, null), 960000);\n"
            "console.log(JSON.stringify({ ok: true }));\n"
        )
        out = _run_node(script, {})
        self.assertTrue(out.get("ok"))


if __name__ == "__main__":
    suite = unittest.defaultTestLoader.loadTestsFromModule(sys.modules[__name__])
    result = unittest.TextTestRunner(verbosity=2).run(suite)
    passed = result.testsRun - len(result.failures) - len(result.errors)
    print(f"{passed}/{result.testsRun} passed")
    raise SystemExit(0 if result.wasSuccessful() else 1)

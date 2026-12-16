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
        "present:keys.filter(k=>Object.prototype.hasOwnProperty.call(cfg,k)),"
        "jsonHas:keys.some(k=>JSON.stringify(cfg).includes('\"'+k+'\"'))};}\n"
        "async function one(fail){\n"
        " failG4=fail;captured=null;fallback=null;\n"
        " const out=await U5n(provider,[{role:'user',content:'earlier'}],{cut:2,update:false},config,"
        "{session:null,root:'/tmp',toolSchemas:schemas,stepKind:'main',window:320000,fit:1,background:false,pre:null});\n"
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
        "var tHn=500,nHn=30000,$Vn=6,eHn=5,rHn=2,aHn=1000;\n"
        "function _0x1b36d0(){return true;}\n"
        "function _0x41d257(){return false;}\n"
        "function _0x582a20(){return false;}\n"
        "let virtualNow=1000;\n"
        "Date.now=()=>virtualNow;\n"
        "Math.random=()=>0.5;\n"
        "globalThis.setTimeout=(fn,ms)=>{virtualNow+=Number(ms)||0;fn();return 0;};\n"
        + code
        + "\n"
        "async function run(extra){\n"
        " let attempts=0;const retries=[];\n"
        " const result=await X7n({invoke:async()=>{attempts++;throw new Error('network reset');},"
        "isLive:()=>true,onRetry:e=>retries.push(e),...extra});\n"
        " return {attempts,retries:retries.map(e=>e.delayMs),resultAttempts:result.attempts};\n"
        "}\n"
        "const compactOpts=__olCompactRetryOptions('main',{ideAux:'compact'});\n"
        "const normalOpts=__olCompactRetryOptions('main',{ideAux:'none'});\n"
        "const out={compactOpts,normalOpts,compact:await run(compactOpts),"
        "normal:await run(normalOpts),"
        "explicit:await run({retryLimit:4,resumeLimit:0,stallRetryLimit:0,quietRetries:0,retryBaseMs:3000,retryMaxMs:15000})};\n"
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
    }
    if result["compactOpts"] != expected_compact_opts or result["normalOpts"] != {}:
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

    def test_prepared_dist_contains_all_compact_runtime_patches(self) -> None:
        source = actual_text()
        assert_source_contract(source)
        self.assertEqual(compact.patch(source), source)
        self.assertEqual(
            managed.wire_post_compact_budget(managed.wire_compact_ceiling(source)), source
        )
        assert_post_compact_contract(evaluate_post_compact(source))
        assert_u5n_contract(evaluate_u5n(source))
        assert_x7n_contract(evaluate_x7n(source))


if __name__ == "__main__":
    suite = unittest.defaultTestLoader.loadTestsFromModule(sys.modules[__name__])
    result = unittest.TextTestRunner(verbosity=2).run(suite)
    passed = result.testsRun - len(result.failures) - len(result.errors)
    print(f"{passed}/{result.testsRun} passed")
    raise SystemExit(0 if result.wasSuccessful() else 1)

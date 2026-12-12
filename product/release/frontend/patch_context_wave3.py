#!/usr/bin/env python3
"""Connect the pinned desktop host to Wave3 context policy without replacing tool branches."""
from __future__ import annotations

import argparse
import os
from pathlib import Path
import shutil

IMPORT = "import { createContextHost as __olCreateContextHost } from './ol_context_wave3.js';\n"
HOST = r"""
var __olWave3Host;
function __olContextHost(){return __olWave3Host||=(__olCreateContextHost({
  setting:name=>B3(name),memoryEnabled:()=>G3(),
  skillsChanged:()=>{d2='';},
  refreshSettings:async()=>{let home=await J.homeDir();let {text,rel}=await l1(home,[__olSettingsPath('user_settings')]);z3.data=text?s1(text,rel).parsed||{}:{};z3.ts=Date.now();},
  invoke:(command,args)=>J.invoke(command,args),
  request:(path,body,headers)=>window.__OPENLUMIND_CONTEXT_REQUEST__(path,body,headers),
  notify:(message,session)=>{if(session&&session.container){let node=document.createElement('div');node.className='msg__error';node.textContent=message;session.container.appendChild(node);}else $(message);},
  manualPersistence:(run,call)=>/记住|保存.{0,12}(?:记忆|技能)|remember|save.{0,12}(?:memory|skill)/i.test(String(run?._typedText||run?._originalText||'')),
  toolName:call=>eqe(call),succeeded:(call,result)=>E4(call,result),
  summary:(record)=>J.invoke('session_summary_write',{record}).catch(()=>{})
}));}
async function lnr(options){return __olContextHost().run(options,__olWave3LegacyRun);}
var __olWave3HealthExecute=eM;
async function __olExecuteContextTool(step,call,root,run){return __olContextHost().tool(step,call,root,run,()=>__olWave3HealthExecute(step,call,root,run));}
eM=__olExecuteContextTool;
function N8e(options){return __olContextHost().automaticFactory(__olWave3LegacyMemory,options,'memory');}
function x5e(options){return __olContextHost().automaticFactory(__olWave3LegacySkill,options,'skill');}
function __olStartRecall(session,text,config){return __olContextHost().recallAllowed(session)?C3e.start(session,text,config):null;}
async function __olProductDocsUnused(){return null;}
window.__OPENLUMIND_CONTEXT_HEADERS__=id=>__olContextHost().headersForSession(id);
window.__OPENLUMIND_SKILL_ALLOWED__=async name=>{await __olContextHost().refreshRea();return __olContextHost().skillAllowed(name);};
"""

RULES = [
    ("run-wrapper", "async function lnr({config:", "async function __olWave3LegacyRun({config:"),
    ("memory-factory", "function N8e(_0x244c03){", "function __olWave3LegacyMemory(_0x244c03){"),
    ("skill-factory", "function x5e(_0x522ea7={}){", "function __olWave3LegacySkill(_0x522ea7={}){"),
    ("send-policy", "let _0x51c126=_0x311c64", "await __olContextHost().prepare(_0x311c64,_0x3b4a19||_0x42d33e,_0xec594b,_0x9e5ae8);let _0x51c126=_0x311c64"),
    ("bind-run", "_0xf9cf77[_0x51eb35(0x1141)]=_0xbfa675,", "_0xf9cf77[_0x51eb35(0x1141)]=_0xbfa675,__olContextHost().bind(_0xbfa675),"),
    ("cancel-policy", "function n$(_0x5c6222){", "function n$(_0x5c6222){__olContextHost().cancel(_0x5c6222);"),
    ("memory-folders", "async function yy(_0x455d8d,_0x437a36){", "async function yy(_0x455d8d,_0x437a36){if(!__olContextHost().recallAllowed(_0x455d8d))return null;"),
    ("recall-start", "C3e[_0x121b78(0x2ea9)](_0x311c64,", "__olStartRecall(_0x311c64,"),
    ("skill-enabled", "function m2(_0x1af801){", "function m2(_0x1af801){if(!__olContextHost().skillAllowed(_0x1af801))return false;"),
    ("skill-refresh", "async function b2(){", "async function b2(){await __olContextHost().refreshRea();"),
    ("skill-scan", "let _0x517305=await J[_0x11ac07(0x7bb1)](_0x3ffb3b+'/SKILL.md');", "if(!__olContextHost().skillAllowed(_0x3ffb3b))return;let _0x517305=await J[_0x11ac07(0x7bb1)](_0x3ffb3b+'/SKILL.md');"),
    ("product-legacy-corpus", "await Vlt({'userText':", "await __olProductDocsUnused({'userText':"),
    ("product-safe-facts", "await krr()[_0x121b78(0x54ee)]({'userText':", "await __olContextHost().productBlock({'userText':"),
]

_DISCOVERY_IMPORT = "import { wireModelDiscovery as __olWireModelDiscovery } from './ol_model_discovery.js';\n"
_DISCOVERY_BIND = "const {createClient:jPe,discover:Nf}=__olWireModelDiscovery("


def _insert_import(source: str) -> str:
    # 与 patch_workflow 同法：插到已有前置 import 块之后，避免抢占首行。
    # managed discovery 要求 import 与紧随的 const 解构保持相邻成块，插入点须整块跳过。
    lines = source.splitlines(keepends=True)
    index = 0
    while index < len(lines) and lines[index].startswith("import "):
        if lines[index] == _DISCOVERY_IMPORT and index + 1 < len(lines) and lines[index + 1].startswith(_DISCOVERY_BIND):
            index += 2
            continue
        index += 1
    lines.insert(index, IMPORT)
    return "".join(lines)


TOOL = "async function eM(step,call,root,run){return __olRunWithHealing(call,root,run,()=>__olLegacyHealthExecute(step,call,root,run),{read:path=>py.readTextFile(path),write:(path,expected,content)=>py.writeTextFileIfUnchanged(path,expected,content)});}"
TOOL_PATCHED = "async function eM(step,call,root,run){return __olContextHost().tool(step,call,root,run,()=>__olRunWithHealing(call,root,run,()=>__olLegacyHealthExecute(step,call,root,run),{read:path=>py.readTextFile(path),write:(path,expected,content)=>py.writeTextFileIfUnchanged(path,expected,content)}));}"


def patch(source: str) -> str:
    output = source
    if output.count(TOOL) != 1:
        raise ValueError("context host requires the existing security health wrapper")
    for name, anchor, replacement in RULES:
        if replacement in output:
            if output.count(replacement) != 1:
                raise ValueError(f"{name}: duplicate patch")
            continue
        if output.count(anchor) != 1:
            raise ValueError(f"{name}: expected one anchor, found {output.count(anchor)}")
        output = output.replace(anchor, replacement, 1)
    if IMPORT not in output:
        output = _insert_import(output)
    # Idempotency must key on a stable sentinel, not the whole HOST text: the HOST
    # string changes when we add a dep (e.g. summary), and comparing full text would
    # re-append a second `function __olContextHost()` onto an already-patched dist.
    if "function __olContextHost()" not in output:
        output += HOST
    return output


def main() -> int:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--check", action="store_true")
    args = parser.parse_args()
    raw = os.environ.get("OPENLUMIND_DIST", "")
    if not raw:
        parser.error("OPENLUMIND_DIST is required")
    dist = Path(raw).resolve()
    files = [file for file in (dist / "assets").glob("main-*.js") if "async function eM(step,call,root,run)" in file.read_text()]
    if len(files) != 1:
        parser.error(f"expected one pinned executor, found {len(files)}")
    source = files[0].read_text()
    result = patch(source)
    module = Path(__file__).with_name("ol_context_wave3.js")
    installed = dist / "assets" / module.name
    if args.check:
        if source != result or not installed.is_file() or installed.read_bytes() != module.read_bytes():
            parser.error("Wave3 context host patch/module missing or stale")
        print("Wave3 context host patch/module verified")
    else:
        files[0].write_text(result)
        shutil.copyfile(module, installed)
        print("Wave3 context host patch/module applied")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())

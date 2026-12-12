#!/usr/bin/env python3
"""Route the release frontend's `machine` tool to the real read-only probe.

0.14.32 的 machine handler 在 6 个基础动作（overview/processes/ports/network/
devices/software）上调用 IPC `machine_status`，而本仓 Rust 只注册了
`machine_probe_command`（product/app/src-tauri/src/machine.rs）。于是动作全部
拿不到数据。这个补丁只改 machine handler：

  * 六个基础动作 + self_status/self_capabilities 直接 invoke
    `machine_probe_command`，把 `text`/`data` 原样交给模型；
  * `self_updates` 仍走宿主 `_selfAwarenessReport`；
  * threat_hunt 等高级/逆向动作仍在原分支里委托给各自引擎，完全不动；
  * `app`（open/apps/windows/focus/menus/menu…）与 `system_open_app` /
    `system_list_apps` 等桌面路径一个字节都不碰。

定位方式：不写死 `_0x` 变量名或偏移。脚本从 main-*.js 里重新解出混淆字符串表
（数组旋转 + 自定义 base64 + 偏移），用解码后的 `machine` 找到
`<register>('machine', <handler>)` 注册，再以 handler 内的 `self_status/
self_updates/self_capabilities` 解码调用和 `sections` 尾段为锚点。基线漂移或
锚点不再唯一时直接报错拒绝打包，而不是安静跳过。

幂等：重复执行只报 already patched；`--check` 在未打补丁时失败。
"""
from __future__ import annotations

import argparse
import base64
import hashlib
import json
import os
import re
import subprocess
import sys
from dataclasses import dataclass
from pathlib import Path

HERE = Path(__file__).resolve().parent
ROOT = HERE.parents[2]
DIST = Path(os.environ.get("OPENLUMIND_DIST") or (ROOT / "product" / "app" / "dist"))

ALPHA = "abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789+/"
STD = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/"
TO_STD = str.maketrans(ALPHA, STD)

LAST_RUNTIME_LOG = ""
OFFSET = 0


def find_main_bundle(dist: Path | None = None) -> Path:
    assets = (dist or DIST) / "assets"
    candidates = []
    for path in sorted(assets.glob("main-*.js")):
        text = path.read_text(encoding="utf-8", errors="ignore")
        if "machine_status" in text:
            candidates.append(path)
    if len(candidates) != 1:
        raise ValueError(f"expected exactly one main bundle carrying machine_status, found {len(candidates)}")
    return candidates[0]


# ---------------------------------------------------------------------------
# Obfuscator string table (reconstructed from the bundle's own decoder)
# ---------------------------------------------------------------------------
def _extract_function(source: str, name: str) -> str:
    header = f"function {name}("
    start = source.index(header)
    depth = 0
    started = False
    i = start
    while i < len(source):
        char = source[i]
        if char == "{":
            depth += 1
            started = True
        elif char == "}":
            depth -= 1
            if started and depth == 0:
                return source[start:i + 1]
        i += 1
    raise ValueError(f"unterminated function {name}")


def _custom_b64_decode(stored: str) -> str:
    std = stored.rstrip("=").translate(TO_STD)
    std += "=" * (-len(std) % 4)
    return base64.b64decode(std).decode("utf-8")


def _js_parse_int(text: str) -> float:
    match = re.match(r"\s*([+-]?\d+)", text)
    return int(match.group(1)) if match else float("nan")


def _eval_rotation(expression: str, table: list[str]) -> float:
    def replace(match: re.Match[str]) -> str:
        value = _js_parse_int(_custom_b64_decode(table[int(match.group(2), 16) - OFFSET]))
        return 'float("nan")' if value != value else str(value)

    python_expr = re.sub(
        r"parseInt\(\s*([A-Za-z0-9_$]+)\(\s*(0x[0-9a-fA-F]+)\s*\)\s*\)",
        replace,
        expression,
    )
    if "parseInt(" in python_expr:
        raise ValueError("unexpected parseInt form in string-table rotation")
    try:
        return eval(python_expr, {"__builtins__": {}, "float": float}, {})  # noqa: S307 - digits only after substitution
    except ZeroDivisionError:
        return float("nan")


def _decode_string_table(source: str) -> tuple[list[str], str, str, int]:
    """Return (decoded table, decoder function name, top-level alias, index offset)."""
    global OFFSET
    head = source[:200_000]
    rotation = re.search(r"\}\(([A-Za-z0-9_$]+),\s*(0x[0-9a-fA-Fx+*\-]+)\)\);", head)
    if not rotation:
        raise ValueError("string-table rotation IIFE not found")
    array_name, target_expression = rotation.groups()
    alphabet = "abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789+/="
    top_alias = decoder_name = ""
    decoder_fn = ""
    # 补丁管线会在文件头前置 import，因此解码器别名不一定在第一行；
    # 在前 200KB 里找 `const X=Y;`，并要求 Y 的函数体带混淆器自定义字母表。
    for candidate in re.finditer(
        r"const\s+([A-Za-z0-9_$]+)\s*=\s*([A-Za-z0-9_$]+)\s*;", head
    ):
        try:
            function_source = _extract_function(source, candidate.group(2))
        except ValueError:
            continue
        if alphabet in function_source:
            top_alias, decoder_name = candidate.group(1), candidate.group(2)
            decoder_fn = function_source
            break
    if not decoder_name:
        raise ValueError("decoder alias not found near bundle head")
    offset_match = re.search(
        r"([A-Za-z0-9_$]+)\s*=\s*\1\s*-\s*\(([^)]+)\)\s*;", decoder_fn
    )
    if not offset_match:
        raise ValueError("decoder index offset not found")
    OFFSET = eval(offset_match.group(2), {"__builtins__": {}}, {})  # noqa: S307 - numeric literal expression

    array_fn = _extract_function(source, array_name)
    array_body = array_fn[array_fn.index("[") + 1:array_fn.rindex("]")]
    entries = re.findall(r"'([^']*)'", array_body)
    if len(entries) < 10_000:
        raise ValueError("string table is unexpectedly small")

    rotation_match = re.search(r"try\{const ([A-Za-z0-9_$]+)=", head[:rotation.end()])
    if not rotation_match:
        raise ValueError("rotation loop not found")
    loop_var = rotation_match.group(1)
    expression_start = head.index(f"const {loop_var}=", 0) + len(f"const {loop_var}=")
    expression_end = head.index(f";if({loop_var}===", expression_start)
    expression = head[expression_start:expression_end]
    target = eval(target_expression, {"__builtins__": {}}, {})  # noqa: S307

    table = list(entries)
    for _ in range(len(table) * 2):
        if _eval_rotation(expression, table) == target:
            break
        table = table[1:] + table[:1]
    else:
        raise ValueError("string-table rotation did not converge")
    return [_custom_b64_decode(entry) for entry in table], decoder_name, top_alias, OFFSET


def _decode_token(token: str, aliases: set[str], table: list[str]) -> str | None:
    literal = re.fullmatch(r"'([^']*)'", token) or re.fullmatch(r'"([^"]*)"', token)
    if literal:
        return literal.group(1)
    call = re.fullmatch(r"([A-Za-z_$][A-Za-z0-9_$]*)\s*\(\s*(0x[0-9a-fA-F]+)\s*\)", token)
    if call and call.group(1) in aliases:
        index = int(call.group(2), 16) - OFFSET
        if 0 <= index < len(table):
            return table[index]
    return None


# ---------------------------------------------------------------------------
# Locating the machine handler
# ---------------------------------------------------------------------------
@dataclass
class MachineHandler:
    name: str
    start: int
    end: int
    body: str
    alias: str
    decoder_root: str
    action_var: str
    call_var: str
    result_builder: str
    invoke_var: str
    old_condition: str | None
    new_condition: str
    tail_start: int
    table: list[str]
    table_offset: int


def _try_decode_body_token(handler_body: str, alias: str, table: list[str], value: str) -> str | None:
    for match in re.finditer(rf"{re.escape(alias)}\(\s*(0x[0-9a-fA-F]+)\s*\)", handler_body):
        index = int(match.group(1), 16) - OFFSET
        if 0 <= index < len(table) and table[index] == value:
            return match.group(0)
    return None


def _decode_body_token(handler_body: str, alias: str, table: list[str], value: str) -> str:
    token = _try_decode_body_token(handler_body, alias, table, value)
    if token is None:
        raise ValueError(f"no decoder call in machine handler decodes to {value!r}")
    return token


_LOCATE_CACHE: dict[str, MachineHandler] = {}


def _source_key(source: str) -> str:
    return hashlib.sha256(source.encode("utf-8", "surrogatepass")).hexdigest()


def locate_machine_handler(source: str) -> MachineHandler:
    global OFFSET
    key = _source_key(source)
    cached = _LOCATE_CACHE.get(key)
    if cached is not None:
        OFFSET = cached.table_offset
        return cached
    table, decoder_name, top_alias, _ = _decode_string_table(source)
    aliases = {decoder_name, top_alias}

    registration = None
    handler_name = ""
    for match in re.finditer(
        r"([A-Za-z_$][A-Za-z0-9_$]*)\(\s*([A-Za-z_$][A-Za-z0-9_$]*)\(\s*(0x[0-9a-fA-F]+)\s*\)"
        r"\s*,\s*([A-Za-z_$][A-Za-z0-9_$]*)\s*\)",
        source,
    ):
        if (
            match.group(2) in aliases
            and _decode_token(match.group(2) + "(" + match.group(3) + ")", aliases, table) == "machine"
        ):
            candidate = match.group(4)
            if re.search(rf"(?:async\s+)?function\s+{re.escape(candidate)}\s*\(", source):
                registration = match
                handler_name = candidate
                break
    if registration is None:
        raise ValueError("machine tool handler registration not found")

    fn_header = re.search(rf"function\s+{re.escape(handler_name)}\s*\(", source)
    assert fn_header is not None
    start = fn_header.start()
    async_prefix = source[max(0, start - 6):start] == "async "
    if async_prefix:
        start -= 6
    fn_source = _extract_function(source, handler_name)
    end = fn_header.start() + len(fn_source)
    body = source[start:end]

    alias_match = re.search(
        r"const\s+([A-Za-z_$][A-Za-z0-9_$]*)\s*=\s*([A-Za-z_$][A-Za-z0-9_$]*)\s*;", body
    )
    if not alias_match or alias_match.group(2) not in aliases:
        raise ValueError("machine handler decoder alias not found")
    alias = alias_match.group(1)
    decoder_root = alias_match.group(2)

    self_updates_token = _decode_body_token(body, alias, table, "self_updates")
    self_status_token = _try_decode_body_token(body, alias, table, "self_status")
    self_capabilities_token = _try_decode_body_token(body, alias, table, "self_capabilities")
    old_condition = None
    action_match = None
    if self_status_token and self_capabilities_token:
        action_match = re.search(
            rf"if\(([A-Za-z_$][A-Za-z0-9_$]*)\s*===\s*{re.escape(self_status_token)}\s*\|\|"
            rf"\s*\1\s*===\s*{re.escape(self_updates_token)}\s*\|\|"
            rf"\s*\1\s*===\s*{re.escape(self_capabilities_token)}\)\{{",
            body,
        )
    if action_match:
        action_var = action_match.group(1)
        old_condition = action_match.group(0)
        new_condition = f"if({action_var}==={self_updates_token}){{"
        tail_match = re.search(
            rf"let\s+([A-Za-z_$][A-Za-z0-9_$]*)=[A-Za-z_$][A-Za-z0-9_$]*\[{re.escape(action_var)}\]\?"
            rf"{re.escape(action_var)}:",
            body,
        )
        if not tail_match:
            raise ValueError("machine basic-action tail anchor not found")
        tail_start = tail_match.start()
        tail = body[tail_start:]
        if "El(" not in tail or "RTe(" not in tail or "'sections'" not in tail:
            raise ValueError("machine basic-action tail no longer drives machine_status")
        invoke_match = re.search(r"El\(([A-Za-z_$][A-Za-z0-9_$]*)\s*,", tail)
        if not invoke_match:
            raise ValueError("machine probe invoke function not found")
        invoke_var = invoke_match.group(1)
    else:
        patched_match = re.search(
            rf"if\(([A-Za-z_$][A-Za-z0-9_$]*)\s*===\s*{re.escape(self_updates_token)}\)\{{",
            body,
        )
        if not patched_match or "'machine_probe_command'" not in body:
            raise ValueError("machine self_* dispatch anchor not found (baseline changed?)")
        action_var = patched_match.group(1)
        new_condition = patched_match.group(0)
        patched_tail = re.search(
            rf"let\s+([A-Za-z_$][A-Za-z0-9_$]*)={re.escape(action_var)},__olMpOut=",
            body,
        )
        if not patched_tail:
            raise ValueError("machine probe tail not found in patched bundle")
        tail_start = patched_tail.start()
        invoke_match = re.search(
            rf"await\s+([A-Za-z_$][A-Za-z0-9_$]*)\(\s*'machine_probe_command'", body
        )
        if not invoke_match:
            raise ValueError("machine_probe_command invocation not found")
        invoke_var = invoke_match.group(1)

    call_match = re.search(r"\{call:([A-Za-z_$][A-Za-z0-9_$]*)", body)
    if not call_match:
        raise ValueError("machine handler call parameter not found")
    call_var = call_match.group(1)

    builder_match = re.search(
        r"([A-Za-z_$][A-Za-z0-9_$]*)=\([^)]*\)=>\([^;]*?'type':'machine'", body
    )
    if not builder_match:
        raise ValueError("machine result builder not found")
    result_builder = builder_match.group(1)

    located = MachineHandler(
        name=handler_name,
        start=start,
        end=end,
        body=body,
        alias=alias,
        decoder_root=decoder_root,
        action_var=action_var,
        call_var=call_var,
        result_builder=result_builder,
        invoke_var=invoke_var,
        old_condition=old_condition,
        new_condition=new_condition,
        tail_start=tail_start,
        table=table,
        table_offset=OFFSET,
    )
    if len(_LOCATE_CACHE) > 4:
        _LOCATE_CACHE.clear()
    _LOCATE_CACHE[key] = located
    return located


def machine_handler(source: str) -> str:
    return locate_machine_handler(source).body


def handler_span(source: str) -> tuple[int, int]:
    located = locate_machine_handler(source)
    return located.start, located.end


# ---------------------------------------------------------------------------
# Patch / verify
# ---------------------------------------------------------------------------
def _new_tail(located: MachineHandler) -> str:
    alias = located.alias
    action = located.action_var
    call = located.call_var
    builder = located.result_builder
    invoke = located.invoke_var
    err_label = _decode_body_token(located.body, alias, located.table, "没读到")
    err_content = _decode_body_token(located.body, alias, located.table, "[ERROR] 没读到这台电脑的状况：这一版外壳还没有这条命令（要重新编译安装），或者它没在时限里回答。")
    remote_key = _decode_body_token(located.body, alias, located.table, "remote")
    remote_note = _decode_body_token(located.body, alias, located.table, "（读的是用户眼前这台电脑，不是现在连着的远程工作区那台。）\n")
    value_var = re.match(r"let\s+([A-Za-z_$][A-Za-z0-9_$]*)=", located.body[located.tail_start:]).group(1)
    labels = (
        "{'overview':'已读','processes':'进程','ports':'端口','devices':'设备',"
        "'software':'软件','network':'网络','self_status':'自检','self_capabilities':'能力'}"
    )
    return (
        f"let {value_var}={action},__olMpOut=null;"
        f"try{{__olMpOut=await {invoke}('machine_probe_command',{{'action':{value_var}}});}}"
        f"catch(__olMpErr){{__olMpOut={{'ok':false,'reason':String(__olMpErr&&__olMpErr.message||__olMpErr)}};}}"
        f"if(!__olMpOut||__olMpOut['supported']===false||__olMpOut['ok']===false)"
        f"return {builder}(false,{err_label},{err_content}+(__olMpOut&&__olMpOut['reason']?'\\n'+__olMpOut['reason']:''));"
        f"let __olMpRemote={call}[{remote_key}]?{remote_note}:'',"
        f"__olMpText=__olMpOut['text']||(__olMpOut['data']!=null?JSON['stringify'](__olMpOut['data'],null,2):'');"
        f"return {builder}(__olMpOut['ok']!==false,{labels}[{value_var}]||'已读',__olMpRemote+__olMpText);"
    )


def patch(source: str) -> str:
    located = locate_machine_handler(source)
    if "'machine_probe_command'" in located.body and "__olMpOut" in located.body:
        verify_patched(source)
        return source
    if located.body.count(located.old_condition) != 1:
        raise ValueError("machine self_* dispatch anchor is not unique")
    if not located.body.endswith("}"):
        raise ValueError("machine handler does not end with a closing brace")
    new_body = (
        located.body[:located.tail_start].replace(located.old_condition, located.new_condition, 1)
        + _new_tail(located)
        + "}"
    )
    return source[:located.start] + new_body + source[located.end:]


def verify_patched(source: str) -> None:
    located = locate_machine_handler(source)
    body = located.body
    if "'machine_probe_command'" not in body or "__olMpOut" not in body:
        raise ValueError("machine tool still uses machine_status instead of machine_probe_command")
    if located.old_condition is not None and located.old_condition in body:
        raise ValueError("machine self_status/self_capabilities still bypass the probe")
    if "El(" in body[located.tail_start:] or "RTe(" in body[located.tail_start:] or "'sections'" in body[located.tail_start:]:
        raise ValueError("machine basic-action tail still calls machine_status")
    for action in ("overview", "processes", "ports", "network", "devices", "software", "self_status", "self_capabilities"):
        if f"'{action}':'" not in body:
            raise ValueError(f"machine probe label table is missing {action}")


# ---------------------------------------------------------------------------
# Runtime harness: execute the extracted handler under Node with stubs
# ---------------------------------------------------------------------------
def _runtime_script(located: MachineHandler, include_advanced: bool) -> str:
    decoder_calls = {}
    for match in re.finditer(rf"{re.escape(located.alias)}\(\s*(0x[0-9a-fA-F]+)\s*\)", located.body):
        argument = int(match.group(1), 16)
        index = argument - OFFSET
        if 0 <= index < len(located.table):
            decoder_calls[argument] = located.table[index]
    dec_literal = ",".join(
        f"0x{argument:x}:{json.dumps(value, ensure_ascii=False)}"
        for argument, value in sorted(decoder_calls.items())
    )
    advanced = ""
    if include_advanced:
        advanced = f"""
  __calls.length = 0;
  __adv.add('threat_hunt');
  const advRes = {{className:'', textContent:''}};
  const adv = await {located.name}({{call:{{action:'threat_hunt'}}, root:'', res:advRes}});
  assert.equal(String(adv.content), 'ADVANCED', 'advanced actions must keep the engine branch');
  assert.equal(__calls.length, 0, 'advanced actions must not touch machine_probe_command');
"""
    return f"""
const assert = require('node:assert/strict');
const __DEC = {{{dec_literal}}};
const {located.decoder_root} = (k) => __DEC[k];
const __calls = [];
const __result = (name, args) => {{
  if (name === 'machine_probe_command') {{
    const dataActions = new Set(['overview', 'self_status', 'self_capabilities']);
    return dataActions.has(args.action)
      ? {{ok: true, action: args.action, data: {{action: args.action}}}}
      : {{ok: true, action: args.action, text: 'probe:' + args.action}};
  }}
  return {{sections: {{}}}};
}};
const __invoke = async (name, args) => {{ __calls.push({{name, args}}); return __result(name, args); }};
const _0x471591 = {{ inTauri: true, backend: {{ invoke: __invoke }}, _selfAwarenessReport: async () => 'aware' }};
const __adv = new Set();
const _0x37b5de = __adv;
const gQt = new Set();
const Al = {{overview:['os'], processes:['ps'], ports:['ports'], devices:['usb'], software:['apps'], network:['net']}};
const _0x4af9c3 = async () => ({{ok: true, label: 'advanced', content: 'ADVANCED'}});
const El = async () => null;
const RTe = () => 'status';
const _Qt = () => '';
{located.body}
(async () => {{
  const actions = ['overview', 'processes', 'ports', 'network', 'devices', 'software', 'self_status', 'self_capabilities'];
  for (const action of actions) {{
    __calls.length = 0;
    const res = {{className: '', textContent: ''}};
    const out = await {located.name}({{call: {{action}}, root: '', res}});
    assert.ok(out && out.ok === true, action + ' must succeed: ' + JSON.stringify(out));
    assert.equal(__calls.length, 1, action + ' must invoke exactly once');
    assert.equal(__calls[0].name, 'machine_probe_command', action + ' must use machine_probe_command');
    assert.deepEqual(__calls[0].args, {{action}}, action + ' must pass its action through');
    assert.ok(String(out.content).includes(action), action + ' content: ' + out.content);
  }}
{advanced}
  console.log('MACHINE_OK');
}})().catch((error) => {{ console.error(error); process.exit(1); }});
"""


def runtime_check(source: str, include_advanced: bool = False) -> bool:
    global LAST_RUNTIME_LOG
    located = locate_machine_handler(source)
    script = _runtime_script(located, include_advanced)
    result = subprocess.run(
        ["node", "-e", script], capture_output=True, text=True, timeout=60
    )
    LAST_RUNTIME_LOG = (result.stdout or "") + (result.stderr or "")
    return result.returncode == 0 and "MACHINE_OK" in result.stdout


def main(argv=None) -> int:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--check", action="store_true")
    options = parser.parse_args(argv)
    dist = Path(os.environ.get("OPENLUMIND_DIST") or DIST)
    path = find_main_bundle(dist)
    source = path.read_text(encoding="utf-8")
    if options.check:
        try:
            verify_patched(source)
        except ValueError as error:
            print(f"{path.name}: {error}", file=sys.stderr)
            return 1
        print(f"machine probe routing OK: {path.name}")
        return 0
    output = patch(source)
    if output != source:
        path.write_text(output, encoding="utf-8")
        print(f"patched machine probe routing in {path.name}")
    else:
        print(f"machine probe routing already patched in {path.name}")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())

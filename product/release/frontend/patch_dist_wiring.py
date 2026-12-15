#!/usr/bin/env python3
"""Patch pinned dist bundles for scaffold/Flet/PySide and capture auth_matrix wiring.

Fixes three dist wiring drops:
1. main-*.js `dKt(style, framework)`: route `flet`/`pyside` (including `apple`, `fluent`,
   `material`, or empty style) directly to `{ rust: ... }` so Rust `web_scaffold` runs
   instead of hitting the non-existent `/api/design/kits` endpoint.
2. msg-time-*.js `scaffold` dispatcher: honor `r.path` on `create`/`web`/`game` and
   `r.preset` on `web` (`String(r.name || r.path || '')`, `String(r.style || r.preset || '')`).
3. msg-time-*.js `capture(action="auth_matrix")`: forward `clear: !!r.clear`.
"""
from __future__ import annotations

import argparse
import os
from pathlib import Path

HERE = Path(__file__).resolve().parent
ROOT = HERE.parents[2]
DIST = Path(os.environ.get("OPENLUMIND_DIST") or (ROOT / "product" / "app" / "dist"))

DKT_OLD = (
    "function dKt(_0x5bc99c,_0x7a5877){const _0xe12566=_0x19bce0;"
    "let _0x2c98a3=String(_0x5bc99c??'')['trim']()[_0xe12566(0x78c4)](),"
    "_0x5a276e=String(_0x7a5877??'')[_0xe12566(0x465d)]()[_0xe12566(0x78c4)](),"
    "_0x5b06be=Xk['includes'](_0x5a276e);"
    "if(!_0x2c98a3)return _0x5b06be?{'kit':_0xe12566(0x21cc)}:{'rust':''};"
    "if(Object[_0xe12566(0x82eb)][_0xe12566(0x1e0b)][_0xe12566(0x1d32)](uKt,_0x2c98a3)){"
    "let _0xca89a0=uKt[_0x2c98a3];"
    "return _0x5b06be?{'kit':_0xca89a0||_0x2c98a3}:_0xca89a0&&_0x5a276e==='html'?{'kit':_0xca89a0}:{'rust':_0xca89a0};"
    "}return{'kit':_0x2c98a3};}"
)

DKT_NEW = (
    "function dKt(_0x5bc99c,_0x7a5877){const _0xe12566=_0x19bce0;"
    "let _0x2c98a3=String(_0x5bc99c??'')['trim']()[_0xe12566(0x78c4)](),"
    "_0x5a276e=String(_0x7a5877??'')[_0xe12566(0x465d)]()[_0xe12566(0x78c4)](),"
    "_0x5b06be=Xk['includes'](_0x5a276e)||_0x5a276e==='pyside6'||_0x5a276e==='qt';"
    "if(_0x5b06be)return{'rust':Object[_0xe12566(0x82eb)][_0xe12566(0x1e0b)][_0xe12566(0x1d32)](uKt,_0x2c98a3)?uKt[_0x2c98a3]:_0x2c98a3};"
    "if(!_0x2c98a3)return{'rust':''};"
    "if(Object[_0xe12566(0x82eb)][_0xe12566(0x1e0b)][_0xe12566(0x1d32)](uKt,_0x2c98a3)){"
    "let _0xca89a0=uKt[_0x2c98a3];"
    "return _0xca89a0&&_0x5a276e==='html'?{'kit':_0xca89a0}:{'rust':_0xca89a0};"
    "}return{'kit':_0x2c98a3};}"
)

SCAFFOLD_OLD = (
    "if(e===`scaffold`)return i?i===`create`?{type:`createproject`,path:String(r.name||``),name:String(r.name||``)}:"
    "i===`web`?{type:`web_scaffold`,name:String(r.name||``),framework:String(r.framework||(r.style?``:`react`)),"
    "style:String(r.style||``),tokens_css:String(r.tokens_css||``),desktop:String(r.desktop||``)}:"
    "i===`game`?{type:`game_scaffold`,engine:String(r.engine||`godot`),name:String(r.name||``)}:"
)

SCAFFOLD_NEW = (
    "if(e===`scaffold`)return i?i===`create`?{type:`createproject`,path:String(r.name||r.path||``),name:String(r.name||r.path||``)}:"
    "i===`web`?{type:`web_scaffold`,name:String(r.name||r.path||``),framework:String(r.framework||(r.style||r.preset?``:`react`)),"
    "style:String(r.style||r.preset||``),tokens_css:String(r.tokens_css||``),desktop:String(r.desktop||``)}:"
    "i===`game`?{type:`game_scaffold`,engine:String(r.engine||`godot`),name:String(r.name||r.path||``)}:"
)

AUTH_MATRIX_OLD = (
    "return{type:`capture_replay`,subOp:`auth_matrix`,id:String(r.id||``),"
    "url:r.url?String(r.url):``,method:r.method?String(r.method):``,slots:e,"
    "roleHeaders:t&&typeof t==`object`&&!Array.isArray(t)?t:null}"
)

AUTH_MATRIX_NEW = (
    "return{type:`capture_replay`,subOp:`auth_matrix`,id:String(r.id||``),"
    "url:r.url?String(r.url):``,method:r.method?String(r.method):``,slots:e,"
    "roleHeaders:t&&typeof t==`object`&&!Array.isArray(t)?t:null,clear:!!r.clear}"
)


def _apply_rule(text: str, name: str, old: str, new: str) -> str:
    if new in text:
        if text.count(new) != 1:
            raise ValueError(f"{name}: duplicate patched snippet")
        return text
    count = text.count(old)
    if count != 1:
        raise ValueError(f"{name}: expected 1 anchor, found {count}")
    return text.replace(old, new, 1)


def patch_main(source: str) -> str:
    return _apply_rule(source, "dKt-python-rust-routing", DKT_OLD, DKT_NEW)


def patch_msg_time(source: str) -> str:
    out = _apply_rule(source, "scaffold-path-preset", SCAFFOLD_OLD, SCAFFOLD_NEW)
    out = _apply_rule(out, "auth-matrix-clear", AUTH_MATRIX_OLD, AUTH_MATRIX_NEW)
    return out


def find_dist_chunks(dist: Path | None = None) -> tuple[Path, Path]:
    assets = (dist or DIST) / "assets"
    mains = [p for p in sorted(assets.glob("main-*.js")) if "function dKt(" in p.read_text(encoding="utf-8", errors="ignore")]
    if len(mains) != 1:
        raise ValueError(f"expected 1 main bundle with dKt, found {len(mains)}")
    msgs = [p for p in sorted(assets.glob("msg-time-*.js")) if "if(e===`scaffold`)" in p.read_text(encoding="utf-8", errors="ignore")]
    if len(msgs) != 1:
        raise ValueError(f"expected 1 msg-time chunk with scaffold, found {len(msgs)}")
    return mains[0], msgs[0]


def main() -> int:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--check", action="store_true")
    args = parser.parse_args()

    raw = os.environ.get("OPENLUMIND_DIST", "")
    dist = Path(raw).resolve() if raw else DIST
    main_path, msg_path = find_dist_chunks(dist)
    main_src = main_path.read_text(encoding="utf-8")
    msg_src = msg_path.read_text(encoding="utf-8")

    main_out = patch_main(main_src)
    msg_out = patch_msg_time(msg_src)

    if args.check:
        if main_src != main_out or msg_src != msg_out:
            parser.error("dist wiring patch missing or stale")
        print(f"dist wiring verified: {main_path.name} {msg_path.name}")
    else:
        main_path.write_text(main_out, encoding="utf-8")
        msg_path.write_text(msg_out, encoding="utf-8")
        print(f"dist wiring patched: {main_path.name} {msg_path.name}")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())

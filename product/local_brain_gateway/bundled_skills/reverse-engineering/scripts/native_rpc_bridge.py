#!/usr/bin/env python3
"""Standalone Native Shared-Library (`.dylib` / `.so` / `.dll`) Authenticated Localhost HTTP RPC Signing Bridge.

    # 1) Serve an extracted native signing library over 127.0.0.1 with 128-bit token auth (zero Frida / zero target app needed):
    python3 native_rpc_bridge.py ./libsign.dylib --spec '{"sign":{"symbol":"compute_sign","args":["utf8","u32","outbuf:128"],"ret":"i32"}}' --port 0

    # 2) One-shot direct call from CLI (supports both exported symbols and stripped RVA offsets `0x14a0`):
    python3 native_rpc_bridge.py ./libsign.dylib \
        --spec '{"sign":{"symbol":"compute_sign","args":["utf8","u32","outbuf:128"],"ret":"i32"}}' \
        --call '{"fn":"sign","args":["payload=123&ts=1700000000",25]}'

Why this complements `capture(action="frida_rpc")`:
  - `frida_rpc` hooks a LIVE running target process via Frida CLI.
  - When you unpack an installer, Electron native `.node` addon, firmware image or SDK and hold a standalone
    same-arch `.dylib` / `.so` / `.dll` (or when Frida is not installed), `native_rpc_bridge.py` loads the binary
    straight into Python via `ctypes`, resolves either exported symbols OR stripped module-base + RVA hex offsets
    (including `outbuf:<N>` pointer write-back buffers common in C crypto APIs), and exposes a hardened
    `127.0.0.1` HTTP RPC server protected by `X-OpenLumind-Token` and anti-DNS-rebinding `Host`/`Origin` gates.
"""
import argparse
import ctypes
import ctypes.util
import json
import os
import platform
import secrets
import sys
from http.server import BaseHTTPRequestHandler, HTTPServer
from pathlib import Path


def resolve_module_base(lib_handle, lib_path):
    """Find the loaded base virtual address of `lib_path` in the current process for stripped RVA (`base + offset`) calls."""
    sys_name = platform.system()
    real_target = os.path.realpath(lib_path)

    if sys_name == "Linux":
        maps = Path("/proc/self/maps").read_text(encoding="utf-8", errors="ignore").splitlines()
        candidates = []
        for ln in maps:
            if real_target in ln or os.path.basename(real_target) in ln:
                m_range = ln.split("-", 1)[0]
                candidates.append(int(m_range, 16))
        if candidates:
            return min(candidates)

    if sys_name == "Darwin":
        libc = ctypes.CDLL(ctypes.util.find_library("System") or "libSystem.B.dylib")
        libc._dyld_image_count.restype = ctypes.c_uint32
        libc._dyld_get_image_name.argtypes = [ctypes.c_uint32]
        libc._dyld_get_image_name.restype = ctypes.c_char_p
        libc._dyld_get_image_header.argtypes = [ctypes.c_uint32]
        libc._dyld_get_image_header.restype = ctypes.c_void_p
        count = libc._dyld_image_count()
        bname = os.path.basename(real_target)
        for idx in range(count):
            raw_name = libc._dyld_get_image_name(idx)
            if not raw_name:
                continue
            nm = raw_name.decode("utf-8", "ignore")
            if os.path.realpath(nm) == real_target or os.path.basename(nm) == bname:
                return int(libc._dyld_get_image_header(idx))

    if sys_name == "Windows":
        # On Windows ctypes.CDLL._handle IS the HMODULE base address!
        return int(lib_handle._handle)

    raise RuntimeError(f"Could not determine loaded base address for {lib_path}")


_CTYPE_SCALARS = {
    "void": None,
    "i32": ctypes.c_int32,
    "int": ctypes.c_int32,
    "u32": ctypes.c_uint32,
    "i64": ctypes.c_int64,
    "u64": ctypes.c_uint64,
    "usize": ctypes.c_size_t,
    "f32": ctypes.c_float,
    "f64": ctypes.c_double,
    "ptr": ctypes.c_void_p,
    "utf8": ctypes.c_char_p,
    "cstr": ctypes.c_char_p,
    "hex": ctypes.c_char_p,
    "bytes": ctypes.c_char_p,
}


def parse_arg_spec(spec_str):
    s = str(spec_str or "i64").strip().lower()
    if s.startswith("outbuf:"):
        sz = max(1, min(1048576, int(s.split(":", 1)[1])))
        return ("outbuf", sz, ctypes.c_void_p)
    if s not in _CTYPE_SCALARS:
        raise ValueError(f"Unsupported type '{spec_str}' (use utf8, hex, i32, u32, i64, u64, ptr, outbuf:<N>, void)")
    return (s, 0, _CTYPE_SCALARS[s])


class NativeLibraryHarness:
    def __init__(self, lib_path, specs_dict):
        self.lib_path = os.path.abspath(lib_path)
        if not os.path.isfile(self.lib_path):
            raise FileNotFoundError(f"Native library not found: {self.lib_path}")
        self._dll_dir_handle = None
        lib_dir = os.path.dirname(self.lib_path)
        if sys.platform == "win32" and hasattr(os, "add_dll_directory") and os.path.isdir(lib_dir):
            self._dll_dir_handle = os.add_dll_directory(lib_dir)
        self.lib = ctypes.CDLL(self.lib_path)
        self._base_addr = None
        self.functions = {}
        for name, cfg in (specs_dict or {}).items():
            self.register(name, cfg)

    @property
    def base_address(self):
        if self._base_addr is None:
            self._base_addr = resolve_module_base(self.lib, self.lib_path)
        return self._base_addr

    def register(self, alias, cfg):
        arg_specs = [parse_arg_spec(a) for a in cfg.get("args", [])]
        ret_kind, _, ret_ct = parse_arg_spec(cfg.get("ret", "i64"))
        # For utf8 return pointers, read safely via c_void_p so non-UTF8 or NULL doesn't segfault
        eff_ret_ct = ctypes.c_void_p if ret_kind in ("utf8", "cstr") else ret_ct

        sym = cfg.get("symbol") or cfg.get("export")
        rva = cfg.get("rva") or cfg.get("offset")
        if sym:
            fn_ptr = ctypes.cast(getattr(self.lib, str(sym)), ctypes.c_void_p).value
        elif rva is not None:
            off = int(str(rva), 16) if isinstance(rva, str) and str(rva).lower().startswith("0x") else int(rva)
            fn_ptr = self.base_address + off
        else:
            raise ValueError(f"Function '{alias}' requires either 'symbol' or 'rva'")

        abi = str(cfg.get("abi") or "cdecl").strip().lower()
        if abi in ("stdcall", "winapi", "windll"):
            functype = getattr(ctypes, "WINFUNCTYPE", ctypes.CFUNCTYPE)
        elif abi == "cdecl":
            functype = ctypes.CFUNCTYPE
        else:
            raise ValueError(f"Unsupported ABI '{abi}' for '{alias}' (use 'cdecl' or 'stdcall')")
        proto = functype(eff_ret_ct, *[x[2] for x in arg_specs])
        c_fn = proto(fn_ptr)
        self.functions[alias] = {
            "fn": c_fn,
            "addr": hex(fn_ptr),
            "argSpecs": arg_specs,
            "retKind": ret_kind,
        }

    def invoke(self, alias, raw_args):
        if alias not in self.functions:
            raise KeyError(f"Unknown RPC function '{alias}' (registered: {', '.join(sorted(self.functions))})")
        entry = self.functions[alias]
        arg_specs = entry["argSpecs"]
        in_args = list(raw_args or [])

        # Count non-outbuf arguments expected from caller
        c_vals = []
        keep_alive = []
        out_buffers = []
        in_cursor = 0

        for idx, (kind, sz, _) in enumerate(arg_specs):
            if kind == "outbuf":
                buf = ctypes.create_string_buffer(sz)
                keep_alive.append(buf)
                out_buffers.append((idx, buf, sz))
                c_vals.append(ctypes.cast(buf, ctypes.c_void_p))
                continue

            if in_cursor >= len(in_args):
                raise ValueError(f"Missing argument #{in_cursor + 1} ({kind}) for '{alias}'")
            val = in_args[in_cursor]
            in_cursor += 1

            if kind in ("utf8", "cstr"):
                b = str(val).encode("utf-8")
                buf = ctypes.create_string_buffer(b)
                keep_alive.append(buf)
                c_vals.append(ctypes.cast(buf, ctypes.c_char_p))
            elif kind in ("hex", "bytes"):
                clean_hex = str(val).strip().replace(" ", "")
                b = bytes.fromhex(clean_hex)
                buf = ctypes.create_string_buffer(b, len(b))
                keep_alive.append(buf)
                c_vals.append(ctypes.cast(buf, ctypes.c_char_p))
            elif kind == "ptr":
                p_int = int(str(val), 16) if isinstance(val, str) and str(val).lower().startswith("0x") else int(val)
                c_vals.append(ctypes.c_void_p(p_int))
            elif kind in ("f32", "f64"):
                c_vals.append(float(val))
            else:
                p_int = int(str(val), 16) if isinstance(val, str) and str(val).lower().startswith("0x") else int(val)
                c_vals.append(p_int)

        raw_ret = entry["fn"](*c_vals)
        ret_kind = entry["retKind"]
        if ret_kind == "void":
            parsed_ret = None
        elif ret_kind in ("utf8", "cstr"):
            parsed_ret = ctypes.string_at(raw_ret).decode("utf-8", "replace") if raw_ret else None
        elif ret_kind == "ptr":
            parsed_ret = hex(raw_ret) if raw_ret else "0x0"
        else:
            parsed_ret = raw_ret

        outs = []
        for idx, buf, sz in out_buffers:
            raw_bytes = buf.raw
            c_str_bytes = raw_bytes.split(b"\x00", 1)[0]
            outs.append({
                "argIndex": idx,
                "utf8": c_str_bytes.decode("utf-8", "replace"),
                "hex": raw_bytes.rstrip(b"\x00").hex() or raw_bytes[: min(16, sz)].hex(),
            })

        return {"ok": True, "fn": alias, "address": entry["addr"], "return": parsed_ret, "outBuffers": outs}


def check_http_security(headers, expected_port, expected_token):
    if headers.get("Origin") or (headers.get("Sec-Fetch-Site") or "").strip().lower() == "cross-site":
        return 403, "Browser cross-origin requests are forbidden"
    host = (headers.get("Host") or "").strip().lower()
    if host not in (f"127.0.0.1:{expected_port}", f"localhost:{expected_port}", "127.0.0.1", "localhost"):
        return 403, "Invalid Host header (anti-DNS-rebinding gate)"
    tok = (headers.get("X-OpenLumind-Token") or "").strip()
    if not tok or not secrets.compare_digest(tok, expected_token):
        return 401, "Missing or invalid X-OpenLumind-Token"
    return 200, ""


def serve_rpc(harness, host_port=0, token="", max_requests=0):
    auth_token = token or secrets.token_hex(16)
    served = [0]

    class Handler(BaseHTTPRequestHandler):
        def log_message(self, fmt, *args):
            return

        def _reply(self, status, payload):
            body = json.dumps(payload, ensure_ascii=False).encode("utf-8")
            self.send_response(status)
            self.send_header("Content-Type", "application/json; charset=utf-8")
            self.send_header("Content-Length", str(len(body)))
            self.send_header("Connection", "close")
            self.end_headers()
            self.wfile.write(body)

        def do_GET(self):
            code, err = check_http_security(self.headers, self.server.server_port, auth_token)
            if code != 200:
                return self._reply(code, {"ok": False, "error": err})
            if self.path == "/ping" or self.path == "/exports":
                return self._reply(200, {
                    "ok": True,
                    "library": harness.lib_path,
                    "functions": {k: {"address": v["addr"], "ret": v["retKind"]} for k, v in harness.functions.items()},
                })
            return self._reply(404, {"ok": False, "error": "Not found"})

        def do_POST(self):
            code, err = check_http_security(self.headers, self.server.server_port, auth_token)
            if code != 200:
                return self._reply(code, {"ok": False, "error": err})
            ln = int(self.headers.get("Content-Length") or "0")
            if ln > 1048576:
                return self._reply(413, {"ok": False, "error": "Payload exceeds 1 MiB"})
            raw = self.rfile.read(ln) if ln > 0 else b"{}"
            try:
                req = json.loads(raw.decode("utf-8"))
                fn_name = self.path.split("/call/", 1)[1].strip("/") if self.path.startswith("/call/") else req.get("fn")
                res = harness.invoke(fn_name, req.get("args", []))
                self._reply(200, res)
            except Exception as ex:
                self._reply(400, {"ok": False, "error": str(ex)})
            served[0] += 1

    httpd = HTTPServer(("127.0.0.1", host_port), Handler)
    actual_port = httpd.server_port
    ready = {
        "url": f"http://127.0.0.1:{actual_port}",
        "port": actual_port,
        "token": auth_token,
        "header": f"X-OpenLumind-Token: {auth_token}",
        "functions": list(harness.functions.keys()),
    }
    print("NATIVE_RPC_READY " + json.dumps(ready, ensure_ascii=False), flush=True)
    if max_requests > 0:
        while served[0] < max_requests:
            httpd.handle_request()
        httpd.server_close()
    else:
        try:
            httpd.serve_forever()
        except KeyboardInterrupt:
            httpd.server_close()


def main():
    ap = argparse.ArgumentParser(description=__doc__.split("\n\n")[0])
    ap.add_argument("library", help="path to native .dylib / .so / .dll")
    ap.add_argument("--spec", required=True, help="JSON map of RPC functions -> {symbol|rva, args:[...], ret}")
    ap.add_argument("--call", default="", help="one-shot JSON invocation {'fn':'...','args':[...]} without starting server")
    ap.add_argument("--port", type=int, default=0, help="127.0.0.1 port to bind (default 0 = auto free port)")
    ap.add_argument("--token", default="", help="optional explicit X-OpenLumind-Token")
    ap.add_argument("--max-requests", type=int, default=0, help="exit cleanly after N POST calls (useful for batch scripts)")
    a = ap.parse_args()

    spec_map = json.loads(Path(a.spec).read_text(encoding="utf-8")) if os.path.isfile(a.spec) else json.loads(a.spec)
    harness = NativeLibraryHarness(a.library, spec_map)

    if a.call:
        req = json.loads(a.call)
        out = harness.invoke(req["fn"], req.get("args", []))
        print("NATIVE_RPC_RESULT " + json.dumps(out, ensure_ascii=False), flush=True)
        return

    serve_rpc(harness, host_port=a.port, token=a.token, max_requests=a.max_requests)


if __name__ == "__main__":
    main()

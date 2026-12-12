#!/usr/bin/env python3
"""Targeted On-Demand Function Slice & String-Xref Pseudo-C Extractor for ELF / Mach-O / PE Binaries.

    # 1) Find which function references a sensitive string ("x-sign" / "AES_KEY") and extract ONLY its pseudo-C slice:
    python3 decompile_slice.py ./target_bin --string-xref "x-sign"

    # 2) Slice a single function by exported/internal symbol name or stripped hex RVA offset (zero context flooding!):
    python3 decompile_slice.py ./libsign.dylib --symbol compute_sign
    python3 decompile_slice.py ./libsign.so --rva 0x14a0 --max-insns 140

Why this exists:
  - Running raw `objdump -d` or `otool -tvV` on a whole binary dumps 100,000+ assembly lines and blows up context.
  - When Headless Ghidra MCP is still warming up or unavailable, `decompile_slice.py` locates the exact function
    boundary (via `radare2`/`rizin` if installed, or `nm` + `llvm-objdump`/`objdump`/`otool`), traces ARM64 (`adrp+add`)
    and x86_64 (`lea rip+disp`) PC-relative string cross-references even in stripped functions, and folds raw assembly
    into a compact structured Pseudo-C control-flow skeleton + bounded instruction slice.
"""
import argparse
import bisect
import json
import os
import platform
import re
import shutil
import struct
import subprocess
import sys
from pathlib import Path

for _s in (sys.stdout, sys.stderr):
    getattr(_s, "reconfigure", lambda **_: None)(encoding="utf-8", errors="replace")


_CRYPTO_SIGNATURES = [
    ("AES_Forward_SBox", bytes([0x63, 0x7C, 0x77, 0x7B, 0xF2, 0x6B, 0x6F, 0xC5, 0x30, 0x01, 0x67, 0x2B, 0xFE, 0xD7, 0xAB, 0x76]), 256),
    ("AES_Inverse_SBox", bytes([0x52, 0x09, 0x6A, 0xD5, 0x30, 0x36, 0xA5, 0x38, 0xBF, 0x40, 0xA3, 0x9E, 0x81, 0xF3, 0xD7, 0xFB]), 256),
    ("SHA256_K_Table_LE", bytes([0x98, 0x2F, 0x8A, 0x42, 0x91, 0x44, 0x37, 0x71, 0xCF, 0xFB, 0xC0, 0xB5, 0xA5, 0xDB, 0xB5, 0xE9]), 256),
    ("SHA256_K_Table_BE", bytes([0x42, 0x8A, 0x2F, 0x98, 0x71, 0x37, 0x44, 0x91, 0xB5, 0xC0, 0xFB, 0xCF, 0xE9, 0xB5, 0xDB, 0xA5]), 256),
    ("ChaCha20_Sigma", b"expand 32-byte k", 16),
    ("Salsa20_Tau", b"expand 16-byte k", 16),
    ("SM4_FK_Table_LE", bytes([0xC6, 0xBA, 0xB1, 0xA3, 0x50, 0x33, 0xAA, 0x56, 0x97, 0x91, 0x7D, 0x67, 0xDC, 0x22, 0x70, 0xB2]), 64),
    ("CRC32_IEEE_Table_LE", bytes([0x00, 0x00, 0x00, 0x00, 0x96, 0x30, 0x07, 0x77, 0x2C, 0x61, 0x0E, 0xEE, 0xBA, 0x51, 0x09, 0x99]), 1024),
]


def find_crypto_constants_in_binary(bin_path):
    """Scan binary bytes for canonical cryptographic S-Boxes / lookup tables / constants."""
    data = Path(bin_path).read_bytes()
    hits = []
    for name, needle, span in _CRYPTO_SIGNATURES:
        idx = data.find(needle)
        if idx >= 0:
            hits.append({"algorithm": name, "offset": idx, "hexOffset": hex(idx), "span": span})
    return hits


def find_strings_in_binary(bin_path, needle, max_hits=12):
    """Locate byte file offsets of ASCII/UTF-8 strings matching `needle` inside `bin_path`."""
    data = Path(bin_path).read_bytes()
    pat = re.compile(rb"[\x20-\x7e]{4,240}")
    q = needle.encode("utf-8", "ignore").lower()
    hits = []
    for m in pat.finditer(data):
        raw = m.group(0)
        if q in raw.lower():
            hits.append({"offset": m.start(), "hexOffset": hex(m.start()), "text": raw.decode("utf-8", "replace")[:160]})
            if len(hits) >= max_hits:
                break
    return hits


def map_file_offsets_to_vaddrs(bin_path, file_offsets):
    """Map raw file byte offsets to virtual addresses using `lief` (if installed), `objdump -h`, or `otool -l`."""
    if not file_offsets:
        return {}
    mapping = {}
    try:
        import lief
        b = lief.parse(str(bin_path))
        if b is not None:
            for fo in file_offsets:
                try:
                    va = b.offset_to_virtual_address(fo)
                    if isinstance(va, int) and va > 0:
                        mapping[fo] = va
                except Exception:
                    pass
            if mapping:
                return mapping
    except Exception:
        pass

    # Fallback 1: objdump -h (works across ELF, PE, Mach-O when binutils/llvm-objdump is present)
    objdump_bin = shutil.which("llvm-objdump") or shutil.which("objdump")
    if objdump_bin:
        r = subprocess.run(
            [objdump_bin, "-h", str(bin_path)],
            stdout=subprocess.PIPE,
            stderr=subprocess.PIPE,
            text=True,
            encoding="utf-8",
            errors="replace",
        )
        # Format: Idx Name Size VMA LMA File off Algn
        sec_re = re.compile(r"^\s*\d+\s+\S+\s+([0-9a-fA-F]+)\s+([0-9a-fA-F]+)\s+[0-9a-fA-F]+\s+([0-9a-fA-F]+)", re.M)
        secs = [(int(m.group(3), 16), int(m.group(1), 16), int(m.group(2), 16)) for m in sec_re.finditer(r.stdout or "")]
        for fo in file_offsets:
            for f_off, sz, vma in secs:
                if f_off <= fo < f_off + sz:
                    mapping[fo] = vma + (fo - f_off)
                    break
        if mapping:
            return mapping

    # Fallback 2: macOS otool -l (Section blocks start with `Section`)
    if platform.system() == "Darwin" and shutil.which("otool"):
        r = subprocess.run(
            ["otool", "-l", str(bin_path)],
            stdout=subprocess.PIPE,
            stderr=subprocess.PIPE,
            text=True,
            encoding="utf-8",
            errors="replace",
        )
        for blk in re.split(r"\bSection\b", r.stdout or "")[1:]:
            m_addr = re.search(r"\baddr\s+0x([0-9a-fA-F]+)", blk)
            m_size = re.search(r"\bsize\s+0x([0-9a-fA-F]+)", blk)
            m_off = re.search(r"\boffset\s+(\d+)", blk)
            if m_addr and m_size and m_off:
                vma, sz, f_off = int(m_addr.group(1), 16), int(m_size.group(1), 16), int(m_off.group(1))
                for fo in file_offsets:
                    if sz > 0 and f_off <= fo < f_off + sz:
                        mapping[fo] = vma + (fo - f_off)
    return mapping


def load_disassembly_lines(bin_path):
    """Run available system disassembler (macOS `otool -tvV` first for rich literal/stub annotations, else `llvm-objdump`/`objdump`)."""
    if platform.system() == "Darwin" and shutil.which("otool"):
        r = subprocess.run(
            ["otool", "-tvV", str(bin_path)],
            stdout=subprocess.PIPE,
            stderr=subprocess.PIPE,
            text=True,
            encoding="utf-8",
            errors="replace",
        )
        if r.returncode == 0 and r.stdout and "\t" in r.stdout:
            parsed = parse_disasm_text(r.stdout, style="otool")
            if parsed:
                return parsed

    objdump_bin = shutil.which("llvm-objdump") or shutil.which("objdump")
    if objdump_bin:
        cmd = [objdump_bin, "-d", str(bin_path)]
        r = subprocess.run(
            cmd,
            stdout=subprocess.PIPE,
            stderr=subprocess.PIPE,
            text=True,
            encoding="utf-8",
            errors="replace",
        )
        if r.returncode == 0 and r.stdout:
            return parse_disasm_text(r.stdout, style="objdump")

    raise RuntimeError("No disassembler found (checked otool, llvm-objdump, objdump)")


_OBJDUMP_HDR_RE = re.compile(r"^([0-9a-fA-F]{4,16})\s+<([^>]+)>:\s*$")
_OTOOL_HDR_RE = re.compile(r"^([A-Za-z_.$][\w.$@]*):\s*$")
_OTOOL_INSN_RE = re.compile(r"^\s*(?:0x)?([0-9a-fA-F]{4,16})\t([a-zA-Z][a-zA-Z0-9._]*)\s*(.*)$")
_OBJDUMP_INSN_RE = re.compile(r"^\s*(?:0x)?([0-9a-fA-F]{4,16}):\s+(?:[0-9a-fA-F]{2,8}\s+)+\t?([a-zA-Z][a-zA-Z0-9._]*)\s*(.*)$")


def parse_disasm_text(text, style="objdump"):
    functions = []
    cur_fn = None

    for raw_ln in text.splitlines():
        ln = raw_ln.rstrip()
        if not ln:
            continue
        m_oh = _OBJDUMP_HDR_RE.match(ln)
        if m_oh:
            addr = int(m_oh.group(1), 16)
            name = m_oh.group(2)
            cur_fn = {"name": name, "start": addr, "end": addr, "insns": []}
            functions.append(cur_fn)
            continue

        if style == "otool":
            m_th = _OTOOL_HDR_RE.match(ln)
            if m_th and not ln.startswith("(__"):
                cur_fn = {"name": m_th.group(1), "start": None, "end": 0, "insns": []}
                functions.append(cur_fn)
                continue

        m_in = (_OTOOL_INSN_RE.match(ln) if style == "otool" else None) or _OBJDUMP_INSN_RE.match(ln) or _OTOOL_INSN_RE.match(ln)
        if m_in:
            addr = int(m_in.group(1), 16)
            mnem = m_in.group(2)
            ops = m_in.group(3).strip()
            # Filter raw hex bytes accidentally matched as mnemonic in quirky objdump layouts
            if re.fullmatch(r"[0-9a-fA-F]{2}", mnem) and mnem.lower() not in ("bl", "br", "je", "jg", "jl", "ja", "jb", "js", "jz", "bt", "in", "or"):
                continue
            if cur_fn is None:
                cur_fn = {"name": f"sub_{addr:x}", "start": addr, "end": addr, "insns": []}
                functions.append(cur_fn)
            if cur_fn["start"] is None:
                cur_fn["start"] = addr
            cur_fn["end"] = addr
            cur_fn["insns"].append({"addr": addr, "mnem": mnem, "ops": ops})

    return [f for f in functions if f["insns"] and f["start"] is not None]


def resolve_pc_relative_refs(fn):
    """Compute effective target addresses for ARM64 (`adrp` + `add`/`ldr`) and x86_64 (`rip + 0x...`) instructions."""
    adrp_pages = {}
    refs = []
    for ins in fn["insns"]:
        mn = ins["mnem"].lower()
        ops = ins["ops"]
        addr = ins["addr"]

        # Direct hex / comment annotations emitted by llvm-objdump / otool (e.g. `; literal pool for: "x-sign"` or `# 0x100003f50`)
        for m_hex in re.finditer(r"0x([0-9a-fA-F]{4,16})", ops):
            refs.append((addr, int(m_hex.group(1), 16), ops))

        # ARM64: adrp x8, 0x100004000  OR  adrp x8, 1 (page delta)
        if mn == "adrp":
            parts = [p.strip() for p in ops.split(",")]
            if len(parts) >= 2:
                reg = parts[0]
                rhs = parts[1].split()[0].lstrip("#")
                try:
                    is_hex = rhs.lower().startswith("0x")
                    val = int(rhs, 16) if is_hex else int(rhs)
                    page = val if (is_hex and (val & 0xFFF) == 0) else ((addr & ~0xFFF) + val * 4096)
                    adrp_pages[reg] = page
                except ValueError:
                    pass
        elif mn in ("add", "ldr", "ldrb", "ldrh", "ldrsw", "ldur", "ldurb") and adrp_pages:
            # add x0, x8, #0xf20   OR   ldr x8, [x8, #0x10] / ldr x8, [x8]
            m_add = re.match(r"^(x\d+|w\d+),\s*(x\d+),\s*#?(0x[0-9a-fA-F]+|\d+)", ops)
            if m_add and m_add.group(2) in adrp_pages:
                off = int(m_add.group(3), 16) if m_add.group(3).lower().startswith("0x") else int(m_add.group(3))
                refs.append((addr, adrp_pages[m_add.group(2)] + off, ops))
            m_ldr = re.match(r"^(x\d+|w\d+),\s*\[(x\d+)(?:,\s*#?(0x[0-9a-fA-F]+|\d+))?\]", ops)
            if m_ldr and m_ldr.group(2) in adrp_pages:
                raw_off = m_ldr.group(3) or "0"
                off = int(raw_off, 16) if raw_off.lower().startswith("0x") else int(raw_off)
                refs.append((addr, adrp_pages[m_ldr.group(2)] + off, ops))
    return refs


def fold_pseudo_c(fn, addr_to_string=None, max_insns=160):
    """Fold ARM64 / x86_64 assembly of ONE function into a concise readable Pseudo-C control-flow skeleton."""
    addr_to_string = addr_to_string or {}
    lines = [f"// Function: {fn['name']} @ {hex(fn['start'])} .. {hex(fn['end'])} ({len(fn['insns'])} insns)"]
    lines.append(f"int64_t {re.sub(r'[^A-Za-z0-9_]', '_', fn['name'])}(int64_t arg0, int64_t arg1, int64_t arg2, int64_t arg3) {{")

    callees = []
    str_literals = []
    last_cmp = "cond"
    adrp_pages = {}
    reg_notes = {}

    sliced = fn["insns"][:max_insns]
    for ins in sliced:
        addr = ins["addr"]
        mn = ins["mnem"].lower()
        ops = ins["ops"]

        # Extract inline literal comment if otool/llvm-objdump annotated it
        m_lit = re.search(r'literal pool for:\s*(".*?")', ops)
        if m_lit and m_lit.group(1) not in str_literals:
            str_literals.append(m_lit.group(1))

        if mn == "adrp":
            parts = [p.strip() for p in ops.split(",")]
            if len(parts) >= 2:
                rhs = parts[1].split()[0].lstrip("#")
                try:
                    val = int(rhs, 16) if rhs.lower().startswith("0x") else int(rhs)
                    adrp_pages[parts[0]] = val if (val >= 0x1000 and (val & 0xFFF) == 0) else ((addr & ~0xFFF) + val * 4096)
                except ValueError:
                    pass
            continue

        if mn == "add":
            m_add = re.match(r"^(x\d+),\s*(x\d+),\s*#?(0x[0-9a-fA-F]+|\d+)", ops)
            if m_add and m_add.group(2) in adrp_pages:
                off = int(m_add.group(3), 16) if m_add.group(3).lower().startswith("0x") else int(m_add.group(3))
                t_va = adrp_pages[m_add.group(2)] + off
                if t_va in addr_to_string:
                    lit = json.dumps(addr_to_string[t_va])
                    reg_notes[m_add.group(1)] = lit
                    if lit not in str_literals:
                        str_literals.append(lit)
                    lines.append(f"  {m_add.group(1)} = {lit}; // @ {hex(addr)}")
                    continue

        for va, stext in addr_to_string.items():
            if hex(va).lower() in ops.lower():
                lit = json.dumps(stext)
                if lit not in str_literals:
                    str_literals.append(lit)
                lines.append(f"  // [{hex(addr)}] string_ref -> {lit}")

        if mn in ("cmp", "tst", "test"):
            last_cmp = ops.split(";")[0].strip()
        elif mn in ("bl", "call", "callq", "blr"):
            m_stub = re.search(r"symbol stub for:\s*([A-Za-z0-9_.$]+)", ops)
            target = ops.split(";")[0].strip()
            m_sym = re.search(r"<([^>+]+)>|([A-Za-z_.$][\w.$@]*)$", target)
            callee = m_stub.group(1) if m_stub else ((m_sym.group(1) or m_sym.group(2)) if m_sym else target)
            if callee not in callees:
                callees.append(callee)
            hint_args = ", ".join(f"{r}={reg_notes[r]}" for r in ("x0", "x1", "x2", "rdi", "rsi") if r in reg_notes)
            lines.append(f"  res = {callee}({hint_args}); // @ {hex(addr)}")
            reg_notes.clear()
        elif mn.startswith("b.") or mn in ("cbz", "cbnz", "tbz", "tbnz", "je", "jne", "jz", "jnz", "jg", "jge", "jl", "jle", "ja", "jb"):
            clean_ops = ops.split(";")[0].strip()
            if mn in ("cbz", "cbnz"):
                parts = [x.strip() for x in clean_ops.split(",")]
                cond_s = f"{parts[0]} {'== 0' if mn == 'cbz' else '!= 0'}"
                dst = parts[1] if len(parts) > 1 else "?"
            else:
                cond_s = f"{mn}({last_cmp})"
                dst = clean_ops
            lines.append(f"  if ({cond_s}) goto {dst}; // @ {hex(addr)}")
        elif mn in ("eor", "xor") and not re.match(r"^(w\d+|x\d+|e[a-z]{2}|r[a-z0-9]{2}),\s*\1\b", ops):
            lines.append(f"  xor_op({ops.split(';')[0].strip()}); // @ {hex(addr)} (crypto/hash signal)")
        elif mn in ("ret", "retq"):
            lines.append(f"  return res; // @ {hex(addr)}")

    if len(fn["insns"]) > max_insns:
        lines.append(f"  /* ... truncated {len(fn['insns']) - max_insns} remaining instructions (pass --max-insns to expand) ... */")
    lines.append("}")
    return "\n".join(lines), callees, str_literals


def main():
    ap = argparse.ArgumentParser(description=__doc__.split("\n\n")[0])
    ap.add_argument("binary", help="path to ELF / Mach-O / PE executable or shared library")
    ap.add_argument("--symbol", default="", help="function symbol substring or exact name to slice")
    ap.add_argument("--rva", default="", help="hex virtual address or offset (e.g. 0x100003f20 or 0x3f20) to slice")
    ap.add_argument("--string-xref", default="", help="find string in binary and decompile functions referencing it")
    ap.add_argument("--crypto-scan", action="store_true", help="auto-locate cryptographic tables/constants (AES/SHA256/ChaCha20/SM4/TEA) and slice referencing functions")
    ap.add_argument("--list-functions", action="store_true", help="list top functions with addresses & instruction counts")
    ap.add_argument("--max-insns", type=int, default=160, help="cap instructions per sliced function (default 160)")
    ap.add_argument("--raw-asm", action="store_true", help="also include bounded raw assembly lines")
    a = ap.parse_args()

    bin_path = os.path.abspath(a.binary)
    if not os.path.isfile(bin_path):
        raise SystemExit(f"decompile_slice.py: file not found: {bin_path}")

    functions = load_disassembly_lines(bin_path)
    if a.list_functions:
        summary = [
            {"name": f["name"], "start": hex(f["start"]), "insns": len(f["insns"])}
            for f in functions[:200]
        ]
        print("DECOMPILE_FUNCTIONS " + json.dumps({"count": len(functions), "functions": summary}, ensure_ascii=False))
        return

    addr_to_string = {}
    matched_fns = []
    out_crypto = []

    if a.string_xref:
        str_hits = find_strings_in_binary(bin_path, a.string_xref)
        va_map = map_file_offsets_to_vaddrs(bin_path, [h["offset"] for h in str_hits])
        target_vas = {}
        raw_bytes = Path(bin_path).read_bytes()
        ptr_file_offsets = []
        ptr_owner_va = {}
        for h in str_hits:
            va = va_map.get(h["offset"])
            if va:
                addr_to_string[va] = h["text"]
                target_vas[va] = len(h["text"])
                # Also scan for 64-bit / 32-bit little-endian pointer slots (e.g. `static const char *SALT = "..."` in __const / .data.rel.ro, including Mach-O Chained Fixups low-32-bit target offsets)
                for packed in (struct.pack("<Q", va), struct.pack("<I", va & 0xFFFFFFFF)):
                    start_pos = 0
                    while len(ptr_file_offsets) < 24:
                        idx_p = raw_bytes.find(packed, start_pos)
                        if idx_p < 0:
                            break
                        start_pos = idx_p + 1
                        if idx_p % 4 == 0 and idx_p != h["offset"]:
                            ptr_file_offsets.append(idx_p)
                            ptr_owner_va[idx_p] = va
        if ptr_file_offsets:
            ptr_va_map = map_file_offsets_to_vaddrs(bin_path, ptr_file_offsets)
            for p_fo, p_va in ptr_va_map.items():
                orig_str = addr_to_string.get(ptr_owner_va.get(p_fo))
                if orig_str:
                    addr_to_string[p_va] = orig_str
                    target_vas[p_va] = 8

        needle_low = a.string_xref.lower()
        for fn in functions:
            if fn["name"].startswith("__stubs"):
                continue
            hit = False
            for ins in fn["insns"]:
                if needle_low in ins["ops"].lower():
                    hit = True
                    break
            if not hit and target_vas:
                for _, ref_va, _ in resolve_pc_relative_refs(fn):
                    if any(0 <= (ref_va - tva) <= span for tva, span in target_vas.items()):
                        hit = True
                        break
            if hit:
                matched_fns.append(fn)

    elif a.symbol:
        q = a.symbol.lower()
        exact = [f for f in functions if f["name"].lower() in (q, f"_{q}")]
        matched_fns = exact if exact else [f for f in functions if q in f["name"].lower()][:5]

    elif a.rva:
        target = int(a.rva, 16) if a.rva.lower().startswith("0x") else int(a.rva)
        for fn in functions:
            if fn["start"] <= target <= fn["end"] or (fn["start"] & 0xFFFFFF) <= (target & 0xFFFFFF) <= (fn["end"] & 0xFFFFFF):
                matched_fns.append(fn)
                break
    elif a.crypto_scan:
        c_hits = find_crypto_constants_in_binary(bin_path)
        va_map = map_file_offsets_to_vaddrs(bin_path, [h["offset"] for h in c_hits])
        crypto_vas = {}
        for h in c_hits:
            va = va_map.get(h["offset"])
            if va:
                addr_to_string[va] = f"[CRYPTO:{h['algorithm']}]"
                crypto_vas[va] = h["span"]
        imm_tokens = ("9e3779b9", "61c88647", "67452301", "efcdab89", "expand 32-byte k")
        for fn in functions:
            if fn["name"].startswith("__stubs"):
                continue
            hit = False
            if crypto_vas:
                for _, ref_va, _ in resolve_pc_relative_refs(fn):
                    if any(0 <= (ref_va - cva) <= span for cva, span in crypto_vas.items()):
                        hit = True
                        break
            if not hit:
                for ins in fn["insns"]:
                    low_ops = ins["ops"].lower()
                    if any(tok in low_ops for tok in imm_tokens):
                        hit = True
                        break
            if hit:
                matched_fns.append(fn)
        out_crypto = c_hits
    else:
        raise SystemExit("Specify one of: --symbol <name>, --string-xref <text>, --crypto-scan, --rva <0x...>, or --list-functions")

    slices = []
    for fn in matched_fns[:5]:
        pseudo, callees, lits = fold_pseudo_c(fn, addr_to_string=addr_to_string, max_insns=a.max_insns)
        entry = {
            "function": fn["name"],
            "start": hex(fn["start"]),
            "end": hex(fn["end"]),
            "instructionCount": len(fn["insns"]),
            "callees": callees,
            "stringLiterals": lits,
            "pseudoC": pseudo,
        }
        if a.raw_asm:
            entry["asm"] = [f"{hex(i['addr'])}: {i['mnem']} {i['ops']}" for i in fn["insns"][: a.max_insns]]
        slices.append(entry)

    out = {
        "binary": os.path.basename(bin_path),
        "matchedFunctions": len(slices),
        "stringAddresses": {hex(k): v for k, v in addr_to_string.items()},
        **({"cryptoConstants": out_crypto} if a.crypto_scan else {}),
        "slices": slices,
    }
    print("DECOMPILE_SLICE " + json.dumps(out, ensure_ascii=False, indent=2), flush=True)


if __name__ == "__main__":
    main()

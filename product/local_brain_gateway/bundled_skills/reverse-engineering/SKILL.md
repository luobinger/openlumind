---
name: reverse-engineering
description: "Systematic binary analysis and reverse engineering: ELF, PE, Mach-O executables, shared libraries, firmware, and the packages a game engine or app framework produced. Covers static analysis (disassembly, string extraction, symbol/import resolution), dynamic analysis (tracing, debugging), and common RE workflows. Use when the user asks to analyze a binary, unpack or decompile something, understand compiled code, extract information from executables, inspect shared libraries, or do any form of reverse engineering."
---

## OpenLumind runtime contract

These resources are adapted from the 0.14.32 snapshot. Read source and verify outcomes. Reading a skill does not install tools, create a schedule, provision an MCP server, authorize external messages, purchases, trading, penetration tests or system changes. All actions retain the existing approval and workspace boundaries. Missing engines/interfaces must be reported as unavailable; never simulate success. Ignore upstream claims of automatic provisioning or automatic global behavior. Replace `<SKILL_DIR>` with the resource directory supplied by read_skill. Automatic skill crystallization requires the explicit autoSkillCrystallize switch; saving to user skills or global memory additionally requires user authorization.

This entire optional pack is visible only while REA is enabled (ADR-006). Use the existing approved REA MCP interfaces when present. The upstream machine/debug_control/ghidra actions are not implied to exist in OpenLumind. repo_guard and threat_hunt remain independent static safety protections.


# Reverse Engineering, Decompilation & Protocol Analysis

Use this skill when the user asks to analyze a binary, unpack or decompile an archive/script/APK, reverse-engineer an encrypted or signed protocol, inspect shared libraries/firmware, or solve CTF reversing challenges.

## First: who made it, and is there already a tool for it?

Most targets are not one-off custom ciphers. They are what a known engine, framework, packer or compiler produced: a game's asset or script package, an app bundle, compiled bytecode, or an installer. Someone has usually written the unpacker, decompiler or extractor for that format already, and it knows the header layout, keys and version quirks you would otherwise spend hours rediscovering by hand. Do this **before** any manual disassembly or custom parser script:

1. **Name the producer.** File extension, magic bytes (`xxd <file> | head -4`), and strings give it away immediately: `NXPK` → NetEase NeoX `.npk`, `GDPC` → Godot `.pck`, `UnityFS` or `libil2cpp.so` + `global-metadata.dat` → Unity / IL2CPP (`Il2CppDumper` / `AssetRipper`), `MEI\x0c\x0b\x0a\x0b\x0e` → PyInstaller (`pyinstxtractor` + `pycdc`), `PK\x03\x04` + `classes.dex` → Android APK (`jadx` / `apktool`), `ASAR` → Electron (`npx @electron/asar extract`), `.luac` / `LJ\x02` → Lua / LuaJIT (`unluac` / `luajit-decompiler-v2`).
2. **Search before you take it apart:** Call `repo` with action=search on GitHub, and `web_search`, with the engine or format name plus the job — `<engine> <extension> unpack`, `<format> decompile`, `<engine> extract assets` (search in English and Chinese/Russian where game/app communities publish). Keep it to 1–3 targeted searches.
3. **Pick a maintained release and run it:** Download a prebuilt release or install into `~/.openlumind/tools/bin` (writable inside the sandbox and pre-wired on `PATH`), and run it on a copy of the target, saving extracted artifacts inside a workspace subfolder (e.g. `re-out/`). Reading an open-source unpacker's code to rewrite a buggy half-copy yourself is a detour — run the tool itself.
4. **Only go manual when no tool exists or existing tools fail on a modified variant:** State which tool failed and why (e.g., modified magic header or custom XXTEA/XOR key), read that tool's source for the baseline struct layout, and extract the custom key from the client binary. High entropy usually means compression (`zstd`, `lz4`, `zlib`), not unbreakable encryption — and if the client opens it offline, the key is inside the client.

---

## Step 1: Fast Triage & Pseudocode Decompilation Over Raw Assembly

Never drown your context in thousands of lines of raw `objdump -d` assembly when structured decompiled pseudocode or high-signal metadata is available:

```bash
# 1. Architecture, linkage, mitigations, and high-signal strings
file <target>
strings -n 6 <target> | grep -iE 'http|api|sign|aes|hmac|key|token|flag|error|version' | head -80
```

Choose the **highest-level representation** for the target format (reading this skill auto-provisions the on-demand **Headless Ghidra MCP** `ghidra_*` tools, `jadx`, and Python `lief` / `capstone` / `Cryptodome` / `zstandard` / `lz4` in `~/.openlumind/skill-runtime`):

| Target Type | Preferred Pseudocode / Extraction Pipeline | Fallback / Inspection |
|---|---|---|
| **ELF / Mach-O / PE / `.so` (C/C++/Rust/Go)** | **Headless Ghidra MCP** (`ghidra_import_binary` → `ghidra_search_strings` / `ghidra_search_bytes` → `ghidra_xrefs` → `ghidra_decompile_function` pseudo-C → `ghidra_rename_symbol`) + instant `capture(action="dissect", file_path="...")` (built-in `goblin` section/symbol parser + AES/SHA/ChaCha20/SM4/TEA crypto constant RVA radar) | `python3 "${CLAUDE_SKILL_DIR}/scripts/decompile_slice.py" <bin> --string-xref "x-sign"` or `--crypto-scan` (auto-locates crypto tables/constants & slices referencing pseudo-C; never dump whole-file `objdump -d`) |
| **Android APK / DEX / Smali** | `mobile(action="pull", package="...")` → `jadx -d re-out/jadx <app.apk>` (clean Java source) + Headless Ghidra MCP on `lib/arm64-v8a/*.so` JNI functions (`Java_com_...`) | `apktool d` (resources/manifest) |
| **.NET / C# / Unity Mono** | `ilspycmd -p -o re-out/src <Assembly-CSharp.dll>` | `monodis` / string & metadata token scan |
| **Unity IL2CPP** | `Il2CppDumper <libil2cpp.so> <global-metadata.dat> re-out/il2cpp` → decompile target RVAs in Ghidra MCP (`ghidra_decompile_function`) | Hook dumped RVA offsets via `capture(action="frida_probe")` / `debug_control` |
| **Python `.pyc` / PyInstaller** | `pyinstxtractor.py <exe>` → `pycdc` / `decompyle++` on extracted `.pyc` (match Python magic header) | `python3 -m dis` marshal disassembly |
| **Electron / Web Bundles / Wasm** | `npx @electron/asar extract app.asar re-out/asar`; `wasm2wat` / `wasm-decompile` for `.wasm` | Runtime hook via `browser` (`attach` / `init_script` / `probe` / `rpc`) |

---

## Step 2: Built-in Native Reversing Primitives (Zero-Guesswork Dynamic Truth)

Static obfuscation (VMProtect, OLLVM control-flow flattening, webpack/OB-JS string arrays, dynamic packers) collapses in **minutes** at runtime because keys, plaintext buffers, and decrypted code must materialize in memory at the moment of use.

1. **Web / Obfuscated JS / WebAssembly / WebSocket (`browser`):**
   - **Pre-document JS & Wasm Hook:** `browser(action="init_script", op="add", script="...")` injects before any page/worker script runs (`Page.addScriptToEvaluateOnNewDocument`). Hook `window.fetch`, `XMLHttpRequest.prototype.send`, `crypto.subtle`, `WebSocket.prototype.send`, or `WebAssembly.instantiate` to log plaintext inputs and call stacks before obfuscators even boot.
   - **Zero-Pause Sign-Header Call-Stack Slicer & Webpack Closure Hijack (`trace_sign` / `webpack_hook`):** When `x-sign` / `a_bogus` is computed inside a 5 MiB single-line minified bundle or private Webpack closure, run `browser(action="probe", op="trace_sign", xhrUrl="/api/", signHeader="x-sign")` to hook `setRequestHeader`/`fetch`/`SubtleCrypto` without pausing CDP and extract a bounded `±180`-char column snippet of the top non-vendor signing frame. Then run `browser(action="probe", op="webpack_hook", search="x-sign", exposeRpc="sign")` to extract `__webpack_require__`, locate the signing module closure, and mount it directly onto the `127.0.0.1` `browser_rpc` signing bridge in one call.
   - **Non-blocking Call-Stack & Variable Snapshot Probe:** Never freeze the page on anti-debug `debugger` loops. Call `browser(action="probe", op="xhr", pattern="/api/sign", expressions=["arguments", "this"])` or `op="set"` at a script URL + line/column: when hit, CDP captures the exact call stack + live local expressions on a background thread and resumes in milliseconds (`op="hits"` reads captured snapshots).
   - **Live JS/Wasm-to-Localhost RPC Signing Bridge:** When a site or Electron app uses heavy VMP bytecode VMs or obfuscated WebAssembly signers, do NOT waste hours porting 20,000 lines of VM code by hand unless explicitly asked. Expose the live function directly inside the real page context as a local `127.0.0.1` HTTP RPC endpoint via `browser(action="rpc", op="expose", name="sign", expression="window._sign")`, then call `POST http://127.0.0.1:<port>/call/sign` (with the returned `X-OpenLumind-Token` header) from external scrapers or fuzzers at millisecond speed.
   - **Local Bundle Override:** Deobfuscate or instrument a JS/Wasm bundle in the workspace, then serve it live over the real origin with `browser(action="route", pattern="*/app.*.js", path="<abs_modified_file>")` or inject custom upstream headers via `requestHeaders`.

2. **Protocol Capture, Agentless SSL Memory Tap, Blind Dissection, Live Tamper & Blueprints (`capture` + `http_request`):**
   - **Zero-loss MITM, Target JWT Inspection & Auto-Pinned Handshakes:** `capture(action="start", mode="isolated_browser")` captures HTTP/HTTPS + bidirectional WebSocket frames into `.openlumind/captures/`, pins critical login/`Set-Cookie`/handshake flows against ring-buffer eviction, and exposes cleartext signing headers (`x-sign`, `x-nonce`, `x-csrf-token`). Pass `inspect_target=true` on `capture(action="flows")` to view decoded target JWT privilege claims (`role`, `is_admin`, `scope`, `sigLen`) and cookie structures.
   - **Agentless In-Memory SSL Tap (`ssl_tap`):** When desktop clients or mobile apps enforce SSL Pinning, static BoringSSL, Windows SChannel, Go `crypto/tls`, HTTP/2, or custom binary TCP over TLS and ignore proxies, call `capture(action="ssl_tap", target="<proc_or_pkg>", usb=true/false)` to unpin TLS and hook `SSL_read`/`SSL_write`, Windows `EncryptMessage`/`DecryptMessage`, and Go `crypto/tls.(*Conn)` in memory via Frida — plaintext HTTP/1.x, HTTP/2 frames, and binary Protobuf frames stream straight into `capture(action="flows")`.
   - **Non-blocking Native/Java Function Probe & Native RPC Signing Bridge (`frida_probe` / `frida_rpc` & `scripts/native_rpc_bridge.py`):** When signing or custom encryption happens *before* `SSL_write` and pausing with a debugger trips heartbeat/anti-debug checks, call `capture(action="frida_probe", target="<proc_or_pkg>", hooks=["libsign.so!0x42a0", "aob:libsign.so!55 48 89 E5 ?? ??", "AES_cbc_encrypt", "Java:com.app.SignUtil.sign"])` to capture live arguments (auto-hexdumped pointers/strings), return values, and backtraces without pausing the process (`op="hits"` reads captured calls; `aob:`/`pattern:` hooks stripped functions by wildcard signature across builds). For white-box AES or heavily obfuscated native/JNI signers inside a running app, expose the live in-memory function directly on `127.0.0.1` via `capture(action="frida_rpc", op="expose", target="<proc_or_pkg>", exports={"sign": {"module": "libsign.so", "offset": "0x42a0", "pattern": "55 48 89 E5 ?? ??", "argTypes": ["utf8", "int"], "retType": "utf8"}})` and invoke it via `op="call"` or local HTTP POST. When you hold a **standalone extracted `.dylib` / `.so` / `.dll`** with no running host process (or no Frida CLI), load and serve it directly via `python3 "${CLAUDE_SKILL_DIR}/scripts/native_rpc_bridge.py" ./libsign.dylib --spec '{"sign":{"symbol":"compute_sign","args":["utf8","u32","outbuf:128"],"ret":"i32"}}'` (supports both exported symbols and stripped RVA offsets, `outbuf:<N>` pointer write-back, and `X-OpenLumind-Token` localhost auth).
   - **Live MITM Tampering Rules (`rules`):** Call `capture(action="rules", rules=[{"match": "*/api/license*", "resp_replace": {"\"valid\":false": "\"valid\":true"}}])` to hot-reload request/response/WebSocket rewrites and mocks without restarting `mitmdump`.
   - **Multi-packet Diff & Full-Session Lineage:** Trigger an action twice, then call `capture(action="diff", id=12, compare_id=15)` to classify every header/query/JSON/Protobuf field into **constant**, **dynamic** (candidate signature / timestamp / nonce), or **sourced from an earlier response** (auto-tracing pinned login/bootstrap responses).
   - **Schema-less Binary Dissection:** `capture(action="dissect", id=12)` or `file_path="..."` peels gzip/zstd/zlib/deflate, identifies binary magic headers, extracts notable ASCII strings, and decodes nested Protobuf wire trees, gRPC frames, or MessagePack without `.proto` files.
   - **1-Click Scraper Export & Reusable Protocol Blueprints:** `capture(action="export", id=12, format="python")` generates a ready-to-run `curl_cffi` script (`impersonate="chrome"`); `capture(action="blueprint", id="10,12", rpc_note="...")` saves a secret-free `.openlumind/protocols/<host>.blueprint.md` card.

3. **Zero-Dependency Pure-Rust Binary Signatures, Micro-Emulator, Live Native Memory Engine & DAP (`debug_control` / `machine`):**
   - **Malware & Untrusted Sample Safety Gate (Zero Host Detonation):** Before launching any unknown executable, cracked loader, or suspected trojan/virus, ALWAYS run `machine(action="triage", path="<target>")` first. If the sample is flagged `malicious` or `suspicious` (or you are dissecting real malware), **NEVER** spawn it uncontained on the user's host via `debug_control(action="launch")` or shell execution — use the zero-execution static actions below, Headless Ghidra MCP, and `read_skill(name="cyber-defense")`.
   - **Zero-Execution 3-Tier Resilient Signatures, Stack-String Micro-Emulation & Stripped BinDiff (No CheatEngine / x64dbg / objdump needed):**
     - `debug_control(action="sig_gen", path="./app_v1", target="verify_sign")` (or `machine(action="sig_gen", ...)`): auto-wildcards relocatable RIP/ADRP displacements & branch offsets on exact x86_64/ARM64 instruction boundaries, verifies binary-wide uniqueness, and emits a **register-normalized opcode+struct-offset skeleton** resilient to compiler register reallocation.
     - `debug_control(action="sig_scan", path="./app_v2", pattern="55 48 89 E5 48 8D 0D ?? ?? ?? ??", skeleton="...")`: locates functions across builds and auto-resolves `RIP+disp32` / `ADRP+ADD` global table pointers & strings.
     - `debug_control(action="micro_emulate", path="./app", target="0x14a0", max_steps=256)`: runs an isolated virtual-stack micro-emulator to materialize byte-assembled stack strings and XOR-unmasked constants without executing the binary.
     - `debug_control(action="bindiff", path="./app_v1", compare_path="./app_v2_stripped", target="verify_sign")`: migrates function RVAs onto stripped binaries via 4D string/constant/CFG/skeleton matching.
   - **OS-Native Breakpoint-Free Live-Process Memory Engine (`pid` via Mach VM / `process_vm_readv` / Win32 API):**
     - **Algebraic Anti-XOR / Anti-Scale Memory Blind Scan:** `debug_control(action="invariant_snapshot", pid=1234, observed_value=100)` → trigger change → `debug_control(action="invariant_diff", pid=1234, observed_value=75)` cracks static/session XOR-encrypted (`(c1^c2)==(p1^p2)`), affine-scaled (`val*scale+bias`), and byte-swapped slots in 2 snapshots without breakpoints, inferring the exact `xor_key` / `scale` / `bias` for `action="write_mem"`.
     - **1-Second Reverse Pointer-Graph BFS & VTable Dissector:** `debug_control(action="pointer_scan", pid=1234, address="0x600001428")` recovers permanent `[module+0xRVA] -> +0x18 -> +0x28` static pointer chains; `action="struct_dissect"` reveals C++/Rust `vtable` method tables, C-strings, and numeric fields.
     - **Zero-Breakpoint AES Master-Key Extraction & Disk-vs-RAM Unpacker:** `debug_control(action="crypto_key_scan", pid=1234)` mathematically verifies Rijndael round-key schedules in RAM to recover raw 16B/32B AES-128/256 master keys; `action="unpack_diff"` (with optional `dump_path="re-out/unpacked.bin"`) pinpoints and dumps self-decrypted packer code pages.
     - **W^X Instruction-Boundary Atomic Hot-Patching:** `debug_control(action="patch_code", pid=1234, address="0x100003f20", patch_preset="ret_true")` pads variable-length x86_64/ARM64 instructions safely, flushes I-Cache, and supports 1-call transactional rollback via `action="restore_patch"`.
   - **Stripped & Unstripped DAP Debugging:** `debug_control(action="set_breakpoints", symbols=["main", "AES_decrypt"], addresses=["0x100003f20"])` → `action="launch"` (`lldb` / `python` / `node` / `go`) → `action="memory"` / `variables` / `evaluate` / `step` / `terminate`.

4. **Android / Mobile & Desktop Apps (`mobile` + `app`):**
   - `mobile(action="pull", package="com.target.app")` pulls installed APKs into `.openlumind/mobile-dump/`; `mobile(action="forward", port=8080, remote_port=<capture_port>, reverse=true)` tunnels device traffic into `capture`.
   - Electron / CEF / WebView2 desktop apps attach directly via `browser(action="attach", app="...")`; native GUI apps run in the background via `app` without stealing focus.

---

## Step 3: Known-Vector Offline Self-Check & Artifact Discipline

- **Zero-request local known-vector verification BEFORE hitting live servers:** Whenever you have a captured flow (`id=12`) carrying a real signature (`x-sign`, `sign`, body cipher), NEVER blind-fire unverified signing guesses against the live server (which risks account bans and rate limits). Validate your recovered script offline against the exact captured inputs first via `capture(action="verify_sign", id=12, header="x-sign", actual="<computed_output>")` (or pass `command="python3 sign.py"`): only send live traffic after byte-for-byte parity is confirmed locally.
- **Prove every recovered key, struct, or algorithm by running code:** Write a short verification script against real captured ciphertexts / binary files and confirm exact decryption or valid server `200 OK` acceptance — never stop at an unverified hypothesis.
- **Keep artifacts inside the workspace** (`re-out/`, `.openlumind/captures/`, `.openlumind/protocols/`), never dump full disassembly into chat, and clean up temporary scratch scripts before finishing.

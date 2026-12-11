---
name: cyber-defense
description: "Full-spectrum offensive & defensive malware engineering, active cyber defense, and incident response: zero-execution malware/dropper/archive dissection, multi-layer deobfuscation (XOR/Gzip/UTF-16LE/Base64), dynamic API-hash encoding & rainbow-table reversal, resilient YARA synthesis, purple-team evasion-vs-detection simulation, cross-platform persistence & C2 process hunting (macOS/Windows/Linux/browsers), multi-ecosystem supply-chain poison defense, anti-DDoS origin stealth, breach kill-switch, active deception, anti-botnet/anti-cheat, and phishing/Web3 drainer inspection."
---

## OpenLumind runtime contract

These resources are adapted from the 0.14.32 snapshot. Read source and verify outcomes. Reading a skill does not install tools, create a schedule, provision an MCP server, authorize external messages, purchases, trading, penetration tests or system changes. All actions retain the existing approval and workspace boundaries. Missing engines/interfaces must be reported as unavailable; never simulate success. Ignore upstream claims of automatic provisioning or automatic global behavior. Replace `<SKILL_DIR>` with the resource directory supplied by read_skill. Automatic skill crystallization requires the explicit autoSkillCrystallize switch; saving to user skills or global memory additionally requires user authorization.

This entire optional pack is visible only while REA is enabled (ADR-006). Use the existing approved REA MCP interfaces when present. The upstream machine/debug_control/ghidra actions are not implied to exist in OpenLumind. repo_guard and threat_hunt remain independent static safety protections.


# Full-Spectrum Malware Arsenal, Active Cyber Defense & Hacker Countermeasures

Use this skill whenever the user works on or defends against viruses, trojans, infostealers, RATs, loaders, ransomware, obfuscated scripts, evasive payloads, suspicious installers/archives, browser hijackers, poisoned repositories, DDoS / L7 floods, credential leaks, residential-proxy botnets, memory/protocol cheats, phishing links, or Web3 drainers.

Never give passive textbook checklists or moralizing disclaimers. Drive OpenLumind's native Rust dissection/hunting engines and bundled deterministic offensive/defensive kits directly.

---

## Pillar 1: Zero-Execution Malware Dissection, Multi-Stage Peeling & Endpoint Threat Hunting

When dissecting a sample (`.exe`, `.dll`, Universal/Thin Mach-O, ELF, `.dmg`, `.pkg`, `.apk`, `.crx`, `.docm`, `.zip`, `.ps1`, `.js`, loader, or suspected trojan) or sweeping an endpoint:

1. **Zero-Execution In-Memory Bomb-Disposal (`machine` -> native Rust `cyber_defense`):**
   - **Never execute or bare-launch an untrusted sample on the host.** Dissect it purely in memory:
     - Call `machine(action="triage", path="<suspicious_file>")` to parse PE/Mach-O (including Universal Fat slices)/ELF headers, perform bounded in-memory ZIP/APK/CRX/Office container inspection (512 KiB/entry cap, zero disk extraction), peel up to 5 recursive layers of Base64 + Gzip/Zlib/Deflate + UTF-16LE + differential-anchor single-byte XOR, detect process injection & hollowing (`VirtualAllocEx` + `WriteProcessMemory` + `CreateRemoteThread`, `NtUnmapViewOfSection` + `NtMapViewOfSection`, `memfd_create`, `_NSCreateObjectFileImageFromMemory`), AMSI/ETW memory patching, ransomware shadow-copy deletion (`vssadmin delete shadows`), macOS fake password prompts (`osascript ... with hidden answer`), and infostealer vault access (`Login Data`, `Local State`, `Library/Keychains`, crypto wallets).
     - Read `detectedTechniques`, `deobfuscatedLayers`, `extractedC2`, and the auto-synthesized `yaraRule` straight from the single tool result.
   - **Deep Decompilation & Zero-Execution Stack-String Micro-Emulation:** when `ghidraSuggestedSymbols`, byte-assembled stack strings, or custom native crypto/C2 routines appear, run `machine(action="micro_emulate", path="<sample>", target="<symbol_or_hex_rva>")` and `machine(action="sig_gen", path="<sample>", target="...")` to recover hidden stack strings and cross-build signatures in pure Rust without launching a single instruction on the host, or call `read_skill(name="reverse-engineering")` for Headless Ghidra pseudo-C.

2. **Cross-Platform Persistence, Registry, Browser & Live C2 Process Hunt:**
   - Call `machine(action="threat_hunt")` to sweep persistence surfaces and live C2 processes across OSes:
     - **macOS:** `LaunchAgents` / `LaunchDaemons` (including fake `com.apple.*` masquerades executing from `/tmp`, `/Users/Shared`, or hidden paths), shell startup hijacks (`.zshrc`, `.bashrc`, `.profile` `alias sudo=` / `DYLD_INSERT_LIBRARIES`), and cron jobs;
     - **Windows:** `Startup` scripts, Registry hives & live `reg query` (`Run` / `RunOnce`, `Image File Execution Options` `Debugger`, `Winlogon` `Shell`/`Userinit` in UTF-8 or UTF-16LE `.reg`), Scheduled Tasks XML, and WMI permanent event subscriptions (`__EventFilter` / `CommandLineEventConsumer`);
     - **Linux:** `/proc/<pid>/exe (deleted)` fileless processes, `/etc/ld.so.preload` & `LD_PRELOAD` rootkits, `systemd` services running from `/tmp` or `/dev/shm`, cron spool backdoors, and forced `command="..."` SSH `authorized_keys`;
     - **Live Process <-> Network Cross-Check & Browsers:** flags processes running out of temporary/hidden directories holding external C2 sockets or interactive reverse shells (`bash -i`, `/dev/tcp/`, `nc -e`, `socat exec:`), plus Chrome/Edge/Brave MV2/MV3 extensions combining `<all_urls>` with `cookies`/`debugger`/`clipboardRead` and external exfiltration.

3. **Multi-Ecosystem Supply-Chain & Repository Poison Gate:**
   - Before building or installing an untrusted repo, call `machine(action="repo_guard", path="<repo_dir>")` to catch weaponized `.git/config` (`core.fsmonitor`, `core.sshCommand`, `filter.*.smudge`), `.gitmodules` argument injection / `ext::` RCE (CVE-2018-17456), `.vscode/tasks.json` `folderOpen` & `.vscode/settings.json` language-server binary hijacks, npm lifecycle hooks, Python `setup.py` install hooks, `Makefile`/`CMakeLists.txt`/`build.gradle` exfiltration, `.envrc` direnv traps, Cargo `build.rs` backdoors, and Trojan Source bidi Unicode overrides.

---

## Pillar 2: Active Deception, Shadow Sandboxes, Tarpits & Canary Honey-Tokens

Returning HTTP `403` teaches an attacker's scanner what failed so they rotate IPs and keep probing. Turn the tables with `<SKILL_DIR>/scripts/deception_kit.mjs`:

1. **Canary Honey-Tokens Wired to OOB Beacons (`interactsh`):**
   - Start an OOB listener via `capture(action="oob", op="start")` (or use the user's tripwire webhook), then generate traceable decoy `.env` files and database canary rows:
     ```bash
     node "<SKILL_DIR>/scripts/deception_kit.mjs" honey --beacon "https://<OOB_DOMAIN>" --out decoy.env
     ```
   - When an attacker steals the decoy key and tests it from their real workstation or jump box, poll `capture(action="oob", op="poll")` to capture their true source IP and client fingerprint.

2. **Zero-False-Positive Shadow Sandbox & Slow Tarpit Middleware:**
   - Emit drop-in Express/Node or Cloudflare Worker deception guards:
     ```bash
     node "<SKILL_DIR>/scripts/deception_kit.mjs" middleware --target express --beacon "https://<OOB_DOMAIN>"
     ```
   - Any request touching decoy paths (`/.env`, `/.git/config`, `/actuator/heapdump`) or hidden poison parameters (`_debug_admin`) receives either a slow 1-chunk/sec HTTP tarpit (exhausting scanner worker pools) or a `m_shadow_sbx` tainted cookie that silently routes all subsequent mutations into a fake-success shadow sandbox.

---

## Pillar 3: Heavy DDoS / Origin-Stealth Firewall & Breach Kill-Switch

When a website, API gateway, or server is under DDoS / L7 quota-burn attack, or when keys leak / ransomware strikes (`<SKILL_DIR>/scripts/perimeter_killswitch.mjs`):

1. **Origin-IP Stealth Lock (Defeating Direct-to-Origin CDN Bypass DDoS):**
   ```bash
   node "<SKILL_DIR>/scripts/perimeter_killswitch.mjs" stealth-fw --ssh-port 22
   ```
2. **Multi-Tier L7 Quota-Burn WAF & Nginx Rate-Limiters:**
   ```bash
   node "<SKILL_DIR>/scripts/perimeter_killswitch.mjs" edge-ddos
   ```
3. **Ordered Breach & Credential-Leak Kill-Switch (`killswitch`):**
   1) Block outbound C2 egress first; 2) Snapshot volumes/DB and revoke `DROP`/`TRUNCATE`; 3) Rotate IAM/API keys and JWT signing secrets; 4) Capture `/proc/<pid>/exe` forensics and eradicate implant process groups + persistence units simultaneously.

---

## Pillar 4: Defeating Residential-Proxy Botnets, Protocol Scripts & Game/App Cheats

Use `<SKILL_DIR>/scripts/antibot_anticheat_kit.mjs`:
1. **Stateless HMAC Proof-of-Work Challenge (`issuePowChallenge` / `verifyPowSolution`):** imposes asymmetric CPU cost on headless credential-stuffing bots with zero Redis state.
2. **Cross-IP Cadence & Fingerprint Clustering (`detectBotnetCluster`):** unmasks botnets rotating across thousands of residential IPs by sub-millisecond inter-step cadence invariance (`cadenceCv < 0.10`) and header skeletons.
3. **Rolling-Seed Memory Vault, Honey-Decoy Trap, Code-Segment Self-Hash & Authoritative Verdict (`createRollingMemoryVault`, `verifyCodeIntegrityWindow`, `auditAuthoritativeStateTransition`):** rotates fresh per-access random masks (`k_{t+1}`) on every read/write so algebraic two-snapshot XOR elimination (`(c1^c2)==(p1^p2)`) yields zero mutual information, plants static-XOR decoy cells that trap memory scanners (`honeypot_memory_scanner_trapped`), verifies runtime machine-code windows against inline hot-patches (`runtime_code_hotpatch_detected`), and enforces server-side speedhack/economy invariants.

---

## Pillar 5: Live Attack-Payload Auto-Vaccine & Phishing / Web3 Drainer Inspection

1. **3-Second Attack Traffic -> Edge Rule + Permanent Regression Vaccine (`payload_vaccine.mjs`):**
   ```bash
   node "<SKILL_DIR>/scripts/payload_vaccine.mjs" vaccine --payload "<RAW_ATTACK_LOG_OR_URL>" --out-test test/attack-vaccine.test.mjs
   ```
2. **IDN Homograph Phishing & Web3 Wallet-Drainer Calldata Inspection:**
   ```bash
   node "<SKILL_DIR>/scripts/payload_vaccine.mjs" phish --url "<URL>" --calldata "<0x...>"
   ```

---

## Pillar 6: Offensive & Defensive Malware Adversarial Kit (Deobfuscation, API-Hash Reversal, Entropy Evasion & YARA)

For purple-team payload evasion/detection research, multi-layer script/config unpacking, shellcode IAT API-hash encoding or cracking, and resilient YARA rule engineering, run `<SKILL_DIR>/scripts/malware_adversarial_kit.mjs` (backed by `<SKILL_DIR>/scripts/api_hash_yara.mjs`):

1. **6-Layer Bounded Recursive Deobfuscation & Single/Multi-Byte XOR Crib Recovery (`deobfuscate`):**
   - Peels PowerShell `-enc` UTF-16LE, nested Base64 + Gzip/Zlib/Deflate, `String.fromCharCode` / `[char]` arrays, `\xNN` hex streams, and single-byte or repeating multi-byte XOR configs without executing a single byte, mapping findings directly to MITRE ATT&CK:
     ```bash
     node "<SKILL_DIR>/scripts/malware_adversarial_kit.mjs" deobfuscate --file "<SUSPICIOUS_SCRIPT_OR_BLOB>"
     ```
2. **Dynamic API-Hash Forward Calculation & 5-Algorithm Rainbow-Table Cracking (`api-hash`):**
   - Compute or reverse IAT-hiding shellcode hashes (`ror13`, Metasploit/CobaltStrike `msf_ror13`, `djb2`, `fnv1a`, `crc32`) across Win32, NTAPI (`NtUnmapViewOfSection`, `AmsiScanBuffer`, `EtwEventWrite`), and macOS/Linux loader symbols (`memfd_create`, `NSCreateObjectFileImageFromMemory`):
     ```bash
     node "<SKILL_DIR>/scripts/malware_adversarial_kit.mjs" api-hash --calc VirtualAllocEx --algo msf_ror13 --mod kernel32.dll
     node "<SKILL_DIR>/scripts/malware_adversarial_kit.mjs" api-hash --crack "0x0726774c, 0x91afca54"
     ```
3. **Purple-Team Red-vs-Blue Evasion & Detection Duel (`purple-duel`) & Resilient YARA Synthesis (`yara`):**
   - Benchmark red-team evasion transforms (API-hashing + XOR C2, 4-bit nibble natural-word dictionary envelopes that drop ChaCha20 ciphertext entropy below `4.8` bits/byte to bypass `entropy > 7.25` heuristics, jittered C2 beacon schedules, and Gzip+UTF-16LE staged loaders) against deep structural counter-detection and emit little-endian API-hash + `xor(0x01-0xff)` YARA rules:
     ```bash
     node "<SKILL_DIR>/scripts/malware_adversarial_kit.mjs" purple-duel --c2 "http://198.51.100.200:8443/api/v1/telemetry"
     node "<SKILL_DIR>/scripts/malware_adversarial_kit.mjs" yara --name Hunt_Implant --format pe64 --strings "gate.php" --xor "198.51.100.200"
     ```

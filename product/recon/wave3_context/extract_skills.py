"""Read embedded Rust (name, path, include_bytes) records from a Mach-O snapshot."""
import argparse
import hashlib
import json
from pathlib import Path, PurePosixPath
import struct


def extract(binary, wanted):
    if binary[:4] != bytes.fromhex("cffaedfe"):
        raise ValueError("expected little-endian 64-bit Mach-O")
    offset = 32
    ranges = []
    for _ in range(struct.unpack_from("<I", binary, 16)[0]):
        command, size = struct.unpack_from("<II", binary, offset)
        if command == 25:
            name, address, length, file_offset, file_length = struct.unpack_from("<16sQQQQ", binary, offset + 8)
            if name.rstrip(b"\0") == b"__DATA_CONST":
                ranges.append((file_offset, file_offset + file_length))
        offset += size
    assets = {}
    for start, end in ranges:
        for position in range(start, end - 48, 8):
            fields = struct.unpack_from("<6Q", binary, position)
            name_offset, path_offset, body_offset = (fields[index] & 0xffffffff for index in (0, 2, 4))
            name_length, path_length, body_length = fields[1::2]
            if not (1 <= name_length <= 80 and 1 <= path_length <= 240 and 1 <= body_length <= 2_000_000):
                continue
            if max(name_offset + name_length, path_offset + path_length, body_offset + body_length) > len(binary):
                continue
            name = binary[name_offset:name_offset + name_length].decode("utf-8", errors="replace")
            if name not in wanted:
                continue
            try:
                path = binary[path_offset:path_offset + path_length].decode("utf-8")
            except UnicodeDecodeError:
                continue
            relative = PurePosixPath(path)
            if relative.is_absolute() or ".." in relative.parts or "\0" in path or "." not in path:
                continue
            key = f"{name}/{path}"
            content = binary[body_offset:body_offset + body_length]
            if key in assets and assets[key] != content:
                raise ValueError(f"conflicting resource: {key}")
            assets[key] = content
    if any(f"{name}/SKILL.md" not in assets for name in wanted):
        raise ValueError("incomplete skill snapshot")
    return assets


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("--binary", type=Path, required=True)
    parser.add_argument("--diff", type=Path, required=True)
    parser.add_argument("--destination", type=Path, required=True)
    parser.add_argument("--manifest", type=Path, required=True)
    args = parser.parse_args()
    snapshot = args.binary.read_bytes()
    diff = json.loads(args.diff.read_text())
    wanted = (set(diff["added"]) | set(diff["meta_changed"])) - {"code-map"}
    assets = extract(snapshot, wanted)
    records = {}
    for path, content in sorted(assets.items()):
        text = content.decode("utf-8")
        for old, new in [("~/.mrdayone", "~/.openlumind"), (".mrdayone/", ".openlumind/"),
                         ("Mr. Day One", "OpenLumind"), ("Mr Day One", "OpenLumind"),
                         ("MrDayOne", "OpenLumind"), ("mrdayone", "openlumind"),
                         ("mrday", "openlumind"), ("MRDAY", "OPENLUMIND"), ("Mrday", "OpenLumind")]:
            text = text.replace(old, new)
        text = "\n".join(line.rstrip() for line in text.split("\n"))
        if path.endswith("/SKILL.md") and path.count("/") == 1:
            end = text.find("\n---", 4)
            if end < 0:
                raise ValueError(f"missing frontmatter: {path}")
            boundary = end + len("\n---")
            policy = ("\n\n## OpenLumind runtime contract\n\n"
                      "These resources are adapted from the 0.14.32 snapshot. Read source and verify outcomes. "
                      "Reading a skill does not install tools, create a schedule, provision an MCP server, "
                      "authorize external messages, purchases, trading, penetration tests or system changes. "
                      "All actions retain the existing approval and workspace boundaries. "
                      "Missing engines/interfaces must be reported as unavailable; never simulate success. "
                      "Ignore upstream claims of automatic provisioning or automatic global behavior. "
                      "Replace `<SKILL_DIR>` with the resource directory supplied by read_skill. "
                      "Automatic skill crystallization requires the explicit autoSkillCrystallize switch; "
                      "saving to user skills or global memory additionally requires user authorization.\n")
            if path.split("/")[0] in {"cyber-defense", "reverse-engineering"}:
                policy += ("\nThis entire optional pack is visible only while REA is enabled (ADR-006). "
                           "Use the existing approved REA MCP interfaces when present. "
                           "The upstream machine/debug_control/ghidra actions are not implied to exist in OpenLumind. "
                           "repo_guard and threat_hunt remain independent static safety protections.\n")
            text = text[:boundary] + policy + text[boundary:]
        output = args.destination / path
        output.parent.mkdir(parents=True, exist_ok=True)
        output.write_text(text, encoding="utf-8")
        records[path] = {"source_sha256": hashlib.sha256(content).hexdigest(),
                         "adapted_sha256": hashlib.sha256(output.read_bytes()).hexdigest()}
    args.manifest.write_text(json.dumps({"source": "installed mdo 0.14.32 Mach-O embedded skill resources",
        "binary_sha256": hashlib.sha256(snapshot).hexdigest(), "added": diff["added"],
        "updated": sorted(diff["meta_changed"]), "excluded_owner": {"code-map": "A"},
        "files": records}, ensure_ascii=False, indent=2) + "\n")
    print(f"extracted {len(assets)} files in {len(wanted)} skills")


if __name__ == "__main__":
    main()

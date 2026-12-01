#!/usr/bin/env python3
"""从已安装的 Mr. Day One 客户端二进制里抽取权威技能清单（frontmatter name+description）。

为什么：0.14.31 把技能 **bundle 进二进制**（bundled_skills.rs），不是云端下发。产品
`product/local_brain_gateway/bundled_skills/` 目前只接了 71 个（来自外部资产库的策展子集）。
本脚本重跑一次抽取，确认「到底有多少真技能」——名与 description 都在每个 SKILL.md 的
`---\\nname:...\\ndescription:...` frontmatter 里，逐个可抠。

注意：这里**只抽名字+description**（干净、可校验）。技能正文与 references 在二进制里
是「SKILL.md + references + license」交织的拼接块，逐篇切分易带噪声，全量正文导出是
独立的、需要单独评估质量的任务，不在这里糊。

用法：
  python3 product/scripts/audit_client_skills.py [--bin PATH] [--json OUT]
默认二进制：/Applications/Mr. Day One.app/Contents/MacOS/Mr. Day One
"""
from __future__ import annotations

import argparse
import json
import pathlib
import re
import sys

DEFAULT_BIN = "/Applications/Mr. Day One.app/Contents/MacOS/Mr. Day One"
# 每个 SKILL.md 以 frontmatter 开头：---\nname: <slug>\ndescription: ...
_FM = re.compile(rb"---\s*\nname:\s*([a-z0-9][a-z0-9-]{1,60})\s*\ndescription:\s*([^\n]{0,2000})")


def extract(bin_path: pathlib.Path) -> list[dict]:
    data = bin_path.read_bytes()
    out = []
    seen = set()
    for m in _FM.finditer(data):
        name = m.group(1).decode("ascii", "ignore")
        if name in seen:
            continue
        seen.add(name)
        desc = m.group(2).decode("utf-8", "ignore").strip()
        out.append({"name": name, "description": desc})
    return out


def main() -> int:
    ap = argparse.ArgumentParser()
    ap.add_argument("--bin", default=DEFAULT_BIN)
    ap.add_argument("--json", default="")
    args = ap.parse_args()
    p = pathlib.Path(args.bin)
    if not p.is_file():
        print(f"!! 二进制不存在: {p}", file=sys.stderr)
        return 2
    skills = extract(p)
    print(f"binary: {p}")
    print(f"unique skills: {len(skills)}")
    if args.json:
        outp = pathlib.Path(args.json)
        outp.parent.mkdir(parents=True, exist_ok=True)
        outp.write_text(json.dumps({"source": str(p), "count": len(skills), "skills": skills},
                                   ensure_ascii=False, indent=2) + "\n", encoding="utf-8")
        print(f"wrote {outp}")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())

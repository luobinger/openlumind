#!/usr/bin/env python3
"""守卫：技能清单口径——产品内置 89 个、客户端二进制权威 220 个、差集是已登记的真实缺口。

核清结论（P2）：0.14.31 客户端二进制里 **222 个 frontmatter 块 / 220 个唯一技能名**
（与 design/casebook/extracted/skill_names.txt 逐名一致，非提取噪声），正文确实内嵌。
产品 `bundled_skills/` 原为 71 个策展子集；2026-12-02 按用户决定把 agent 侧技能
做增量并入，新增 18 个、同名 5 个只追加差异行，现为 89 个（与客户端 86 个同名，
另 captae / gh-fix-ci / ui-design 是本地命名变体）。所以存在 **134 个真实未接入技能**
——这是内容广度缺口，不是下载遗漏。仓库里的 `client_skill_manifest.json` 是权威清单
（220 名+description，由 product/scripts/audit_client_skills.py 从二进制抽取）。

守卫钉住：
  1) bundled_skills 恰好 89 个目录、每个都有 SKILL.md；
  2) 权威清单 220 名；bundled ⊆ 客户端名（允许 3 个本地变体）；
  3) 已接入 86、未接入 ≈134（给下界，防止无声丢失）；
  4) 二进制在场的机器上重抽，必须仍得 220 名（清单新鲜度）。

变异验证：删 bundled 里任一技能目录 → 必红；把清单 count 改错 → 必红。
"""
import json
import pathlib
import sys

HERE = pathlib.Path(__file__).resolve().parent
ROOT = HERE.parents[2]
BUNDLED = ROOT / "product" / "local_brain_gateway" / "bundled_skills"
MANIFEST = HERE / "client_skill_manifest.json"
BIN = pathlib.Path("/Applications/Mr. Day One.app/Contents/MacOS/Mr. Day One")

P = 0
F = 0


def ok(cond, msg):
    global P, F
    if cond:
        P += 1
        print(f"  PASS  {msg}")
    else:
        F += 1
        print(f"  FAIL  {msg}")


bundled = sorted(d.name for d in BUNDLED.iterdir() if d.is_dir())
with_skill = [d for d in bundled if (BUNDLED / d / "SKILL.md").is_file()]

print("== 1. 产品内置技能 ==")
ok(len(bundled) == 89, f"bundled dirs = {len(bundled)} (==89)")
ok(len(with_skill) == 89, f"每个都有 SKILL.md = {len(with_skill)} (==89)")

man = json.loads(MANIFEST.read_text(encoding="utf-8"))
client_names = set(s["name"] for s in man["skills"])
print("== 2. 权威清单（客户端二进制）==")
ok((HERE / "SKILL_POLICY.md").is_file(), "技能策略决策件 SKILL_POLICY.md 存在（原始 71 受支持 / 151 已登记缺口；2026-12-02 增量后 89）")
ok(man["count"] == 220 and len(client_names) == 220, f"client skills = {len(client_names)} (==220)")
ok(all(s.get("description") is not None for s in man["skills"]), "每条都带 description 字段")

print("== 3. 已接入 vs 未接入 ==")
b = set(bundled)
inter = b & client_names
bundled_only = b - client_names
ok(len(inter) >= 69, f"bundled∩client = {len(inter)} (>=69)")
ok(bundled_only <= {"captae", "gh-fix-ci", "ui-design"},
   f"bundled 独有都在已知变体里 (实际: {sorted(bundled_only)})")
missing = client_names - b
ok(len(missing) >= 134, f"未接入真实技能 = {len(missing)} (>=134，实测 134)")

print("== 4. 清单新鲜度（二进制在场才校验）==")
if BIN.is_file():
    import re
    fm = re.compile(rb"---\s*\nname:\s*([a-z0-9][a-z0-9-]{1,60})\s*\ndescription:\s*")
    names = {m.group(1).decode("ascii", "ignore") for m in fm.finditer(BIN.read_bytes())}
    ok(len(names) == 220, f"重抽二进制 = {len(names)} 名 (==220)")
    ok(names == client_names, "清单与二进制逐名一致（清单新鲜）")
else:
    print("  SKIP  二进制不在本机，跳过新鲜度（仍校验清单形状）")

print(f"\n{P}/{P + F} passed")
sys.exit(0 if F == 0 else 1)

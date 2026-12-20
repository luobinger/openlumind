#!/usr/bin/env python3
"""守卫：随包知识目录里有内容却没有接进检索时，实际查询必须报错。"""
import pathlib
import sys

ROOT = pathlib.Path(__file__).resolve().parents[3]
KNOW = ROOT / "product" / "server" / "knowledge"
sys.path.insert(0, str(ROOT / "product" / "local_brain_gateway"))
import knowledge  # noqa: E402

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


print("== 1. 产品知识目录与索引 ==")
ok(KNOW.is_dir(), f"knowledge dir exists: {KNOW}")
idx = knowledge.KnowledgeIndex(str(KNOW))
required = {"backend-api", "database", "michael-design", "mrdayone", "office-excel", "office-ppt", "office-word"}
missing = sorted(required - set(idx.domains))
ok(not missing, f"产品必需域都被索引 (缺: {missing})")
ok(len(idx.domains) >= 26, f"indexed domains = {len(idx.domains)} (>=26)")

print("== 3. 关键新域物化到位 ==")
# Pin both variants that the shipped lookup uses. Local-only files excluded by
# Git do not count towards a checkout's product contract.
for lang in ("zh", "en"):
    path = KNOW / "mrdayone" / f"agent-modes.{lang}.md"
    ok(path.is_file(), f"knowledge document exists: {path.name}")
for dom in ("office-excel", "office-ppt", "office-word"):
    has = (KNOW / dom).is_dir() and any((KNOW / dom).glob("*.md"))
    ok(has, f"{dom} 目录 + md 存在")
ok((KNOW / "backend-api" / "delivery-red-lines.md").is_file(), "backend-api/delivery-red-lines.md 存在")

print("== 4. 检索真的命中新内容（不是只建了空索引）==")
cases = [
    ("backend delivery red lines", "backend-api", "delivery-red-lines"),
    ("ppt 模板 封面", "office-ppt", "office-ppt"),
    ("agent 模式 plan 批准", "mrdayone", None),  # topic 带 .zh/.en 后缀，只校验域
]
for q, dom, topic in cases:
    hits = idx.search(q, domain=dom, top_k=2)
    cond = bool(hits) and hits[0]["domain"] == dom and (topic is None or hits[0]["topic"].startswith(topic))
    ok(cond, f"'{q}' -> {hits[0]['domain']}/{hits[0]['topic']} score={hits[0]['score']}" if hits else f"'{q}' -> 无命中")

print("== 5. 自动注入排除新域（手册/模板不污染通用编码提示）==")
ok({"openlumind", "openlumind-design", "office-ppt", "penetration-testing", "reverse-engineering"}.issubset(knowledge.GENERAL_EXCLUDE),
   "GENERAL_EXCLUDE 含 openlumind/openlumind-design/office-*/攻击视角域")
gen = idx.search("agent modes plan approve", top_k=5, exclude=knowledge.GENERAL_EXCLUDE)
ok(all(h["domain"] not in knowledge.GENERAL_EXCLUDE for h in gen),
   f"通用检索不含被排除域 (top={[h['domain'] for h in gen][:3]})")
# 防守型问题不误召回攻击视角域
sec_gen = idx.search("怎么防 SQL 注入", top_k=5, exclude=knowledge.GENERAL_EXCLUDE)
ok(all(h["domain"] not in knowledge.GENERAL_EXCLUDE for h in sec_gen),
   "防守型查询不误召回 penetration-testing/reverse-engineering")
# 显式指定域仍可取到
mrd_hit = idx.search("agent modes plan approve", domain="mrdayone", top_k=1)
ok(bool(mrd_hit) and mrd_hit[0]["domain"] == "mrdayone", "显式 domain=mrdayone 仍可检索")
pentest_hit = idx.search("privilege escalation", domain="penetration-testing", top_k=1)
ok(bool(pentest_hit) and pentest_hit[0]["domain"] == "penetration-testing", "显式 domain=penetration-testing 仍可检索")

print("== 6. brain 默认知识目录指向 server/knowledge ==")
import brain  # noqa: E402
ok(pathlib.Path(brain.KNOWLEDGE_DIR).resolve() == KNOW.resolve(),
   f"brain.KNOWLEDGE_DIR = {brain.KNOWLEDGE_DIR}")

print(f"\n{P}/{P + F} passed")
sys.exit(0 if F == 0 else 1)

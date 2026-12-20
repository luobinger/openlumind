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
gen = idx.search("agent modes plan approve", top_k=5, exclude=idx.auto_exclude)
ok(all(h["domain"] not in idx.auto_exclude for h in gen),
   f"通用检索不含被排除域 (top={[h['domain'] for h in gen][:3]})")
# 防守型问题不误召回攻击视角域
sec_gen = idx.search("怎么防 SQL 注入", top_k=5, exclude=idx.auto_exclude)
ok(all(h["domain"] not in idx.auto_exclude for h in sec_gen),
   "防守型查询不误召回 penetration-testing/reverse-engineering")
# 显式指定域仍可取到
mrd_hit = idx.search("agent modes plan approve", domain="mrdayone", top_k=1)
ok(bool(mrd_hit) and mrd_hit[0]["domain"] == "mrdayone", "显式 domain=mrdayone 仍可检索")
pentest_hit = idx.search("privilege escalation", domain="penetration-testing", top_k=1)
ok(bool(pentest_hit) and pentest_hit[0]["domain"] == "penetration-testing", "显式 domain=penetration-testing 仍可检索")

print("== 6. 默认 Next 知识目录与显式历史兼容入口隔离 ==")
import os  # noqa: E402
import shutil  # noqa: E402
import subprocess  # noqa: E402
import tempfile  # noqa: E402

GATEWAY = ROOT / "product" / "local_brain_gateway"
NEXT_KNOW = GATEWAY / "next_resources" / "knowledge"
COMPAT_LAUNCHER = ROOT / "product" / "legacy-compat" / "gateway_profile.py"
base_env = {k: v for k, v in os.environ.items()
            if k not in ("OPENLUMIND_PROFILE", "PROMPTS_DIR", "KNOWLEDGE_DIR", "OPENLUMIND_PROMPTS_V3_DIR")}
base_env["PYTHONDONTWRITEBYTECODE"] = "1"

# 默认入口（无 PROFILE / KNOWLEDGE_DIR）：指向 next_resources/knowledge，真实域数量与检索可达性
default_probe = subprocess.run(
    [sys.executable, "-c",
     "import json, pathlib, sys; sys.path.insert(0, sys.argv[1]); "
     "import brain, knowledge; "
     "kd = pathlib.Path(brain.KNOWLEDGE_DIR).resolve(); "
     "idx = knowledge.KnowledgeIndex(str(kd)); "
     "hit = idx.search('backend delivery red lines', domain='backend-api', top_k=1); "
     "pt = idx.search('privilege escalation', domain='penetration-testing', top_k=1); "
     "gen = idx.search('agent modes plan approve', top_k=5, exclude=idx.auto_exclude); "
     "print(json.dumps({'dir': str(kd), 'domains': idx.domains, 'auto_exclude': sorted(idx.auto_exclude), "
     "'hit_domain': hit[0]['domain'] if hit else None, 'pt': pt[0]['domain'] if pt else None, "
     "'gen_clean': all(h['domain'] not in idx.auto_exclude for h in gen)}))",
     str(GATEWAY)],
    env=base_env, capture_output=True, text=True, timeout=30,
)
ok(default_probe.returncode == 0, f"default brain 启动成功 (rc={default_probe.returncode})")
if default_probe.returncode == 0:
    import json  # noqa: E402
    info = json.loads(default_probe.stdout.strip().splitlines()[-1])
    ok(pathlib.Path(info["dir"]).resolve() == NEXT_KNOW.resolve(),
       f"default brain.KNOWLEDGE_DIR = {info['dir']}")
    next_domains = set(info["domains"])
    ok(len(next_domains) == 22
       and {"backend-api", "database", "openlumind-design", "web-frontend"}.issubset(next_domains)
       and not ({idx.manual_dom, idx.design_dom} & next_domains),
       f"Next 独立知识域 = {len(next_domains)} (无历史域名)")
    ok(info["hit_domain"] == "backend-api" and info["pt"] == "penetration-testing" and info["gen_clean"],
       "Next 默认知识检索命中、攻击域显式可达且自动注入排除生效")
else:
    ok(False, "default brain.KNOWLEDGE_DIR skipped")
    ok(False, "Next 独立知识域 skipped")
    ok(False, "Next 默认知识检索 skipped")

# 显式历史兼容入口：指向 product/server/knowledge
compat_probe = subprocess.run(
    [sys.executable, str(COMPAT_LAUNCHER), "--gateway-dir", str(GATEWAY), "--exec",
     sys.executable, "-c",
     "import pathlib, sys; sys.path.insert(0, sys.argv[1]); import brain; "
     "print(pathlib.Path(brain.KNOWLEDGE_DIR).resolve())",
     str(GATEWAY)],
    env=base_env, capture_output=True, text=True, timeout=30,
)
ok(compat_probe.returncode == 0 and pathlib.Path(compat_probe.stdout.strip()).resolve() == KNOW.resolve(),
   f"compat launcher brain.KNOWLEDGE_DIR = {compat_probe.stdout.strip()}")

# 直接设 OPENLUMIND_PROFILE=legacy 且未给显式目录：必须 fail-closed
direct_legacy = subprocess.run(
    [sys.executable, "-c", "import sys; sys.path.insert(0, sys.argv[1]); import brain", str(GATEWAY)],
    env=dict(base_env, OPENLUMIND_PROFILE="legacy"),
    capture_output=True, text=True, timeout=30,
)
ok(direct_legacy.returncode != 0 and "KNOWLEDGE_DIR" in direct_legacy.stderr,
   "direct OPENLUMIND_PROFILE=legacy 缺显式目录时拒绝启动")

# 无历史目录（无 server/ 与兼容目录）时默认 Next 正常启动；缺失 next_resources/knowledge 时 fail-closed
with tempfile.TemporaryDirectory(prefix="openlumind-know-iso-") as tmp:
    iso_gw = pathlib.Path(tmp) / "local_brain_gateway"
    iso_gw.mkdir()
    for py in ("brain.py", "knowledge.py", "local_skills.py", "context_policy.py",
               "tool_policy.py", "code_map_bridge.py", "agent_health.py", "prompt_graph_v3.py",
               "prompt_fallbacks.py"):
        shutil.copy2(GATEWAY / py, iso_gw / py)
    shutil.copy2(GATEWAY / "zh_terms.json", iso_gw / "zh_terms.json")
    shutil.copytree(GATEWAY / "next_resources", iso_gw / "next_resources")
    iso_ok = subprocess.run(
        [sys.executable, "-c",
         "import pathlib, sys; sys.path.insert(0, sys.argv[1]); import brain, knowledge; "
         "idx = knowledge.KnowledgeIndex(str(brain.KNOWLEDGE_DIR)); "
         "assert pathlib.Path(brain.KNOWLEDGE_DIR).resolve() == (pathlib.Path(sys.argv[1]) / 'next_resources' / 'knowledge').resolve(); "
         "assert len(idx.domains) == 22; print('ISO-OK')",
         str(iso_gw)],
        cwd=tmp, env=base_env, capture_output=True, text=True, timeout=30,
    )
    ok(iso_ok.returncode == 0 and "ISO-OK" in iso_ok.stdout,
       "无历史目录时默认 Next 入口可正常启动并索引 22 域")
    shutil.rmtree(iso_gw / "next_resources" / "knowledge")
    iso_miss = subprocess.run(
        [sys.executable, "-c", "import sys; sys.path.insert(0, sys.argv[1]); import brain", str(iso_gw)],
        cwd=tmp, env=dict(base_env, OPENLUMIND_PROFILE="next"),
        capture_output=True, text=True, timeout=30,
    )
    ok(iso_miss.returncode != 0 and "knowledge directory" in iso_miss.stderr,
       "OPENLUMIND_PROFILE=next 缺失 next_resources/knowledge 时拒绝启动")

print(f"\n{P}/{P + F} passed")
sys.exit(0 if F == 0 else 1)

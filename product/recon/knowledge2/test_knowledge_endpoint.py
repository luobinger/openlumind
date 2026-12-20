#!/usr/bin/env python3
"""守卫：`/api/knowledge/search` 必须接真 BM25 索引，而不是回空的 GET 桩。

钉的缺陷形状：真实 0.14.31 客户端用 **POST** `{query,domain,top_k,corpus}` 调这个端点，
而 local_api 里它曾是一个只 `return {"results": []}` 的 **GET** 空桩——于是 knowledge_search
工具永远「无结果」，连既有语料都检索不到，还常因方法不匹配吃到 405。本测试用真 gateway
(TesClient) 打这个端点，断言：POST 有真命中、字段齐全(domain/topic/section/text/source)、
GET 别名同义、以及 mrdayone 命中带 official_docs 来源标签。

变异验证：把 local_api 的 POST handler 改回 `return {"results": []}` → 本测试必红。
"""
import json
import os
import pathlib
import subprocess
import sys
import tempfile

ROOT = pathlib.Path(__file__).resolve().parents[3]
PRODUCT = ROOT / "product"
GATEWAY = PRODUCT / "local_brain_gateway"
NEXT_KNOW = GATEWAY / "next_resources" / "knowledge"
LEGACY_KNOW = PRODUCT / "server" / "knowledge"
COMPAT_LAUNCHER = PRODUCT / "legacy-compat" / "gateway_profile.py"
sys.path.insert(0, str(GATEWAY))

# 确定性模型注册表（handler 会读；不 seed 会指向开发机真实 store）
seed = pathlib.Path(tempfile.mkdtemp(prefix="models.")) / "custom-models.json"
seed.write_text(json.dumps({"items": [
    {"id": "custom:one", "name": "grok/grok-4.7@500k", "reportedContext": 500000,
     "baseUrl": "http://127.0.0.1:8787", "protocol": "openai"},
], "active": "custom:one"}, ensure_ascii=False), encoding="utf-8")
os.environ["OPENLUMIND_MODELS_JSON"] = str(seed)
# 默认入口（Next 独立资源）：不设 PROFILE/KNOWLEDGE_DIR，钉住默认走 next_resources/knowledge。
for _k in ("OPENLUMIND_PROFILE", "PROMPTS_DIR", "KNOWLEDGE_DIR", "OPENLUMIND_PROMPTS_V3_DIR"):
    os.environ.pop(_k, None)

import brain  # noqa: E402
import gateway  # noqa: E402
from fastapi.testclient import TestClient  # noqa: E402

c = TestClient(gateway.app)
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


print("== 1. 默认 Next 入口 POST 契约（真实客户端形态）==")
ok(pathlib.Path(brain.KNOWLEDGE_DIR).resolve() == NEXT_KNOW.resolve(),
   f"default brain.KNOWLEDGE_DIR = {brain.KNOWLEDGE_DIR}")
r = c.post("/api/knowledge/search", json={"query": "backend delivery red lines",
                                          "domain": "backend-api", "top_k": 2})
ok(r.status_code == 200, f"POST 200 (got {r.status_code})")
d = r.json()
res = d.get("results") or []
ok(len(res) > 0, f"POST 有真命中 = {len(res)} 段（旧空桩会是 0）")
if res:
    h = res[0]
    ok(h.get("domain") == "backend-api", f"首条 domain={h.get('domain')}")
    ok(all(k in h for k in ("domain", "topic", "section", "text", "source")),
       f"字段齐全: {sorted(h)}")
    ok(h.get("source") == "curated", f"backend 来源标签={h.get('source')}")

print("== 2. 默认 Next 与历史知识域隔离 ==")
next_idx = brain.knowledge_index()
ok(len(next_idx.domains) == 22, f"Next 独立知识域数量 = {len(next_idx.domains)} (预期 22)")
r_iso = c.post("/api/knowledge/search", json={"query": "agent 模式 plan 批准", "domain": "mrdayone", "top_k": 2})
res_iso = r_iso.json().get("results") or []
ok(r_iso.status_code == 200
   and all(h.get("domain") != "mrdayone" and h.get("source") != "official_docs" for h in res_iso),
   "默认 Next 检索不包含历史手册域或 official_docs 标签")

print("== 3. 显式历史兼容入口命中带 official_docs 标签 ==")
base_env = {k: v for k, v in os.environ.items()
            if k not in ("OPENLUMIND_PROFILE", "PROMPTS_DIR", "KNOWLEDGE_DIR", "OPENLUMIND_PROMPTS_V3_DIR")}
base_env["PYTHONDONTWRITEBYTECODE"] = "1"
legacy_probe = subprocess.run(
    [sys.executable, str(COMPAT_LAUNCHER), "--gateway-dir", str(GATEWAY), "--exec",
     sys.executable, "-c",
     "import json, pathlib, sys; sys.path.insert(0, sys.argv[1]); "
     "import brain, gateway; from fastapi.testclient import TestClient; "
     "c = TestClient(gateway.app); "
     "r = c.post('/api/knowledge/search', json={'query': 'agent 模式 plan 批准', 'domain': 'mrdayone', 'top_k': 2}); "
     "print(json.dumps({'knowledge_dir': str(pathlib.Path(brain.KNOWLEDGE_DIR).resolve()), "
     "'status': r.status_code, 'results': r.json().get('results') or []}))",
     str(GATEWAY)],
    env=base_env,
    capture_output=True,
    text=True,
    timeout=30,
)
legacy_ok = False
if legacy_probe.returncode == 0:
    payload = json.loads(legacy_probe.stdout.strip().splitlines()[-1])
    res2 = payload["results"]
    ok(payload["knowledge_dir"] == str(LEGACY_KNOW.resolve()),
       f"compat brain.KNOWLEDGE_DIR = {payload['knowledge_dir']}")
    ok(payload["status"] == 200 and len(res2) > 0, f"compat 历史手册域命中 {len(res2)} 段")
    legacy_ok = bool(res2) and res2[0].get("source") == "official_docs" and res2[0].get("domain") == "mrdayone"
    ok(legacy_ok, f"compat 来源={res2[0].get('source') if res2 else None}")
else:
    ok(False, f"compat launcher rc={legacy_probe.returncode}: {legacy_probe.stderr}")
    ok(False, "compat 历史手册域命中 skipped")
    ok(False, "compat 来源 skipped")

print("== 4. 直接 OPENLUMIND_PROFILE=legacy 缺显式路径必须失败 ==")
direct_legacy = subprocess.run(
    [sys.executable, "-c", "import sys; sys.path.insert(0, sys.argv[1]); import brain", str(GATEWAY)],
    env=dict(base_env, OPENLUMIND_PROFILE="legacy"),
    capture_output=True,
    text=True,
    timeout=30,
)
ok(direct_legacy.returncode != 0 and "KNOWLEDGE_DIR" in direct_legacy.stderr,
   "direct legacy profile without explicit env fails closed")

print("== 5. GET 别名同义 ==")
r3 = c.get("/api/knowledge/search", params={"q": "react hooks useEffect", "k": 2})
res3 = r3.json().get("results") or []
ok(r3.status_code == 200 and len(res3) > 0, f"GET 别名命中 {len(res3)} 段")

print("== 6. 空 query 安全返回空 ==")
r4 = c.post("/api/knowledge/search", json={})
ok(r4.status_code == 200 and (r4.json().get("results") or []) == [], "空 query -> []")

print(f"\n{P}/{P + F} passed")
sys.exit(0 if F == 0 else 1)

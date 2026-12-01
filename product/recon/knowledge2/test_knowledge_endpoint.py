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
import sys
import tempfile

ROOT = pathlib.Path(__file__).resolve().parents[3]
sys.path.insert(0, str(ROOT / "product" / "local_brain_gateway"))

# 确定性模型注册表（handler 会读；不 seed 会指向开发机真实 store）
seed = pathlib.Path(tempfile.mkdtemp(prefix="models.")) / "custom-models.json"
seed.write_text(json.dumps({"items": [
    {"id": "custom:one", "name": "grok/grok-4.7@500k", "reportedContext": 500000,
     "baseUrl": "http://127.0.0.1:8787", "protocol": "openai"},
], "active": "custom:one"}, ensure_ascii=False), encoding="utf-8")
os.environ["OPENLUMIND_MODELS_JSON"] = str(seed)
# 知识走默认（server/knowledge）；不设 KNOWLEDGE_DIR，以顺带钉住默认接线。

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


print("== 1. POST 契约（真实客户端形态）==")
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

print("== 2. mrdayone 命中带 official_docs 标签 ==")
r2 = c.post("/api/knowledge/search", json={"query": "agent 模式 plan 批准", "domain": "mrdayone", "top_k": 2})
res2 = r2.json().get("results") or []
ok(len(res2) > 0, f"mrdayone 命中 {len(res2)} 段")
if res2:
    ok(res2[0].get("source") == "official_docs", f"mrdayone 来源={res2[0].get('source')}")

print("== 3. GET 别名同义 ==")
r3 = c.get("/api/knowledge/search", params={"q": "react hooks useEffect", "k": 2})
res3 = r3.json().get("results") or []
ok(r3.status_code == 200 and len(res3) > 0, f"GET 别名命中 {len(res3)} 段")

print("== 4. 空 query 安全返回空 ==")
r4 = c.post("/api/knowledge/search", json={})
ok(r4.status_code == 200 and (r4.json().get("results") or []) == [], "空 query -> []")

print(f"\n{P}/{P + F} passed")
sys.exit(0 if F == 0 else 1)

#!/usr/bin/env python3
"""守卫：云端已抓取的知识必须真的进了运行时知识源 `product/server/knowledge`。

钉的缺陷形状（这个仓库栽过多次的同一类）：「内容抓到了 / 文件存在，但运行时根本没加载」。
具体三处历史缺口：
  1) Dockerfile 只 COPY 了 0908 的 65 篇旧知识，仓库 server/knowledge 的 69 篇（多 4 篇
     michael-design）没进镜像；
  2) 云端 mrdayone 手册(120 主题)与 office 三域只在 design/casebook 里当证据，从没物化进
     product，BM25 索引看不见；
  3) backend-api 的 delivery-red-lines 主题 server/knowledge 缺、只散在 knowledge_misc。

断言的是「连接」不是「实现」：**云端 knowledge 域清单里的每个域，都能在 server/knowledge
找到目录，且被 KnowledgeIndex 索引到并能检索命中**。云端口径文件缺失时优雅跳过覆盖断言。

变异验证（手动，见提交说明）：mv 掉 office-ppt/ 或 mrdayone/ → 本测试必红；还原 → 绿。
"""
import json
import pathlib
import sys

ROOT = pathlib.Path(__file__).resolve().parents[3]
KNOW = ROOT / "product" / "server" / "knowledge"
CLOUD_DOMAINS = ROOT / "design" / "casebook" / "cloud2" / "knowledge_domains.json"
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


print("== 1. server/knowledge 目录存在 + 云端口径可读 ==")
ok(KNOW.is_dir(), f"knowledge dir exists: {KNOW}")
cloud = None
if CLOUD_DOMAINS.is_file():
    cloud = [d["domain"] for d in json.loads(CLOUD_DOMAINS.read_text(encoding="utf-8"))["domains"]]
    ok(len(cloud) == 26, f"cloud domains parsed = {len(cloud)} (==26)")
else:
    print("  SKIP  云端口径文件缺失，跳过覆盖断言")

idx = knowledge.KnowledgeIndex(str(KNOW))
print("== 2. 索引域覆盖（云端每个域都必须在本地索引里）==")
if cloud:
    missing = [d for d in cloud if d not in idx.domains]
    ok(not missing, f"每个云端域都被索引 (缺: {missing})")
ok(len(idx.domains) >= 26, f"indexed domains = {len(idx.domains)} (>=26)")

print("== 3. 关键新域物化到位 ==")
mrd = list((KNOW / "mrdayone").glob("*.md")) if (KNOW / "mrdayone").is_dir() else []
ok(len(mrd) == 122, f"mrdayone docs = {len(mrd)} (==61 slug x en/zh =122)")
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
ok("mrdayone" in knowledge.GENERAL_EXCLUDE and "office-ppt" in knowledge.GENERAL_EXCLUDE,
   "GENERAL_EXCLUDE 含 mrdayone/office-*")
gen = idx.search("agent modes plan approve", top_k=5, exclude=knowledge.GENERAL_EXCLUDE)
ok(all(h["domain"] not in knowledge.GENERAL_EXCLUDE for h in gen),
   f"通用检索不含被排除域 (top={[h['domain'] for h in gen][:3]})")
# 显式指定域仍可取到
mrd_hit = idx.search("agent modes plan approve", domain="mrdayone", top_k=1)
ok(bool(mrd_hit) and mrd_hit[0]["domain"] == "mrdayone", "显式 domain=mrdayone 仍可检索")

print("== 6. brain 默认知识目录指向 server/knowledge ==")
import brain  # noqa: E402
ok(pathlib.Path(brain.KNOWLEDGE_DIR).resolve() == KNOW.resolve(),
   f"brain.KNOWLEDGE_DIR = {brain.KNOWLEDGE_DIR}")

print(f"\n{P}/{P + F} passed")
sys.exit(0 if F == 0 else 1)
